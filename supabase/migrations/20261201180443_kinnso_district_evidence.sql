-- District-day evidence: an immutable connector scope for support, and the cohort
-- figures Operations confirms for the two-walk day.
--
-- The district-day edition names two immutable walk approvals and the reviewed
-- connecting leg. Its pilot cohort is therefore not a new entity: it is the walk
-- run whose active bindings produced the two approvals. Everything below derives
-- that run from `pilot_walk_bindings` instead of accepting a run id from a browser.
--
-- Measurement stays inside the existing consented walk pipeline:
--   * saving the day into a trip records one `district_day_saved` event;
--   * checking off the exact second walk's first stop occurrence records one
--     `district_second_walk_started` event. The occurrence id is stored with the
--     adopted trip, so reordering stops cannot move the measured boundary.
-- Synthetic runs never emit either event. Local runs are created as synthetic by
-- the pilot command interface, so they cannot leak into real cohort figures.

-- ---------------------------------------------------------------------------
-- Run attribution and consented cohort events
-- ---------------------------------------------------------------------------

alter table kinnso_internal.pilot_events add column if not exists run_id uuid;
create index if not exists pilot_events_run
  on kinnso_internal.pilot_events(run_id,phase,recorded_at) where run_id is not null;

do $district_pilot_phases$
declare phase_definition text;
begin
  select pg_catalog.pg_get_constraintdef(c.oid) into phase_definition
  from pg_catalog.pg_constraint c
  where c.conrelid='kinnso_internal.pilot_events'::regclass and c.conname='pilot_events_phase_check';
  if phase_definition is null then raise exception 'Missing pilot event phase check'; end if;
  if position('district_day_saved' in phase_definition)=0 then
    alter table kinnso_internal.pilot_events drop constraint pilot_events_phase_check;
    alter table kinnso_internal.pilot_events add constraint pilot_events_phase_check check
      (phase in ('guide_viewed','started','confirmed','adopted','edited','read','reopen_attempt','reopened',
        'experience_referral','merchant_referral','walk_viewed','walk_saved','walk_stop_visited','walk_completed',
        'walk_trip_copy','district_day_saved','district_second_walk_started'));
  end if;
end $district_pilot_phases$;

-- One run per district edition. Both exact approvals must be actively bound in
-- the same market and run, but the binding dates are not part of the contract: a
-- re-approval can be bound before the other creator's approval without changing
-- which run serves the day. More than one matching run is ambiguous and yields no
-- cohort (fail closed) rather than attributing evidence to a guess.
create function kinnso_internal.district_run(p_first uuid,p_second uuid) returns uuid
language sql stable set search_path='' as $$
  with matches as (
    select b1.run_id
    from kinnso_internal.pilot_walk_bindings b1
    join kinnso_internal.pilot_walk_bindings b2
      on b2.run_id=b1.run_id and b2.market=b1.market and b2.publication_id=p_second
    join kinnso_internal.pilot_runs r on r.id=b1.run_id and r.run_type='walk'
    where b1.publication_id=p_first and b1.ended_at is null and b2.ended_at is null
      and p_first<>p_second
  ) select case when count(*)=1 then (array_agg(run_id))[1] end from matches
$$;
revoke all on function kinnso_internal.district_run(uuid,uuid) from public,anon,authenticated,service_role;

-- Historical connector cases still belong to the run that originally bound the
-- edition's two approvals, even after one source was replaced and its binding
-- ended. This is used only by support: adoption and check-in require the active
-- binding above because both act on the currently served edition.
create function kinnso_internal.district_edition_run(p_first uuid,p_second uuid) returns uuid
language sql stable set search_path='' as $$
  with matches as (
    select b1.run_id
    from kinnso_internal.pilot_walk_bindings b1
    join kinnso_internal.pilot_walk_bindings b2
      on b2.run_id=b1.run_id and b2.market=b1.market and b2.publication_id=p_second
    join kinnso_internal.pilot_runs r on r.id=b1.run_id and r.run_type='walk'
    where b1.publication_id=p_first and p_first<>p_second
  ) select case when count(*)=1 then (array_agg(run_id))[1] end from matches
