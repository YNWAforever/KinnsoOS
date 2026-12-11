import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

// District evidence must count only real, consented, correctly attributed arrivals.
// Every fixture runs inside one transaction that is rolled back in full: no run,
// publication, participant, trip, progress row or pilot event survives the test.
test('district evidence measures real consented arrivals and reports an honest funnel', () => {
  const {identity:{dbId}} = verifyTestTarget();
  const sql = String.raw`begin;
create function pg_temp.expect(p_actual bigint,p_expected bigint,p_label text) returns void
language plpgsql as $f$
begin
  if p_actual is distinct from p_expected then
    raise exception 'district measurement: %, expected %, got %',p_label,p_expected,p_actual;
  end if;
end $f$;

create function pg_temp.expect_rate(p_report jsonb,p_expected numeric,p_label text) returns void
language plpgsql as $f$
begin
  if (p_report->>'districtSecondWalkStartRate') is null then
    raise exception 'district measurement: % rate is null, expected %',p_label,p_expected;
  end if;
  if (p_report->>'districtSecondWalkStartRate')::numeric <> p_expected then
    raise exception 'district measurement: % rate expected % got %',p_label,p_expected,
      p_report->>'districtSecondWalkStartRate';
  end if;
end $f$;

create function pg_temp.expect_no_rate(p_report jsonb,p_label text) returns void
language plpgsql as $f$
begin
  if not (p_report ? 'districtDaySaves' and p_report ? 'districtSecondWalkStarts') then
    raise exception 'district measurement: % report is missing the district figures',p_label;
  end if;
  if (p_report->>'districtSecondWalkStartRate') is not null then
    raise exception 'district measurement: % must report no rate at a zero denominator, got %',
      p_label,p_report->>'districtSecondWalkStartRate';
  end if;
  if (p_report->>'districtDaySaves')::bigint <> 0 or (p_report->>'districtSecondWalkStarts')::bigint <> 0 then
    raise exception 'district measurement: % reported figures at a zero denominator',p_label;
  end if;
end $f$;

-- A saved district day: one day, the connector origin, the connector arrival and an
-- unrelated stop the traveller can check in by mistake.
create function pg_temp.district_trip_fixture(p_owner uuid,p_market text,p_first uuid,p_second uuid)
returns table(r_trip_id uuid,r_after_stop_id uuid,r_before_stop_id uuid,r_other_stop_id uuid)
language plpgsql as $f$
declare
  v_trip uuid := gen_random_uuid(); v_day uuid := gen_random_uuid();
  v_after uuid := gen_random_uuid(); v_before uuid := gen_random_uuid(); v_other uuid := gen_random_uuid();
begin
  insert into public.trips(id,owner_user_id,title,timezone,head_revision_no)
  values(v_trip,p_owner,'District day fixture',
    case when p_market='west-kowloon' then 'Asia/Hong_Kong' else 'Asia/Taipei' end,1);
  insert into public.trip_days(id,trip_id,day_offset,title) values(v_day,v_trip,0,'Day 1');
  insert into public.trip_stops(id,trip_id,trip_day_id,position,title,origin) values
    (v_other,v_trip,v_day,0,'Other stop','authored'),
    (v_after,v_trip,v_day,1,'First walk end','authored'),
    (v_before,v_trip,v_day,2,'Second walk start','authored');
  insert into kinnso_internal.trip_district_days(trip_id,edition_id,market,connection,
    first_guide_id,second_guide_id,first_publication_id,second_publication_id,after_stop_id,before_stop_id)
  values(v_trip,gen_random_uuid(),p_market,
    '{"from":"a","to":"b","directions":"Cross the covered walkway.","arrival":"Arrive at the pier ramp.",'
    '"access":"Step-free.","checkedOn":"2026-11-28","minutes":9}'::jsonb,
    p_first,p_second,p_first,p_second,v_after,v_before);
  return query select v_trip,v_after,v_before,v_other;
end $f$;

create function pg_temp.mark_visited(p_trip uuid,p_stop uuid,p_state text) returns void
language plpgsql as $f$
declare v_owner uuid;
begin
  select owner_user_id into v_owner from public.trips where id=p_trip;
  insert into kinnso_internal.trip_progress_heads(trip_id,owner_id,progress_revision)
    values(p_trip,v_owner,0) on conflict (trip_id) do nothing;
  insert into kinnso_internal.trip_stop_progress(trip_id,stop_id,state) values(p_trip,p_stop,p_state)
    on conflict (trip_id,stop_id) do update set state=excluded.state;
end $f$;

do $$
declare
  ops_member uuid := gen_random_uuid();
  synth_run uuid := gen_random_uuid(); real_run uuid := gen_random_uuid();
  ops_user uuid; creator uuid;
  ha1 uuid; ha2 uuid; ha3 uuid; ha4 uuid; hb1 uuid; hb2 uuid; hsa1 uuid; hsa2 uuid;
  sa1 uuid := gen_random_uuid(); sa2 uuid := gen_random_uuid();
  pa1 uuid := gen_random_uuid(); pa2 uuid := gen_random_uuid();
  pa3 uuid := gen_random_uuid(); pa4 uuid := gen_random_uuid();
  pb1 uuid := gen_random_uuid(); pb2 uuid := gen_random_uuid();
  g1 uuid := gen_random_uuid(); g2 uuid := gen_random_uuid(); g3 uuid := gen_random_uuid(); g4 uuid := gen_random_uuid();
  g5 uuid := gen_random_uuid(); g6 uuid := gen_random_uuid(); g7 uuid := gen_random_uuid(); g8 uuid := gen_random_uuid();
  p1 uuid := gen_random_uuid(); p2 uuid := gen_random_uuid(); p3 uuid := gen_random_uuid(); p4 uuid := gen_random_uuid();
  p5 uuid := gen_random_uuid(); p6 uuid := gen_random_uuid();
  ps1 uuid := gen_random_uuid(); ps2 uuid := gen_random_uuid();
  t1 uuid; a1 uuid; b1 uuid; o1 uuid;
  t2 uuid; b2 uuid; t3 uuid;
  t4 uuid; b4 uuid;
  t5 uuid; d2 uuid; v_rows bigint;
  v_today date; r jsonb;
begin
  select gen_random_uuid() into ops_user;
  select gen_random_uuid() into creator;
  select gen_random_uuid() into ha1;
  select gen_random_uuid() into ha2;
  select gen_random_uuid() into ha3;
  select gen_random_uuid() into ha4;
  select gen_random_uuid() into hb1;
  select gen_random_uuid() into hb2;
  select gen_random_uuid() into hsa1;
  select gen_random_uuid() into hsa2;

  insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
  select u,u||'@district-measurement.test',now(),'{}','{}'
  from unnest(array[ops_user,creator,ha1,ha2,ha3,ha4,hb1,hb2,hsa1,hsa2]) u;
  insert into auth.sessions(id,user_id,created_at,updated_at) values
    (ha1,ha1,now(),now()), (ha2,ha2,now(),now()), (ops_user,ops_user,now(),now());

  insert into public.kinnso_ops_members(id,user_id,display_name,status,role)
  values(ops_member,ops_user,'District measurement ops','active','admin');
  insert into public.destinations(slug,name,status,published_at) values
    ('west-kowloon','West Kowloon','published',now()),
    ('xinyi','Xinyi','published',now()) on conflict do nothing;

  insert into public.guides(id,creator_id,creator_handle,creator_name,slug,title,summary,city,status,published_at)
  select g,creator,'district-'||n,'District creator '||n,'district-walk-'||n,'District walk '||n,
    'Rollback measurement fixture','Hong Kong','published',now()
  from unnest(array[g1,g2,g3,g4,g5,g6,g7,g8]) with ordinality as x(g,n);
  insert into public.guide_versions(guide_id,version,content,published_at)
  select g,1,'{"days":[{"stops":[]}]}'::jsonb,now()
  from unnest(array[g1,g2,g3,g4,g5,g6,g7,g8]) g;

  insert into kinnso_internal.walk_publications(id,destination_slug,walk_id,locale,guide_id,guide_version,
    status,decided_by_ops_member_id,approved_at) values
    (p1,'west-kowloon','wk-first','zh-hk',g1,1,'approved',ops_member,now()-interval '2 hours'),
    (p2,'west-kowloon','wk-second','zh-hk',g2,1,'approved',ops_member,now()-interval '2 hours'),
    (p3,'xinyi','xy-first','zh-tw',g3,1,'approved',ops_member,now()-interval '2 hours'),
    (p4,'xinyi','xy-second','zh-tw',g4,1,'approved',ops_member,now()-interval '2 hours'),
    (p5,'west-kowloon','wk-quiet-first','zh-hk',g5,1,'approved',ops_member,now()-interval '2 hours'),
    (p6,'west-kowloon','wk-quiet-second','zh-hk',g6,1,'approved',ops_member,now()-interval '2 hours'),
    (ps1,'west-kowloon','wk-synth-first','zh-hk',g7,1,'approved',ops_member,now()-interval '2 hours'),
    (ps2,'west-kowloon','wk-synth-second','zh-hk',g8,1,'approved',ops_member,now()-interval '2 hours');

  -- Synthetic rehearsal: both approvals are actively bound and the trip is real, so
  -- only the data classification can keep it out of the cohort figures.
  insert into kinnso_internal.pilot_runs(id,name,status,data_classification,candidate_release_sha,
    environment_origin,created_by_ops_member_id,run_type)
  values(synth_run,'District synthetic rehearsal','running','synthetic',repeat('a',40),
    'https://synthetic.district.test',ops_member,'walk');
  insert into kinnso_internal.pilot_participants(id,run_id,role,display_label,user_id,pilot_cohort_role,
    status,consent_version,consented_at) values
    (sa1,synth_run,'traveller','Synthetic A',hsa1,'required_traveller','active','v1',now()),
    (sa2,synth_run,'traveller','Synthetic B',hsa2,'observer','active','v1',now());
  insert into kinnso_internal.pilot_walk_assignments(run_id,participant_id,market) values
    (synth_run,sa1,'west-kowloon'),(synth_run,sa2,'west-kowloon');
  insert into kinnso_internal.pilot_walk_bindings(run_id,participant_id,market,publication_id) values
    (synth_run,sa1,'west-kowloon',ps1),(synth_run,sa2,'west-kowloon',ps2);

  perform pg_temp.district_trip_fixture(hsa1,'west-kowloon',ps1,ps2);
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase in ('district_day_saved','district_second_walk_started')),0,
    'a synthetic run must not record a saved day');
  select r_trip_id,r_before_stop_id into t5,b2 from pg_temp.district_trip_fixture(hsa2,'west-kowloon',ps1,ps2);
  perform pg_temp.mark_visited(t5,b2,'visited');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_second_walk_started'),0,'a synthetic run must not record a second walk start');
  update kinnso_internal.pilot_runs set status='cancelled' where id=synth_run;

  -- One real walk run covers both markets.
  insert into kinnso_internal.pilot_runs(id,name,status,data_classification,candidate_release_sha,
    environment_origin,created_by_ops_member_id,run_type)
  values(real_run,'District real run','running','real',repeat('b',40),
    'https://real.district.test',ops_member,'walk');
  insert into kinnso_internal.pilot_participants(id,run_id,role,display_label,user_id,pilot_cohort_role,
    status,consent_version,consented_at) values
    (pa1,real_run,'traveller','West A',ha1,'required_traveller','active','v1',now()),
    (pa2,real_run,'traveller','West B',ha2,'observer','active','v1',now()),
    (pa3,real_run,'traveller','West never consented',ha3,'observer','active',null,null),
    (pa4,real_run,'traveller','West quiet partner',ha4,'observer','active','v1',now()),
    (pb1,real_run,'traveller','Xinyi A',hb1,'observer','active','v1',now()),
    (pb2,real_run,'traveller','Xinyi B',hb2,'observer','active','v1',now());
  insert into kinnso_internal.pilot_walk_assignments(run_id,participant_id,market) values
    (real_run,pa1,'west-kowloon'),(real_run,pa2,'west-kowloon'),
    (real_run,pa3,'west-kowloon'),(real_run,pa4,'west-kowloon'),
    (real_run,pb1,'xinyi'),(real_run,pb2,'xinyi');
  insert into kinnso_internal.pilot_walk_bindings(run_id,participant_id,market,publication_id) values
    (real_run,pa1,'west-kowloon',p1),(real_run,pa2,'west-kowloon',p2),
    (real_run,pa3,'west-kowloon',p5),(real_run,pa4,'west-kowloon',p6),
    (real_run,pb1,'xinyi',p3),(real_run,pb2,'xinyi',p4);

  -- Saves: West A twice (repeated save), West B once, Xinyi A once, and one traveller
  -- with no consent whose run still resolves.
  select r_trip_id,r_after_stop_id,r_before_stop_id,r_other_stop_id into t1,a1,b1,o1
    from pg_temp.district_trip_fixture(ha1,'west-kowloon',p1,p2);
  select r_trip_id into t3 from pg_temp.district_trip_fixture(ha1,'west-kowloon',p1,p2);
  select r_trip_id,r_before_stop_id into t2,b2 from pg_temp.district_trip_fixture(ha2,'west-kowloon',p1,p2);
  select r_trip_id,r_before_stop_id,r_other_stop_id into t4,b4,d2 from pg_temp.district_trip_fixture(hb1,'xinyi',p3,p4);
  select r_trip_id into t5 from pg_temp.district_trip_fixture(ha3,'west-kowloon',p5,p6);

  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_day_saved'),4,'one event per real consented saved day');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_day_saved' and publication_id=p1),3,'west kowloon saves are attributed to its approval');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_day_saved' and publication_id=p3),1,'xinyi saves are attributed to its approval');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_day_saved' and publication_id=p5),0,
    'a traveller who never consented must not record a saved day');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_day_saved' and run_id is null),0,'every district event is attributed to a run');

  -- Only the connector arrival occurrence starts the second walk.
  perform pg_temp.mark_visited(t1,o1,'visited');
  perform pg_temp.mark_visited(t1,a1,'visited');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_second_walk_started'),0,
    'check-ins on any other stop must not start the second walk');
  perform pg_temp.mark_visited(t1,b1,'visited');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_second_walk_started'),1,'the connector arrival starts the second walk');
  perform pg_temp.mark_visited(t1,b1,'pending');
  perform pg_temp.mark_visited(t1,b1,'visited');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_second_walk_started'),1,'a repeated visited cycle stays one recorded start');

  -- Consent stopped after the day was saved: the saved event is kept, no arrival is.
  update kinnso_internal.pilot_participants set status='withdrawn',consent_version=null,consented_at=null
    where id=pa2;
  perform pg_temp.mark_visited(t2,b2,'visited');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_second_walk_started'),1,
    'a withdrawn traveller must not add a second walk start');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_day_saved'),4,'recorded saves are kept after consent stops');
  update kinnso_internal.pilot_walk_bindings set ended_at=clock_timestamp() where run_id=real_run and publication_id=p2;
  if kinnso_internal.district_run(p1,p2) is not null then
    raise exception 'a retired approval still resolved an active district run';
  end if;
  if kinnso_internal.district_edition_run(p1,p2,(select bound_at from kinnso_internal.pilot_walk_bindings where publication_id=p2)) is distinct from real_run then
    raise exception 'the historical district run is not resolvable for support';
  end if;

  perform pg_temp.mark_visited(t4,b4,'visited');
  perform pg_temp.expect((select count(*) from kinnso_internal.pilot_events
    where phase='district_second_walk_started'),2,'both markets record a consented start');

  -- Date windows: one Xinyi save belongs to an earlier day than its arrival.
  update kinnso_internal.pilot_events set recorded_at=clock_timestamp()-interval '3 days'
    where phase='district_day_saved' and publication_id=p3;
  get diagnostics v_rows = row_count;
  perform pg_temp.expect(v_rows,1,'the xinyi save was backdated for the window cases');
  v_today := (clock_timestamp() at time zone 'UTC')::date;

  r := kinnso_internal.walk_window(real_run,'west-kowloon',v_today,v_today);
  perform pg_temp.expect((r->>'districtDaySaves')::bigint,2,
    'west kowloon counts distinct saved travellers, not repeated saves');
  perform pg_temp.expect((r->>'districtSecondWalkStarts')::bigint,1,
    'west kowloon counts only the consented arrival');
  perform pg_temp.expect_rate(r,0.5,'west kowloon');
  if (r->>'from')::date is distinct from v_today then
    raise exception 'district measurement: the report does not echo its window start';
  end if;

  r := kinnso_internal.walk_window(real_run,'xinyi',v_today-6,v_today);
  perform pg_temp.expect((r->>'districtDaySaves')::bigint,1,'the seven day window keeps the earlier xinyi save');
  perform pg_temp.expect((r->>'districtSecondWalkStarts')::bigint,1,'the xinyi arrival follows its save');
  perform pg_temp.expect_rate(r,1,'xinyi');

  r := kinnso_internal.walk_window(real_run,'xinyi',v_today,v_today);
  perform pg_temp.expect_no_rate(r,'xinyi on the current day');

  r := kinnso_internal.walk_window(real_run,'west-kowloon',v_today-30,v_today-20);
  perform pg_temp.expect_no_rate(r,'west kowloon outside the window');

  -- Exercise the report that Operations sees, including its preceding equal-length interval.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',ops_user,'role','authenticated','session_id',ops_user)::text,true);
  set local role authenticated;
  select m into strict r from jsonb_array_elements(public.get_kinnso_walk_run_report(real_run,v_today-13,v_today)->'markets') m where m->>'market'='west-kowloon';
  perform pg_temp.expect_rate(r->'window',0.5,'West Kowloon 14-day Operations report');
  perform pg_temp.expect_no_rate(r->'comparison','West Kowloon previous 14 days');
  reset role;

  -- Private provenance: the owner reads the arrival occurrence, nobody else does,
  -- and the internal table is not reachable by an anonymous role.
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',ha1,'role','authenticated','session_id',ha1)::text,true);
  set local role authenticated;
  if public.get_trip_district_day(t1)->>'beforeStopId' is distinct from b1::text then
    raise exception 'the owner provenance reader lost the arrival occurrence';
  end if;
  begin
    perform public.get_trip_district_day(t2);
    raise exception 'the provenance reader leaked another travellers day';
  exception when others then
    if sqlerrm <> 'trip_not_found' then raise; end if;
  end;
  reset role;
  set local role anon;
  begin
    perform 1 from kinnso_internal.trip_district_days;
    raise exception 'an anonymous role read private district provenance';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;
rollback;`;
  execFileSync('docker', ['exec', '-i', dbId, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
});
