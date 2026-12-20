-- Trusted localized display snapshots from the reviewed world catalogue import.
-- Only the world-place importer and database owner can populate these rows.
create table kinnso_internal.world_place_titles (
  place_id uuid not null references public.kinnso_world_place_cities(place_id) on delete cascade,
  locale text not null check (locale in ('en','zh-HK','zh-tw','zh-cn','ja','ko','th')),
  title text not null check (char_length(title) between 1 and 160),
  primary key(place_id,locale)
);
create table kinnso_internal.world_city_displays (
  city_qid text not null check (city_qid ~ '^Q[1-9][0-9]{0,10}$'),
  locale text not null check (locale in ('en','zh-HK','zh-tw','zh-cn','ja','ko','th')),
  city text not null check (char_length(city) between 1 and 160),
  country_code char(2) not null check (country_code ~ '^[A-Z]{2}$'),
  country text not null check (char_length(country) between 1 and 160),
  primary key(city_qid,locale)
);

alter table kinnso_internal.world_place_titles enable row level security;
alter table kinnso_internal.world_city_displays enable row level security;
revoke all on kinnso_internal.world_place_titles,kinnso_internal.world_city_displays
  from public,anon,authenticated,service_role;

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

-- Canonical ordered stop positions and Place identities, independent of labels.
create function kinnso_internal.agent_guide_proposal_links(p_associations jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  result jsonb;
begin
  if p_associations is null or jsonb_typeof(p_associations) is distinct from 'array'
    or octet_length(p_associations::text)>32768 then
    raise exception 'invalid_proposal_association';
  end if;
  if exists(
    select from jsonb_array_elements(p_associations) choice
    where jsonb_typeof(choice) is distinct from 'object'
      or jsonb_typeof(choice->'stopIndex') is distinct from 'number'
      or (choice->>'stopIndex') !~ '^[0-9]$'
      or jsonb_typeof(choice->'placeId') is distinct from 'string'
      or (choice->>'placeId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'invalid_proposal_association';
  end if;
  if (select count(distinct choice->>'stopIndex') from jsonb_array_elements(p_associations) choice)
    <> jsonb_array_length(p_associations) then
    raise exception 'invalid_proposal_association';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'stopIndex',(choice->>'stopIndex')::integer,
      'placeId',lower(choice->>'placeId')
    ) order by (choice->>'stopIndex')::integer),'[]'::jsonb)
    into result
    from jsonb_array_elements(p_associations) choice;
  return result;
end $$;

-- The only editable guide payload a reviewed proposal and its Place identities can produce.
create function kinnso_internal.agent_guide_proposal_payload(p_proposal jsonb,p_places jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'title',p_proposal->'title','city',p_proposal->'city','summary',p_proposal->'summary',
    'content',jsonb_build_object('days',jsonb_build_array(jsonb_build_object(
      'offset',0,'title','','stops',
      (select jsonb_agg(jsonb_build_object(
          'title',stop->'name','description',stop->'note','placeId',p_places->((ordinal-1)::text),
          'startMinuteOfDay',null,'durationMinutes',null
        ) order by ordinal)
        from jsonb_array_elements(p_proposal->'stops') with ordinality items(stop,ordinal))
    )))
  );
$$;

-- Match a committed creation by owner, request, guide, normalized proposal and
-- ordered stop/Place identities. Labels never participate in replay identity.
create function kinnso_internal.agent_guide_proposal_receipt(
  p_actor uuid,p_guide_id uuid,p_request_id uuid,p_proposal jsonb,p_associations jsonb
) returns jsonb language plpgsql stable set search_path='' as $$
declare
  prior jsonb;
  stored kinnso_internal.agent_guide_imports;
  requested_links jsonb := kinnso_internal.agent_guide_proposal_links(p_associations);
begin
  select result into prior from kinnso_internal.creator_requests
    where actor_id=p_actor and request_id=p_request_id;
  if not found then return null; end if;
  if p_guide_id is null then raise exception 'idempotency_conflict'; end if;
  select i.* into stored
    from kinnso_internal.agent_guide_imports i join public.guides g on g.id=i.guide_id
    where i.guide_id=p_guide_id and i.owner_id=p_actor and i.request_id=p_request_id and g.creator_id=p_actor;
  if not found then raise exception 'idempotency_conflict'; end if;
  if prior->>'id' is distinct from p_guide_id::text
    or prior->>'status' is distinct from 'draft' or prior->'revision' is distinct from '1'::jsonb
    or jsonb_typeof(prior->'payload') is distinct from 'object'
    or stored.proposal is distinct from p_proposal
    or kinnso_internal.agent_guide_proposal_links(stored.associations) is distinct from requested_links
    then raise exception 'idempotency_conflict'; end if;
  return prior;
