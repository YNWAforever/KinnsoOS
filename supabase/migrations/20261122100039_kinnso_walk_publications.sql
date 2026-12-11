-- Operations approves one published guide version per destination walk.
-- Public readers see only the approved binding while the reviewed guide version is still
-- current, the guide is published, and its creator is publicly listed.

create table kinnso_internal.walk_publications (
  id uuid primary key default gen_random_uuid(),
  destination_slug text not null check (destination_slug ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$'),
  walk_id text not null check (walk_id ~ '^[a-z0-9-]{1,80}$'),
  locale text not null check (locale in ('zh-hk','zh-tw')),
  guide_id uuid not null,
  guide_version integer not null check (guide_version between 1 and 2147483647),
  status text not null default 'approved' check (status in ('approved','revoked')),
  decided_by_ops_member_id uuid not null references public.kinnso_ops_members(id),
  reason text not null default '',
  revision integer not null default 1,
  approved_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create unique index walk_publications_one_approved on kinnso_internal.walk_publications(walk_id) where status = 'approved';
create index walk_publications_destination on kinnso_internal.walk_publications(destination_slug, locale, status);
alter table kinnso_internal.walk_publications enable row level security;
revoke all on kinnso_internal.walk_publications from public, anon, authenticated, service_role;

create table kinnso_internal.walk_publication_requests (
  actor_id uuid not null,
  request_id uuid not null,
  digest text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, request_id)
);
alter table kinnso_internal.walk_publication_requests enable row level security;
revoke all on kinnso_internal.walk_publication_requests from public, anon, authenticated, service_role;

-- Mirrors the anonymous guide reader: published guide, current non-withdrawn version,
-- publicly listed active creator. Returns null when the version can be published.
create function kinnso_internal.walk_guide_reviewable(p_guide_id uuid, p_version integer)
returns text language plpgsql stable security definer set search_path = '' as $$
declare current_version integer; creator uuid;
begin
  if p_guide_id is null or p_version is null or p_version < 1 then return 'guide_not_found'; end if;
  select g.creator_id into creator from public.guides g where g.id = p_guide_id and g.status = 'published';
  if not found then return 'guide_not_found'; end if;
  select max(v.version) into current_version from public.guide_versions v
  where v.guide_id = p_guide_id and v.withdrawn_at is null;
  if current_version is null then return 'guide_not_itinerary'; end if;
  if current_version <> p_version then return 'guide_version_stale'; end if;
  if not exists(select 1 from public.creators c where c.id = creator and c.status = 'active' and c.public_profile is not null) then
    return 'creator_not_public';
  end if;
  return null;
end $$;
revoke all on function kinnso_internal.walk_guide_reviewable(uuid,integer) from public, anon, authenticated, service_role;

create function public.get_kinnso_walk_publication(p_walk_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare binding kinnso_internal.walk_publications;
begin
  if p_walk_id is null or p_walk_id !~ '^[a-z0-9-]{1,80}$' then return null; end if;
  select * into binding from kinnso_internal.walk_publications where walk_id = p_walk_id and status = 'approved';
  if not found then return null; end if;
  if not exists(select 1 from public.destinations d where d.slug = binding.destination_slug and d.status = 'published') then return null; end if;
  if kinnso_internal.walk_guide_reviewable(binding.guide_id, binding.guide_version) is not null then return null; end if;
  return jsonb_build_object('walkId', binding.walk_id, 'destinationSlug', binding.destination_slug, 'locale', binding.locale,
    'guideId', binding.guide_id, 'guideVersion', binding.guide_version, 'approvedAt', binding.approved_at);
end $$;
revoke all on function public.get_kinnso_walk_publication(text) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_walk_publication(text) to anon, authenticated;

create function public.get_kinnso_ops_walks()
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
      (select max(v.version) from public.guide_versions v where v.guide_id = g.id and v.withdrawn_at is null) as current_version
    from public.guides g join public.creators c on c.id = g.creator_id and c.status = 'active' and c.public_profile is not null
    where g.status = 'published'
      and exists(select 1 from public.guide_versions v where v.guide_id = g.id and v.withdrawn_at is null)
    order by g.published_at desc nulls last, g.id limit 20
  loop
    candidates := candidates || jsonb_build_array(jsonb_build_object('guideId', candidate.id, 'title', candidate.title,
      'version', candidate.current_version, 'creatorName', candidate.creator_name, 'city', candidate.city, 'publishedAt', candidate.published_at));
  end loop;
  return jsonb_build_object('publications', publications, 'candidates', candidates);
end $$;
revoke all on function public.get_kinnso_ops_walks() from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_ops_walks() to authenticated;

create function public.admin_apply_kinnso_walk_command(p_request_id uuid, p_command jsonb)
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
    if target_walk is null or target_walk !~ '^[a-z0-9-]{1,80}$' or target_slug is null or target_slug !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$'
      or target_locale is null or target_locale not in ('zh-hk','zh-tw') or target_version is null or target_version < 1 then raise exception 'invalid_command'; end if;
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
notify pgrst, 'reload schema';
