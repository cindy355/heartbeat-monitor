alter table public.monitors
  add column created_at timestamptz not null default statement_timestamp(),
  add column alert_email text check (
    char_length(alert_email) <= 254 and alert_email ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$'
  ),
  add column offline_since timestamptz;
grant insert (alert_email), update (alert_email) on public.monitors to authenticated;
create policy monitor_owner_enable_alerts on public.monitors
  for update to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create table public.monitor_alerts (
  id uuid primary key default gen_random_uuid(),
  monitor_id uuid not null references public.monitors(id) on delete cascade,
  monitor_name text not null,
  recipient text not null,
  kind text not null check (kind in ('offline', 'recovered')),
  last_ping_at timestamptz,
  seconds_silent bigint not null,
  created_at timestamptz not null default statement_timestamp(),
  sent_at timestamptz,
  lease_until timestamptz
);
alter table public.monitor_alerts enable row level security;
revoke all on public.monitor_alerts from public, anon, authenticated;
grant select, insert, update on public.monitor_alerts to service_role;
create index pending_monitor_alerts on public.monitor_alerts(created_at) where sent_at is null;
grant select, update (offline_since) on public.monitors to service_role;

create function public.detect_offline_monitors()
returns void language sql security invoker set search_path = '' as $$
  with lost as (
    update public.monitors
      set offline_since = coalesce(last_ping_at, created_at)
        + make_interval(mins => interval_minutes + grace_minutes)
      where offline_since is null
        and coalesce(last_ping_at, created_at)
          + make_interval(mins => interval_minutes + grace_minutes) < statement_timestamp()
      returning *
  )
  insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at, seconds_silent)
    select id, name, alert_email, 'offline', last_ping_at,
      floor(extract(epoch from statement_timestamp() - coalesce(last_ping_at, created_at)))::bigint
    from lost where alert_email is not null;
$$;

create or replace function public.record_monitor_ping(token text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare m public.monitors%rowtype;
declare recorded_at timestamptz;
begin
  select * into m from public.monitors where ping_token = token for update;
  if not found then return false; end if;
  recorded_at := clock_timestamp();
  update public.monitors set last_ping_at = greatest(m.last_ping_at, recorded_at), offline_since = null
    where id = m.id;
  if m.offline_since is not null and m.alert_email is not null then
    insert into public.monitor_alerts(monitor_id, monitor_name, recipient, kind, last_ping_at, seconds_silent)
      values (m.id, m.name, m.alert_email, 'recovered', recorded_at,
        floor(extract(epoch from recorded_at - coalesce(m.last_ping_at, m.created_at)))::bigint);
  end if;
  return true;
end;
$$;

create function public.claim_monitor_alert()
returns setof public.monitor_alerts language sql security invoker set search_path = '' as $$
  update public.monitor_alerts as a set lease_until = statement_timestamp() + interval '2 minutes'
  where a.id = (
    select pending.id from public.monitor_alerts as pending
    where pending.sent_at is null and coalesce(pending.lease_until, '-infinity') < statement_timestamp()
      and not exists (
        select 1 from public.monitor_alerts as prior
        where prior.monitor_id = pending.monitor_id and prior.sent_at is null
          and (prior.created_at, prior.id) < (pending.created_at, pending.id)
      )
    order by pending.created_at, pending.id limit 1 for update skip locked
  ) returning a.*;
$$;

revoke all on function public.detect_offline_monitors(), public.claim_monitor_alert() from public, anon, authenticated;
grant execute on function public.detect_offline_monitors(), public.claim_monitor_alert() to service_role;
