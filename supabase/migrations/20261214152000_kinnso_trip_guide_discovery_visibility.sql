-- Keep the recommendation check aligned with the public guide reader,
-- including when a current version loses access to its licensed source.
create or replace function public.trip_match_visible(public.guides)
returns boolean language sql stable strict security definer set search_path = '' as $$
  select exists (
    select from public.guides g
    where g.id = ($1).id and g.status = 'published'
      and kinnso_internal.discovery_guide_visible(g.id)
      and coalesce((
        select v.withdrawn_at is null and v.published_at <= now()
          and kinnso_internal.discovery_target_visible('guide_version', v.guide_id, v.version)
        from public.guide_versions v where v.guide_id = g.id order by v.version desc limit 1
      ), true)
  );
$$;
