-- Exact matches use the same latest-version visibility predicate as the shelf.
create function public.kinnso_trip_guides_by_places(p_place_ids uuid[], p_limit integer)
returns table (
  id uuid, title text, summary text, city text, cover_url text, saves_count integer,
  creator_id uuid, creator_handle text, published_at timestamptz, status text,
  synthetic boolean, destination_id uuid, trip_match_visible boolean, matched_place_ids uuid[],
  version integer
)
language sql stable security definer set search_path = '' as $$
  with requested as (
    select p.id from public.places p
    where cardinality(p_place_ids) between 1 and 200 and p_limit between 1 and 25
      and p.status = 'active' and p.id = any(p_place_ids)
  )
  select g.id, g.title, g.summary, g.city, g.cover_url, g.saves_count,
    g.creator_id, g.creator_handle, g.published_at, g.status, g.synthetic,
    public.destination_id(g), true, hits.ids, latest.version
  from public.guides g
  cross join lateral (
    select v.content, v.version from public.guide_versions v
    where v.guide_id = g.id order by v.version desc limit 1
  ) latest
  cross join lateral (
    -- Compare canonical text so malformed historical stop IDs cannot abort a read.
    select array_agg(distinct r.id order by r.id) as ids
    from jsonb_path_query(latest.content, '$.days[*].stops[*].placeId') as stop(value)
    join requested r on lower(stop.value #>> '{}') = r.id::text
  ) hits
  where hits.ids is not null and public.trip_match_visible(g)
  order by cardinality(hits.ids) desc, g.published_at desc nulls last, g.id asc
  limit case when p_limit between 1 and 25 then p_limit else 0 end;
$$;

revoke all on function public.kinnso_trip_guides_by_places(uuid[],integer) from public, anon, authenticated;
grant execute on function public.kinnso_trip_guides_by_places(uuid[],integer) to anon, authenticated, service_role;
notify pgrst, 'reload schema';
