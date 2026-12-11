-- A field run shares the existing invitations, notices, actor checks and request ledger.
alter table kinnso_internal.pilot_runs add column run_type text not null default 'collaboration'
  check (run_type in ('collaboration','walk'));
alter table kinnso_internal.pilot_participants add column walk_slot boolean not null default false;
create function kinnso_internal.set_pilot_slot_type() returns trigger language plpgsql set search_path='' as $$
begin
  select run_type='walk' into strict new.walk_slot from kinnso_internal.pilot_runs where id=new.run_id;
  return new;
end $$;
create trigger pilot_slot_type before insert or update of run_id,walk_slot on kinnso_internal.pilot_participants
  for each row execute function kinnso_internal.set_pilot_slot_type();
drop index kinnso_internal.pilot_participants_required_slot_idx;
create unique index pilot_participants_required_slot_idx on kinnso_internal.pilot_participants(run_id,pilot_cohort_role)
  where not walk_slot and pilot_cohort_role<>'observer' and status<>'withdrawn';

create table kinnso_internal.pilot_walk_assignments (
  run_id uuid not null, participant_id uuid not null, market text not null check(market in ('west-kowloon','xinyi')),
  branch_id uuid references kinnso_internal.merchant_branches(id),
  primary key(run_id,participant_id,market),
  foreign key(run_id,participant_id) references kinnso_internal.pilot_participants(run_id,id)
);
create index pilot_walk_assigned_branch on kinnso_internal.pilot_walk_assignments(branch_id) where branch_id is not null;
create table kinnso_internal.pilot_walk_bindings (
  run_id uuid not null, participant_id uuid not null, market text not null,
  publication_id uuid not null references kinnso_internal.walk_publications(id),
  bound_at timestamptz not null default clock_timestamp(), ended_at timestamptz check(ended_at>=bound_at),
  primary key(run_id,publication_id),
  foreign key(run_id,participant_id,market) references kinnso_internal.pilot_walk_assignments(run_id,participant_id,market)
);
create unique index pilot_walk_current_slot on kinnso_internal.pilot_walk_bindings(run_id,participant_id) where ended_at is null;
create index pilot_walk_bound_approval on kinnso_internal.pilot_walk_bindings(publication_id);
create table kinnso_internal.pilot_walk_decisions (
  run_id uuid not null references kinnso_internal.pilot_runs(id), market text not null check(market in ('west-kowloon','xinyi')),
  decision text not null check(decision in ('continue','revise','stop')),
  reason text not null check(length(btrim(reason)) between 1 and 1000), snapshot jsonb not null,
  decided_at timestamptz not null default clock_timestamp(), primary key(run_id,market)
);
alter table kinnso_internal.pilot_walk_assignments enable row level security;
alter table kinnso_internal.pilot_walk_bindings enable row level security;
alter table kinnso_internal.pilot_walk_decisions enable row level security;
revoke all on kinnso_internal.pilot_walk_assignments,kinnso_internal.pilot_walk_bindings,kinnso_internal.pilot_walk_decisions from public,anon,authenticated,service_role;

create function kinnso_internal.end_walk_membership() returns trigger language plpgsql set search_path='' as $$
begin
 update kinnso_internal.pilot_walk_bindings set ended_at=clock_timestamp() where run_id=new.run_id and participant_id=new.id and ended_at is null;
 return new;
end $$;
create trigger end_withdrawn_walk_membership after update of status on kinnso_internal.pilot_participants
 for each row when(new.walk_slot and new.status='withdrawn' and old.status<>new.status) execute function kinnso_internal.end_walk_membership();

create function kinnso_internal.walk_branch_access(p_user uuid,p_branch uuid) returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from kinnso_internal.merchant_branches b join public.merchant_profiles m on m.id=b.merchant_id
    where b.id=p_branch and b.active and (m.user_id=p_user or exists(select 1 from kinnso_internal.merchant_members mm
    where mm.merchant_id=m.id and mm.active and mm.role='clerk' and mm.user_id=p_user and b.id=any(mm.branch_ids))))
$$;

