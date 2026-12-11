-- Creator-stated destination intent and Operations-authored destination walks.
-- An authored walk id is derived from its guide so republication keeps one public identity.

create table if not exists kinnso_internal.walk_intents (
  guide_id uuid primary key references public.guides(id) on delete cascade,
  destination_slug text not null check (destination_slug ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$'),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp()
);
alter table kinnso_internal.walk_intents enable row level security;
revoke all on kinnso_internal.walk_intents from public, anon, authenticated, service_role;

create or replace function kinnso_internal.authored_walk_id(p_guide_id uuid)
returns text language sql immutable set search_path = '' as $$
  select 'creator-' || pg_catalog.substr(pg_catalog.replace(p_guide_id::text, '-', ''), 1, 12)
$$;
revoke all on function kinnso_internal.authored_walk_id(uuid) from public, anon, authenticated, service_role;

create or replace function public.save_kinnso_walk_intent(p_guide_id uuid, p_destination_slug text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor_id_ uuid := kinnso_internal.actor(); owner uuid;
begin
  if p_guide_id is null then raise exception 'invalid_walk_intent'; end if;
  select creator_id into owner from public.guides where id = p_guide_id;
  if owner is distinct from actor_id_ then raise exception 'forbidden'; end if;
  if p_destination_slug is null then
    delete from kinnso_internal.walk_intents where guide_id = p_guide_id;
    return pg_catalog.jsonb_build_object('destinationSlug', null);
  end if;
  if p_destination_slug !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$'
    or not exists(select 1 from public.destinations d where d.slug = p_destination_slug and d.status = 'published') then
    raise exception 'invalid_walk_intent';
  end if;
  insert into kinnso_internal.walk_intents(guide_id, destination_slug, updated_by)
  values (p_guide_id, p_destination_slug, actor_id_)
  on conflict (guide_id) do update set destination_slug = excluded.destination_slug,
    updated_by = excluded.updated_by, updated_at = clock_timestamp();
  return pg_catalog.jsonb_build_object('destinationSlug', p_destination_slug);
end $$;
revoke all on function public.save_kinnso_walk_intent(uuid,text) from public, anon, service_role;
grant execute on function public.save_kinnso_walk_intent(uuid,text) to authenticated;

create or replace function public.get_kinnso_walk_intent(p_guide_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor_id_ uuid := kinnso_internal.actor(); owner uuid; intent text;
begin
  if p_guide_id is null then return pg_catalog.jsonb_build_object('destinationSlug', null); end if;
  select creator_id into owner from public.guides where id = p_guide_id;
  if owner is distinct from actor_id_ then raise exception 'forbidden'; end if;
  select destination_slug into intent from kinnso_internal.walk_intents where guide_id = p_guide_id;
  return pg_catalog.jsonb_build_object('destinationSlug', intent);
end $$;
revoke all on function public.get_kinnso_walk_intent(uuid) from public, anon, service_role;
grant execute on function public.get_kinnso_walk_intent(uuid) to authenticated;

-- Candidates now carry the creator's requested destination and the identity an approval
-- without an explicit walk id would create.
create or replace function public.get_kinnso_ops_walks()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor_id_ uuid := kinnso_internal.actor(); member public.kinnso_ops_members;
  publications jsonb := '[]'::jsonb; candidates jsonb := '[]'::jsonb;
  row_ kinnso_internal.walk_publications; candidate record; failure text;
begin
  select * into member from public.kinnso_ops_members where user_id = actor_id_ and status = 'active' and role in ('owner','admin');
  if not found then raise exception 'forbidden'; end if;
  for row_ in select * from kinnso_internal.walk_publications order by approved_at desc, id limit 50 loop
    failure := case when row_.status = 'approved' then kinnso_internal.walk_guide_reviewable(row_.guide_id, row_.guide_version) else null end;
    publications := publications || jsonb_build_array(jsonb_build_object(
      'id', row_.id, 'walkId', row_.walk_id, 'destinationSlug', row_.destination_slug, 'locale', row_.locale,
      'guideId', row_.guide_id, 'guideVersion', row_.guide_version, 'status', row_.status, 'reason', row_.reason,
      'approvedAt', row_.approved_at, 'stale', failure is not null, 'staleReason', failure,
      'destinationPublished', exists(select 1 from public.destinations d where d.slug = row_.destination_slug and d.status = 'published'),
      'linkedBranches', (select count(*) from kinnso_internal.walk_shop_stops s where s.walk_id = row_.walk_id),
      'liveNotes', (select count(*) from kinnso_internal.walk_shop_stops s
        join kinnso_internal.branch_visitor_notes n on n.branch_id = s.branch_id
        where s.walk_id = row_.walk_id and n.expires_at > now())));
  end loop;
  for candidate in
    select g.id, g.title, g.city, g.published_at, g.creator_name,
      (select max(v.version) from public.guide_versions v where v.guide_id = g.id and v.withdrawn_at is null) as current_version,
      wi.destination_slug
    from public.guides g join public.creators c on c.id = g.creator_id and c.status = 'active' and c.public_profile is not null
    left join kinnso_internal.walk_intents wi on wi.guide_id = g.id
    where g.status = 'published'
      and exists(select 1 from public.guide_versions v where v.guide_id = g.id and v.withdrawn_at is null)
    order by g.published_at desc nulls last, g.id limit 20
  loop
    candidates := candidates || jsonb_build_array(jsonb_build_object('guideId', candidate.id, 'title', candidate.title,
      'version', candidate.current_version, 'creatorName', candidate.creator_name, 'city', candidate.city,
      'publishedAt', candidate.published_at, 'destinationSlug', candidate.destination_slug,
      'suggestedWalkId', kinnso_internal.authored_walk_id(candidate.id)));
  end loop;
  return pg_catalog.jsonb_build_object('publications', publications, 'candidates', candidates);
end $$;
revoke all on function public.get_kinnso_ops_walks() from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_ops_walks() to authenticated;

create or replace function public.admin_apply_kinnso_walk_command(p_request_id uuid, p_command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor_id_ uuid := kinnso_internal.actor(); member public.kinnso_ops_members; prior kinnso_internal.walk_publication_requests;
  command_type text; digest text; result jsonb; target_walk text; target_guide uuid; target_version integer; target_locale text; target_slug text;
  failure text; publication_id uuid;
begin
  select * into member from public.kinnso_ops_members where user_id = actor_id_ and status = 'active' and role in ('owner','admin') for share;
  if not found then raise exception 'forbidden'; end if;
  if p_request_id is null or p_command is null or pg_catalog.jsonb_typeof(p_command) <> 'object' or pg_catalog.octet_length(p_command::text) > 8192 then raise exception 'invalid_command'; end if;
  command_type := p_command->>'type';
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kinnso_walk_publication', 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor_id_::text || p_request_id::text, 0));
  digest := kinnso_internal.request_digest(pg_catalog.jsonb_build_array('walk_publication', p_command)::text);
  select * into prior from kinnso_internal.walk_publication_requests where actor_id = actor_id_ and request_id = p_request_id;
  if found then
    if prior.digest <> digest then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  if command_type = 'approve' then
    perform kinnso_internal.keys(p_command, array['type','walkId','destinationSlug','locale','guideId','guideVersion','reason']);
    target_walk := p_command->>'walkId'; target_slug := p_command->>'destinationSlug'; target_locale := p_command->>'locale';
    begin
      target_guide := (p_command->>'guideId')::uuid;
      target_version := (p_command->>'guideVersion')::integer;
    exception when others then raise exception 'invalid_command'; end;
    if target_slug is null or target_slug !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$'
      or target_locale is null or target_locale not in ('zh-hk','zh-tw') or target_version is null or target_version < 1 then raise exception 'invalid_command'; end if;
    -- An authored walk approval omits the walk id; its identity follows the guide.
    if target_walk is null then target_walk := kinnso_internal.authored_walk_id(target_guide); end if;
    if target_walk !~ '^[a-z0-9-]{1,80}$' then raise exception 'invalid_command'; end if;
    if not exists(select 1 from public.destinations d where d.slug = target_slug and d.status = 'published') then raise exception 'destination_not_found'; end if;
    failure := kinnso_internal.walk_guide_reviewable(target_guide, target_version);
    if failure is not null then raise exception '%', failure; end if;
    update kinnso_internal.walk_publications set status = 'revoked', revision = revision + 1, updated_at = clock_timestamp()
    where walk_id = target_walk and status = 'approved';
    insert into kinnso_internal.walk_publications(destination_slug, walk_id, locale, guide_id, guide_version, decided_by_ops_member_id, reason)
    values (target_slug, target_walk, target_locale, target_guide, target_version, member.id, coalesce(pg_catalog.btrim(p_command->>'reason'), ''))
    returning id into publication_id;
    result := pg_catalog.jsonb_build_object('id', publication_id, 'walkId', target_walk, 'guideId', target_guide, 'guideVersion', target_version, 'status', 'approved');
    perform public.ops_audit_log_append('walk_publication', publication_id, 'approve', null,
      pg_catalog.jsonb_build_object('walkId', target_walk, 'destinationSlug', target_slug, 'locale', target_locale, 'guideVersion', target_version));
  elsif command_type = 'revoke' then
    perform kinnso_internal.keys(p_command, array['type','walkId','reason']);
    target_walk := p_command->>'walkId';
    if target_walk is null or target_walk !~ '^[a-z0-9-]{1,80}$' then raise exception 'invalid_command'; end if;
    update kinnso_internal.walk_publications set status = 'revoked', revision = revision + 1, updated_at = clock_timestamp(),
      reason = coalesce(nullif(pg_catalog.btrim(p_command->>'reason'), ''), reason)
    where walk_id = target_walk and status = 'approved' returning id into publication_id;
    if publication_id is null then raise exception 'walk_not_approved'; end if;
    result := pg_catalog.jsonb_build_object('id', publication_id, 'walkId', target_walk, 'status', 'revoked');
    perform public.ops_audit_log_append('walk_publication', publication_id, 'revoke', null,
      pg_catalog.jsonb_build_object('walkId', target_walk));
  else
    raise exception 'invalid_command';
  end if;
  insert into kinnso_internal.walk_publication_requests(actor_id, request_id, digest, result) values (actor_id_, p_request_id, digest, result);
  return result;
end $$;
revoke all on function public.admin_apply_kinnso_walk_command(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.admin_apply_kinnso_walk_command(uuid,jsonb) to authenticated;
-- Studio needs the guide title and destination publication state to describe authored walks.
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
        latest.version as current_version, g.status as guide_status, g.title as guide_title, p.approved_at,
        exists(select 1 from public.destinations d where d.slug = p.destination_slug and d.status = 'published') as destination_published,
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
        'guideStatus', w.guide_status, 'guideTitle', w.guide_title, 'destinationPublished', w.destination_published,
        'approvedAt', w.approved_at, 'stale', w.stale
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
