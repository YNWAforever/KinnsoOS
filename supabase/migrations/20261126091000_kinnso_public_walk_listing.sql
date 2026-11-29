-- Anonymous listing of approved destination walks for the destination page and the saved
-- walk catalogue. Only approvals that already resolve publicly are listed.

create or replace function public.list_kinnso_public_walks(p_locale text, p_destination_slug text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_locale is null or p_locale not in ('zh-hk','zh-tw') then raise exception 'invalid_walk_listing'; end if;
  if p_destination_slug is not null and p_destination_slug !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$' then
    raise exception 'invalid_walk_listing';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'walkId', w.walk_id, 'destinationSlug', w.destination_slug, 'locale', w.locale,
      'guideId', w.guide_id, 'guideVersion', w.guide_version, 'approvedAt', w.approved_at
    ) order by w.approved_at desc, w.walk_id), '[]'::jsonb)
    from (
      select p.* from kinnso_internal.walk_publications p
      where p.status = 'approved' and p.locale = p_locale
        and (p_destination_slug is null or p.destination_slug = p_destination_slug)
        and exists(select 1 from public.destinations d where d.slug = p.destination_slug and d.status = 'published')
        and kinnso_internal.walk_guide_reviewable(p.guide_id, p.guide_version) is null
      order by p.approved_at desc, p.walk_id limit 50
    ) w
  );
end $$;
revoke all on function public.list_kinnso_public_walks(text,text) from public, anon, authenticated, service_role;
grant execute on function public.list_kinnso_public_walks(text,text) to anon, authenticated;
notify pgrst, 'reload schema';