$$;
revoke all on function kinnso_internal.district_edition_run(uuid,uuid) from public,anon,authenticated,service_role;

-- A saved district day is one event per trip. The session id is derived from the
-- trip so a later check-in can be paired without exposing a browser session.
create function kinnso_internal.record_district_day_saved() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_owner uuid;
  v_run uuid;
  v_run_row kinnso_internal.pilot_runs;
  v_publication kinnso_internal.walk_publications;
  v_scope text;
  v_session uuid;
begin
  select t.owner_user_id into v_owner from public.trips t where t.id=new.trip_id;
  if v_owner is null then return new; end if;
  v_run:=kinnso_internal.district_run(new.first_publication_id,new.second_publication_id);
  if v_run is null then return new; end if;
  select * into v_run_row from kinnso_internal.pilot_runs where id=v_run;
  -- Only a running, real walk run contributes cohort evidence.
  if not found or v_run_row.status<>'running' or v_run_row.data_classification<>'real' then return new; end if;
  if not exists(
    select 1 from kinnso_internal.pilot_walk_assignments a
    join kinnso_internal.pilot_participants p on (p.run_id,p.id)=(a.run_id,a.participant_id)
    where a.run_id=v_run and a.market=new.market and p.user_id=v_owner
      and p.role='traveller' and p.status='active' and p.consented_at is not null
  ) then return new; end if;
  select * into v_publication from kinnso_internal.walk_publications where id=new.first_publication_id;
  if not found then return new; end if;
  v_scope:=kinnso_internal.request_digest(v_owner::text);
  v_session:=md5('district:'||new.trip_id::text)::uuid;
  -- Optional measurement must never roll back the traveller's durable save.
  begin
    insert into kinnso_internal.pilot_events(scope_digest,phase,request_id,flow_id,session_id,guide_id,
      actor_digest,trip_digest,walk_id,walk_version,publication_id,run_id,payload_digest,recorded_at)
    values(v_scope,'district_day_saved',md5('district-save:'||new.trip_id::text)::uuid,v_session,v_session,
      v_publication.guide_id,v_scope,kinnso_internal.request_digest(new.trip_id::text),
      v_publication.walk_id,v_publication.guide_version,v_publication.id,v_run,
      kinnso_internal.request_digest(jsonb_build_object('phase','district_day_saved','tripId',new.trip_id,
        'editionId',new.edition_id,'runId',v_run)::text),clock_timestamp())
    on conflict (scope_digest,phase,request_id) do nothing;
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function kinnso_internal.record_district_day_saved() from public,anon,authenticated,service_role;
drop trigger if exists district_day_saved on kinnso_internal.trip_district_days;
create trigger district_day_saved
  after insert on kinnso_internal.trip_district_days
  for each row execute function kinnso_internal.record_district_day_saved();

-- The second walk starts when the traveller checks the exact occurrence the
-- reviewed connector arrives at. Reordering or renaming stops does not move that
-- occurrence; deleting a boundary stop removes the district row and is not an event.
-- A repeated visited -> pending -> visited cycle stays one recorded start.
create function kinnso_internal.record_district_second_walk() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_day kinnso_internal.trip_district_days;
  v_saved kinnso_internal.pilot_events;
  v_run kinnso_internal.pilot_runs;
  v_publication kinnso_internal.walk_publications;
  v_owner uuid;
  v_scope text;
