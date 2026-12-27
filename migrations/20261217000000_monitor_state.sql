alter table public.monitors
  add column last_report text check (last_report in ('running', 'waiting_approval', 'waiting_action')),
  add column wait_until timestamptz,
  add column offline_reason text check (offline_reason in ('heartbeat_missing', 'first_ping_missing', 'waiting_expired')),
  add column settings_version bigint not null default 0,
  add constraint monitor_wait_has_report check (
    (wait_until is not null) = coalesce(last_report in ('waiting_approval', 'waiting_action'), false)
  );
grant update (interval_minutes, grace_minutes) on public.monitors to authenticated;
grant update (last_report, wait_until, offline_reason) on public.monitors to service_role;

create function public.bump_monitor_settings_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.interval_minutes, new.grace_minutes, new.alert_email)
     is distinct from (old.interval_minutes, old.grace_minutes, old.alert_email) then
    new.settings_version := old.settings_version + 1;
  end if;
  return new;
end;
$$;
revoke all on function public.bump_monitor_settings_version() from public, anon, authenticated;
create trigger bump_monitor_settings_version before update of interval_minutes, grace_minutes, alert_email
on public.monitors for each row execute function public.bump_monitor_settings_version();

alter table public.monitor_alerts
  drop constraint monitor_alerts_kind_check,
  add constraint monitor_alerts_kind_check check (kind in ('offline', 'recovered', 'waiting')),
  add column last_report text check (last_report in ('running', 'waiting_approval', 'waiting_action')),
  add column wait_until timestamptz,
  add column reason text check (reason in ('heartbeat_missing', 'first_ping_missing', 'waiting_expired'));

create or replace function public.detect_offline_monitors()
returns void language sql security invoker set search_path = '' as $$
  with lost as (
    update public.monitors
      set offline_since = least(wait_until,
            coalesce(last_ping_at, created_at) + make_interval(mins => interval_minutes + grace_minutes)),
          offline_reason = case
            when wait_until < coalesce(last_ping_at, created_at)
                + make_interval(mins => interval_minutes + grace_minutes) then 'waiting_expired'
            when last_ping_at is null then 'first_ping_missing'
            else 'heartbeat_missing'
          end
      where offline_since is null and least(wait_until,
        coalesce(last_ping_at, created_at) + make_interval(mins => interval_minutes + grace_minutes)
      ) <= statement_timestamp()
      returning *
  )
  insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at,
    seconds_silent, last_report, wait_until, reason)
  select id, name, alert_email, 'offline', last_ping_at,
    floor(extract(epoch from statement_timestamp() - coalesce(last_ping_at, created_at)))::bigint,
    last_report, wait_until, offline_reason
  from lost where alert_email is not null;
$$;

create function public.record_monitor_report(token text, report text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare m public.monitors%rowtype;
declare recorded_at timestamptz;
declare next_report text;
declare next_wait timestamptz;
declare wait_started boolean;
declare still_offline boolean;
declare seconds_silent bigint;
begin
  if report is not null and report not in ('running', 'waiting_approval', 'waiting_action') then
    raise exception 'Invalid heartbeat report' using errcode = '22023';
  end if;
  select * into m from public.monitors where ping_token = token for update;
  if not found then return false; end if;

  recorded_at := greatest(m.last_ping_at, clock_timestamp());
  next_report := coalesce(report, m.last_report);
  wait_started := m.wait_until is null and coalesce(report in ('waiting_approval', 'waiting_action'), false);
  next_wait := case when report = 'running' then null
    when wait_started then recorded_at + interval '24 hours' else m.wait_until end;
  still_offline := m.offline_since is not null and next_wait is not null and next_wait <= recorded_at;

  update public.monitors set last_ping_at = recorded_at, last_report = next_report, wait_until = next_wait,
    offline_since = case when still_offline then m.offline_since end,
    offline_reason = case when still_offline then m.offline_reason end
  where id = m.id;

  if m.alert_email is not null then
    seconds_silent := floor(extract(epoch from recorded_at - coalesce(m.last_ping_at, m.created_at)))::bigint;
    if m.offline_since is not null and not still_offline then
      insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at,
        seconds_silent, last_report, wait_until, created_at)
      values (m.id, m.name, m.alert_email, 'recovered', recorded_at,
        seconds_silent, next_report, next_wait, recorded_at);
    end if;
    if wait_started then
      insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at,
        seconds_silent, last_report, wait_until, created_at)
      values (m.id, m.name, m.alert_email, 'waiting', recorded_at,
        seconds_silent, next_report, next_wait, recorded_at + interval '1 microsecond');
    end if;
  end if;
  return true;
end;
$$;

create or replace function public.record_monitor_ping(token text)
returns boolean language sql security invoker set search_path = '' as $$
  select public.record_monitor_report(token, null);
$$;

revoke all on function public.record_monitor_report(text, text) from public, anon, authenticated;
grant execute on function public.record_monitor_report(text, text) to service_role;

notify pgrst, 'reload schema';
