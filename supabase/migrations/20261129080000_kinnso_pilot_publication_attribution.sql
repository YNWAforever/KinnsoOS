-- Walk funnel events record the Operations approval the public page served. A later
-- re-approval, revocation or reassignment therefore cannot move an event to a newer
-- revision, and a closed reporting window keeps reproducing the same totals.

alter table kinnso_internal.pilot_events add column if not exists publication_id uuid;

do $publication_attribution$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'kinnso_internal.pilot_events'::regclass and conname = 'pilot_events_publication_binding'
  ) then
    alter table kinnso_internal.pilot_events add constraint pilot_events_publication_binding
      check (publication_id is null or walk_id is not null);
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'kinnso_internal.pilot_events'::regclass and conname = 'pilot_events_publication_fk'
  ) then
    alter table kinnso_internal.pilot_events add constraint pilot_events_publication_fk
      foreign key (publication_id) references kinnso_internal.walk_publications(id) on delete set null;
  end if;
end $publication_attribution$;

create index if not exists pilot_events_publication
  on kinnso_internal.pilot_events(publication_id, phase, recorded_at) where publication_id is not null;

-- The anonymous reader needs the approval identity, not only its guide revision.
create or replace function public.get_kinnso_walk_publication(p_walk_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare binding kinnso_internal.walk_publications;
begin
  if p_walk_id is null or p_walk_id !~ '^[a-z0-9-]{1,80}$' then return null; end if;
  select * into binding from kinnso_internal.walk_publications where walk_id = p_walk_id and status = 'approved';
  if not found then return null; end if;
  if not exists(select 1 from public.destinations d where d.slug = binding.destination_slug and d.status = 'published') then return null; end if;
  if kinnso_internal.walk_guide_reviewable(binding.guide_id, binding.guide_version) is not null then return null; end if;
  return jsonb_build_object('id', binding.id, 'walkId', binding.walk_id, 'destinationSlug', binding.destination_slug,
    'locale', binding.locale, 'guideId', binding.guide_id, 'guideVersion', binding.guide_version, 'approvedAt', binding.approved_at);
end $$;
revoke all on function public.get_kinnso_walk_publication(text) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_walk_publication(text) to anon, authenticated;

create or replace function public.record_kinnso_pilot_event(p_actor_id uuid, p_event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
<<pilot>>
declare
  phase text := p_event->>'phase'; request_id uuid; session_id uuid; flow_id uuid; guide_id uuid; trip_id uuid; walk_id text;
  walk_version integer; publication_id uuid; binding kinnso_internal.walk_publications;
  actor_digest text; trip_digest text; scope_digest text; payload_digest text; prior text; base kinnso_internal.pilot_events;
begin
  perform kinnso_internal.keys(p_event, array['phase','requestId','sessionId','flowId','guideId','tripId','experienceId','revision','walkId','publicationId']);
  if phase is null or phase not in ('guide_viewed','started','confirmed','adopted','edited','read','reopen_attempt','reopened','experience_referral','merchant_referral','walk_viewed','walk_saved','walk_stop_visited','walk_completed','walk_trip_copy') then raise exception 'invalid_pilot_event'; end if;
  if phase not in ('walk_viewed','walk_saved','walk_stop_visited','walk_completed','walk_trip_copy') and p_event ? 'publicationId' then
    raise exception 'invalid_pilot_event';
  end if;
  if p_event ? 'publicationId' and (jsonb_typeof(p_event->'publicationId') is distinct from 'string'
    or (p_event->>'publicationId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'invalid_pilot_event';
  end if;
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
    if p_event ? 'publicationId' then
      -- The page names the approval it served. Keep that revision even on a delayed event
      -- after the walk has been re-approved or revoked.
      select * into binding from kinnso_internal.walk_publications w
      where w.id = (p_event->>'publicationId')::uuid and w.walk_id = pilot.walk_id;
      if not found then return jsonb_build_object('accepted',false); end if;
      publication_id := binding.id; guide_id := binding.guide_id; walk_version := binding.guide_version;
    else
      -- Older pages did not send it; keep their current-approved attribution as a fallback.
      select w.guide_id, w.guide_version into guide_id, walk_version
      from kinnso_internal.walk_publications w
      join public.destinations d on d.slug = w.destination_slug and d.status = 'published'
      where w.walk_id = pilot.walk_id and w.status = 'approved'
        and kinnso_internal.walk_guide_reviewable(w.guide_id, w.guide_version) is null;
      if not found then return jsonb_build_object('accepted',false); end if;
    end if;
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
  insert into kinnso_internal.pilot_events(scope_digest,phase,request_id,flow_id,session_id,guide_id,actor_digest,trip_digest,experience_id,revision,walk_id,walk_version,publication_id,payload_digest)
  values(scope_digest,phase,request_id,flow_id,session_id,guide_id,actor_digest,trip_digest,(p_event->>'experienceId')::uuid,(p_event->>'revision')::integer,walk_id,walk_version,publication_id,payload_digest);
  return jsonb_build_object('accepted',true,'replayed',false);
end $$;
revoke all on function public.record_kinnso_pilot_event(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.record_kinnso_pilot_event(uuid,jsonb) to service_role;

create or replace function public.get_kinnso_pilot_report(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor_id_ uuid := kinnso_internal.actor(); member public.kinnso_ops_members;
  v_to date; v_from date; markets jsonb := '[]'::jsonb; row_market record;
  starts timestamptz; ends timestamptz;
begin
  select * into member from public.kinnso_ops_members where user_id = actor_id_ and status = 'active' and role in ('owner','admin');
  if not found then raise exception 'forbidden'; end if;
  v_to := coalesce(p_to, (clock_timestamp() at time zone 'UTC')::date);
  v_from := coalesce(p_from, v_to - 13);
  if v_from > v_to or v_to - v_from > 366 then raise exception 'invalid_window'; end if;
  starts := v_from::timestamp at time zone 'UTC';
  ends := (v_to + 1)::timestamp at time zone 'UTC';

  for row_market in
    select d.slug, d.name, min(p.approved_at) as first_approved
    from public.destinations d
    join kinnso_internal.walk_publications p on p.destination_slug = d.slug
    where d.status = 'published'
    group by d.slug, d.name
    order by min(p.approved_at), d.slug
  loop
    markets := markets || jsonb_build_array(jsonb_build_object(
      'destinationSlug', row_market.slug,
      'destinationName', row_market.name,
      'firstApprovedAt', row_market.first_approved,
      'publishedWalks', (
        select count(distinct p.walk_id) from kinnso_internal.walk_publications p
        where p.destination_slug = row_market.slug and p.status = 'approved'),
      'approvedInWindow', (
        select count(*) from kinnso_internal.walk_publications p
        where p.destination_slug = row_market.slug and p.approved_at >= starts and p.approved_at < ends),
      'creatorsInWindow', (
        select count(distinct g.creator_id)
        from kinnso_internal.walk_publications p join public.guides g on g.id = p.guide_id
        where p.destination_slug = row_market.slug and p.approved_at >= starts and p.approved_at < ends),
      'approvalLatency', (
        select jsonb_build_object('sample', count(*),
          'medianHours', round(percentile_cont(0.5) within group (
            order by extract(epoch from (p.approved_at - v.published_at)) / 3600.0)::numeric, 2))
        from kinnso_internal.walk_publications p
        join public.guide_versions v on v.guide_id = p.guide_id and v.version = p.guide_version
        where p.destination_slug = row_market.slug
          and p.approved_at >= starts and p.approved_at < ends),
      'branchesWithCurrentNote', (
        select count(distinct s.branch_id)
        from kinnso_internal.walk_shop_stops s
        join kinnso_internal.walk_publications p on p.walk_id = s.walk_id and p.status = 'approved'
          and p.destination_slug = row_market.slug
        join kinnso_internal.branch_visitor_notes n on n.branch_id = s.branch_id
          and n.expires_at > clock_timestamp())
    ) || (
      -- Match events on the saved walk before counting each browser session once per market.
      -- Explicit approval attribution survives revocation and reassignment. Legacy rows resolve
      -- only when exactly one approval predates the event; ambiguous rows stay unattributed.
      select jsonb_build_object(
          'savedSessions', count(distinct s.session_id) filter (where s.first_save is not null),
          'firstStopAfterSaveSessions', count(distinct s.session_id) filter (
            where s.first_save is not null and s.last_visit > s.first_save),
          'unattributedSavedSessions', (
            select count(distinct e.session_id)
            from kinnso_internal.pilot_events e
            where e.phase = 'walk_saved' and e.walk_id is not null
              and e.recorded_at >= starts and e.recorded_at < ends and e.publication_id is null
              and exists (select 1 from kinnso_internal.walk_publications known
                where known.walk_id = e.walk_id and known.destination_slug = row_market.slug)
              and (select count(*) from kinnso_internal.walk_publications c
                where c.walk_id = e.walk_id and c.approved_at <= e.recorded_at) <> 1))
        from (
          select x.session_id, x.walk_id,
            min(x.recorded_at) filter (where x.phase = 'walk_saved') as first_save,
            max(x.recorded_at) filter (where x.phase = 'walk_stop_visited') as last_visit
          from (
            select e.session_id, e.walk_id, e.phase, e.recorded_at,
              coalesce(e.publication_id,
                case when (select count(*) from kinnso_internal.walk_publications c
                    where c.walk_id = e.walk_id and c.approved_at <= e.recorded_at) = 1
                  then (select c.id from kinnso_internal.walk_publications c
                    where c.walk_id = e.walk_id and c.approved_at <= e.recorded_at limit 1) end) as publication_id
            from kinnso_internal.pilot_events e
            where e.phase in ('walk_saved','walk_stop_visited') and e.walk_id is not null
              and e.recorded_at >= starts and e.recorded_at < ends
          ) x
          join kinnso_internal.walk_publications p on p.id = x.publication_id
          where p.destination_slug = row_market.slug
          group by x.session_id, x.walk_id
        ) s));
  end loop;

  return jsonb_build_object('from', v_from, 'to', v_to, 'windowDays', v_to - v_from + 1,
    'generatedAt', clock_timestamp(), 'markets', markets);
end $$;
revoke all on function public.get_kinnso_pilot_report(date,date) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_pilot_report(date,date) to authenticated;
notify pgrst, 'reload schema';