begin
  if new.state<>'visited' then return new; end if;
  select * into v_day from kinnso_internal.trip_district_days where trip_id=new.trip_id;
  if not found then return new; end if;
  -- A removed boundary stop keeps the provenance row but never matches a visit.
  if v_day.before_stop_id is distinct from new.stop_id then return new; end if;
  select t.owner_user_id into v_owner from public.trips t where t.id=new.trip_id;
  if v_owner is null then return new; end if;
  v_scope:=kinnso_internal.request_digest(v_owner::text);
  select * into v_saved from kinnso_internal.pilot_events
    where phase='district_day_saved' and run_id is not null
      and session_id=md5('district:'||new.trip_id::text)::uuid and scope_digest=v_scope;
  if not found then return new; end if;
  -- Re-verify eligibility at check-in instead of trusting the earlier save: a
  -- paused/completed run, a synthetic run or a withdrawn/non-consenting traveller
  -- must not add a check-in to real cohort figures.
  select * into v_run from kinnso_internal.pilot_runs where id=v_saved.run_id;
  if not found or v_run.status<>'running' or v_run.data_classification<>'real' then return new; end if;
  if not exists(
    select 1 from kinnso_internal.pilot_walk_assignments assignment
    join kinnso_internal.pilot_participants p on (p.run_id,p.id)=(assignment.run_id,assignment.participant_id)
    where assignment.run_id=v_run.id and assignment.market=v_day.market and p.user_id=v_owner
      and p.role='traveller' and p.status in ('active','completed') and p.consented_at is not null
  ) then return new; end if;
  select * into v_publication from kinnso_internal.walk_publications where id=v_day.second_publication_id;
  if not found then return new; end if;
  -- Optional measurement must never roll back the traveller's visit command.
  begin
    insert into kinnso_internal.pilot_events(scope_digest,phase,request_id,flow_id,session_id,guide_id,
      actor_digest,trip_digest,walk_id,walk_version,publication_id,run_id,payload_digest,recorded_at)
    values(v_saved.scope_digest,'district_second_walk_started',md5('district-start:'||new.trip_id::text)::uuid,
      v_saved.flow_id,v_saved.session_id,v_publication.guide_id,v_saved.actor_digest,
      kinnso_internal.request_digest(new.trip_id::text),v_publication.walk_id,v_publication.guide_version,
      v_publication.id,v_saved.run_id,
      kinnso_internal.request_digest(jsonb_build_object('phase','district_second_walk_started',
        'tripId',new.trip_id,'stopId',new.stop_id,'runId',v_saved.run_id)::text),clock_timestamp())
    on conflict (scope_digest,phase,request_id) do nothing;
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function kinnso_internal.record_district_second_walk() from public,anon,authenticated,service_role;
drop trigger if exists district_second_walk on kinnso_internal.trip_stop_progress;
create trigger district_second_walk
  after insert or update of state on kinnso_internal.trip_stop_progress
  for each row execute function kinnso_internal.record_district_second_walk();

-- Planned report window and frozen figures. Market membership comes from the
-- attributed approval, never from the run alone (one walk run covers two markets).
-- Both figures count distinct consented travellers. A start counts only when its
-- own trip session saved the same edition earlier in this same interval, so the
-- numerator is a subset of the denominator.
create or replace function kinnso_internal.walk_window(p_run uuid,p_market text,p_from date,p_to date)
returns jsonb language sql stable set search_path='' as $$
  with sessions as (
    select e.session_id,b.publication_id,min(e.recorded_at) filter(where e.phase='walk_saved') first_save,
      max(e.recorded_at) filter(where e.phase='walk_stop_visited') last_visit
    from kinnso_internal.pilot_walk_bindings b join kinnso_internal.pilot_events e on e.publication_id=b.publication_id
      and e.recorded_at>=b.bound_at and (b.ended_at is null or e.recorded_at<b.ended_at)
    where b.run_id=p_run and b.market=p_market and e.phase in ('walk_saved','walk_stop_visited')
      and e.recorded_at >= (p_from::timestamp at time zone 'UTC') and e.recorded_at < ((p_to+1)::timestamp at time zone 'UTC')
    group by e.session_id,b.publication_id
  ), district_saves as (
    select e.actor_digest,e.session_id,min(e.recorded_at) saved_at
    from kinnso_internal.pilot_events e
    join kinnso_internal.walk_publications w on w.id=e.publication_id
    where e.phase='district_day_saved' and e.run_id=p_run and w.destination_slug=p_market
      and e.actor_digest is not null
      and e.recorded_at >= (p_from::timestamp at time zone 'UTC') and e.recorded_at < ((p_to+1)::timestamp at time zone 'UTC')
    group by e.actor_digest,e.session_id
  ), district_starts as (
    select e.actor_digest,e.session_id,min(e.recorded_at) started_at
    from kinnso_internal.pilot_events e
    join kinnso_internal.walk_publications w on w.id=e.publication_id
    where e.phase='district_second_walk_started' and e.run_id=p_run and w.destination_slug=p_market
      and e.actor_digest is not null
      and e.recorded_at >= (p_from::timestamp at time zone 'UTC') and e.recorded_at < ((p_to+1)::timestamp at time zone 'UTC')
    group by e.actor_digest,e.session_id
  ), district as (
    select (select count(distinct actor_digest) from district_saves) district_saves,
      (select count(distinct s.actor_digest) from district_saves s
        where exists(select 1 from district_starts t
          where t.session_id=s.session_id and t.actor_digest=s.actor_digest and t.started_at>s.saved_at)) district_starts
  )
  select jsonb_build_object('from',p_from,'to',p_to,
    'savedSessions',(select count(distinct session_id) from sessions where first_save is not null),
    'firstStopAfterSaveSessions',(select count(distinct session_id) from sessions where last_visit>first_save),
    'districtDaySaves',district.district_saves,
    'districtSecondWalkStarts',district.district_starts,
    'districtSecondWalkStartRate',case when district.district_saves=0 then null
      else round(district.district_starts::numeric/district.district_saves,4) end)
  from district
