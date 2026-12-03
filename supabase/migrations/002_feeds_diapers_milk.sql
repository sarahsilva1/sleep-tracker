-- Update 002: feeds, diapers, milk bags, family settings, and safer sync.
--
-- SAFE TO RUN ON A DATABASE WITH REAL DATA, and safe to run more than once.
-- It only ADDS tables, columns, triggers and policies. It never drops a
-- table or deletes a row. (Do not re-run schema.sql: that one starts from
-- scratch.)
--
-- How to run: Supabase dashboard -> SQL Editor -> paste this whole file -> Run.

-- 1. New columns on existing tables -----------------------------------------

alter table children add column if not exists predictions_enabled boolean not null default true;
alter table children add column if not exists track_feeds boolean not null default true;
alter table children add column if not exists track_diapers boolean not null default true;

-- Removed caregivers are kept and marked, so old entries keep their name.
alter table caregivers add column if not exists deleted_at timestamptz;

-- 2. New tables ---------------------------------------------------------------

create table if not exists feeds (
  id uuid primary key,
  family_id uuid not null references families(id) on delete cascade,
  child_id uuid not null references children(id) on delete cascade,
  kind text not null check (kind in ('nursing', 'bottle')),
  start_time timestamptz not null,
  end_time timestamptz,
  left_seconds int not null default 0,
  right_seconds int not null default 0,
  active_side text check (active_side in ('left', 'right')),
  active_since timestamptz,
  first_side text check (first_side in ('left', 'right')),
  milk_type text check (milk_type in ('pumped', 'formula')),
  amount_oz numeric,
  container_id uuid,
  note text,
  logged_by uuid,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz
);

create table if not exists diapers (
  id uuid primary key,
  family_id uuid not null references families(id) on delete cascade,
  child_id uuid not null references children(id) on delete cascade,
  time timestamptz not null,
  kind text not null check (kind in ('wet', 'dirty')),
  note text,
  logged_by uuid,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz
);

create table if not exists milk_containers (
  id uuid primary key,
  family_id uuid not null references families(id) on delete cascade,
  number int not null,
  original_oz numeric not null,
  amount_oz numeric not null,
  pumped_at timestamptz not null,
  pump_id uuid not null,
  location text not null check (location in ('fridge', 'freezer')),
  frozen_at timestamptz,
  last_fed_at timestamptz,
  status text not null check (status in ('stored', 'used', 'discarded')),
  logged_by uuid,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz
);

create table if not exists family_settings (
  family_id uuid primary key references families(id) on delete cascade,
  fridge_days numeric not null default 4,
  freezer_months numeric not null default 4,
  opened_hours numeric not null default 2,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

-- 3. Safer sync ---------------------------------------------------------------
-- server_updated_at is stamped by the database (not by a phone's clock) each
-- time a row is written, so phones can ask for "everything that changed
-- since I last looked" without missing rows.

alter table caregivers add column if not exists server_updated_at timestamptz not null default now();
alter table children add column if not exists server_updated_at timestamptz not null default now();
alter table sleep_sessions add column if not exists server_updated_at timestamptz not null default now();
alter table day_notes add column if not exists server_updated_at timestamptz not null default now();
alter table feeds add column if not exists server_updated_at timestamptz not null default now();
alter table diapers add column if not exists server_updated_at timestamptz not null default now();
alter table milk_containers add column if not exists server_updated_at timestamptz not null default now();
alter table family_settings add column if not exists server_updated_at timestamptz not null default now();

-- An older copy of a row never replaces a newer one, whichever phone sends
-- it and in whatever order.
create or replace function sync_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists sync_guard on caregivers;
create trigger sync_guard before insert or update on caregivers
  for each row execute function sync_guard();
drop trigger if exists sync_guard on children;
create trigger sync_guard before insert or update on children
  for each row execute function sync_guard();
drop trigger if exists sync_guard on sleep_sessions;
create trigger sync_guard before insert or update on sleep_sessions
  for each row execute function sync_guard();
drop trigger if exists sync_guard on day_notes;
create trigger sync_guard before insert or update on day_notes
  for each row execute function sync_guard();
drop trigger if exists sync_guard on feeds;
create trigger sync_guard before insert or update on feeds
  for each row execute function sync_guard();
drop trigger if exists sync_guard on diapers;
create trigger sync_guard before insert or update on diapers
  for each row execute function sync_guard();
drop trigger if exists sync_guard on milk_containers;
create trigger sync_guard before insert or update on milk_containers
  for each row execute function sync_guard();
drop trigger if exists sync_guard on family_settings;
create trigger sync_guard before insert or update on family_settings
  for each row execute function sync_guard();

create index if not exists idx_caregivers_family_server on caregivers(family_id, server_updated_at);
create index if not exists idx_children_family_server on children(family_id, server_updated_at);
create index if not exists idx_sessions_family_server on sleep_sessions(family_id, server_updated_at);
create index if not exists idx_notes_family_server on day_notes(family_id, server_updated_at);
create index if not exists idx_feeds_family_server on feeds(family_id, server_updated_at);
create index if not exists idx_diapers_family_server on diapers(family_id, server_updated_at);
create index if not exists idx_containers_family_server on milk_containers(family_id, server_updated_at);

-- 4. Access rules for the new tables -------------------------------------------
-- Same rule as every other table: only phones that joined the family.

alter table feeds enable row level security;
alter table diapers enable row level security;
alter table milk_containers enable row level security;
alter table family_settings enable row level security;

grant select, insert, update on feeds, diapers, milk_containers, family_settings to authenticated;

drop policy if exists "read own family's feeds" on feeds;
create policy "read own family's feeds" on feeds for select
  using (family_id in (select family_id from family_members where user_id = auth.uid()));
drop policy if exists "write own family's feeds" on feeds;
create policy "write own family's feeds" on feeds for insert
  with check (family_id in (select family_id from family_members where user_id = auth.uid()));
drop policy if exists "update own family's feeds" on feeds;
create policy "update own family's feeds" on feeds for update
  using (family_id in (select family_id from family_members where user_id = auth.uid()));

drop policy if exists "read own family's diapers" on diapers;
create policy "read own family's diapers" on diapers for select
  using (family_id in (select family_id from family_members where user_id = auth.uid()));
drop policy if exists "write own family's diapers" on diapers;
create policy "write own family's diapers" on diapers for insert
  with check (family_id in (select family_id from family_members where user_id = auth.uid()));
drop policy if exists "update own family's diapers" on diapers;
create policy "update own family's diapers" on diapers for update
  using (family_id in (select family_id from family_members where user_id = auth.uid()));

drop policy if exists "read own family's milk" on milk_containers;
create policy "read own family's milk" on milk_containers for select
  using (family_id in (select family_id from family_members where user_id = auth.uid()));
drop policy if exists "write own family's milk" on milk_containers;
create policy "write own family's milk" on milk_containers for insert
  with check (family_id in (select family_id from family_members where user_id = auth.uid()));
drop policy if exists "update own family's milk" on milk_containers;
create policy "update own family's milk" on milk_containers for update
  using (family_id in (select family_id from family_members where user_id = auth.uid()));

drop policy if exists "read own family's settings" on family_settings;
create policy "read own family's settings" on family_settings for select
  using (family_id in (select family_id from family_members where user_id = auth.uid()));
drop policy if exists "write own family's settings" on family_settings;
create policy "write own family's settings" on family_settings for insert
  with check (family_id in (select family_id from family_members where user_id = auth.uid()));
drop policy if exists "update own family's settings" on family_settings;
create policy "update own family's settings" on family_settings for update
  using (family_id in (select family_id from family_members where user_id = auth.uid()));
