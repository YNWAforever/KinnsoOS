-- Run only against an isolated database. No fixture rows survive.
\set ON_ERROR_STOP on
begin;
do $test$
declare
  rpc regprocedure := 'public.active_world_places(uuid[])';
  ids uuid[];
  result jsonb;
begin
  if not has_function_privilege('anon',rpc,'EXECUTE')
    or has_function_privilege('authenticated',rpc,'EXECUTE')
    or has_function_privilege('service_role',rpc,'EXECUTE')
    or not exists (select from pg_proc where oid=rpc and not prosecdef and provolatile='s'
      and 'search_path=pg_catalog'=any(proconfig))
    then raise exception 'unsafe active_world_places permissions or configuration'; end if;

  -- More than a typical PostgREST row limit. Only one aggregate should be returned.
  select array_agg(gen_random_uuid()) into ids from generate_series(1,1106);
  insert into public.places(id,name,timezone,provider,provider_place_id,status)
    select ids[i], 'Fixture', 'UTC',
      case when i=1103 then 'osm' else 'manual' end,
      case when i=1104 then 'other:Q1' else 'wikidata:Q'||(99000000000+i) end,
      case i when 1101 then 'hidden' when 1102 then 'merged' else 'active' end
    from generate_series(1,1105) as i;

  set local role anon;
  select active into strict result from public.active_world_places(ids[1:1104] || ids[1106] || ids[1]);
  if result is distinct from (select jsonb_object_agg(ids[i],'Q'||(99000000000+i)) from generate_series(1,1100) as i)
    then raise exception 'incorrect visibility, source projection or selection'; end if;
  select active into strict result from public.active_world_places(array_fill(ids[1106],array[7000]));
  if result is distinct from '{}'::jsonb then raise exception 'expected empty aggregate'; end if;

  begin
    perform public.active_world_places(array[null::uuid]);
    raise exception 'accepted null element';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.active_world_places(null);
    raise exception 'accepted null input';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.active_world_places('{}');
    raise exception 'accepted empty input';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.active_world_places(array_fill(ids[1],array[7001]));
    raise exception 'accepted oversized input';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.active_world_places(array[[ids[1]]]);
    raise exception 'accepted multidimensional input';
  exception when invalid_parameter_value then null; end;
  reset role;
  update public.places set status='hidden' where id=ids[1];
  set local role anon;
  select active into strict result from public.active_world_places(ids[1:1]);
  if result is distinct from '{}'::jsonb then raise exception 'stale visibility'; end if;
  reset role;
end $test$;
rollback;
