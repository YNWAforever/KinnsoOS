-- Creators see which walks carry their published version, and when a walk falls back.
create or replace function public.get_kinnso_creator_walks()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare creator_id uuid; result jsonb;
begin
  creator_id := auth.uid();
  if creator_id is null or not public.kinnso_session_valid() then raise exception 'unauthenticated'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'walkId', p.walk_id,
    'destinationSlug', p.destination_slug,
    'locale', p.locale,
    'status', p.status,
    'guideId', p.guide_id,
    'guideVersion', p.guide_version,
    'currentVersion', latest.version,
    'guideStatus', g.status,
    'approvedAt', p.approved_at,
    'stale', p.status = 'approved' and (latest.version is distinct from p.guide_version or g.status <> 'published')
  ) order by p.approved_at desc), '[]'::jsonb)
  into result
  from kinnso_internal.walk_publications p
  join public.guides g on g.id = p.guide_id
  left join lateral (
    select max(v.version) as version from public.guide_versions v
    where v.guide_id = g.id and v.withdrawn_at is null
  ) latest on true
  where g.creator_id = creator_id;
  return pg_catalog.jsonb_build_object('walks', result);
end $$;
revoke all on function public.get_kinnso_creator_walks() from public, anon, service_role;
grant execute on function public.get_kinnso_creator_walks() to authenticated;
notify pgrst, 'reload schema';
