-- Import receipts carry a transient commitment to the exact contextual import
-- without adding journey storage. Later observations can withdraw attribution.
create function kinnso_internal.journey_import_proof(
  p_trip_id uuid,p_import_digest text,p_city_id text,p_destination text
) returns text language sql immutable strict set search_path='' as $$
  select kinnso_internal.request_digest(
    'kinnso-journey-import-v1:'||p_trip_id::text||':'||p_import_digest||':'||p_city_id||':'||p_destination
  );
$$;
revoke all on function kinnso_internal.journey_import_proof(uuid,text,text,text)
  from public,anon,authenticated,service_role;

create or replace function public.import_local_trip(p_request_id uuid,p_source_id text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=kinnso_internal.actor(); previous kinnso_internal.imports;
 digest text; id uuid; d jsonb; s jsonb; photo jsonb; day_id uuid; offsets integer[]:='{}'; off integer; pos integer; count integer:=0; result jsonb;
 prior_request kinnso_internal.trip_requests;
 selection jsonb:=p_payload->'destinationSelection';
 legacy_payload jsonb;
 full_request_digest text; legacy_request_digest text; legacy_digest text;
 import_digest text; original_destination text;
 v_place_visible boolean:=true;
 v_reviewed_city_qid text;
 v_destination_id uuid;
begin
 if p_request_id is null or p_source_id is null or p_source_id!~'^[A-Za-z0-9:_-]{1,160}$'
 or p_payload is null or octet_length(p_payload::text)>262144 then raise exception 'invalid_import'; end if;
 perform kinnso_internal.keys(p_payload,array['title','timezone','startDate','days','pendingPhotos','destinationSelection']);
 if jsonb_typeof(p_payload->'title') is distinct from 'string' or jsonb_typeof(p_payload->'timezone') is distinct from 'string'
 or jsonb_typeof(p_payload->'days') is distinct from 'array' or jsonb_array_length(p_payload->'days') not between 1 and 30
 or jsonb_typeof(p_payload->'pendingPhotos') is distinct from 'array' or jsonb_array_length(p_payload->'pendingPhotos')>20
 then raise exception 'invalid_import'; end if;
 legacy_payload:=p_payload-'destinationSelection';
 digest:=kinnso_internal.request_digest(p_payload::text);
 legacy_digest:=kinnso_internal.request_digest(legacy_payload::text);
 full_request_digest:=kinnso_internal.request_digest(jsonb_build_object('import',p_source_id,'payload',p_payload)::text);
 legacy_request_digest:=kinnso_internal.request_digest(jsonb_build_object('import',p_source_id,'payload',legacy_payload)::text);
 perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended(actor::text||p_source_id,0));
 select * into prior_request from kinnso_internal.trip_requests where actor_id=actor and request_id=p_request_id;
 if found then
  -- A draft imported before destination support still replays the original receipt.
  if prior_request.digest<>full_request_digest and prior_request.digest<>legacy_request_digest
   then raise exception 'idempotency_conflict'; end if;
  if not exists(select 1 from public.trips where public.trips.id=prior_request.trip_id and owner_user_id=actor) then raise exception 'trip_not_found'; end if;
  if selection is not null and prior_request.digest=full_request_digest then
   select i.digest,coalesce(tr.result->>'destinationId','none') into import_digest,original_destination
    from kinnso_internal.imports i
    join kinnso_internal.trip_requests tr on tr.actor_id=i.actor_id and tr.trip_id=i.trip_id
    where i.actor_id=actor and i.trip_id=prior_request.trip_id
    order by i.created_at,tr.created_at limit 1;
   if import_digest is not null then
    return prior_request.result||jsonb_build_object('journeyProof',
      kinnso_internal.journey_import_proof(prior_request.trip_id,import_digest,selection->>'cityId',original_destination));
   end if;
  end if;
  return prior_request.result;
 end if;
 select * into previous from kinnso_internal.imports where actor_id=actor and source_id=p_source_id;
 if found then
  if previous.digest<>digest and previous.digest<>legacy_digest
   then raise exception 'idempotency_conflict'; end if;
  perform 1 from public.trips where public.trips.id=previous.trip_id and owner_user_id=actor for update;
  if not found then raise exception 'trip_not_found'; end if;
  result:=kinnso_internal.snapshot(previous.trip_id)||jsonb_build_object('pendingPhotos',previous.pending_photos);
  if selection is not null and previous.digest=digest then
   select coalesce(tr.result->>'destinationId','none') into original_destination
    from kinnso_internal.trip_requests tr
    where tr.actor_id=actor and tr.trip_id=previous.trip_id
    order by tr.created_at limit 1;
   if found then
    return result||jsonb_build_object('journeyProof',
      kinnso_internal.journey_import_proof(previous.trip_id,previous.digest,selection->>'cityId',original_destination));
   end if;
  end if;
  return result;
 end if;
 for photo in select value from jsonb_array_elements(p_payload->'pendingPhotos') loop
  perform kinnso_internal.keys(photo,array['name','mime','size']);
  if jsonb_typeof(photo->'name') is distinct from 'string' or length(photo->>'name') not between 1 and 255
  then raise exception 'invalid_import'; end if;
  -- Unknown legacy metadata is explicitly pending, never fabricated as uploaded.
  if photo->'mime' = 'null'::jsonb and photo->'size' = 'null'::jsonb then
    null;
  elsif jsonb_typeof(photo->'mime') is distinct from 'string'
     or photo->>'mime' not in ('image/jpeg','image/png','image/webp')
     or jsonb_typeof(photo->'size') is distinct from 'number'
     or (photo->>'size')!~'^[0-9]+$' then raise exception 'invalid_import';
  elsif (photo->>'size')::bigint not between 1 and 10485760 then raise exception 'invalid_import';
  end if;
 end loop;
 -- Resolve the approved Wikidata mapping inside the initial write. Replays
 -- above use their original receipt even if the public catalogue has changed.
 if selection is not null then
  perform kinnso_internal.keys(selection,array['cityId','place']);
  if jsonb_typeof(selection->'cityId') is distinct from 'string'
     or (selection->>'cityId')!~'^Q[1-9][0-9]{0,10}$' then raise exception 'invalid_import'; end if;
  if selection ? 'place' then
   perform kinnso_internal.keys(selection->'place',array['id','qid']);
   if jsonb_typeof(selection->'place'->'id') is distinct from 'string'
      or (selection->'place'->>'id')!~*'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or jsonb_typeof(selection->'place'->'qid') is distinct from 'string'
      or (selection->'place'->>'qid')!~'^Q[1-9][0-9]{0,10}$' then raise exception 'invalid_import'; end if;
   v_place_visible:=false;
   select membership.city_qid,p.status='active' into v_reviewed_city_qid,v_place_visible
    from public.kinnso_world_place_cities membership
    join public.places p on p.id=membership.place_id
    where membership.place_id=(selection->'place'->>'id')::uuid
      and membership.place_qid=selection->'place'->>'qid'
      and p.provider='manual' and p.provider_place_id='wikidata:'||membership.place_qid
    for share of membership,p;
   if v_reviewed_city_qid is not null and v_reviewed_city_qid<>selection->>'cityId'
    then raise exception 'invalid_import'; end if;
   v_place_visible:=coalesce(v_place_visible,false);
  end if;
  if v_place_visible then
   -- The import runs as definer, so apply the same visibility conditions
   -- as the public approval policy and lock the approved pair through creation.
   select approval.destination_id into v_destination_id
    from public.kinnso_trip_destination_approvals approval
    join public.places p on p.id=approval.place_id
    where approval.city_qid=selection->>'cityId'
      and p.provider='manual' and p.provider_place_id='wikidata:'||approval.city_qid
      and p.status='active' and p.destination_id=approval.destination_id
    for share of approval,p;
  end if;
 end if;
 id:=public.create_trip(p_payload->>'title',p_payload->>'timezone',(p_payload->>'startDate')::date,v_destination_id);
 for d in select value from jsonb_array_elements(p_payload->'days') loop
  perform kinnso_internal.keys(d,array['offset','title','stops']);
  if jsonb_typeof(d->'offset') is distinct from 'number' or (d->>'offset')!~'^[0-9]+$'
  or jsonb_typeof(d->'title') is distinct from 'string' or length(d->>'title')>200
  or jsonb_typeof(d->'stops') is distinct from 'array' or jsonb_array_length(d->'stops')>50 then raise exception 'invalid_import'; end if;
  off:=(d->>'offset')::integer; if off>364 or off=any(offsets) then raise exception 'invalid_import'; end if;
  offsets:=array_append(offsets,off);day_id:=gen_random_uuid();pos:=0;
  insert into public.trip_days(id,trip_id,day_offset,title) values(day_id,id,off,nullif(d->>'title',''));
  for s in select value from jsonb_array_elements(d->'stops') loop
   perform kinnso_internal.keys(s,array['title','travellerNote','startMinuteOfDay','durationMinutes']);
   perform kinnso_internal.stop_input(s);
   insert into public.trip_stops(trip_id,trip_day_id,position,title,traveller_note,start_minute_of_day,duration_minutes)
   values(id,day_id,pos,s->>'title',s->>'travellerNote',(s->>'startMinuteOfDay')::integer,(s->>'durationMinutes')::integer);
   count:=count+1;pos:=pos+1;if count>200 then raise exception 'invalid_import'; end if;
  end loop;
 end loop;
 -- create + all initial days/stops are one atomic initial revision, not later unlogged writes.
 insert into kinnso_internal.imports(actor_id,source_id,digest,trip_id,pending_photos) values(actor,p_source_id,digest,id,p_payload->'pendingPhotos');
 result:=kinnso_internal.snapshot(id)||jsonb_build_object('pendingPhotos',p_payload->'pendingPhotos');
 insert into kinnso_internal.trip_requests values(actor,p_request_id,id,full_request_digest,result,now());
 perform kinnso_internal.record_traveller_event(actor,'trip_imported',id,id::text);
 if selection is not null then
  return result||jsonb_build_object('journeyProof',
    kinnso_internal.journey_import_proof(id,digest,selection->>'cityId',coalesce(v_destination_id::text,'none')));
 end if;
 return result;
