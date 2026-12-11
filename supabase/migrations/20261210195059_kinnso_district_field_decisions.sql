-- Opt-in plan. Legacy walk runs and their saved reports have no field plan.
alter table kinnso_internal.pilot_runs add column district_field_plan jsonb;

create function kinnso_internal.configure_district_field_plan(r kinnso_internal.pilot_runs,c jsonb)
returns void language plpgsql set search_path='' as $$
declare first_day date; reference_ text;
begin
  if r.run_type <> 'walk' or r.status <> 'draft' or r.revision <> (c->>'expectedRevision')::integer then raise exception 'CONFLICT'; end if;
  if r.candidate_release_sha !~ '^[0-9a-f]{40}$' or (c->>'firstDay') !~ '^\d{4}-\d{2}-\d{2}$' or
     jsonb_typeof(c->'minimumUnaided') is distinct from 'number' or (c->>'minimumUnaided') !~ '^[1-6]$' then raise exception 'INVALID'; end if;
  first_day := kinnso_internal.pilot_text(c,'firstDay',10,10)::date;
  reference_ := kinnso_internal.pilot_text(c,'criteriaRef',1,120);
  if first_day::text <> c->>'firstDay' or (r.data_classification='real' and first_day < (current_timestamp at time zone 'UTC')::date) then raise exception 'INVALID'; end if;
  update kinnso_internal.pilot_runs set district_field_plan=jsonb_build_object('from',first_day,'to',first_day+13,
    'minimumUnaided',c->'minimumUnaided','criteriaRef',reference_), revision=revision+1, updated_at=clock_timestamp() where id=r.id;
exception when datetime_field_overflow or invalid_datetime_format then raise exception 'INVALID';
end $$;

-- These small integer counts and exact field allowlists also apply to direct RPC calls.
create function kinnso_internal.field_count(j jsonb,k text,maximum integer) returns integer
language plpgsql immutable set search_path='' as $$
begin
  if jsonb_typeof(j->k) is distinct from 'number' or (j->>k) !~ '^[0-9]{1,6}$' or (j->>k)::int > maximum then raise exception 'INVALID'; end if;
  return (j->>k)::int;
end $$;

