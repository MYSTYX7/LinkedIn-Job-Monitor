-- Run once in the Supabase SQL Editor if your jobs table already exists.
alter table public.jobs add column if not exists work_mode   text;
alter table public.jobs add column if not exists description text;
