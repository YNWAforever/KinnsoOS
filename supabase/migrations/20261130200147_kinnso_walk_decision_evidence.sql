-- Operations confirms the figures it actually saw, including coverage that can change without a run revision.
create or replace function public.get_kinnso_walk_run_report(p_run_id uuid,p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r kinnso_internal.pilot_runs; markets jsonb; report jsonb;
begin
 perform kinnso_internal.pilot_actor();
 if not public.is_active_ops_role('admin') then raise exception 'FORBIDDEN'; end if;
 select * into r from kinnso_internal.pilot_runs where id=p_run_id and run_type='walk';
 if not found then raise exception 'NOT_FOUND'; end if;
 if p_from is null or p_to is null or p_to-p_from not between 0 and 365 then raise exception 'INVALID'; end if;
 select jsonb_agg((kinnso_internal.walk_market_status(r.id,m)-'expiredBranchIds') || jsonb_build_object(
   'window',kinnso_internal.walk_window(r.id,m,p_from,p_to),
   'comparison',kinnso_internal.walk_window(r.id,m,p_from-(p_to-p_from+1),p_from-1)) order by m)
 into markets from unnest(array['west-kowloon','xinyi']) m;
 report:=jsonb_build_object('runId',r.id,'candidateReleaseSha',r.candidate_release_sha,'classification',r.data_classification,'markets',markets);
 return report || jsonb_build_object('generatedAt',statement_timestamp(),'reportDigest',encode(extensions.digest(report::text,'sha256'),'hex'));
end $$;

alter function kinnso_internal.apply_walk_field_command(kinnso_internal.pilot_runs,jsonb) rename to apply_walk_assignment_command;
create function kinnso_internal.apply_walk_field_command(r kinnso_internal.pilot_runs,c jsonb) returns void language plpgsql set search_path='' as $$
declare market_ text:=c->>'market'; report jsonb; last_day date;
begin
 if c->>'type'='bindWalkApproval' and not exists(
   select 1 from kinnso_internal.walk_publications w join public.guide_versions v on v.guide_id=w.guide_id and v.version=w.guide_version
   where w.id=(c->>'publicationId')::uuid and w.locale=case market_ when 'xinyi' then 'zh-tw' else 'zh-hk' end
   and (select count(*) from kinnso_internal.walk_stops(v.content))=3
 ) then raise exception 'CONFLICT'; end if;
 if c->>'type'<>'decideWalkMarket' then perform kinnso_internal.apply_walk_assignment_command(r,c); return; end if;
 last_day:=(c->>'to')::date;
 if r.run_type<>'walk' or r.status<>'running' or r.revision<>(c->>'expectedRevision')::integer
   or market_ not in ('west-kowloon','xinyi') or last_day >= (statement_timestamp() at time zone 'UTC')::date
   or (r.data_classification='real' and last_day < (r.acceptance_started_at at time zone 'UTC')::date)
   or exists(select 1 from kinnso_internal.pilot_walk_decisions where run_id=r.id and market=market_)
   or (select count(distinct participant_id) from kinnso_internal.pilot_walk_bindings where run_id=r.id and market=market_)<2
 then raise exception 'CONFLICT'; end if;
 -- Expired notes and revoked walks still establish earlier participation. Their current coverage remains visible in the report.
 if not exists(select 1 from kinnso_internal.pilot_walk_assignments a join kinnso_internal.pilot_participants p on p.id=a.participant_id
   where a.run_id=r.id and a.market=market_ and p.role='traveller' and p.consented_at is not null and p.status in ('active','completed'))
 or not exists(select 1 from kinnso_internal.pilot_walk_assignments a join kinnso_internal.pilot_participants p on p.id=a.participant_id
   join kinnso_internal.branch_visitor_notes n on n.branch_id=a.branch_id and n.revision>0
   join kinnso_internal.walk_shop_stops s on s.branch_id=a.branch_id join kinnso_internal.walk_publications w on w.walk_id=s.walk_id
   join kinnso_internal.pilot_walk_bindings b on b.publication_id=w.id and b.run_id=a.run_id and b.market=a.market
   where a.run_id=r.id and a.market=market_ and p.role='merchant' and p.consented_at is not null and kinnso_internal.walk_branch_access(p.user_id,a.branch_id))
 then raise exception 'CONFLICT'; end if;
 report:=public.get_kinnso_walk_run_report(r.id,(c->>'from')::date,last_day);
 if report->>'reportDigest' is distinct from c->>'reportDigest' then raise exception 'CONFLICT'; end if;
 insert into kinnso_internal.pilot_walk_decisions(run_id,market,decision,reason,snapshot) values(r.id,market_,c->>'decision',c->>'reason',report);
 update kinnso_internal.pilot_runs set revision=revision+1,updated_at=clock_timestamp() where id=r.id;
end $$;
revoke all on function kinnso_internal.apply_walk_field_command(kinnso_internal.pilot_runs,jsonb) from public,anon,authenticated,service_role;
do $$
declare body text:=pg_get_functiondef('public.admin_apply_kinnso_pilot_command(uuid,jsonb)'::regprocedure);
 old_fields text:='''decision'',''reason'',''from'',''to'',''expectedRevision''';
begin
 if position(old_fields in body)=0 then raise exception 'Unsupported market decision fields'; end if;
 execute replace(body,old_fields,old_fields||',''reportDigest''');
end $$;
notify pgrst,'reload schema';
