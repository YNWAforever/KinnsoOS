-- Resolve historical connector cases against the bindings in force at publication.
create function kinnso_internal.district_edition_run(p_first uuid,p_second uuid,p_at timestamptz) returns uuid
language sql stable set search_path='' as $$
  with matches as (
    select b1.run_id
    from kinnso_internal.pilot_walk_bindings b1
    join kinnso_internal.pilot_walk_bindings b2
      on b2.run_id=b1.run_id and b2.market=b1.market and b2.publication_id=p_second
    join kinnso_internal.pilot_runs r on r.id=b1.run_id and r.run_type='walk'
    where b1.publication_id=p_first and p_first<>p_second
      and b1.bound_at<=p_at and (b1.ended_at is null or b1.ended_at>p_at)
      and b2.bound_at<=p_at and (b2.ended_at is null or b2.ended_at>p_at)
  ) select case when count(*)=1 then (array_agg(run_id))[1] end from matches
$$;
revoke all on function kinnso_internal.district_edition_run(uuid,uuid,timestamptz) from public,anon,authenticated,service_role;

create or replace function kinnso_internal.district_support_context(p_actor uuid,c jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  v_day kinnso_internal.district_days;
  v_run kinnso_internal.pilot_runs;
  v_run_id uuid;
begin
  perform kinnso_internal.keys(c,array['type','id','category']);
  if c->>'type' is distinct from 'district' or c->>'category' is null
    or c->>'category' not in ('directions','access','closure')
    or c->>'id' is null
    or c->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'invalid_command';
  end if;
  select * into strict v_day from kinnso_internal.district_days d
    where d.id=(c->>'id')::uuid and d.published_at is not null for share;
  -- Resolve the cohort that served the exact edition at its publication time.
  v_run_id:=kinnso_internal.district_edition_run(v_day.first_id,v_day.second_id,v_day.published_at);
  if v_run_id is null then raise exception 'forbidden'; end if;
  select * into strict v_run from kinnso_internal.pilot_runs r
    where r.id=v_run_id and r.run_type='walk' and r.status='running' for share;
  perform 1 from kinnso_internal.pilot_walk_assignments assignment
    join kinnso_internal.pilot_participants p on (p.run_id,p.id)=(assignment.run_id,assignment.participant_id)
    where assignment.run_id=v_run.id and assignment.market=v_day.market and p.user_id=p_actor
      and p.role='traveller' and p.status='active' and p.consented_at is not null
    for share of assignment,p;
  if not found then raise exception 'forbidden'; end if;
  return jsonb_build_object('type','district','id',v_day.id,'market',v_day.market,
    'title',v_day.reviewed->>'title','runId',v_run.id,
    'firstId',v_day.first_id,'secondId',v_day.second_id,
    'from',v_day.reviewed#>>'{connection,from}','to',v_day.reviewed#>>'{connection,to}',
    'fromName',v_day.reviewed#>>'{first,stops,2,name}','toName',v_day.reviewed#>>'{second,stops,0,name}',
    'checkedOn',v_day.reviewed#>>'{connection,checkedOn}','category',c->>'category');
exception when no_data_found or too_many_rows then
  raise exception 'forbidden';
end $$;
revoke all on function kinnso_internal.district_support_context(uuid,jsonb) from public,anon,authenticated,service_role;

drop function kinnso_internal.district_edition_run(uuid,uuid);
