-- Before the walk-field migration, the preserved non-traveller functions
-- implement the base snapshots themselves. On newer databases they call
-- the base functions, so replacing either existing base would recurse.
begin;

do $compatibility$
begin
  if to_regprocedure('kinnso_internal.pilot_base_snapshot(uuid)') is null then
    create function kinnso_internal.pilot_base_snapshot(p_run uuid)
    returns jsonb language sql stable set search_path = '' as $$
      select kinnso_internal.pilot_non_traveller_snapshot(p_run)
    $$;
    revoke all on function kinnso_internal.pilot_base_snapshot(uuid)
      from public, anon, authenticated, service_role;
  end if;

  if to_regprocedure('kinnso_internal.pilot_base_self_snapshot(kinnso_internal.pilot_runs,kinnso_internal.pilot_participants)') is null then
    create function kinnso_internal.pilot_base_self_snapshot(
      r kinnso_internal.pilot_runs,
      p kinnso_internal.pilot_participants
    ) returns jsonb language sql stable set search_path = '' as $$
      select kinnso_internal.pilot_non_traveller_self_snapshot(r, p)
    $$;
    revoke all on function kinnso_internal.pilot_base_self_snapshot(
      kinnso_internal.pilot_runs, kinnso_internal.pilot_participants
    ) from public, anon, authenticated, service_role;
  end if;
end $compatibility$;

commit;
