-- Editorial article -> approved walk link. An article without a reviewed registry route can
-- name an Operations-approved creator walk; the article card then renders that walk.
alter table kinnso_internal.walk_publications
  add column if not exists article_slug text check (article_slug ~ '^[a-z0-9-]{1,120}$');
create unique index if not exists walk_publications_article_slug_approved_idx
  on kinnso_internal.walk_publications(article_slug)
  where status = 'approved' and article_slug is not null;

create or replace function public.get_kinnso_article_walk(p_article_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if p_article_slug is null or p_article_slug !~ '^[a-z0-9-]{1,120}$' then return null; end if;
  select pg_catalog.jsonb_build_object(
    'walkId', p.walk_id, 'locale', p.locale, 'destinationSlug', p.destination_slug,
    'guideId', p.guide_id, 'guideVersion', p.guide_version, 'articleSlug', p.article_slug,
    'destinationName', d.name, 'guideTitle', g.title)
  into result
  from kinnso_internal.walk_publications p
  join public.destinations d on d.slug = p.destination_slug and d.status = 'published'
  join public.guides g on g.id = p.guide_id
  where p.status = 'approved' and p.article_slug = p_article_slug
    and kinnso_internal.walk_guide_reviewable(p.guide_id, p.guide_version) is null
  order by p.approved_at desc limit 1;
  return result;
end $$;
revoke all on function public.get_kinnso_article_walk(text) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_article_walk(text) to anon, authenticated;

-- Approval commands may carry an optional article slug. An article has at most one approved
-- walk, so assigning it elsewhere retires the earlier approval first.
create or replace function public.admin_apply_kinnso_walk_command(p_request_id uuid, p_command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor_id_ uuid := kinnso_internal.actor(); member public.kinnso_ops_members; prior kinnso_internal.walk_publication_requests;
  command_type text; digest text; result jsonb; target_walk text; target_guide uuid; target_version integer; target_locale text; target_slug text;
  target_article text; failure text; publication_id uuid;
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
    perform kinnso_internal.keys(p_command, array['type','walkId','destinationSlug','locale','guideId','guideVersion','reason','articleSlug']);
    target_walk := p_command->>'walkId'; target_slug := p_command->>'destinationSlug'; target_locale := p_command->>'locale';
    target_article := nullif(pg_catalog.btrim(p_command->>'articleSlug'), '');
    begin
      target_guide := (p_command->>'guideId')::uuid;
      target_version := (p_command->>'guideVersion')::integer;
    exception when others then raise exception 'invalid_command'; end;
    if target_slug is null or target_slug !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$'
      or target_locale is null or target_locale not in ('zh-hk','zh-tw') or target_version is null or target_version < 1 then raise exception 'invalid_command'; end if;
    if target_article is not null and target_article !~ '^[a-z0-9-]{1,120}$' then raise exception 'invalid_command'; end if;
    -- An authored walk approval omits the walk id; its identity follows the guide.
    if target_walk is null then target_walk := kinnso_internal.authored_walk_id(target_guide); end if;
    if target_walk !~ '^[a-z0-9-]{1,80}$' then raise exception 'invalid_command'; end if;
    if not exists(select 1 from public.destinations d where d.slug = target_slug and d.status = 'published') then raise exception 'destination_not_found'; end if;
    failure := kinnso_internal.walk_guide_reviewable(target_guide, target_version);
    if failure is not null then raise exception '%', failure; end if;
    update kinnso_internal.walk_publications set status = 'revoked', revision = revision + 1, updated_at = clock_timestamp()
    where walk_id = target_walk and status = 'approved';
    if target_article is not null then
      update kinnso_internal.walk_publications set status = 'revoked', revision = revision + 1, updated_at = clock_timestamp()
      where article_slug = target_article and status = 'approved';
    end if;
    insert into kinnso_internal.walk_publications(destination_slug, walk_id, locale, guide_id, guide_version, article_slug, decided_by_ops_member_id, reason)
    values (target_slug, target_walk, target_locale, target_guide, target_version, target_article, member.id, coalesce(pg_catalog.btrim(p_command->>'reason'), ''))
    returning id into publication_id;
    result := pg_catalog.jsonb_build_object('id', publication_id, 'walkId', target_walk, 'guideId', target_guide, 'guideVersion', target_version, 'status', 'approved', 'articleSlug', target_article);
    perform public.ops_audit_log_append('walk_publication', publication_id, 'approve', null,
      pg_catalog.jsonb_build_object('walkId', target_walk, 'destinationSlug', target_slug, 'locale', target_locale, 'guideVersion', target_version, 'articleSlug', target_article));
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

-- Ops listing exposes the article link and candidates keep the intent fields from the prior migration.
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
      'articleSlug', row_.article_slug,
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
notify pgrst, 'reload schema';
