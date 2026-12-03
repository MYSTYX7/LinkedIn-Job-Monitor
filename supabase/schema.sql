-- Run once in Supabase: SQL Editor -> New query -> paste -> Run
create table if not exists public.jobs (
  job_id      text primary key,
  title       text not null,
  company     text,
  location    text,
  posted      text,                 -- "2 hours ago" as shown by LinkedIn
  link        text,
  grp         text,                 -- location group: india / international
  work_mode   text,                 -- Remote / Hybrid / On-site (best-effort guess)
  description text,                 -- sanitised HTML from LinkedIn; null = not fetched yet
  applied     boolean not null default false,
  fetched_at  timestamptz not null default now()
);
create index if not exists jobs_fetched_idx on public.jobs (fetched_at desc);
create index if not exists jobs_grp_idx     on public.jobs (grp);

alter table public.jobs enable row level security;

-- Logged-in dashboard users can read jobs and tick "Applied".
-- The monitor script uses the service_role key, which bypasses RLS (inserts).
drop policy if exists "read jobs"   on public.jobs;
drop policy if exists "update jobs" on public.jobs;
create policy "read jobs"   on public.jobs for select to authenticated using (true);
create policy "update jobs" on public.jobs for update to authenticated using (true) with check (true);

-- Live updates in the dashboard
alter publication supabase_realtime add table public.jobs;

-- Optional extra safety net: nightly purge inside Supabase (enable the pg_cron extension first,
-- Database -> Extensions). The monitor script already purges after every run.
-- select cron.schedule('purge-old-jobs','0 3 * * *',$$delete from public.jobs where fetched_at < now() - interval '7 days'$$);
