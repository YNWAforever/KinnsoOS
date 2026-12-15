begin;

create function public.can_use_kinnso_traveller_pilot(p_run_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  actor_id uuid;
begin
  actor_id := kinnso_internal.pilot_actor();
  return exists (
    select 1
    from kinnso_internal.pilot_runs run
    join kinnso_internal.pilot_participants participant on participant.run_id = run.id
    where run.id = p_run_id and run.status = 'running'
      and participant.user_id = actor_id
      and participant.role = 'traveller' and participant.status = 'active'
      and participant.consented_at is not null
      and participant.consent_version = run.participation_notice_version
      and participant.consent_digest = kinnso_internal.pilot_consent_identity(run)
  );
exception when raise_exception then
  if sqlerrm in ('unauthenticated', 'FORBIDDEN') then return false; end if;
  raise;
end $$;

revoke all on function public.can_use_kinnso_traveller_pilot(uuid) from public, anon, authenticated, service_role;
grant execute on function public.can_use_kinnso_traveller_pilot(uuid) to authenticated;

create function public.is_kinnso_traveller_pilot_place(
  p_run_id uuid, p_city_qid text, p_place_id uuid, p_place_qid text
) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_use_kinnso_traveller_pilot(p_run_id) then return false; end if;
  return exists (
    select 1
    from public.kinnso_world_place_cities membership
    join public.places place on place.id = membership.place_id
    where membership.city_qid = p_city_qid
      and membership.place_id = p_place_id and membership.place_qid = p_place_qid
      and place.status = 'active' and place.provider = 'manual'
      and place.provider_place_id = 'wikidata:' || membership.place_qid
  );
end $$;

revoke all on function public.is_kinnso_traveller_pilot_place(uuid,text,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.is_kinnso_traveller_pilot_place(uuid,text,uuid,text) to authenticated;

commit;
