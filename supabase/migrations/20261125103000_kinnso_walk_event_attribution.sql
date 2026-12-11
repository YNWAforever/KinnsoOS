-- Walk funnel events record which approved revision the public page served, so a creator
-- is only credited for the revision travellers actually saw. Events from before this
-- attribution keep a null guide and are reported as route-only totals.

alter table kinnso_internal.pilot_events add column if not exists walk_version integer;

do $walk_attribution$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'kinnso_internal.pilot_events'::regclass and conname = 'pilot_events_walk_version_check'
  ) then
    alter table kinnso_internal.pilot_events add constraint pilot_events_walk_version_check
      check (walk_version is null or (walk_id is not null and walk_version between 1 and 2147483647));
  end if;
end $walk_attribution$;

create index if not exists pilot_events_walk_revision
  on kinnso_internal.pilot_events(walk_id, guide_id, recorded_at) where walk_id is not null;

create or replace function public.record_kinnso_pilot_event(p_actor_id uuid, p_event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
<<pilot>>
declare
  phase text := p_event->>'phase'; request_id uuid; session_id uuid; flow_id uuid; guide_id uuid; trip_id uuid; walk_id text;
  walk_version integer;
  actor_digest text; trip_digest text; scope_digest text; payload_digest text; prior text; base kinnso_internal.pilot_events;
begin
  perform kinnso_internal.keys(p_event, array['phase','requestId','sessionId','flowId','guideId','tripId','experienceId','revision','walkId']);
  if phase is null or phase not in ('guide_viewed','started','confirmed','adopted','edited','read','reopen_attempt','reopened','experience_referral','merchant_referral','walk_viewed','walk_saved','walk_stop_visited','walk_completed','walk_trip_copy') then raise exception 'invalid_pilot_event'; end if;
  if p_event->>'requestId' is null or p_event->>'sessionId' is null then raise exception 'invalid_pilot_event'; end if;
  request_id := (p_event->>'requestId')::uuid; session_id := (p_event->>'sessionId')::uuid;
  flow_id := (p_event->>'flowId')::uuid; guide_id := (p_event->>'guideId')::uuid; trip_id := (p_event->>'tripId')::uuid;
  walk_id := p_event->>'walkId';
  if p_event ? 'revision' and (jsonb_typeof(p_event->'revision') is distinct from 'number' or
    (p_event->>'revision')::numeric <> trunc((p_event->>'revision')::numeric) or (p_event->>'revision')::numeric not between 1 and 2147483647) then raise exception 'invalid_pilot_event'; end if;
  if phase in ('adopted','edited','read','reopened') and not (p_event ? 'revision') then raise exception 'invalid_pilot_event'; end if;
  if p_actor_id is not null then
    if not exists(select 1 from auth.users where id = p_actor_id and deleted_at is null and (banned_until is null or banned_until < now())) then return jsonb_build_object('accepted',false); end if;
    if exists(select 1 from public.kinnso_ops_members where user_id = p_actor_id and status = 'active') then return jsonb_build_object('accepted',false); end if;
    actor_digest := kinnso_internal.request_digest(p_actor_id::text);
  elsif phase not in ('guide_viewed','started','experience_referral','merchant_referral','walk_viewed','walk_saved','walk_stop_visited','walk_completed','walk_trip_copy') then
    return jsonb_build_object('accepted',false);
  end if;
  if phase in ('walk_viewed','walk_saved','walk_stop_visited','walk_completed','walk_trip_copy') then
    if walk_id is null or walk_id !~ '^[a-z0-9-]{1,80}$' or flow_id is null or trip_id is not null or guide_id is not null
      or p_event ? 'experienceId' or p_event ? 'revision' then raise exception 'invalid_pilot_event'; end if;
    -- The public page serves exactly the approved revision; stamp it on the event so the
    -- funnel can be credited without relying on wall-clock approval windows.
    select w.guide_id, w.guide_version into guide_id, walk_version
    from kinnso_internal.walk_publications w
    join public.destinations d on d.slug = w.destination_slug and d.status = 'published'
    where w.walk_id = pilot.walk_id and w.status = 'approved'
      and kinnso_internal.walk_guide_reviewable(w.guide_id, w.guide_version) is null;
    if not found then return jsonb_build_object('accepted',false); end if;
  elsif phase in ('guide_viewed','started','experience_referral','merchant_referral') then
    if walk_id is not null or flow_id is null or guide_id is null or trip_id is not null then raise exception 'invalid_pilot_event'; end if;
    if not exists(select 1 from public.guides g where g.id = guide_id and g.status = 'published' and exists(
      select 1 from public.guide_versions v where v.guide_id = g.id and v.withdrawn_at is null)) then return jsonb_build_object('accepted',false); end if;
    if phase in ('experience_referral','merchant_referral') and not exists(
      select 1 from public.experiences e join public.merchant_profiles m on m.id = e.merchant_profile_id
      join public.guides g on g.id = guide_id
      where e.id = (p_event->>'experienceId')::uuid and e.status = 'published' and m.status = 'active' and e.city = g.city
    ) then return jsonb_build_object('accepted',false); end if;
  else
    if walk_id is not null or p_actor_id is null or trip_id is null or not exists(
      select 1 from public.trips t where t.id = trip_id and t.owner_user_id = p_actor_id
    ) then return jsonb_build_object('accepted',false); end if;
    trip_digest := kinnso_internal.request_digest(trip_id::text);
    if phase in ('confirmed','adopted') then
      if flow_id is null or guide_id is null then raise exception 'invalid_pilot_event'; end if;
      if not exists(select 1 from public.guides g where g.id = guide_id) then return jsonb_build_object('accepted',false); end if;
      if phase = 'adopted' and not exists(
        select 1 from kinnso_internal.trip_requests r
        where r.actor_id = p_actor_id and r.request_id = pilot.request_id and r.trip_id = pilot.trip_id
          and (r.result->>'revision')::integer = (p_event->>'revision')::integer
      ) then return jsonb_build_object('accepted',false); end if;
    else
      select e.* into base from kinnso_internal.pilot_events e where e.phase = 'adopted' and
        e.actor_digest = pilot.actor_digest and e.trip_digest = pilot.trip_digest
        order by e.recorded_at desc, e.flow_id limit 1;
      if not found then return jsonb_build_object('accepted',false); end if;
      flow_id := base.flow_id; guide_id := base.guide_id;
      if phase in ('reopen_attempt','reopened') and base.session_id = session_id then return jsonb_build_object('accepted',false); end if;
      if p_event ? 'revision' and not exists(select 1 from public.trip_revisions r where r.trip_id = pilot.trip_id and r.revision_no = (p_event->>'revision')::integer) then return jsonb_build_object('accepted',false); end if;
    end if;
  end if;
  scope_digest := coalesce(actor_digest, kinnso_internal.request_digest(session_id::text));
  payload_digest := kinnso_internal.request_digest(p_event::text);
  perform pg_advisory_xact_lock(hashtextextended(scope_digest || phase || request_id::text, 0));
  select e.payload_digest into prior from kinnso_internal.pilot_events e
  where e.scope_digest = pilot.scope_digest and e.phase = pilot.phase and e.request_id = pilot.request_id;
  if found then
    if prior <> payload_digest then raise exception 'idempotency_conflict'; end if;
    return jsonb_build_object('accepted',true,'replayed',true);
  end if;
  if (select count(*) from kinnso_internal.pilot_events e where e.scope_digest = pilot.scope_digest and e.recorded_at > now() - interval '10 minutes') >= 600 then
    return jsonb_build_object('accepted',false);
  end if;
  insert into kinnso_internal.pilot_events(scope_digest,phase,request_id,flow_id,session_id,guide_id,actor_digest,trip_digest,experience_id,revision,walk_id,walk_version,payload_digest)
  values(scope_digest,phase,request_id,flow_id,session_id,guide_id,actor_digest,trip_digest,(p_event->>'experienceId')::uuid,(p_event->>'revision')::integer,walk_id,walk_version,payload_digest);
  return jsonb_build_object('accepted',true,'replayed',false);
end $$;
revoke all on function public.record_kinnso_pilot_event(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.record_kinnso_pilot_event(uuid,jsonb) to service_role;

create or replace function public.get_kinnso_creator_walks()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare creator uuid; v_day date := (now() at time zone 'UTC')::date; v_window constant integer := 7;
begin
  creator := auth.uid();
  if creator is null or not public.kinnso_session_valid() then raise exception 'unauthenticated'; end if;
  return (
    with walks as (
      select p.walk_id, p.destination_slug, p.locale, p.status, p.guide_id, p.guide_version,
        latest.version as current_version, g.status as guide_status, p.approved_at,
        p.status = 'approved' and (latest.version is distinct from p.guide_version or g.status <> 'published') as stale
      from kinnso_internal.walk_publications p
      join public.guides g on g.id = p.guide_id
      left join lateral (
        select max(v.version) as version from public.guide_versions v
        where v.guide_id = g.id and v.withdrawn_at is null
      ) latest on true
      where g.creator_id = creator
    ), window_events as (
      select e.walk_id, e.guide_id, e.phase, e.scope_digest
      from kinnso_internal.pilot_events e
      where e.walk_id in (select walk_id from walks)
        and (e.recorded_at at time zone 'UTC')::date between v_day - (v_window - 1) and v_day
    ), events as (
      -- Only events stamped with one of this creator's own approved revisions.
      select e.walk_id,
        count(*) filter (where e.phase = 'walk_viewed') as views,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_viewed') as sessions,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_saved') as saves,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_stop_visited') as first_stops,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_completed') as completed,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_trip_copy') as trip_copies
      from window_events e
      where e.guide_id in (select w.guide_id from walks w where w.walk_id = e.walk_id)
      group by e.walk_id
    ), route_only as (
      -- Events from before revision attribution cannot be assigned to one creator; report
      -- them as route totals so they are neither dropped nor credited to the wrong person.
      select e.walk_id,
        count(*) filter (where e.phase = 'walk_viewed') as views,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_viewed') as sessions,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_saved') as saves,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_stop_visited') as first_stops,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_completed') as completed,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_trip_copy') as trip_copies
      from window_events e
      where e.guide_id is null
      group by e.walk_id
    )
    select jsonb_build_object(
      'day', v_day,
      'windowDays', v_window,
      'walks', coalesce((select jsonb_agg(jsonb_build_object(
        'walkId', w.walk_id, 'destinationSlug', w.destination_slug, 'locale', w.locale, 'status', w.status,
        'guideId', w.guide_id, 'guideVersion', w.guide_version, 'currentVersion', w.current_version,
        'guideStatus', w.guide_status, 'approvedAt', w.approved_at, 'stale', w.stale
      ) order by w.approved_at desc) from walks w), '[]'::jsonb),
      'metrics', coalesce((select jsonb_agg(jsonb_build_object(
        'walkId', m.walk_id, 'views', m.views, 'sessions', m.sessions, 'saves', m.saves,
        'firstStops', m.first_stops, 'completed', m.completed, 'tripCopies', m.trip_copies
      ) order by m.walk_id) from events m), '[]'::jsonb),
      'routeMetrics', coalesce((select jsonb_agg(jsonb_build_object(
        'walkId', m.walk_id, 'views', m.views, 'sessions', m.sessions, 'saves', m.saves,
        'firstStops', m.first_stops, 'completed', m.completed, 'tripCopies', m.trip_copies
      ) order by m.walk_id) from route_only m), '[]'::jsonb)
    )
  );
end $$;
revoke all on function public.get_kinnso_creator_walks() from public, anon, service_role;
grant execute on function public.get_kinnso_creator_walks() to authenticated;
notify pgrst, 'reload schema';
