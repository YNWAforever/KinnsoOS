-- Approval and catalogue membership are issued by the reviewed data import
-- or an operator. Neither derives authority from an account ownership FK.
create table public.kinnso_world_place_cities (
  place_id uuid primary key references public.places(id) on delete cascade,
  place_qid text not null unique check (place_qid ~ '^Q[1-9][0-9]{0,10}$'),
  city_qid text not null check (city_qid ~ '^Q[1-9][0-9]{0,10}$')
);

alter table public.kinnso_world_place_cities enable row level security;
revoke all on public.kinnso_world_place_cities from public, anon, authenticated;
grant select, insert, update, delete on public.kinnso_world_place_cities to service_role;

create table public.kinnso_trip_destination_approvals (
  city_qid text primary key check (city_qid ~ '^Q[1-9][0-9]{0,10}$'),
  place_id uuid not null unique references public.places(id) on delete cascade,
  destination_id uuid not null references public.destinations(id) on delete cascade
);

alter table public.kinnso_trip_destination_approvals enable row level security;
revoke all on public.kinnso_trip_destination_approvals from public, anon, authenticated;
grant select (city_qid,destination_id) on public.kinnso_trip_destination_approvals to anon, authenticated;
grant select, insert, update, delete on public.kinnso_trip_destination_approvals to service_role;

create policy active_trip_destination_approvals on public.kinnso_trip_destination_approvals
  for select to anon, authenticated using (
    exists (
      select 1 from public.places p
      where p.id=kinnso_trip_destination_approvals.place_id
        and p.provider='manual' and p.provider_place_id='wikidata:'||kinnso_trip_destination_approvals.city_qid
        and p.status='active' and p.destination_id=kinnso_trip_destination_approvals.destination_id
    )
  );

create or replace function public.import_local_trip(p_request_id uuid,p_source_id text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=kinnso_internal.actor(); previous kinnso_internal.imports;
 digest text; id uuid; d jsonb; s jsonb; photo jsonb; day_id uuid; offsets integer[]:='{}'; off integer; pos integer; count integer:=0; result jsonb;
 prior_request kinnso_internal.trip_requests;
 selection jsonb:=p_payload->'destinationSelection';
 legacy_payload jsonb;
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
 perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended(actor::text||p_source_id,0));
 select * into prior_request from kinnso_internal.trip_requests where actor_id=actor and request_id=p_request_id;
 if found then
  -- A draft imported before destination support still replays the original receipt.
  if prior_request.digest<>kinnso_internal.request_digest(jsonb_build_object('import',p_source_id,'payload',p_payload)::text)
   and prior_request.digest<>kinnso_internal.request_digest(jsonb_build_object('import',p_source_id,'payload',legacy_payload)::text)
   then raise exception 'idempotency_conflict'; end if;
  if not exists(select 1 from public.trips where public.trips.id=prior_request.trip_id and owner_user_id=actor) then raise exception 'trip_not_found'; end if;
  return prior_request.result;
 end if;
 select * into previous from kinnso_internal.imports where actor_id=actor and source_id=p_source_id;
 if found then
  if previous.digest<>digest and previous.digest<>kinnso_internal.request_digest(legacy_payload::text)
   then raise exception 'idempotency_conflict'; end if;
  perform 1 from public.trips where public.trips.id=previous.trip_id and owner_user_id=actor for update;
  if not found then raise exception 'trip_not_found'; end if;
  return kinnso_internal.snapshot(previous.trip_id)||jsonb_build_object('pendingPhotos',previous.pending_photos);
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
   select membership.city_qid,p.status='active' into v_reviewed_city_qid,v_place_visible
    from public.kinnso_world_place_cities membership
    join public.places p on p.id=membership.place_id
    where membership.place_id=(selection->'place'->>'id')::uuid
      and membership.place_qid=selection->'place'->>'qid'
      and p.provider='manual' and p.provider_place_id='wikidata:'||membership.place_qid
    for share of membership,p;
   if v_reviewed_city_qid is not null and v_reviewed_city_qid<>selection->>'cityId'
    then raise exception 'invalid_import'; end if;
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
 insert into kinnso_internal.trip_requests values(actor,p_request_id,id,kinnso_internal.request_digest(jsonb_build_object('import',p_source_id,'payload',p_payload)::text),result,now());
 perform kinnso_internal.record_traveller_event(actor,'trip_imported',id,id::text);
  return result;
end $$;
