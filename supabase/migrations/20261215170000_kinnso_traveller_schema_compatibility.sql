-- Compatibility bridge for hosted projects whose collaboration pilot schema
-- predates the local walk-field migration. The traveller lifecycle migration
-- owns the final run_type constraint and slot trigger definitions.
begin;

alter table kinnso_internal.pilot_runs
  add column if not exists run_type text not null default 'collaboration';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'kinnso_internal.pilot_runs'::regclass
      and conname = 'pilot_runs_run_type_check'
  ) then
    alter table kinnso_internal.pilot_runs
      add constraint pilot_runs_run_type_check
      check (run_type in ('collaboration', 'walk'));
  end if;
end $$;

alter table kinnso_internal.pilot_participants
  add column if not exists walk_slot boolean not null default false;

create or replace function kinnso_internal.set_pilot_slot_type()
returns trigger language plpgsql set search_path = '' as $$
begin
  select run_type = 'walk'
    into strict new.walk_slot
    from kinnso_internal.pilot_runs
    where id = new.run_id;
  return new;
end $$;

drop trigger if exists pilot_slot_type on kinnso_internal.pilot_participants;
create trigger pilot_slot_type
  before insert or update of run_id, walk_slot
  on kinnso_internal.pilot_participants
  for each row execute function kinnso_internal.set_pilot_slot_type();

do $$
begin
  if to_regclass('kinnso_internal.pilot_participants_required_slot_idx') is null then
    create unique index pilot_participants_required_slot_idx
      on kinnso_internal.pilot_participants(run_id, pilot_cohort_role)
      where not walk_slot and pilot_cohort_role <> 'observer' and status <> 'withdrawn';
  end if;
end $$;

commit;
