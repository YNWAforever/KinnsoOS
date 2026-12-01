-- Save the live district-day edition into an editable personal trip.
--
-- Two immutable walk approvals, joined by one reviewed connecting leg, become six
-- adopted stop occurrences in a single day: the first walk's three stops, then the
-- second walk's three stops. Each occurrence keeps its own trip_stops UUID, the
-- stable walk stop id and the approval it came from, so the connecting leg stays
-- tied to the two occurrences it joins even after the traveller reorders, deletes
-- or moves stops to another day.
--
-- Nothing here publishes, edits or withdraws a district edition, and nothing writes
-- to trip_stops outside the new trip this request creates.

-- Per-occurrence approval binding. source_guide_stop_id and source_guide_version
-- already exist; the publication id is what makes an occurrence exact when the same
-- walk stop is served under more than one approval.
alter table public.trip_stops add column source_publication_id uuid, add column source_walk_stop_id uuid;
create unique index trip_stops_source_occurrence
  on public.trip_stops(trip_id,source_publication_id,source_walk_stop_id)
  where source_publication_id is not null and source_walk_stop_id is not null;

-- Provenance for one adopted district day. Kept internal: travellers read it only
-- through the definer reader below, and it is deleted with the trip.
create table kinnso_internal.trip_district_days (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  edition_id uuid not null,
  market text not null,
  connection jsonb not null,
  first_guide_id uuid not null,
  second_guide_id uuid not null,
  first_publication_id uuid not null,
  second_publication_id uuid not null,
  -- Occurrence identities, not positions: trip_stops rows are renumbered on
  -- reorder and delete, UUIDs are not.
  -- Preserve original occurrence IDs for receipts after a traveller removes a stop.
  after_stop_id uuid not null,
  before_stop_id uuid not null,
  created_at timestamptz not null default now(),
  check (after_stop_id <> before_stop_id)
);
alter table kinnso_internal.trip_district_days enable row level security;
revoke all on kinnso_internal.trip_district_days from public,anon,authenticated,service_role;

