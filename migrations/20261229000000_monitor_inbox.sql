-- Keep one event log for the inbox and the optional local SMTP worker.
alter table public.monitor_alerts alter column recipient drop not null;
create index monitor_alerts_monitor_time_idx on public.monitor_alerts(monitor_id, created_at desc, id desc);

create function public.monitor_heartbeat_deadline(m public.monitors)
returns timestamptz language sql stable security invoker set search_path = '' as $$
  select coalesce(m.last_ping_at, m.created_at) + make_interval(mins => m.interval_minutes + m.grace_minutes);
$$;

create function public.monitor_deadline_reason(m public.monitors)
returns text language sql stable security invoker set search_path = '' as $$
  select case when m.wait_until < public.monitor_heartbeat_deadline(m) then 'waiting_expired'
    when m.last_ping_at is null then 'first_ping_missing' else 'heartbeat_missing' end;
$$;

-- UPDATE locks each affected monitor and rechecks the predicate after a concurrent ping.
create function public.scan_monitor_deadlines(target_owner text, checked_at timestamptz)
returns void language sql security invoker set search_path = '' as $$
  with lost as (
    update public.monitors as m
    set offline_since = least(m.wait_until, public.monitor_heartbeat_deadline(m)),
        offline_reason = public.monitor_deadline_reason(m)
    where (target_owner is null or m.owner_id = target_owner)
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
  select * into m from public.monitors where ping_token = token for update;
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
create function public.monitor_dashboard(target_owner text)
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
        where m.owner_id = target_owner
        order by a.created_at desc, a.id desc limit 50
      ) a
    ), '[]'::jsonb)
  );
end;
$$;

-- Inbox-only events never enter the local mail queue or block a subsequent email.
create or replace function public.claim_monitor_alert()
returns setof public.monitor_alerts language sql security invoker set search_path = '' as $$
  update public.monitor_alerts as a set lease_until = statement_timestamp() + interval '2 minutes'
  where a.id = (
    select pending.id from public.monitor_alerts as pending
    where pending.recipient is not null and pending.sent_at is null
      and coalesce(pending.lease_until, '-infinity') < statement_timestamp()
      and not exists (
        select 1 from public.monitor_alerts as prior
        where prior.monitor_id = pending.monitor_id and prior.recipient is not null and prior.sent_at is null
          and (prior.created_at, prior.id) < (pending.created_at, pending.id)
      )
    order by pending.created_at, pending.id limit 1 for update skip locked
  ) returning a.*;
$$;

revoke all on function public.monitor_heartbeat_deadline(public.monitors),
  public.monitor_deadline_reason(public.monitors), public.scan_monitor_deadlines(text, timestamptz),
  public.monitor_dashboard(text) from public, anon, authenticated;
grant execute on function public.monitor_heartbeat_deadline(public.monitors),
  public.monitor_deadline_reason(public.monitors), public.scan_monitor_deadlines(text, timestamptz),
  public.monitor_dashboard(text) to service_role;

notify pgrst, 'reload schema';
