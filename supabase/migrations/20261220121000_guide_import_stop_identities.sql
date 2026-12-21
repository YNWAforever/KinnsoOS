-- Coordinated cutover required. Pause proposal imports, drain in-flight requests
-- and retire old application instances before replacing these RPC signatures.
-- Apply this migration, refresh the PostgREST schema cache, then start only the
-- application that sends p_stop_ids to both RPCs. Mixed versions are unsupported.
-- Before rollout, rehearse on an approved disposable target with a pre-upgrade
-- import and lost reply. Run tests/agent_guide_proposal_import.sql after upgrade.
-- A retry for an unmapped receipt returns idempotency_conflict (HTTP 409).
-- Open the existing draft from My guides and check its private proposal record.
-- Do not resubmit with new IDs or backfill stop_ids. Empty means no known match.
-- An ordinary draft save can persist current stop IDs without changing history.

create function kinnso_internal.agent_guide_proposal_stop_ids(p_guide_id uuid,p_stop_count integer)
returns jsonb language sql immutable strict set search_path='' as $$
  select jsonb_agg(left(p_guide_id::text,32)||lpad(to_hex(position),4,'0') order by position)
  from generate_series(1,p_stop_count) as stops(position);
$$;

alter table kinnso_internal.agent_guide_imports
  add column stop_ids jsonb not null default '[]'::jsonb,
  add constraint agent_guide_import_stop_ids check (
    stop_ids='[]'::jsonb or stop_ids=kinnso_internal.agent_guide_proposal_stop_ids(guide_id,jsonb_array_length(proposal->'stops'))
  );

drop function public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb);
drop function public.resolve_kinnso_agent_guide_proposal_receipt(uuid,uuid,jsonb,jsonb);
drop function kinnso_internal.agent_guide_proposal_receipt(uuid,uuid,uuid,jsonb,jsonb);
drop function kinnso_internal.agent_guide_proposal_payload(jsonb,jsonb);

create function kinnso_internal.agent_guide_proposal_payload(p_proposal jsonb,p_places jsonb,p_stop_ids jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'title',p_proposal->'title','city',p_proposal->'city','summary',p_proposal->'summary',
    'content',jsonb_build_object('days',jsonb_build_array(jsonb_build_object(
      'offset',0,'title','','stops',
      (select jsonb_agg(jsonb_build_object(
          'walkStopId',p_stop_ids->((ordinal-1)::integer),
          'title',stop->'name','description',stop->'note','placeId',p_places->((ordinal-1)::text),
          'startMinuteOfDay',null,'durationMinutes',null
        ) order by ordinal)
        from jsonb_array_elements(p_proposal->'stops') with ordinality items(stop,ordinal))
    )))
  );
$$;

create function kinnso_internal.agent_guide_proposal_receipt(
  p_actor uuid,p_guide_id uuid,p_request_id uuid,p_proposal jsonb,p_associations jsonb,p_stop_ids jsonb
) returns jsonb language plpgsql stable set search_path='' as $$
declare
  prior jsonb;
  stored kinnso_internal.agent_guide_imports;
  requested_links jsonb;
  places jsonb;
begin
  select result into prior from kinnso_internal.creator_requests
    where actor_id=p_actor and request_id=p_request_id;
  if not found then return null; end if;
  select i.* into stored
    from kinnso_internal.agent_guide_imports i join public.guides g on g.id=i.guide_id
    where i.guide_id=p_guide_id and i.owner_id=p_actor and i.request_id=p_request_id and g.creator_id=p_actor;
  if not found then raise exception 'idempotency_conflict'; end if;
  requested_links:=kinnso_internal.agent_guide_proposal_links(p_associations);
  if prior->>'id' is distinct from p_guide_id::text
    or prior->>'status' is distinct from 'draft' or prior->'revision' is distinct from '1'::jsonb
    or stored.proposal is distinct from p_proposal
    or stored.stop_ids='[]'::jsonb or stored.stop_ids is distinct from p_stop_ids
    or kinnso_internal.agent_guide_proposal_links(stored.associations) is distinct from requested_links
    then raise exception 'idempotency_conflict'; end if;
  select coalesce(jsonb_object_agg(value->>'stopIndex',value->'placeId'),'{}'::jsonb) into places
    from jsonb_array_elements(requested_links);
  if prior->'payload' is distinct from kinnso_internal.agent_guide_proposal_payload(stored.proposal,places,stored.stop_ids)
    then raise exception 'idempotency_conflict'; end if;
  return prior;
end $$;

