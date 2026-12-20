create table kinnso_internal.agent_guide_imports (
  guide_id uuid primary key references public.guides(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  origin text not null default 'assistant-proposal' check (origin='assistant-proposal'),
  received_at timestamptz not null default clock_timestamp(),
  proposal_digest text not null,
  proposal jsonb not null,
  associations jsonb not null,
  unique(owner_id,request_id)
);

alter table kinnso_internal.agent_guide_imports enable row level security;
revoke all on kinnso_internal.agent_guide_imports from public,anon,authenticated,service_role;

create function public.create_kinnso_agent_guide_draft(
  p_guide_id uuid, p_request_id uuid, p_payload jsonb, p_proposal jsonb, p_associations jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
  saved jsonb;
  choice jsonb;
  links jsonb := '{}';
  stops jsonb;
begin
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  if p_guide_id is null or p_request_id is null then raise exception 'invalid_draft'; end if;

  perform pg_advisory_xact_lock(hashtextextended('guide-draft:'||p_guide_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
  select result into saved from kinnso_internal.creator_requests
    where actor_id=actor and request_id=p_request_id;
  if found then
    if saved->>'id' is distinct from p_guide_id::text or saved->'payload' is distinct from p_payload
      or not exists(
        select from kinnso_internal.agent_guide_imports i join public.guides g on g.id=i.guide_id
        where i.guide_id=p_guide_id and i.owner_id=actor and g.creator_id=actor
          and i.request_id=p_request_id and i.proposal=p_proposal and i.associations=p_associations
      ) then raise exception 'idempotency_conflict'; end if;
    return saved;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('studio-guide-identity:'||p_guide_id::text,0));
  if exists(select from public.guides where id=p_guide_id) then raise exception 'revision_conflict'; end if;
  if not kinnso_internal.agent_inbox_valid(p_proposal,'guide')
    or jsonb_typeof(p_associations) is distinct from 'array'
    or octet_length(p_associations::text)>32768 then raise exception 'invalid_proposal'; end if;
  if jsonb_array_length(p_associations)>jsonb_array_length(p_proposal->'stops')
    then raise exception 'invalid_proposal_association'; end if;

  for choice in select value from jsonb_array_elements(p_associations) loop
    perform kinnso_internal.keys(choice,array['stopIndex','placeId','title','city','cityId','country']);
    if jsonb_typeof(choice->'stopIndex') is distinct from 'number'
      or choice->>'stopIndex' !~ '^[0-9]$'
      or (choice->>'stopIndex')::integer >= jsonb_array_length(p_proposal->'stops')
      or links ? (choice->>'stopIndex')
      or jsonb_typeof(choice->'placeId') is distinct from 'string'
      or not kinnso_internal.agent_inbox_text(choice->'title',120)
      or not kinnso_internal.agent_inbox_text(choice->'city',120)
      or not kinnso_internal.agent_inbox_text(choice->'country',120)
      or not kinnso_internal.agent_inbox_text(choice->'cityId',32)
      then raise exception 'invalid_proposal_association'; end if;
    perform 1 from public.places
      where id=(choice->>'placeId')::uuid and status='active' and provider='manual'
        and provider_place_id ~ '^wikidata:Q[1-9][0-9]{0,10}$' for share;
    if not found then raise exception 'invalid_proposal_association'; end if;
    links := links || jsonb_build_object(choice->>'stopIndex',choice->'placeId');
  end loop;

  select jsonb_agg(jsonb_build_object(
    'title',stop->'name','description',stop->'note','placeId',links->((ordinal-1)::text),
    'startMinuteOfDay',null,'durationMinutes',null
  ) order by ordinal) into stops
    from jsonb_array_elements(p_proposal->'stops') with ordinality as items(stop,ordinal);
  if p_payload is distinct from jsonb_build_object(
    'title',p_proposal->'title','city',p_proposal->'city','summary',p_proposal->'summary',
    'content',jsonb_build_object('days',jsonb_build_array(jsonb_build_object('offset',0,'title','','stops',stops)))
  ) then raise exception 'invalid_proposal'; end if;

  saved := public.save_kinnso_guide_draft(p_guide_id,0,p_request_id,p_payload);
  if saved->>'id' is distinct from p_guide_id::text or saved->>'status' is distinct from 'draft'
    or saved->'revision' is distinct from '1'::jsonb or saved->'payload' is distinct from p_payload
    or saved ? 'studio' then raise exception 'invalid_draft'; end if;
  insert into kinnso_internal.agent_guide_imports(guide_id,owner_id,request_id,proposal_digest,proposal,associations)
    values(p_guide_id,actor,p_request_id,kinnso_internal.request_digest(p_proposal::text),p_proposal,p_associations);
  return saved;
end $$;

create function public.get_kinnso_agent_guide_import(p_guide_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
begin
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  return (
    select jsonb_build_object('guideId',i.guide_id,'ownerId',i.owner_id,'origin',i.origin,
      'proposal',i.proposal,'associations',i.associations)
    from kinnso_internal.agent_guide_imports i join public.guides g on g.id=i.guide_id
    where i.guide_id=p_guide_id and i.owner_id=actor and g.creator_id=actor
  );
end $$;

revoke all on function public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb),
  public.get_kinnso_agent_guide_import(uuid) from public,anon,authenticated,service_role;
grant execute on function public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb),
  public.get_kinnso_agent_guide_import(uuid) to authenticated;