end $$;

create function public.resolve_kinnso_agent_guide_proposal_receipt(
  p_guide_id uuid,p_request_id uuid,p_proposal jsonb,p_associations jsonb
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
begin
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  if p_guide_id is null or p_request_id is null or not kinnso_internal.agent_inbox_valid(p_proposal,'guide')
    or jsonb_typeof(p_associations) is distinct from 'array' or octet_length(p_associations::text)>32768
    or jsonb_array_length(p_associations)>jsonb_array_length(p_proposal->'stops')
    then raise exception 'invalid_proposal'; end if;
  perform kinnso_internal.agent_guide_proposal_links(p_associations);
  return kinnso_internal.agent_guide_proposal_receipt(actor,p_guide_id,p_request_id,p_proposal,p_associations);
end $$;

create function public.create_kinnso_agent_guide_draft(
  p_guide_id uuid,p_request_id uuid,p_payload jsonb,p_proposal jsonb,p_associations jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
  saved jsonb;
  prior_exists boolean;
  choice jsonb;
  links jsonb := '{}';
  request_links jsonb;
begin
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  if p_guide_id is null or p_request_id is null then raise exception 'invalid_draft'; end if;

  perform pg_advisory_xact_lock(hashtextextended('guide-draft:'||p_guide_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
  select exists(select from kinnso_internal.creator_requests where actor_id=actor and request_id=p_request_id)
    into prior_exists;
  if prior_exists then
    saved:=kinnso_internal.agent_guide_proposal_receipt(actor,p_guide_id,p_request_id,p_proposal,p_associations);
    if saved is null then raise exception 'idempotency_conflict'; end if;
    select coalesce(jsonb_object_agg(value->>'stopIndex',value->'placeId'),'{}'::jsonb) into request_links
      from jsonb_array_elements(kinnso_internal.agent_guide_proposal_links(p_associations)) value;
    if p_payload is distinct from kinnso_internal.agent_guide_proposal_payload(p_proposal,request_links)
      then raise exception 'idempotency_conflict'; end if;
    return saved;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('studio-guide-identity:'||p_guide_id::text,0));
  if exists(select from public.guides where id=p_guide_id) then raise exception 'revision_conflict'; end if;
  if not kinnso_internal.agent_inbox_valid(p_proposal,'guide')
    or jsonb_typeof(p_associations) is distinct from 'array' or octet_length(p_associations::text)>32768
    or octet_length(p_payload::text)>262144 then raise exception 'invalid_proposal'; end if;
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
    -- Only reviewed catalogue identities and localized display rows may be audited.
    perform 1 from public.places p
      join public.kinnso_world_place_cities mapping on mapping.place_id=p.id
      join kinnso_internal.world_place_titles place_label on place_label.place_id=p.id
      join kinnso_internal.world_city_displays city_display
        on city_display.city_qid=mapping.city_qid and city_display.locale=place_label.locale
      where p.id=(choice->>'placeId')::uuid
        and p.status='active' and p.provider='manual' and p.created_by_user_id is null
        and p.provider_place_id='wikidata:'||mapping.place_qid
        and mapping.city_qid=choice->>'cityId'
        and city_display.country_code=p.country_code
        and place_label.title=choice->>'title'
        and city_display.city=choice->>'city'
        and city_display.country=choice->>'country'
      for share of p,mapping,place_label,city_display;
    if not found then raise exception 'invalid_proposal_association'; end if;
    links:=links||jsonb_build_object(choice->>'stopIndex',lower(choice->>'placeId'));
  end loop;

  if p_payload is distinct from kinnso_internal.agent_guide_proposal_payload(p_proposal,links)
    then raise exception 'invalid_proposal'; end if;

  saved:=public.save_kinnso_guide_draft(p_guide_id,0,p_request_id,p_payload);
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

revoke all on function kinnso_internal.agent_guide_proposal_links(jsonb),
  kinnso_internal.agent_guide_proposal_payload(jsonb,jsonb),
  kinnso_internal.agent_guide_proposal_receipt(uuid,uuid,uuid,jsonb,jsonb)
  from public,anon,authenticated,service_role;
revoke all on function public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb),
  public.get_kinnso_agent_guide_import(uuid),
  public.resolve_kinnso_agent_guide_proposal_receipt(uuid,uuid,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb),
  public.get_kinnso_agent_guide_import(uuid),
  public.resolve_kinnso_agent_guide_proposal_receipt(uuid,uuid,jsonb,jsonb) to authenticated;