create function kinnso_internal.walk_market_status(p_run uuid,p_market text) returns jsonb language sql stable set search_path='' as $$
  with assigned as (
    select a.*,p.role,p.status,p.user_id,p.consented_at from kinnso_internal.pilot_walk_assignments a
    join kinnso_internal.pilot_participants p on (p.run_id,p.id)=(a.run_id,a.participant_id)
    where a.run_id=p_run and a.market=p_market and p.status<>'withdrawn'
  ), walks as (
    select w.walk_id from kinnso_internal.pilot_walk_bindings b join kinnso_internal.walk_publications w on w.id=b.publication_id
    join assigned a on a.participant_id=b.participant_id and a.status in ('active','completed')
    where b.run_id=p_run and b.market=p_market and b.ended_at is null and w.status='approved' and w.article_slug is not null
  ), branches as (
    select distinct a.branch_id from assigned a where a.role='merchant' and a.status in ('active','completed')
      and kinnso_internal.walk_branch_access(a.user_id,a.branch_id)
  ), linked as (
    select distinct b.branch_id,n.expires_at from branches b join kinnso_internal.walk_shop_stops s using(branch_id)
    join walks w using(walk_id) left join kinnso_internal.branch_visitor_notes n using(branch_id)
  ) select jsonb_build_object('market',p_market,'creatorSlots',(select count(*) from assigned where role='creator'),
    'merchantSlots',(select count(*) from assigned where role='merchant'),'travellerSlots',(select count(*) from assigned where role='traveller'),
    'invited',(select count(*) from assigned a where exists(select 1 from kinnso_internal.pilot_invites i where i.participant_id=a.participant_id)),'consented',(select count(*) from assigned where consented_at is not null),
    'currentWalks',(select count(*) from walks),'linkedBranches',(select count(*) from linked),
    'currentNotes',(select count(*) from linked where expires_at>statement_timestamp()),
    'expiredBranchIds',coalesce((select jsonb_agg(branch_id order by branch_id) from linked where expires_at<=statement_timestamp()),'[]'::jsonb),
    'pendingReviews',(select count(*) from kinnso_internal.pilot_content_intakes i join assigned a on a.participant_id=i.creator_participant_id where i.run_id=p_run and i.status='submitted'))
$$;

-- Reports group consenting sessions by approval first. A visit on a new revision cannot convert an old save.
create function kinnso_internal.walk_window(p_run uuid,p_market text,p_from date,p_to date) returns jsonb language sql stable set search_path='' as $$
 with sessions as (
   select e.session_id,b.publication_id,min(e.recorded_at) filter(where e.phase='walk_saved') first_save,
     max(e.recorded_at) filter(where e.phase='walk_stop_visited') last_visit
   from kinnso_internal.pilot_walk_bindings b join kinnso_internal.pilot_events e on e.publication_id=b.publication_id
    and e.recorded_at>=b.bound_at and (b.ended_at is null or e.recorded_at<b.ended_at)
   where b.run_id=p_run and b.market=p_market and e.phase in ('walk_saved','walk_stop_visited')
    and e.recorded_at >= (p_from::timestamp at time zone 'UTC') and e.recorded_at < ((p_to+1)::timestamp at time zone 'UTC')
   group by e.session_id,b.publication_id
 ) select jsonb_build_object('from',p_from,'to',p_to,'savedSessions',count(distinct session_id) filter(where first_save is not null),
   'firstStopAfterSaveSessions',count(distinct session_id) filter(where last_visit>first_save)) from sessions