-- Adoption is atomic and idempotent: one (actor, request_id) mints at most one
-- trip, and the recorded digest/result are replayed by
-- public.get_trip_creation_receipt after the source edition has changed.
create function public.create_district_day_trip(p_request_id uuid, p_edition_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := kinnso_internal.actor();
  v_prior kinnso_internal.trip_requests;
  v_digest text;
  v_edition kinnso_internal.district_days;
  v_current jsonb;
  v_first jsonb;
  v_second jsonb;
  v_market text;
  v_title text;
  v_timezone text;
  v_trip_id uuid;
  v_day_id uuid := gen_random_uuid();
  v_stop_ids uuid[];
  v_result jsonb;
begin
  if p_request_id is null or p_edition_id is null then raise exception 'invalid_command'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_actor::text || p_request_id::text,0));

  -- Replay first, before any source inspection. A receipt is durable even after the
  -- edition was withdrawn, suspended, republished or its sources were edited; a
  -- retry must return the trip it already created instead of a new error.
  -- The digest names its own creation kind so it can never collide with an ordinary
  -- create_trip_v2 request that shares a title, a time zone or a request id.
  v_digest := kinnso_internal.request_digest(jsonb_build_object(
    'type','createFromDistrictDay','editionId',p_edition_id)::text);
  select * into v_prior from kinnso_internal.trip_requests
    where actor_id = v_actor and request_id = p_request_id;
  if found then
    if v_prior.digest <> v_digest then raise exception 'idempotency_conflict'; end if;
    if not exists (select 1 from public.trips where id = v_prior.trip_id and owner_user_id = v_actor)
      then raise exception 'trip_not_found'; end if;
    return v_prior.result;
  end if;

  -- Lock the edition, then the same publication sources the publish path locks, so
  -- an edit, withdrawal or re-approval cannot land between the eligibility check and
  -- the copy.
  select * into v_edition from kinnso_internal.district_days where id = p_edition_id for share;
  if not found then raise exception 'source_unavailable'; end if;
  perform 1
    from kinnso_internal.walk_publications w
    join public.guides g on g.id = w.guide_id
    join public.guide_versions v on (v.guide_id,v.version) = (g.id,w.guide_version)
    join public.creators cr on cr.id = g.creator_id
    join public.destinations dest on dest.slug = w.destination_slug
   where w.id in (v_edition.first_id,v_edition.second_id)
   order by w.id
   for share of w,g,v,cr,dest;

  -- Eligibility is checked only after the locks are held: what is copied is what the
  -- public reader serves under those locks, or nothing.
  v_current := public.get_kinnso_district_day(v_edition.market);
  if v_edition.published_at is null or v_edition.suspended
     or v_current is null or v_current->>'id' is distinct from p_edition_id::text
     or v_current is distinct from v_edition.reviewed then
    raise exception 'source_unavailable';
  end if;

  v_first := v_edition.reviewed->'first';
  v_second := v_edition.reviewed->'second';
  if v_first is null or v_second is null
     or jsonb_array_length(coalesce(v_first->'stops','[]'::jsonb)) <> 3
     or jsonb_array_length(coalesce(v_second->'stops','[]'::jsonb)) <> 3 then
    raise exception 'source_unavailable';
  end if;

  -- Every occurrence must already carry the creator's own stop name. An invented
  -- title would attribute words the creator never wrote. trip_stops.title caps at
  -- 200 characters while a published stop name may be longer, so an over-long name
  -- fails closed instead of being silently truncated.
  if exists (
    select 1 from (
      select s from jsonb_array_elements(v_first->'stops') s
      union all
      select s from jsonb_array_elements(v_second->'stops') s
    ) q where nullif(btrim(q.s->>'name'),'') is null
       or char_length(btrim(q.s->>'name')) > 200
       or nullif(q.s->>'walkStopId','') is null
  ) then raise exception 'source_unavailable'; end if;

  v_market := v_edition.market;
  v_timezone := case v_market when 'west-kowloon' then 'Asia/Hong_Kong'
                              when 'xinyi' then 'Asia/Taipei' end;
  v_title := v_edition.reviewed->>'title';
  if v_timezone is null or v_title is null or btrim(v_title) = '' then raise exception 'source_unavailable'; end if;

  v_trip_id := public.create_trip(v_title,v_timezone,null,null);
  insert into public.trip_days(id,trip_id,day_offset,title) values(v_day_id,v_trip_id,0,v_title);

  select array_agg(gen_random_uuid()) into v_stop_ids from generate_series(1,6);
  insert into public.trip_stops(id,trip_id,trip_day_id,position,origin,title,copied_title,copied_note,
    source_guide_id,source_guide_version,source_guide_slug,source_creator_id,source_creator_handle,
    source_creator_name,source_guide_stop_id,source_walk_stop_id,source_publication_id,place_id,start_minute_of_day,duration_minutes,adopted_at)
  select v_stop_ids[((x.leg - 1) * 3 + x.ordinality)::integer], v_trip_id, v_day_id,
    (x.leg - 1) * 3 + (x.ordinality - 1),
    'adopted',
    btrim(x.stop->>'name'), btrim(x.stop->>'name'), coalesce(x.stop->>'detail',''),
    g.id,
    (case x.leg when 1 then v_first#>>'{credit,version}' else v_second#>>'{credit,version}' end)::integer,
    g.slug, g.creator_id, g.creator_handle, g.creator_name,
    (s->>'id')::uuid, (s->>'walkStopId')::uuid,
    (case x.leg when 1 then v_edition.reviewed->>'firstId' else v_edition.reviewed->>'secondId' end)::uuid,
    (s->>'placeId')::uuid, (s->>'startMinuteOfDay')::integer, (s->>'durationMinutes')::integer, now()
  from (
    select 1 as leg, s as stop, n as ordinality
      from jsonb_array_elements(v_first->'stops') with ordinality as t(s,n)
    union all
    select 2 as leg, s as stop, n as ordinality
      from jsonb_array_elements(v_second->'stops') with ordinality as t(s,n)
  ) x
  join public.guides g on g.id = (case x.leg when 1 then v_first#>>'{credit,guideId}'
                                                else v_second#>>'{credit,guideId}' end)::uuid
  join public.guide_versions gv on gv.guide_id=g.id and gv.version=(case x.leg when 1 then v_first#>>'{credit,version}' else v_second#>>'{credit,version}' end)::integer
  cross join lateral jsonb_array_elements(gv.content#>'{days,0,stops}') as original(s)
  where s->>'walkStopId'=x.stop->>'walkStopId'
  order by x.leg, x.ordinality;

  -- Six occurrences, in order, all adopted and all attributed. A partial copy is a
  -- corrupt trip, so fail the whole transaction rather than keep five stops.
  if (select count(*) from public.trip_stops where trip_day_id = v_day_id) <> 6
     or exists (select 1 from public.trip_stops where trip_day_id = v_day_id
                and (origin <> 'adopted' or source_guide_id is null or adopted_at is null
                     or source_guide_stop_id is null or source_publication_id is null))
     or (select array_agg(position order by position) from public.trip_stops where trip_day_id = v_day_id)
        is distinct from array[0,1,2,3,4,5] then
    raise exception 'source_unavailable';
  end if;

  insert into kinnso_internal.trip_district_days(trip_id,edition_id,market,connection,
    first_guide_id,second_guide_id,first_publication_id,second_publication_id,after_stop_id,before_stop_id)
  values(v_trip_id,p_edition_id,v_market,v_edition.reviewed->'connection',
    (v_first#>>'{credit,guideId}')::uuid,(v_second#>>'{credit,guideId}')::uuid,
    (v_edition.reviewed->>'firstId')::uuid,(v_edition.reviewed->>'secondId')::uuid,
    v_stop_ids[3],v_stop_ids[4]);

  v_result := kinnso_internal.snapshot(v_trip_id);
  insert into kinnso_internal.trip_requests(actor_id,request_id,trip_id,digest,result,created_at)
    values(v_actor,p_request_id,v_trip_id,v_digest,v_result,now());
  return v_result;
end $$;

-- Private reader for the editor. Returns null for an ordinary trip and for a
-- district trip the caller does not own; it never exposes another traveller's
-- saved day.
create function public.get_trip_district_day(p_trip_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := kinnso_internal.actor(); v_day kinnso_internal.trip_district_days;
begin
  if p_trip_id is null then raise exception 'invalid_command'; end if;
  if not exists (select 1 from public.trips where id = p_trip_id and owner_user_id = v_actor)
    then raise exception 'trip_not_found'; end if;
  select * into v_day from kinnso_internal.trip_district_days where trip_id = p_trip_id;
  if not found then return null; end if;
  return jsonb_build_object('editionId',v_day.edition_id,'market',v_day.market,
    'connection',v_day.connection,'firstGuideId',v_day.first_guide_id,
    'secondGuideId',v_day.second_guide_id,'firstPublicationId',v_day.first_publication_id,
    'secondPublicationId',v_day.second_publication_id,'afterStopId',v_day.after_stop_id,
    'beforeStopId',v_day.before_stop_id);
end $$;

-- Extend the creation receipt reader with the district kind. The existing canonical
-- create reconstruction and its fail-closed nulls are kept verbatim: erased trips
-- keep their ledger row and never resurrect an id, and adopt/apply receipts still
-- read as null here because they are not revision-1 creations.
create or replace function public.get_trip_creation_receipt(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := kinnso_internal.actor();
  v_prior kinnso_internal.trip_requests;
  v_trip_id uuid;
  v_payload jsonb;
  v_mask integer;
  v_edition uuid;
begin
  if p_request_id is null then raise exception 'invalid_command'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_actor::text || p_request_id::text,0));
  select * into v_prior from kinnso_internal.trip_requests
    where actor_id=v_actor and request_id=p_request_id;
  if not found or v_prior.result->'revision' is distinct from '1'::jsonb
    or v_prior.result->>'id' is distinct from v_prior.trip_id::text then
    return jsonb_build_object('tripId',null);
  end if;

  -- District-day creation is its own kind and cannot be reconstructed from the
  -- snapshot, so its edition is read from the adoption record. The trip must still
  -- exist and belong to the caller.
  select d.edition_id into v_edition from kinnso_internal.trip_district_days d
    where d.trip_id=v_prior.trip_id;
  if found then
    if v_prior.digest = kinnso_internal.request_digest(jsonb_build_object(
        'type','createFromDistrictDay','editionId',v_edition)::text) then
      select t.id into v_trip_id from public.trips t
        where t.id=v_prior.trip_id and t.owner_user_id=v_actor;
    end if;
    return jsonb_build_object('tripId',v_trip_id);
  end if;

  -- Revision 1 alone is ambiguous: imports and no-op commands also retain it.
  -- Reconstruct only the eight optional-key combinations of a create payload,
  -- and require the exact existing SHA-256 create digest (including its type).
  -- A noncanonical destination UUID spelling/type or a legacy MD5 receipt cannot
  -- be reconstructed from the snapshot: fail closed with null, never infer success.
  for v_mask in 0..7 loop
    v_payload := jsonb_build_object('title',v_prior.result->'title');
    if (v_mask & 1) <> 0 then
      v_payload := v_payload || jsonb_build_object('timezone',v_prior.result->'timezone');
    end if;
    if (v_mask & 2) <> 0 then
      v_payload := v_payload || jsonb_build_object('startDate',v_prior.result->'startDate');
    end if;
    if (v_mask & 4) <> 0 then
      v_payload := v_payload || jsonb_build_object('destinationId',v_prior.result->'destinationId');
    end if;
    if v_prior.digest = kinnso_internal.request_digest(jsonb_build_object('type','create','payload',v_payload)::text) then
      select t.id into v_trip_id from public.trips t
        where t.id=v_prior.trip_id and t.owner_user_id=v_actor;
      return jsonb_build_object('tripId',v_trip_id);
    end if;
  end loop;
  return jsonb_build_object('tripId',null);
end $$;

revoke all on function public.create_district_day_trip(uuid,uuid),public.get_trip_district_day(uuid)
  from public,anon,authenticated,service_role;
revoke all on function public.get_trip_creation_receipt(uuid) from public,anon,authenticated,service_role;
grant execute on function public.create_district_day_trip(uuid,uuid) to authenticated;
grant execute on function public.get_trip_district_day(uuid) to authenticated;
grant execute on function public.get_trip_creation_receipt(uuid) to authenticated;
notify pgrst,'reload schema';
