-- The traveller lifecycle migration renamed the hosted snapshots to
-- pilot_non_traveller_* and delegates the shared portion through the
-- pilot_base_* names introduced by the newer walk-field schema.
-- Provide those base names as additive wrappers over the preserved hosted
-- implementations without changing the public snapshot API.
begin;

create or replace function kinnso_internal.pilot_base_snapshot(p_run uuid)
returns jsonb language sql stable set search_path = '' as $$
  select kinnso_internal.pilot_non_traveller_snapshot(p_run)
$$;

drop function if exists kinnso_internal.pilot_base_self_snapshot(
  kinnso_internal.pilot_runs, kinnso_internal.pilot_participants
);

create function kinnso_internal.pilot_base_self_snapshot(
  r kinnso_internal.pilot_runs,
  p kinnso_internal.pilot_participants
) returns jsonb language sql stable set search_path = '' as $$
  select kinnso_internal.pilot_non_traveller_self_snapshot(r, p)
$$;

commit;
