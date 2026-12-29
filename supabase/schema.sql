-- =====================================================================
-- My Daily Tracker (Zainab's routine app): database setup
--
-- Paste ALL of this into Supabase -> SQL Editor -> New query -> Run.
-- Safe to run again. It only creates ONE new table (routine_data) and never touches
-- journal_config, journal_days or any other table in the project.
-- =====================================================================

create table if not exists public.routine_data (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.routine_data enable row level security;

drop policy if exists "own routine" on public.routine_data;
create policy "own routine" on public.routine_data
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- stop any one account filling the database (a year of use is about 150 KB)
alter table public.routine_data drop constraint if exists routine_data_size;
alter table public.routine_data
  add constraint routine_data_size check (octet_length(data::text) <= 600000);

-- live updates between her devices
do $$ begin
  begin alter publication supabase_realtime add table public.routine_data; exception when duplicate_object then null; end;
end $$;
