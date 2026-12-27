alter table public.monitors
  alter column interval_minutes set default 30,
  alter column grace_minutes set default 5,
  add column public_id uuid unique;

grant update (public_id) on public.monitors to authenticated;
-- Existing monitor owner RLS policies also protect this column.
notify pgrst, 'reload schema';
