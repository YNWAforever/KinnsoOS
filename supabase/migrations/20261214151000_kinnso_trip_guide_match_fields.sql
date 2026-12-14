-- PostgREST computed fields expose the existing guide destination relationship
-- without maintaining a second copy of the curated destination catalogue.
create function public.trip_match_city(public.guides)
returns text language sql immutable strict set search_path = '' as $$
  select lower(btrim(regexp_replace(normalize(($1).city, NFKC), '[[:space:]]+', ' ', 'g')));
$$;

create function public.destination_id(public.guides)
returns uuid language sql stable strict set search_path = '' as $$
  select case when count(*) = 1 then (array_agg(d.id))[1] end
  from public.destinations d
  cross join (select public.trip_match_city($1) as city) label
  where ($1).status = 'published' and d.status = 'published' and label.city <> ''
    and (lower(d.name) = label.city or d.slug = label.city
      or exists (select from public.destination_aliases a where a.destination_id = d.id and a.alias = label.city)
      or exists (select from unnest(d.match_terms) term where lower(term) = label.city));
$$;

-- Public version RLS hides withdrawn rows, so it cannot distinguish a legacy
-- summary from a guide whose latest structured version was withdrawn.
create function public.trip_match_visible(public.guides)
returns boolean language sql stable strict security definer set search_path = '' as $$
  select exists (
    select from public.guides g
    where g.id = ($1).id and g.status = 'published'
      and coalesce((select v.withdrawn_at is null and v.published_at <= now()
        from public.guide_versions v where v.guide_id = g.id order by v.version desc limit 1), true)
  );
$$;

revoke all on function public.trip_match_city(public.guides), public.destination_id(public.guides),
  public.trip_match_visible(public.guides) from public, anon, authenticated, service_role;
grant execute on function public.trip_match_city(public.guides), public.destination_id(public.guides),
  public.trip_match_visible(public.guides) to anon, authenticated;
notify pgrst, 'reload schema';