create function public.resolve_kinnso_agent_guide_proposal_receipt(
  p_guide_id uuid,p_request_id uuid,p_proposal jsonb,p_associations jsonb,p_stop_ids jsonb
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
  saved jsonb;
begin
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  if p_guide_id is null or p_request_id is null or not kinnso_internal.agent_inbox_valid(p_proposal,'guide')
    or jsonb_typeof(p_associations) is distinct from 'array' or octet_length(p_associations::text)>32768
    or jsonb_array_length(p_associations)>jsonb_array_length(p_proposal->'stops')
    then raise exception 'invalid_proposal'; end if;
  perform kinnso_internal.agent_guide_proposal_links(p_associations);
  saved:=kinnso_internal.agent_guide_proposal_receipt(actor,p_guide_id,p_request_id,p_proposal,p_associations,p_stop_ids);
  if saved is null and p_stop_ids is distinct from
    kinnso_internal.agent_guide_proposal_stop_ids(p_guide_id,jsonb_array_length(p_proposal->'stops'))
    then raise exception 'invalid_proposal'; end if;
  return saved;
end $$;

create function public.create_kinnso_agent_guide_draft(
  p_guide_id uuid,p_request_id uuid,p_payload jsonb,p_proposal jsonb,p_associations jsonb,p_stop_ids jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
  saved jsonb;
  choice jsonb;
  links jsonb := '{}';
begin
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  if p_guide_id is null or p_request_id is null then raise exception 'invalid_draft'; end if;

  perform pg_advisory_xact_lock(hashtextextended('guide-draft:'||p_guide_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
  saved:=kinnso_internal.agent_guide_proposal_receipt(actor,p_guide_id,p_request_id,p_proposal,p_associations,p_stop_ids);
  if saved is not null then
    if p_payload is distinct from saved->'payload' then raise exception 'idempotency_conflict'; end if;
    return saved;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('studio-guide-identity:'||p_guide_id::text,0));
  if exists(select from public.guides where id=p_guide_id) then raise exception 'revision_conflict'; end if;
  if not kinnso_internal.agent_inbox_valid(p_proposal,'guide')
    or jsonb_typeof(p_associations) is distinct from 'array' or octet_length(p_associations::text)>32768
    or octet_length(p_payload::text)>262144 then raise exception 'invalid_proposal'; end if;
  if p_stop_ids is distinct from kinnso_internal.agent_guide_proposal_stop_ids(p_guide_id,jsonb_array_length(p_proposal->'stops'))
    then raise exception 'invalid_proposal'; end if;
  if jsonb_array_length(p_associations)>jsonb_array_length(p_proposal->'stops')
    then raise exception 'invalid_proposal_association'; end if;
  perform kinnso_internal.agent_guide_proposal_links(p_associations);

  for choice in select value from jsonb_array_elements(p_associations) loop
    perform kinnso_internal.keys(choice,array['stopIndex','placeId','title','city','cityId','country']);
    if jsonb_typeof(choice->'stopIndex') is distinct from 'number' or choice->>'stopIndex' !~ '^[0-9]$'
      or (choice->>'stopIndex')::integer >= jsonb_array_length(p_proposal->'stops')
      or links ? (choice->>'stopIndex')
      or jsonb_typeof(choice->'placeId') is distinct from 'string'
      or (choice->>'placeId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or not kinnso_internal.agent_inbox_text(choice->'title',160)
      or not kinnso_internal.agent_inbox_text(choice->'city',160)
      or not kinnso_internal.agent_inbox_text(choice->'country',160)
      or not kinnso_internal.agent_inbox_text(choice->'cityId',32)
      then raise exception 'invalid_proposal_association'; end if;
    perform 1 from public.places p
      join public.kinnso_world_place_cities mapping on mapping.place_id=p.id
      join kinnso_internal.world_place_titles place_label on place_label.place_id=p.id
      join kinnso_internal.world_city_displays city_display
        on city_display.city_qid=mapping.city_qid and city_display.locale=place_label.locale
      where p.id=(choice->>'placeId')::uuid
        and p.status='active' and p.provider='manual' and p.created_by_user_id is null
        and p.provider_place_id='wikidata:'||mapping.place_qid
        and mapping.city_qid=choice->>'cityId'
        and (p.country_code is null or city_display.country_code=p.country_code)
        and place_label.title=choice->>'title'
        and city_display.city=choice->>'city'
        and city_display.country=choice->>'country'
      for share of p,mapping,place_label,city_display;
    if not found then raise exception 'invalid_proposal_association'; end if;
    links:=links||jsonb_build_object(choice->>'stopIndex',lower(choice->>'placeId'));
  end loop;

  if p_payload is distinct from kinnso_internal.agent_guide_proposal_payload(p_proposal,links,p_stop_ids)
    then raise exception 'invalid_proposal'; end if;

  saved:=public.save_kinnso_guide_draft(p_guide_id,0,p_request_id,p_payload);
  if saved->>'id' is distinct from p_guide_id::text or saved->>'status' is distinct from 'draft'
    or saved->'revision' is distinct from '1'::jsonb or saved->'payload' is distinct from p_payload
    or saved ? 'studio' then raise exception 'invalid_draft'; end if;
  insert into kinnso_internal.agent_guide_imports(guide_id,owner_id,request_id,proposal_digest,proposal,associations,stop_ids)
    values(p_guide_id,actor,p_request_id,kinnso_internal.request_digest(p_proposal::text),p_proposal,p_associations,p_stop_ids);
  return saved;
end $$;

create or replace function public.get_kinnso_agent_guide_import(p_guide_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
begin
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  return (
    select jsonb_build_object('guideId',i.guide_id,'ownerId',i.owner_id,'origin',i.origin,
      'proposal',i.proposal,'associations',i.associations,'stopIds',i.stop_ids)
    from kinnso_internal.agent_guide_imports i join public.guides g on g.id=i.guide_id
    where i.guide_id=p_guide_id and i.owner_id=actor and g.creator_id=actor
  );
end $$;

revoke all on function kinnso_internal.agent_guide_proposal_stop_ids(uuid,integer),
  kinnso_internal.agent_guide_proposal_payload(jsonb,jsonb,jsonb),
  kinnso_internal.agent_guide_proposal_receipt(uuid,uuid,uuid,jsonb,jsonb,jsonb)
  from public,anon,authenticated,service_role;
revoke all on function public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb,jsonb),
  public.get_kinnso_agent_guide_import(uuid),
  public.resolve_kinnso_agent_guide_proposal_receipt(uuid,uuid,jsonb,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb,jsonb),
  public.get_kinnso_agent_guide_import(uuid),
  public.resolve_kinnso_agent_guide_proposal_receipt(uuid,uuid,jsonb,jsonb,jsonb) to authenticated;
