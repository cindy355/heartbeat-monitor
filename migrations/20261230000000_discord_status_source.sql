alter table public.monitors add column status_source text not null default 'postgres'
  check (status_source in ('postgres', 'discord_pending', 'dynamodb', 'discord_returning'));
grant update (status_source, ping_token) on public.monitors to service_role;

create or replace function public.scan_monitor_deadlines(target_owner text, checked_at timestamptz)
returns void language sql security invoker set search_path = '' as $$
  with lost as (
    update public.monitors as m
    set offline_since = least(m.wait_until, public.monitor_heartbeat_deadline(m)),
        offline_reason = public.monitor_deadline_reason(m)
    where (target_owner is null or m.owner_id = target_owner)
      and m.status_source = 'postgres'
      and m.offline_since is null
      and least(m.wait_until, public.monitor_heartbeat_deadline(m)) <= checked_at
    returning m.*
  )
  insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at,
    seconds_silent, last_report, wait_until, reason, created_at)
  select id, name, alert_email, 'offline', last_ping_at,
    floor(extract(epoch from offline_since - coalesce(last_ping_at, created_at)))::bigint,
    last_report, wait_until, offline_reason, offline_since
  from lost;
$$;

create or replace function public.detect_offline_monitors()
returns void language sql security invoker set search_path = '' as $$
  select public.scan_monitor_deadlines(null, statement_timestamp());
$$;

create or replace function public.record_monitor_report(token text, report text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  m public.monitors%rowtype;
  recorded_at timestamptz;
  missed_at timestamptz;
  missed_reason text;
  next_report text;
  next_wait timestamptz;
  wait_started boolean;
  still_offline boolean;
  silent_seconds bigint;
begin
  if report is not null and report not in ('running', 'waiting_approval', 'waiting_action') then
    raise exception 'Invalid heartbeat report' using errcode = '22023';
  end if;
  select * into m from public.monitors where ping_token = token and status_source = 'postgres' for update;
  if not found then return false; end if;

  recorded_at := greatest(m.last_ping_at, clock_timestamp());
  silent_seconds := floor(extract(epoch from recorded_at - coalesce(m.last_ping_at, m.created_at)))::bigint;
  missed_at := m.offline_since;
  missed_reason := m.offline_reason;
  if missed_at is null then
    missed_at := least(m.wait_until, public.monitor_heartbeat_deadline(m));
    if missed_at <= recorded_at then
      missed_reason := public.monitor_deadline_reason(m);
      insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at,
        seconds_silent, last_report, wait_until, reason, created_at)
      values (m.id, m.name, m.alert_email, 'offline', m.last_ping_at,
        floor(extract(epoch from missed_at - coalesce(m.last_ping_at, m.created_at)))::bigint,
        m.last_report, m.wait_until, missed_reason, missed_at);
    else
      missed_at := null;
    end if;
  end if;

  next_report := coalesce(report, m.last_report);
  wait_started := m.wait_until is null and coalesce(report in ('waiting_approval', 'waiting_action'), false);
  next_wait := case when report = 'running' then null
    when wait_started then recorded_at + interval '24 hours' else m.wait_until end;
  still_offline := missed_at is not null and next_wait is not null and next_wait <= recorded_at;

  update public.monitors set last_ping_at = recorded_at, last_report = next_report, wait_until = next_wait,
    offline_since = case when still_offline then missed_at end,
    offline_reason = case when still_offline then missed_reason end
  where id = m.id;

  if missed_at is not null and not still_offline then
    insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at,
      seconds_silent, last_report, wait_until, created_at)
    values (m.id, m.name, m.alert_email, 'recovered', recorded_at,
      silent_seconds, next_report, next_wait, greatest(recorded_at, missed_at + interval '1 microsecond'));
  end if;
  if wait_started then
    insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at,
      seconds_silent, last_report, wait_until, created_at)
    values (m.id, m.name, m.alert_email, 'waiting', recorded_at,
      silent_seconds, next_report, next_wait, recorded_at + interval '2 microseconds');
  end if;
  return true;
end;
$$;

-- The server gets target_owner from a separate, user-token RLS query.
create or replace function public.monitor_dashboard(target_owner text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  checked_at timestamptz := clock_timestamp();
begin
  if target_owner is null then
    raise exception 'Missing monitor owner' using errcode = '22023';
  end if;
  perform public.scan_monitor_deadlines(target_owner, checked_at);
  return jsonb_build_object(
    'checkedAt', checked_at,
    'rows', coalesce((
      select jsonb_agg(to_jsonb(m) - 'owner_id' - 'alert_email' order by m.name, m.id)
      from public.monitors m where m.owner_id = target_owner
    ), '[]'::jsonb),
    'alerts', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.created_at desc, a.id desc)
      from (
        select a.id, a.monitor_name, a.kind, a.last_ping_at, a.seconds_silent,
          a.last_report, a.wait_until, a.reason, a.created_at
        from public.monitor_alerts a
        join public.monitors m on m.id = a.monitor_id
        where m.owner_id = target_owner and m.status_source <> 'dynamodb'
        order by a.created_at desc, a.id desc limit 50
      ) a
    ), '[]'::jsonb)
  );
end;
$$;


-- Compare-and-set the source under the same row lock acquired by a legacy ping.
create function public.switch_monitor_source(target_id uuid, target_owner text, expected text,
    desired text, restore jsonb default null)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if not ((expected, desired) in (('postgres', 'discord_pending'), ('discord_pending', 'dynamodb'),
      ('discord_pending', 'discord_returning'), ('dynamodb', 'discord_returning'),
      ('discord_returning', 'postgres'))) then
    raise exception 'Invalid monitor source transition';
  end if;
  update public.monitors m set status_source = desired,
    ping_token = case when desired = 'postgres' then replace(gen_random_uuid()::text, '-', '') else m.ping_token end,
    last_ping_at = case when restore is null then m.last_ping_at else (restore->>'lastPing')::timestamptz end,
    last_report = case when restore is null then m.last_report else restore->>'report' end,
    wait_until = case when restore is null then m.wait_until else (restore->>'waitUntil')::timestamptz end,
    offline_since = case when restore is null then m.offline_since else (restore->>'offlineDueAt')::timestamptz end,
    offline_reason = case when restore is null then m.offline_reason else restore->>'offlineReason' end
  where m.id = target_id and m.owner_id = target_owner and m.status_source = expected;
  return found;
end;
$$;
revoke all on function public.switch_monitor_source(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.switch_monitor_source(uuid, text, text, text, jsonb) to service_role;
notify pgrst, 'reload schema';