$$;
revoke all on function kinnso_internal.walk_window(uuid,text,date,date) from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Connector support context and replacement review
-- ---------------------------------------------------------------------------

-- The edition snapshot is resolved once, server-side. A traveller sends only the
-- edition id and category; the connector, both approvals and the run are read from
-- the stored reviewed edition, so a stale or hand-written payload cannot move a
-- case to another market, route or cohort.
create function kinnso_internal.district_support_context(p_actor uuid,c jsonb) returns jsonb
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
  -- Prefer the active serving run, then the run that originally bound this
  -- edition's approvals (one source may have been replaced since publication).
  v_run_id:=coalesce(kinnso_internal.district_run(v_day.first_id,v_day.second_id),
    kinnso_internal.district_edition_run(v_day.first_id,v_day.second_id));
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

-- A replacement must be the live edition that descends from the reported one. The
-- predecessor chain keeps a non-immediate successor valid while rejecting a newer
-- edition for another market or a parallel branch.
create function kinnso_internal.district_replacement(context jsonb,replacement uuid) returns jsonb
language plpgsql set search_path='' as $$
declare
  original kinnso_internal.district_days;
  successor kinnso_internal.district_days;
  chained boolean;
begin
  if context is null or replacement is null or context->>'id' is null then raise exception 'invalid_review'; end if;
  select * into original from kinnso_internal.district_days where id=(context->>'id')::uuid;
  select * into successor from kinnso_internal.district_days where id=replacement;
  if not found or original.id is null or successor.id=original.id
    or successor.market<>original.market or successor.published_at is null or successor.suspended
    or original.published_at is null or successor.published_at<=original.published_at then
    raise exception 'invalid_review';
  end if;
  -- The successor must be the edition the public reader currently serves for this
  -- market, and its two approvals must resolve to the same pilot run as the case.
  -- A parallel edition or another run's edition is not a correction of this case.
  if (public.get_kinnso_district_day(successor.market)->>'id') is distinct from successor.id::text then
    raise exception 'invalid_review';
  end if;
  if kinnso_internal.district_run(successor.first_id,successor.second_id)
    is distinct from (context->>'runId')::uuid then raise exception 'invalid_review'; end if;
  with recursive lineage as (
    select d.id,d.predecessor from kinnso_internal.district_days d where d.id=successor.id
    union all
    select d.id,d.predecessor from kinnso_internal.district_days d join lineage l on d.id=l.predecessor
  ) select exists(select 1 from lineage where id=original.id) into chained;
  if not chained then raise exception 'invalid_review'; end if;
  return context || jsonb_build_object('replacementId',successor.id);