end $$;

drop function public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid,text,text);
create function public.record_kinnso_journey_flow(
  p_flow_id uuid,p_stage text,p_source text,p_surface text,p_locale text,p_content text,
  p_subject_id uuid default null,p_guide_id uuid default null,p_city_id text default null,p_outcome text default 'ok',
  p_import_proof text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  flow_key text:=kinnso_internal.request_digest(p_flow_id::text);
  subject_key text:=kinnso_internal.request_digest(coalesce(p_subject_id::text,''));
  initial kinnso_internal.journey_flow_events%rowtype;
  selected_source text;
  city_key text:=coalesce(p_city_id,case when p_surface='city' then p_content end);
  destination uuid;
  trip_destination uuid;
  import_digest text;
  import_destination text;
  receipt_time timestamptz;
  planned_at timestamptz;
  allowed_provider boolean:=p_source is null or p_source in ('google','bing','yahoo','baidu','duckduckgo',
    'yandex','naver','chatgpt','perplexity','claude','gemini','copilot','grok','deepseek','meta','openai',
    'anthropic','other_ai','unknown');
  uuid_pattern constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
  if p_flow_id is null or p_flow_id::text !~ uuid_pattern or p_stage is null
    or not allowed_provider
    or p_subject_id::text !~ uuid_pattern or p_subject_id=p_flow_id
    or (p_subject_id is null)<>(p_stage in ('plan_started','planner_opened'))
    or (p_guide_id is not null)<>(p_stage in ('matched_guide_opened','matched_guide_bookmarked','booking_interest'))
    or p_guide_id=p_flow_id or p_guide_id::text !~ uuid_pattern
    or (p_guide_id is not null and (p_stage='booking_interest')=(p_subject_id=p_guide_id))
    or city_key is null or (p_surface='city' and city_key is distinct from p_content)
    or p_content ~ '[0-9a-f]{64}'
    or p_outcome is null or (case when p_stage='shelf_observed' then p_outcome not in ('empty','ready') else p_outcome<>'ok' end)
    or (p_import_proof is not null and (p_stage<>'account_trip_saved' or p_import_proof !~ '^[0-9a-f]{64}$'))
  then raise exception 'invalid_journey_subject' using errcode='22023'; end if;

  perform pg_advisory_xact_lock_shared(59721,714);
  perform pg_advisory_xact_lock(hashtextextended(flow_key,0));
  select * into initial from kinnso_internal.journey_flow_events where flow_digest=flow_key and stage='plan_started';
  if found then
    if initial.recorded_at<=statement_timestamp()-interval '168 hours'
      or (p_stage='plan_started' and p_source is distinct from initial.source)
      or (p_stage<>'plan_started' and p_source is not null and p_source not in (initial.source,'unknown'))
      or initial.surface is distinct from p_surface or initial.locale is distinct from p_locale
      or initial.content is distinct from p_content or initial.city_id is distinct from city_key
    then raise exception 'invalid_journey_context' using errcode='22023'; end if;
  elsif p_stage<>'plan_started' or p_source is null
    or exists(select from kinnso_internal.journey_flow_events where flow_digest=flow_key)
  then raise exception 'invalid_journey_start' using errcode='22023';
  end if;
  selected_source:=case when p_stage='plan_started' then p_source else coalesce(p_source,initial.source) end;

  if exists(select from kinnso_internal.journey_flow_events
    where flow_digest=flow_key and stage=p_stage and subject_digest=subject_key
      and guide_id is not distinct from p_guide_id)
  then return jsonb_build_object('accepted',true,'replayed',true); end if;

  if p_stage in ('device_trip_saved','account_trip_saved') or p_guide_id is not null or p_stage='shelf_observed' then
    select a.destination_id into destination from public.kinnso_trip_destination_approvals a
      join public.places p on p.id=a.place_id and p.destination_id=a.destination_id
      join public.destinations d on d.id=a.destination_id and d.status='published'
      where a.city_qid=city_key and p.provider='manual' and p.provider_place_id='wikidata:'||city_key and p.status='active';
  end if;
  if p_stage='account_trip_saved' then
    if p_import_proof is not null then
      select i.digest,coalesce(tr.result->>'destinationId','none'),tr.created_at
        into import_digest,import_destination,receipt_time
        from kinnso_internal.imports i
        join kinnso_internal.trip_requests tr on tr.actor_id=i.actor_id and tr.trip_id=i.trip_id
        where i.trip_id=p_subject_id
        order by i.created_at,tr.created_at limit 1;
      select t.destination_id into trip_destination from public.trips t where t.id=p_subject_id;
      select e.recorded_at into planned_at from kinnso_internal.journey_flow_events e
        where e.flow_digest=flow_key and e.stage='planner_opened';
      if import_digest is null or import_destination is null or receipt_time is null or planned_at is null
        or p_import_proof<>kinnso_internal.journey_import_proof(p_subject_id,import_digest,city_key,import_destination)
        or coalesce(trip_destination::text,'none')<>import_destination
        or (import_destination<>'none' and coalesce(destination::text,'none')<>import_destination)
        or initial.recorded_at>receipt_time or planned_at>receipt_time
        or receipt_time>statement_timestamp()
        or receipt_time>=initial.recorded_at+interval '168 hours'
      then raise exception 'invalid_journey_destination' using errcode='22023'; end if;
      perform pg_advisory_xact_lock(hashtextextended('import_account_subject:'||subject_key,0));
      if exists(select from kinnso_internal.journey_flow_events e
        where e.stage='account_trip_saved' and e.subject_digest=subject_key and e.flow_digest<>flow_key)
      then raise exception 'invalid_journey_destination' using errcode='22023'; end if;
      destination:=trip_destination;
    elsif destination is null then
      raise exception 'invalid_journey_destination' using errcode='22023';
    end if;
  end if;
  if p_stage in ('device_trip_saved','account_trip_saved') and not exists(
    select from kinnso_internal.journey_flow_events where flow_digest=flow_key and stage='planner_opened')
  then raise exception 'invalid_journey_save' using errcode='22023'; end if;
  if p_stage='account_trip_saved' and not exists(
    select from public.trips t where t.id=p_subject_id and t.destination_id is not distinct from destination)
  then raise exception 'invalid_journey_destination' using errcode='22023'; end if;
  if p_stage='trip_returned' and (not exists(
    select from kinnso_internal.journey_flow_events where flow_digest=flow_key
      and stage='account_trip_saved' and subject_digest=subject_key)
    or not exists(select from public.trips t where t.id=p_subject_id
      and t.created_at<=statement_timestamp()-interval '24 hours'))
  then raise exception 'invalid_journey_return' using errcode='22023'; end if;

  if (p_stage='shelf_observed' or p_guide_id is not null) and (
    destination is null
    or exists(select from kinnso_internal.journey_flow_events a
      where a.flow_digest=flow_key and a.stage='account_trip_saved' and a.destination_id is distinct from destination)
    or not exists(
      select from kinnso_internal.journey_flow_events e
      where e.flow_digest=flow_key and e.destination_id=destination
        and (p_stage<>'shelf_observed' or e.subject_digest=subject_key)
        and (e.stage='account_trip_saved'
          or (e.stage='device_trip_saved'
            and not exists(select from kinnso_internal.journey_flow_events a
              where a.flow_digest=flow_key and a.stage='account_trip_saved')))))
  then raise exception 'invalid_journey_shelf' using errcode='22023'; end if;
  if p_guide_id is not null then
    if not exists(select from public.guides g where g.id=p_guide_id
      and public.trip_match_visible(g) and public.destination_id(g)=destination)
      or (p_stage<>'matched_guide_opened' and not exists(
        select from kinnso_internal.journey_flow_events where flow_digest=flow_key
          and stage='matched_guide_opened' and guide_id=p_guide_id))
      or (p_stage='booking_interest' and not exists(
        select from public.booking_requests b where b.id=p_subject_id and b.guide_id=p_guide_id))
    then raise exception 'invalid_journey_guide' using errcode='22023'; end if;
  end if;

  insert into kinnso_internal.journey_flow_events
    (flow_digest,stage,subject_digest,guide_id,source,surface,locale,content,city_id,destination_id,outcome)
  values (flow_key,p_stage,subject_key,p_guide_id,selected_source,p_surface,p_locale,p_content,
    city_key,case when p_stage in ('device_trip_saved','account_trip_saved') then destination end,p_outcome)
  on conflict do nothing;
  return jsonb_build_object('accepted',true,'replayed',not found);
exception when check_violation or not_null_violation then
  raise exception 'invalid_journey_dimensions' using errcode='22023';
end $$;
revoke all on function public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid,text,text,text)
  from public,anon,authenticated;
