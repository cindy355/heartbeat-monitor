create table public.monitors (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null default auth.uid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  interval_minutes integer not null check (interval_minutes between 1 and 525600),
  grace_minutes integer not null check (grace_minutes between 0 and 525600),
  ping_token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  last_ping_at timestamptz
);

create index monitors_owner_id_idx on public.monitors (owner_id);
alter table public.monitors enable row level security;
revoke all on public.monitors from public, anon, authenticated;
grant select on public.monitors to authenticated;
grant insert (name, interval_minutes, grace_minutes) on public.monitors to authenticated;
grant select (ping_token, last_ping_at), update (last_ping_at) on public.monitors to service_role;

create policy monitor_owner_read on public.monitors
  for select to authenticated using (owner_id = (select auth.uid()));
create policy monitor_owner_create on public.monitors
  for insert to authenticated with check (owner_id = (select auth.uid()));

create function public.record_monitor_ping(token text)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with recorded as (
    update public.monitors
    set last_ping_at = case when last_ping_at is null then statement_timestamp()
      else greatest(last_ping_at, statement_timestamp()) end
    where ping_token = token
    returning 1
  )
  select exists(select 1 from recorded);
$$;

revoke all on function public.record_monitor_ping(text) from public, anon, authenticated;
grant execute on function public.record_monitor_ping(text) to service_role;
