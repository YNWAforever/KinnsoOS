create table kinnso_internal.guide_completion_sheets (
  guide_id uuid primary key references public.guides(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  items jsonb not null check (jsonb_typeof(items)='array' and jsonb_array_length(items)<=20),
  dismissed_import_stops jsonb not null check (jsonb_typeof(dismissed_import_stops)='array'),
  updated_at timestamptz not null default clock_timestamp()
);

alter table kinnso_internal.guide_completion_sheets enable row level security;
revoke all on kinnso_internal.guide_completion_sheets from public,anon,authenticated,service_role;

create function kinnso_internal.guide_completion_url(p_url jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  url text := p_url#>>'{}';
  parts text[];
  host_name text;
  port_number numeric;
begin
  if not kinnso_internal.agent_inbox_text(p_url,500) or strpos(url,chr(92))>0
    or url ~ U&'[[:space:]\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]'
    then raise exception 'invalid_completion'; end if;
  parts := regexp_match(url,'^https://(\[[0-9a-f:.]+\]|[^:/?#@]+)(?::([0-9]+))?([/?#].*)?$','i');
  if parts is null then raise exception 'invalid_completion'; end if;
  host_name := parts[1];
  port_number := parts[2]::numeric;
  if port_number>65535 then raise exception 'invalid_completion'; end if;
  if left(host_name,1)='[' then
    if strpos(host_name,':')=0 or not pg_input_is_valid(btrim(host_name,'[]'),'inet')
      then raise exception 'invalid_completion'; end if;
  else
    if strpos(host_name,'%')>0 then
      select convert_from(string_agg(
        case when char_length(token[1])=3 then decode(substr(token[1],2),'hex')
          else convert_to(token[1],'UTF8') end,''::bytea order by ordinal),'UTF8')
        into host_name from regexp_matches(host_name,'(%[0-9a-fA-F]{2}|.)','g') with ordinality as labels(token,ordinal);
    end if;
    host_name := translate(host_name,U&'\3002\FF0E\FF61','...');
    if host_name !~ '^[[:alnum:]_-]+(?:\.[[:alnum:]_-]+)*\.?$'
      or (host_name ~* '(^|\.)([0-9]+|0x[0-9a-f]*)\.?$' and not pg_input_is_valid(rtrim(host_name,'.'),'inet'))
      then raise exception 'invalid_completion'; end if;
  end if;
  return to_jsonb('https://'||lower(host_name)||
    case when port_number is null or port_number=443 then '' else ':'||port_number::text end||coalesce(parts[3],''));
exception when character_not_in_repertoire or untranslatable_character then
  raise exception 'invalid_completion';
end $$;

create function kinnso_internal.guide_completion_contents(p_items jsonb,p_dismissed_import_stops jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  trim_chars constant text := U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  item jsonb;
  field_name text;
  field_limit integer;
  field_value jsonb;
  item_ids uuid[] := '{}';
  item_id uuid;
  stop_ids jsonb;
  import_index jsonb;
  dismissed jsonb;
  normalized_items jsonb := '[]';
begin
  if jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_typeof(p_dismissed_import_stops) is distinct from 'array'
    or octet_length(p_items::text)+octet_length(p_dismissed_import_stops::text)>1048576
    then raise exception 'invalid_completion'; end if;
  if jsonb_array_length(p_items)>20 or exists(
    select from jsonb_array_elements(p_dismissed_import_stops)
    where jsonb_typeof(value)<>'number' or value::text !~ '^[0-9](\.0+)?$'
  ) then raise exception 'invalid_completion'; end if;
  select coalesce(jsonb_agg(distinct value::integer order by value::integer),'[]'::jsonb)
    into dismissed from jsonb_array_elements(p_dismissed_import_stops);

  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item)<>'object' then raise exception 'invalid_completion'; end if;
    if item - array['id','basis','title','note','rightsNote','url','stopIds','importedStopIndex'] <> '{}'::jsonb
      or jsonb_typeof(item->'id') is distinct from 'string' or item->>'id' !~* uuid_pattern
      or jsonb_typeof(item->'basis') is distinct from 'string' or item->>'basis' not in ('own','licensed','reference')
      or (item ? 'rightsNote') <> (item->>'basis'='licensed')
      or jsonb_typeof(item->'stopIds') is distinct from 'array'
      then raise exception 'invalid_completion'; end if;
    if item ? 'url' then
      item := jsonb_set(item,'{url}',kinnso_internal.guide_completion_url(item->'url'));
    end if;
    item_id := (item->>'id')::uuid;
    if item_id=any(item_ids) then raise exception 'invalid_completion'; end if;
    item_ids := array_append(item_ids,item_id);

    foreach field_name in array array['title','note','rightsNote'] loop
      if field_name='rightsNote' and item->>'basis'<>'licensed' then continue; end if;
      field_limit := case field_name when 'title' then 200 when 'note' then 4000 else 1000 end;
      field_value := to_jsonb(btrim(item->>field_name,trim_chars));
      if jsonb_typeof(item->field_name) is distinct from 'string'
        or not kinnso_internal.agent_inbox_text(field_value,field_limit)
        then raise exception 'invalid_completion'; end if;
      item := jsonb_set(item,array[field_name],field_value);
    end loop;

    if exists(select from jsonb_array_elements(item->'stopIds')
      where jsonb_typeof(value)<>'string' or (value#>>'{}') !~* uuid_pattern)
      then raise exception 'invalid_completion'; end if;
    select coalesce(jsonb_agg(distinct value::uuid order by value::uuid),'[]'::jsonb)
      into stop_ids from jsonb_array_elements_text(item->'stopIds');
    if jsonb_array_length(stop_ids)>200 then raise exception 'invalid_completion'; end if;
    if item ? 'importedStopIndex' then
      import_index := item->'importedStopIndex';
      if jsonb_typeof(import_index)<>'number' or import_index::text !~ '^[0-9](\.0+)?$'
        or dismissed @> import_index then raise exception 'invalid_completion'; end if;
      item := jsonb_set(item,'{importedStopIndex}',to_jsonb(import_index::integer));
    end if;
    normalized_items := normalized_items || jsonb_build_array(item || jsonb_build_object('id',item_id,'stopIds',stop_ids));
  end loop;
  return jsonb_build_object('items',normalized_items,'dismissedImportStops',dismissed);
end $$;

create function public.get_kinnso_guide_completion(p_guide_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
  sheet jsonb;
begin
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  if p_guide_id is null then raise exception 'invalid_completion'; end if;
  select jsonb_build_object('guideId',guide.id,'revision',coalesce(stored.revision,0),
    'items',coalesce(stored.items,'[]'::jsonb),'dismissedImportStops',coalesce(stored.dismissed_import_stops,'[]'::jsonb))
    into sheet from public.guides guide
    join kinnso_internal.guide_drafts draft on draft.guide_id=guide.id
    left join kinnso_internal.guide_completion_sheets stored on stored.guide_id=guide.id and stored.owner_id=actor
    where guide.id=p_guide_id and guide.creator_id=actor;
  if not found then raise exception 'guide_not_found'; end if;
  return sheet;
end $$;

create function public.save_kinnso_guide_completion(
  p_guide_id uuid,p_expected_revision integer,p_request_id uuid,p_items jsonb,p_dismissed_import_stops jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
  previous kinnso_internal.guide_completion_sheets;
  prior kinnso_internal.creator_requests;
  contents jsonb;
  receipt jsonb;
  operation_digest text;
  import_stops jsonb;
  draft_content jsonb;
  saved_stop_ids jsonb;
begin
  if p_guide_id is null or p_request_id is null or p_expected_revision is null or p_expected_revision<0
    then raise exception 'invalid_completion'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
  perform 1 from public.guides where id=p_guide_id and creator_id=actor for update;
  if not kinnso_internal.agent_inbox_eligible(actor,'guide') then raise exception 'creator_required'; end if;
  if not found then raise exception 'guide_not_found'; end if;
  -- Require a saved draft even for receipt replay. A legacy draft may have
  -- no stop identities, which still permits whole-guide evidence.
  select payload->'content' into draft_content from kinnso_internal.guide_drafts
    where guide_id=p_guide_id for share;
  if not found then raise exception 'guide_not_found'; end if;
  select * into previous from kinnso_internal.guide_completion_sheets where guide_id=p_guide_id;
  if found and previous.owner_id is distinct from actor then raise exception 'guide_not_found'; end if;

  contents := kinnso_internal.guide_completion_contents(p_items,p_dismissed_import_stops);
  receipt := jsonb_build_object('action','saveGuideCompletion','guideId',p_guide_id,'revision',p_expected_revision::bigint+1);
  operation_digest := kinnso_internal.request_digest(jsonb_build_object(
    'operation','saveGuideCompletion','guideId',p_guide_id,'expectedRevision',p_expected_revision,'sheet',contents)::text);
  select * into prior from kinnso_internal.creator_requests where actor_id=actor and request_id=p_request_id;
  if found then
    if prior.digest is distinct from operation_digest or prior.result is distinct from receipt
      or coalesce(previous.revision,0)<=p_expected_revision then raise exception 'idempotency_conflict'; end if;
    return (prior.result - 'action') || contents;
  end if;
  if coalesce(previous.revision,0)<>p_expected_revision then raise exception 'revision_conflict'; end if;

  select proposal->'stops' into import_stops from kinnso_internal.agent_guide_imports
    where guide_id=p_guide_id and owner_id=actor;
  if exists(
    select from (
      select value::integer as stop_index from jsonb_array_elements(contents->'dismissedImportStops')
      union
      select (value->'importedStopIndex')::integer from jsonb_array_elements(contents->'items')
        where value ? 'importedStopIndex'
    ) referenced
    where jsonb_typeof(import_stops) is distinct from 'array'
      or kinnso_internal.agent_inbox_source(import_stops->stop_index->'sourceUrl') is not true
  ) then raise exception 'invalid_completion'; end if;

  select coalesce(jsonb_agg(saved.stop->'walkStopId'),'[]'::jsonb) into saved_stop_ids
    from kinnso_internal.walk_stops(draft_content) saved
    where saved.stop ? 'walkStopId';
  if exists(
    select from jsonb_array_elements(contents->'items') proposed
    left join jsonb_array_elements(previous.items) existing on existing.value->>'id'=proposed.value->>'id'
    where not ((saved_stop_ids || coalesce(existing.value->'stopIds','[]'::jsonb)) @> (proposed.value->'stopIds'))
      or (existing.value is not null and existing.value->'importedStopIndex' is distinct from proposed.value->'importedStopIndex')
  ) then raise exception 'invalid_completion'; end if;

  insert into kinnso_internal.guide_completion_sheets(guide_id,owner_id,revision,items,dismissed_import_stops)
    values(p_guide_id,actor,p_expected_revision+1,contents->'items',contents->'dismissedImportStops')
    on conflict(guide_id) do update set revision=excluded.revision,items=excluded.items,
      dismissed_import_stops=excluded.dismissed_import_stops,updated_at=clock_timestamp();
  insert into kinnso_internal.creator_requests(actor_id,request_id,digest,result)
    values(actor,p_request_id,operation_digest,receipt);
  return (receipt - 'action') || contents;
end $$;

revoke all on function kinnso_internal.guide_completion_url(jsonb),
  kinnso_internal.guide_completion_contents(jsonb,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.get_kinnso_guide_completion(uuid),
  public.save_kinnso_guide_completion(uuid,integer,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_kinnso_guide_completion(uuid),
  public.save_kinnso_guide_completion(uuid,integer,uuid,jsonb,jsonb) to authenticated;