grant execute on function public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid,text,text,text)
  to service_role;

-- Cohort sources use the event's permitted provider. A later observation can
-- withdraw attribution to unknown, and one flow appears in one source bucket
-- per stage even when several same-stage observations survived in raw rows.
create or replace function kinnso_internal.journey_counts(p_cohort boolean,p_from timestamptz,p_until timestamptz)
returns setof kinnso_internal.journey_daily_counts language sql stable set search_path='' as $$
  with observed as (
    select ((s.recorded_at-interval '1 microsecond') at time zone 'UTC')::date as bucket,
      e.flow_digest,e.stage,e.subject_digest,e.guide_id,e.outcome,e.recorded_at,
      case when s.source='unknown' then 'unknown'
        when e.stage='plan_started' then s.source
        when e.source=s.source then s.source
        else 'unknown' end as effective_source,
      e.surface,e.locale,e.content,e.city_id
    from kinnso_internal.journey_flow_events s
    join kinnso_internal.journey_flow_events e on e.flow_digest=s.flow_digest
      and e.recorded_at>=s.recorded_at and e.recorded_at<s.recorded_at+interval '168 hours'
    where p_cohort and s.stage='plan_started' and s.recorded_at>p_from and s.recorded_at<=p_until
    union all
    select (e.recorded_at at time zone 'UTC')::date,e.flow_digest,e.stage,e.subject_digest,e.guide_id,e.outcome,
      e.recorded_at,e.source,e.surface,e.locale,e.content,e.city_id
    from kinnso_internal.journey_flow_events e
    where not p_cohort and e.recorded_at>=p_from and e.recorded_at<=p_until
  ), ranked_sources as (
    select *,
      row_number() over(partition by flow_digest,stage
        order by (effective_source='unknown') desc,recorded_at,subject_digest,guide_id,outcome) as position
    from observed where p_cohort
  ), source_rows as (
    select bucket,flow_digest,stage,subject_digest,guide_id,outcome,recorded_at,effective_source,surface,locale,content,city_id
    from observed where not p_cohort
    union all
    select bucket,flow_digest,stage,subject_digest,guide_id,outcome,recorded_at,effective_source,surface,locale,content,city_id
    from ranked_sources where position=1
  ), dimensions as (
    select o.bucket,o.flow_digest,o.stage,o.outcome,d.dimension,d.label,d.locale,d.surface
    from observed o cross join lateral (values
      ('total','','',''),('surface',o.surface,'',''),('locale',o.locale,'',''),
      ('city',o.city_id,'',''),('content',o.content,o.locale,o.surface),
      ('guide',o.guide_id::text,'',''),('shelf',o.city_id,o.locale,'')
    ) d(dimension,label,locale,surface)
    where d.label is not null and (o.stage='shelf_observed')=(d.dimension='shelf')
      and not (d.dimension='content' and d.label ~ '[0-9a-f]{64}')
    union all
    select s.bucket,s.flow_digest,s.stage,s.outcome,'source',s.effective_source,'',''
    from source_rows s where s.stage<>'shelf_observed'
  )
  select p_cohort,bucket,stage,dimension,label,locale,surface,
    case when p_cohort and dimension<>'shelf' then count(distinct flow_digest) else count(*) end,
    case when dimension='shelf' then count(*) filter(where outcome='empty') else count(*) end
  from dimensions
  group by bucket,stage,dimension,label,locale,surface;
$$;
revoke all on function kinnso_internal.journey_counts(boolean,timestamptz,timestamptz)
  from public,anon,authenticated,service_role;
notify pgrst, 'reload schema';