end $$;
revoke all on function kinnso_internal.district_replacement(jsonb,uuid) from public,anon,authenticated,service_role;

-- Keep the existing walk replacement unchanged and dispatch district contexts to
-- the reviewed-edition rule. The support writer already calls this function for a
-- resolved review, so no second writer patch is needed for replacement.
create or replace function kinnso_internal.walk_replacement(context jsonb,replacement uuid) returns jsonb
language plpgsql set search_path='' as $$
begin
  if context is null then raise exception 'invalid_review'; end if;
  if context->>'type'='district' then return kinnso_internal.district_replacement(context,replacement); end if;
  if not exists(select 1 from kinnso_internal.walk_publications w
   join kinnso_internal.pilot_walk_bindings b on b.publication_id=w.id where b.run_id=(context->>'runId')::uuid
   and b.market=context->>'market' and w.walk_id=context->>'walkId' and w.id=replacement and w.status='approved'
   and w.guide_id=(select original.guide_id from kinnso_internal.walk_publications original where original.id=(context->>'id')::uuid)
   and b.ended_at is null and w.guide_version>(context->>'guideVersion')::int for share of b,w) then raise exception 'invalid_review'; end if;
  return context || jsonb_build_object('replacementId',replacement);
end $$;
revoke all on function kinnso_internal.walk_replacement(jsonb,uuid) from public,anon,authenticated,service_role;

-- Preserve the reviewed writer and receipt reader; only route district create
-- contexts to the resolver above. The writer stores both context shapes in its
-- existing walk_context column, so the private listing and command digest stay
-- byte-compatible with walk support.
do $district_support_dispatch$
declare
  writer text:=pg_get_functiondef('public.apply_kinnso_support_command(uuid,jsonb)'::regprocedure);
  receipt text:=pg_get_functiondef('public.get_kinnso_support_request_receipt(uuid,jsonb)'::regprocedure);
  writer_anchor text:='; elsif p_command?''context''and jsonb_typeof';
  writer_branch text:='; elsif p_command#>>''{context,type}''=''district'' then walk_case:=kinnso_internal.district_support_context(a,p_command->''context''); elsif p_command?''context''and jsonb_typeof';
  receipt_anchor text:='; elsif kind=''create''and p_command?''context''';
  receipt_branch text:='; elsif kind=''create'' and p_command#>>''{context,type}''=''district'' then perform kinnso_internal.district_support_context(a,p_command->''context''); elsif kind=''create''and p_command?''context''';
begin
  if position('walk_support_context' in writer)=0 then
    raise exception 'Unexpected support writer';
  end if;
  if position('district_support_context' in writer)=0 then
    if position(writer_anchor in writer)=0 then raise exception 'Unexpected support context anchor'; end if;
    writer:=replace(writer,writer_anchor,writer_branch);
  end if;
  if position('district_support_context' in receipt)=0 then
    if position(receipt_anchor in receipt)=0 then raise exception 'Unexpected support receipt anchor'; end if;
    receipt:=replace(receipt,receipt_anchor,receipt_branch);
  end if;
  execute writer; execute receipt;
end $district_support_dispatch$;

-- Connector cases are counted separately from route cases, and only typed walk
-- contexts feed the route figure. Coverage is still read at report generation,
-- before the existing digest and immutable decision snapshot.
create or replace function kinnso_internal.walk_field_coverage(run_id uuid,market text) returns jsonb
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
      and c.walk_context->>'type'='walk' and c.walk_context->>'runId'=$1::text
      and c.walk_context->>'market'=$2 and c.status<>'resolved'
  ), 'openConnectorProblems',(
    select count(*) from kinnso_internal.support_cases c where c.walk_context is not null
      and c.walk_context->>'type'='district' and c.walk_context->>'runId'=$1::text
      and c.walk_context->>'market'=$2 and c.status<>'resolved'
  ));
$$;
revoke all on function kinnso_internal.walk_field_coverage(uuid,text) from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
