-- Wake window reminder: a per-child switch and an optional hand-set range (minutes).
-- A null range means "use the usual range for the child's age".
-- Additive and safe to run more than once.

alter table children add column if not exists wake_window_reminder boolean not null default true;
alter table children add column if not exists wake_window_min integer;
alter table children add column if not exists wake_window_max integer;
