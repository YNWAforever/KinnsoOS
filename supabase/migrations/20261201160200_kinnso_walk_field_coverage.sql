-- Coverage is measured at report generation, before the existing digest and immutable decision snapshot.
create function kinnso_internal.walk_field_coverage(run_id uuid, market text) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('fieldCheckedWalks',(
  select count(distinct w.walk_id) from kinnso_internal.pilot_walk_bindings b
  join kinnso_internal.walk_publications w on w.id=b.publication_id
  join public.guide_versions v on (v.guide_id,v.version)=(w.guide_id,w.guide_version)
  join kinnso_internal.pilot_participants p on (p.run_id,p.id)=(b.run_id,b.participant_id)
  where b.run_id=$1 and b.market=$2 and b.ended_at is null and w.status='approved' and w.article_slug is not null
    and p.status in ('active','completed') and v.withdrawn_at is null
    and v.content#>>'{days,0,fieldDirections,legs,0,access}' in ('observed','barrier')
    and v.content#>>'{days,0,fieldDirections,legs,1,access}' in ('observed','barrier')
 ), 'openRouteProblems',(
  select count(*) from kinnso_internal.support_cases c where c.walk_context is not null
   and c.walk_context->>'runId'=$1::text and c.walk_context->>'market'=$2 and c.status<>'resolved'
  ));
$$;
do $$
declare body text:=pg_get_functiondef('public.get_kinnso_walk_run_report(uuid,date,date)'::regprocedure);
 marker text:='(kinnso_internal.walk_market_status(r.id,m)-''expiredBranchIds'')';
begin
 if position(marker in body)=0 then raise exception 'Unexpected report projection'; end if;
 execute replace(body,marker,marker||' || kinnso_internal.walk_field_coverage(r.id,m)');
end $$;
revoke all on function kinnso_internal.walk_field_coverage(uuid,text) from public,anon,authenticated,service_role;