$$;
create function public.get_kinnso_walk_run_report(p_run_id uuid,p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r kinnso_internal.pilot_runs; result jsonb; begin
 perform kinnso_internal.pilot_actor();
 if not public.is_active_ops_role('admin') then raise exception 'FORBIDDEN'; end if;
 select * into r from kinnso_internal.pilot_runs where id=p_run_id and run_type='walk';
 if not found then raise exception 'NOT_FOUND'; end if;
 if p_from is null or p_to is null or p_to-p_from not between 0 and 365 then raise exception 'INVALID'; end if;
 select jsonb_agg((kinnso_internal.walk_market_status(r.id,m) - 'expiredBranchIds') || jsonb_build_object('window',kinnso_internal.walk_window(r.id,m,p_from,p_to),
   'comparison',kinnso_internal.walk_window(r.id,m,p_from-(p_to-p_from+1),p_from-1)) order by m) into result from unnest(array['west-kowloon','xinyi']) m;
 return jsonb_build_object('runId',r.id,'candidateReleaseSha',r.candidate_release_sha,'classification',r.data_classification,'generatedAt',statement_timestamp(),'markets',result);
end $$;
revoke all on function public.get_kinnso_walk_run_report(uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function public.get_kinnso_walk_run_report(uuid,date,date) to authenticated;

create function kinnso_internal.apply_walk_field_command(r kinnso_internal.pilot_runs,c jsonb) returns void language plpgsql set search_path='' as $$
declare market_ text:=c->>'market'; participant_ uuid:=(c->>'participantId')::uuid; branch_ uuid:=(c->>'branchId')::uuid;
  p kinnso_internal.pilot_participants; w kinnso_internal.walk_publications; report_ jsonb; from_ date; to_ date;
begin
 if r.run_type<>'walk' or market_ not in ('west-kowloon','xinyi') or r.revision<>(c->>'expectedRevision')::integer then raise exception 'CONFLICT'; end if;
 if participant_ is not null then
   select * into p from kinnso_internal.pilot_participants where run_id=r.id and id=participant_ and status not in ('withdrawn','completed') for update;
   if not found then raise exception 'NOT_FOUND'; end if;
 end if;
 case c->>'type'
 when 'assignWalkMarket' then
   if (branch_ is not null and (p.role<>'merchant' or not kinnso_internal.walk_branch_access(p.user_id,branch_))) or
     (p.role='creator' and exists(select 1 from kinnso_internal.pilot_walk_assignments where run_id=r.id and participant_id=p.id and market<>market_)) then raise exception 'CONFLICT'; end if;
   insert into kinnso_internal.pilot_walk_assignments(run_id,participant_id,market,branch_id) values(r.id,p.id,market_,branch_)
     on conflict(run_id,participant_id,market) do update set branch_id=excluded.branch_id;
 when 'bindWalkApproval' then
   if r.status<>'running' or p.role<>'creator' or p.status<>'active' or not exists(select 1 from kinnso_internal.pilot_walk_assignments where run_id=r.id and participant_id=p.id and market=market_) then raise exception 'CONFLICT'; end if;
   select wp.* into w from kinnso_internal.walk_publications wp join public.guides g on g.id=wp.guide_id
   join kinnso_internal.pilot_content_intakes i on i.run_id=r.id and i.guide_id=g.id and i.creator_participant_id=p.id
   where wp.id=(c->>'publicationId')::uuid and wp.status='approved' and wp.destination_slug=market_ and wp.article_slug is not null
     and g.creator_id=p.user_id and i.status='published' and i.reviewed_guide_version=wp.guide_version for share of wp,g,i;
   if not found then raise exception 'CONFLICT'; end if;
   update kinnso_internal.pilot_walk_bindings set ended_at=clock_timestamp() where run_id=r.id and participant_id=p.id and ended_at is null;
   insert into kinnso_internal.pilot_walk_bindings(run_id,participant_id,market,publication_id) values(r.id,p.id,market_,w.id);
 when 'decideWalkMarket' then
   from_:=(c->>'from')::date; to_:=(c->>'to')::date;
   if exists(select 1 from kinnso_internal.pilot_walk_decisions where run_id=r.id and market=market_) then raise exception 'CONFLICT'; end if;
   if (select count(distinct participant_id) from kinnso_internal.pilot_walk_bindings where run_id=r.id and market=market_)<2 then raise exception 'CONFLICT'; end if;
   if r.status<>'running' or to_ >= (statement_timestamp() at time zone 'UTC')::date or (r.data_classification='real' and to_ < (r.acceptance_started_at at time zone 'UTC')::date) then raise exception 'CONFLICT'; end if;
   report_:=public.get_kinnso_walk_run_report(r.id,from_,to_);
   insert into kinnso_internal.pilot_walk_decisions(run_id,market,decision,reason,snapshot) values(r.id,market_,c->>'decision',c->>'reason',report_);
 else raise exception 'INVALID'; end case;
 update kinnso_internal.pilot_runs set revision=revision+1,updated_at=clock_timestamp() where id=r.id;
end $$;

-- Extend the existing command dispatcher in place so all walk commands use the same locking, role checks, audit and replay ledger.
do $migration$
declare body text:=pg_get_functiondef('public.admin_apply_kinnso_pilot_command(uuid,jsonb)'::regprocedure);
begin
 body:=replace(body, 'fields:=case kind', $patch$fields:=case kind
 when 'assignWalkMarket' then array['type','runId','participantId','market','branch','expectedRevision']
 when 'bindWalkApproval' then array['type','runId','participantId','market','publicationId','expectedRevision']
 when 'decideWalkMarket' then array['type','runId','market','decision','reason','from','to','expectedRevision']$patch$);
 body:=replace(body, 'perform kinnso_internal.pilot_keys(p_command,fields);', $patch$if kind='createRun' and p_command ? 'runType' then fields:=array_append(fields,'runType'); end if;
 perform kinnso_internal.pilot_keys(p_command,fields);$patch$);
 body:=replace(body,'environment_origin,created_by_ops_member_id)','environment_origin,created_by_ops_member_id,run_type)');
 body:=replace(body,',v,m) returning * into r;', $patch$,v,m,coalesce(p_command->>'runType','collaboration')) returning * into r;$patch$);
 body:=replace(body,'  case kind', $patch$  case kind
  when 'assignWalkMarket','bindWalkApproval','decideWalkMarket' then perform kinnso_internal.apply_walk_field_command(r,p_command || jsonb_build_object('branchId',p_command->'branch'));$patch$);
 if position('perform kinnso_internal.apply_walk_field_command' in body)=0 or position('array_append(fields' in body)=0 or position('m,coalesce(p_command' in body)=0 then raise exception 'Unsupported pilot dispatcher'; end if;
 execute body;
end $migration$;

alter function kinnso_internal.pilot_begin_ready(kinnso_internal.pilot_runs) rename to pilot_collaboration_begin_ready;
create function kinnso_internal.pilot_begin_ready(r kinnso_internal.pilot_runs) returns boolean language sql stable set search_path='' as $$
 select kinnso_internal.pilot_collaboration_begin_ready(r) and (r.run_type<>'walk' or (
   (r.data_classification='synthetic' or exists(select 1 from kinnso_internal.pilot_runs s where s.id=r.synthetic_rehearsal_run_id and s.run_type='walk'))
   and not exists(select 1 from unnest(array['west-kowloon','xinyi']) m cross join lateral kinnso_internal.walk_market_status(r.id,m) f
     where (f->>'creatorSlots')::int<2 or (f->>'travellerSlots')::int<1 or (f->>'merchantSlots')::int<1)))
$$;
alter function kinnso_internal.pilot_execution_complete(uuid) rename to pilot_collaboration_execution_complete;
create function kinnso_internal.pilot_execution_complete(rid uuid) returns boolean language plpgsql stable set search_path='' as $$
begin
 if exists(select 1 from kinnso_internal.pilot_runs where id=rid and run_type='walk') then
   return (select count(*)=2 from kinnso_internal.pilot_walk_decisions where run_id=rid)
     and not exists(select 1 from unnest(array['west-kowloon','xinyi']) m where (select count(distinct participant_id) from kinnso_internal.pilot_walk_bindings where run_id=rid and market=m)<2)
     and not exists(select 1 from kinnso_internal.pilot_runs r join kinnso_internal.pilot_checks c on c.run_id=r.id where r.id=rid and r.data_classification='real' and c.code in ('physical_ios','physical_android','voiceover','nvda','privacy_support','alert_owner') and c.status<>'pass');
 end if;
 return kinnso_internal.pilot_collaboration_execution_complete(rid);
end $$;

alter function kinnso_internal.pilot_snapshot(uuid) rename to pilot_base_snapshot;
create function kinnso_internal.pilot_snapshot(p_run uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb:=kinnso_internal.pilot_base_snapshot(p_run); r kinnso_internal.pilot_runs; begin
 select * into r from kinnso_internal.pilot_runs where id=p_run;
 if r.run_type is distinct from 'walk' then return base; end if;
 return jsonb_set(base,'{run,runType}','"walk"') || jsonb_build_object('walk',jsonb_build_object(
   'ready',kinnso_internal.pilot_begin_ready(r),'complete',kinnso_internal.pilot_execution_complete(r.id),
   'markets',(select jsonb_agg(kinnso_internal.walk_market_status(r.id,m) order by m) from unnest(array['west-kowloon','xinyi']) m),
   'assignments',coalesce((select jsonb_agg(jsonb_build_object('participantId',participant_id,'market',market,'branchId',branch_id) order by market,participant_id) from kinnso_internal.pilot_walk_assignments where run_id=r.id),'[]'),
   'approvals',coalesce((select jsonb_agg(jsonb_build_object('publicationId',w.id,'participantId',a.participant_id,'market',a.market,'walkId',w.walk_id,'version',w.guide_version,'bound',exists(select 1 from kinnso_internal.pilot_walk_bindings b where b.run_id=r.id and b.publication_id=w.id)) order by w.approved_at)
     from kinnso_internal.pilot_walk_assignments a join kinnso_internal.pilot_content_intakes i on i.run_id=r.id and i.creator_participant_id=a.participant_id and i.status='published'
     join kinnso_internal.walk_publications w on w.guide_id=i.guide_id and w.status='approved' and w.guide_version=i.reviewed_guide_version and w.destination_slug=a.market and w.article_slug is not null where a.run_id=r.id),'[]'),
   'decisions',coalesce((select jsonb_agg(jsonb_build_object('market',market,'decision',decision,'reason',reason,'decidedAt',decided_at,'snapshot',snapshot) order by market) from kinnso_internal.pilot_walk_decisions where run_id=r.id),'[]')));
end $$;

alter function kinnso_internal.pilot_self_snapshot(kinnso_internal.pilot_runs,kinnso_internal.pilot_participants) rename to pilot_base_self_snapshot;
create function kinnso_internal.pilot_self_snapshot(r kinnso_internal.pilot_runs,p kinnso_internal.pilot_participants) returns jsonb language plpgsql stable set search_path='' as $$
declare base jsonb:=kinnso_internal.pilot_base_self_snapshot(r,p); begin
 if r.run_type is distinct from 'walk' then return base; end if;
 return jsonb_set(base,'{run,runType}','"walk"') || jsonb_build_object('walkAssignments',case when r.status='running' and p.status='active' and p.consented_at is not null then coalesce((
   select jsonb_agg(jsonb_build_object('market',a.market,'branchId',case when kinnso_internal.walk_branch_access(p.user_id,a.branch_id) then a.branch_id end,
   'walks',coalesce((select jsonb_agg(jsonb_build_object('walkId',w.walk_id,'title',g.title,'locale',w.locale) order by w.walk_id)
      from kinnso_internal.pilot_walk_bindings b join kinnso_internal.walk_publications w on w.id=b.publication_id and w.status='approved'
      join public.guides g on g.id=w.guide_id join kinnso_internal.pilot_participants cr on cr.id=b.participant_id and cr.status='active'
      where b.run_id=r.id and b.market=a.market and b.ended_at is null and (p.role<>'creator' or cr.id=p.id)),'[]')) order by a.market)
   from kinnso_internal.pilot_walk_assignments a where a.run_id=r.id and a.participant_id=p.id),'[]') else '[]'::jsonb end);
end $$;
revoke all on function kinnso_internal.end_walk_membership(), kinnso_internal.set_pilot_slot_type(), kinnso_internal.walk_branch_access(uuid,uuid),
  kinnso_internal.walk_market_status(uuid,text), kinnso_internal.walk_window(uuid,text,date,date),
  kinnso_internal.apply_walk_field_command(kinnso_internal.pilot_runs,jsonb),
  kinnso_internal.pilot_begin_ready(kinnso_internal.pilot_runs), kinnso_internal.pilot_execution_complete(uuid),
  kinnso_internal.pilot_snapshot(uuid),kinnso_internal.pilot_self_snapshot(kinnso_internal.pilot_runs,kinnso_internal.pilot_participants)
  from public, anon, authenticated, service_role;
notify pgrst,'reload schema';
