-- Return one bounded row, independent of PostgREST's result row limit.
-- Existing places SELECT permissions and row security apply to the caller.
create function public.active_world_places(p_ids uuid[])
returns table(active jsonb)
language plpgsql stable security invoker
set search_path = pg_catalog
as $function$
begin
  if p_ids is null or cardinality(p_ids) not between 1 and 7000 or array_ndims(p_ids) <> 1 then
    raise exception 'invalid_world_place_ids' using errcode = '22023';
  end if;
  if array_position(p_ids, null) is not null then
    raise exception 'invalid_world_place_ids' using errcode = '22023';
  end if;

  -- Drop the checked, constant "wikidata:" prefix from each source identity.
  return query
    select coalesce(jsonb_object_agg(p.id, substr(p.provider_place_id, 10)), '{}'::jsonb)
    from public.places as p
    where p.id = any(p_ids) and p.provider = 'manual' and p.status = 'active'
      and p.provider_place_id ~ '^wikidata:Q[1-9][0-9]{0,10}$';
end;
$function$;

revoke all on function public.active_world_places(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.active_world_places(uuid[]) to anon;