create function kinnso_internal.district_decision_evidence(r kinnso_internal.pilot_runs,c jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare plan_ jsonb:=r.district_field_plan; review_ jsonb:=c->'fieldReview'; s jsonb:=review_->'summary'; e jsonb;
  keys_ text[]:=array['observedUnaided','observedAssisted','observedDidNotReach','reportedUnaided','reportedAssisted','reportedDidNotReach'];
  k text; edition uuid; ids uuid[]:='{}'; total integer; attempts integer; unaided integer:=0; critical integer; owner_ text;
begin
  if plan_ is null then
    if c ? 'fieldReview' then raise exception 'CONFLICT'; end if;
    return '{}'::jsonb;
  end if;
  perform kinnso_internal.pilot_keys(review_,array['summary','openCritical','actionOwner']);
  perform kinnso_internal.pilot_keys(s,array['schemaVersion','runId','releaseSha','market','from','to','editions','missed','withdrawn','unresolved']);
  if s->'schemaVersion' is distinct from '1'::jsonb or s->>'runId' is distinct from r.id::text or s->>'releaseSha' is distinct from r.candidate_release_sha
    or s->>'market' is distinct from c->>'market' or s->>'from' is distinct from plan_->>'from' or s->>'to' is distinct from plan_->>'to'
    or c->>'from' is distinct from plan_->>'from' or c->>'to' is distinct from plan_->>'to' then raise exception 'CONFLICT'; end if;
  if jsonb_typeof(s->'editions') is distinct from 'array' or jsonb_array_length(s->'editions')>6 then raise exception 'INVALID'; end if;
  owner_:=kinnso_internal.pilot_text(review_,'actionOwner',1,120);
  critical:=kinnso_internal.field_count(review_,'openCritical',999999);
  total:=kinnso_internal.field_count(s,'missed',6)+kinnso_internal.field_count(s,'withdrawn',6)+kinnso_internal.field_count(s,'unresolved',6);
  for e in select value from jsonb_array_elements(s->'editions') loop
    perform kinnso_internal.pilot_keys(e,keys_||array['editionId']);
    edition:=kinnso_internal.pilot_text(e,'editionId',36,36)::uuid;
    if edition=any(ids) or edition::text <> e->>'editionId' then raise exception 'INVALID'; end if;
    ids:=array_append(ids,edition);
    if not exists(select 1 from kinnso_internal.district_days d where d.id=edition and d.market=s->>'market' and d.published_at is not null
      and kinnso_internal.district_edition_run(d.first_id,d.second_id,d.published_at)=r.id) then raise exception 'CONFLICT'; end if;
    attempts:=0;
    foreach k in array keys_ loop attempts:=attempts+kinnso_internal.field_count(e,k,6); end loop;
    if attempts=0 then raise exception 'INVALID'; end if;
    unaided:=unaided+(e->>'observedUnaided')::integer;
    total:=total+attempts;
  end loop;
  if total<>6 then raise exception 'INVALID'; end if;
  if c->>'decision'='continue' and (critical>0 or unaided<(plan_->>'minimumUnaided')::integer) then raise exception 'CONFLICT'; end if;
  return jsonb_build_object('fieldEvidence',jsonb_build_object('plan',plan_,'summary',s,'actionOwner',owner_,'openCritical',critical));
end $$;
revoke all on function kinnso_internal.configure_district_field_plan(kinnso_internal.pilot_runs,jsonb),
  kinnso_internal.field_count(jsonb,text,integer),kinnso_internal.district_decision_evidence(kinnso_internal.pilot_runs,jsonb) from public,anon,authenticated,service_role;

-- Extend the existing audited dispatcher and insert into the original immutable decision snapshot.
do $$
declare dispatcher text:=pg_get_functiondef('public.admin_apply_kinnso_pilot_command(uuid,jsonb)'::regprocedure);
  decision_ text:=pg_get_functiondef('kinnso_internal.apply_walk_field_command(kinnso_internal.pilot_runs,jsonb)'::regprocedure);
  snapshot_ text:=pg_get_functiondef('kinnso_internal.pilot_snapshot(uuid)'::regprocedure);
  allowed text:='fields:=case kind'; validate_ text:='perform kinnso_internal.pilot_keys(p_command,fields);';
  dispatch_ text:='when ''assignWalkMarket'',''bindWalkApproval'',''decideWalkMarket'' then perform';
  insert_ text:='c->>''reason'',report);'; view_ text:='''ready'',kinnso_internal.pilot_begin_ready(r)';
begin
  if position(allowed in dispatcher)=0 or position(validate_ in dispatcher)=0 or position(dispatch_ in dispatcher)=0 or
    position(insert_ in decision_)=0 or position(view_ in snapshot_)=0 then raise exception 'Unsupported pilot function definitions'; end if;
  dispatcher:=replace(dispatcher,allowed,allowed || ' when ''configureDistrictFieldPlan'' then array[''type'',''runId'',''expectedRevision'',''firstDay'',''minimumUnaided'',''criteriaRef'']');
  dispatcher:=replace(dispatcher,validate_,'if kind=''decideWalkMarket'' and p_command ? ''fieldReview'' then fields:=array_append(fields,''fieldReview''); end if; '||validate_);
  execute replace(dispatcher,dispatch_,'when ''configureDistrictFieldPlan'' then perform kinnso_internal.configure_district_field_plan(r,p_command); '||dispatch_);
  execute replace(decision_,insert_,'c->>''reason'',report || kinnso_internal.district_decision_evidence(r,c));');
  execute replace(snapshot_,view_,'''fieldPlan'',case when public.is_active_ops_role(''admin'') then r.district_field_plan end,'||view_);
end $$;
notify pgrst,'reload schema';
