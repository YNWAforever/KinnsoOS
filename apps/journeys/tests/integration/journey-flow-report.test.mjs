import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {verifyTestTarget} from '../../scripts/verify-test-target.mjs';
import {migrationUrl} from '../packaged-source.mjs';

test('the Ops RPC counts mature distinct flows, observed events and public guide activity', async () => {
  const {identity} = verifyTestTarget();
  const migration = name => readFileSync(migrationUrl(name, new URL('../', import.meta.url)), 'utf8');
  const ledger = migration('20261214150000_kinnso_journey_flow.sql');
  const reportMigration = migration('20261215100000_kinnso_journey_flow_report.sql');
  const contentRankMigration = migration('20261215101000_kinnso_journey_flow_content_rank.sql');
  const sql = String.raw`begin;
select to_regclass('kinnso_internal.journey_flow_events') is null as install_ledger \gset
\if :install_ledger
${ledger}
\endif
select to_regprocedure('public.get_kinnso_journey_flow_report(integer,date)') is null as install_report \gset
\if :install_report
${reportMigration}
\endif
${contentRankMigration}
set local timezone to 'Asia/Hong_Kong';

do $checks$
declare
  operator uuid := gen_random_uuid();
  traveler uuid := gen_random_uuid();
  mature text := repeat('a',64);
  recent text := repeat('b',64);
  orphan text := repeat('c',64);
  old text := repeat('d',64);
  guide_one uuid := gen_random_uuid();
  guide_two uuid := gen_random_uuid();
  trip uuid := gen_random_uuid();
  weekly jsonb;
  events jsonb;
  fn regprocedure := 'public.get_kinnso_journey_flow_report(integer,date)'::regprocedure;
begin
  if has_function_privilege('anon',fn,'execute') or has_function_privilege('service_role',fn,'execute')
    or not has_function_privilege('authenticated',fn,'execute')
  then raise exception 'incorrect report grants'; end if;
  insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
    values (operator,operator || '@funnel.test',now(),'{}','{}'),(traveler,traveler || '@funnel.test',now(),'{}','{}');
  insert into auth.sessions(id,user_id,created_at,updated_at)
    values (operator,operator,now(),now()),(traveler,traveler,now(),now());
  insert into public.kinnso_ops_members(user_id,display_name,status,role)
    values (operator,'Fixture operator','active','admin');

  -- The seeded history lives in a rollback-only window separate from current observations.
  insert into kinnso_internal.journey_flow_events
      (flow_digest,stage,subject_digest,guide_id,recorded_at,source,surface,locale,content)
    values
      (mature,'plan_started',repeat('0',64),null,'2001-01-08 00:00Z','google','city','zh-HK','Q1490'),
      (mature,'planner_opened',repeat('0',64),null,'2001-01-08 01:00Z','google','city','zh-HK','Q1490'),
      (mature,'account_trip_saved',kinnso_internal.request_digest(trip::text),null,'2001-01-09 00:00Z','google','city','zh-HK','Q1490'),
      (mature,'matched_guide_opened',repeat('1',64),guide_one,'2001-01-10 00:00Z','google','city','zh-HK','Q1490'),
      (mature,'matched_guide_opened',repeat('2',64),guide_two,'2001-01-10 00:00Z','google','city','zh-HK','Q1490'),
      (mature,'matched_guide_bookmarked',repeat('1',64),guide_one,'2001-01-11 00:00Z','google','city','zh-HK','Q1490'),
      (mature,'booking_interest',repeat('1',64),guide_one,'2001-01-14 23:59Z','google','city','zh-HK','Q1490'),
      (mature,'trip_returned',repeat('1',64),null,'2001-01-15 00:00Z','google','city','zh-HK','Q1490'),
      (recent,'plan_started',repeat('0',64),null,'2001-01-08 00:01Z','bing','answer','en','tokyo-food'),
      (recent,'device_trip_saved',repeat('0',64),null,'2001-01-09 00:00Z','bing','answer','en','tokyo-food'),
      (orphan,'account_trip_saved',repeat('0',64),null,'2001-01-09 00:00Z','unknown','place','ja','Q1'),
      (old,'plan_started',repeat('0',64),null,'2001-01-01 00:00Z','google','city','zh-HK','Q1490'),
      (old,'account_trip_saved',repeat('0',64),null,'2001-01-08 00:01Z','google','city','zh-HK','Q1490');

  perform set_config('request.jwt.claims',jsonb_build_object('sub',traveler,'session_id',traveler,'role','authenticated')::text,true);
  set local role authenticated;
  begin
    perform public.get_kinnso_journey_flow_report(7,'2001-01-15');
    raise exception 'non-Ops viewer was accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',operator,'session_id',operator,'role','authenticated')::text,true);
  begin
    perform public.get_kinnso_journey_flow_report(90,'2001-01-15');
    raise exception 'invalid window was accepted';
  exception when invalid_parameter_value then null;
  end;

  if not public.get_kinnso_journey_flow_report(7,'2001-01-08')->'stages' @> '[{"stage":"plan_started","flows":1}]'::jsonb
  then raise exception 'start on a shared cohort boundary must appear in the earlier cohort'; end if;
  weekly := public.get_kinnso_journey_flow_report(7,'2001-01-15');
  events := public.get_kinnso_journey_flow_report(28,'2001-01-15');
  reset role;
  -- A busy place/answer ranking must leave space for city pages, even when
  -- every non-city entry has more flows than any city entry.
  insert into kinnso_internal.journey_flow_events
    (flow_digest,stage,subject_digest,recorded_at,source,surface,locale,content)
  select lpad((100*n+visit)::text,64,'0'),'plan_started',repeat('0',64),
    '2002-01-09 00:00Z','bing',case when n%2=0 then 'place' else 'answer' end,'en',
    case when n%2=0 then 'Q'||n else 'answer-'||n end
  from generate_series(1,31) n cross join generate_series(1,2) visit;
  insert into kinnso_internal.journey_flow_events
    (flow_digest,stage,subject_digest,recorded_at,source,surface,locale,content)
  select lpad((4000+n)::text,64,'0'),'plan_started',repeat('0',64),
    '2002-01-09 00:00Z','google','city','en','Q'||n
  from generate_series(1,31) n;
  delete from kinnso_internal.journey_flow_events where flow_digest=mature and stage='plan_started';
  set local role authenticated;
  raise notice 'funnel:%',jsonb_build_array(weekly,events,
    public.get_kinnso_journey_flow_report(28,'2002-01-15'),
    public.get_kinnso_journey_flow_report(7,'2001-01-15'),
    public.get_kinnso_journey_flow_report(28,'2001-01-15'))::text;

  reset role;
  update public.kinnso_ops_members set status='paused' where user_id=operator;
  set local role authenticated;
  begin
    perform public.get_kinnso_journey_flow_report(7,'2001-01-15');
    raise exception 'paused Ops viewer was accepted';
  exception when insufficient_privilege then null;
  end;
end $checks$;
rollback;`;

  const result = spawnSync('docker',['exec','-i',identity.dbId,'psql','-U','postgres','-Xq','-v','ON_ERROR_STOP=1'],
    {input:sql,encoding:'utf8',windowsHide:true});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const [weekly,events,ranked,prunedWeekly,prunedEvents] = JSON.parse(result.stderr.match(/funnel:(\[.+\])/)[1]);
  const {parseJourneyFlowReport, journeyFlowRates} = await import('../../lib/journey-flow/report.ts');
  assert.ok(parseJourneyFlowReport(weekly));
  assert.ok(parseJourneyFlowReport(events));
  assert.equal(weekly.cohortComplete, true);
  assert.equal(events.cohortComplete, false);
  const counts = report => Object.fromEntries(report.stages.map(({stage,flows}) => [stage,flows]));
  assert.deepEqual(counts(weekly), {
    plan_started:1, planner_opened:1, device_trip_saved:0, account_trip_saved:1,
    matched_guide_opened:1, matched_guide_bookmarked:1, trip_returned:0, booking_interest:1,
  });
  assert.equal(counts(events).plan_started, 3);
  assert.equal(counts(events).account_trip_saved, 3);
  assert.equal(counts(events).device_trip_saved, 1);
  assert.ok(Object.values(journeyFlowRates(events)).every(rate => rate === null));
  assert.deepEqual(weekly.topGuides.map(({opens,bookmarks,bookingRequests}) => [opens,bookmarks,bookingRequests]),
    [[1,1,1],[1,0,0]]);
  assert.notEqual(weekly.topGuides[0].guideId, weekly.topGuides[1].guideId);
  assert.deepEqual(weekly.byContent.find(row => row.stage === 'matched_guide_opened'),
    {surface:'city',locale:'zh-HK',content:'Q1490',stage:'matched_guide_opened',flows:1});
  assert.ok(events.bySource.some(row => row.source === 'bing' && row.stage === 'device_trip_saved' && row.flows === 1));
  assert.ok(events.byContent.some(row => row.content === 'tokyo-food'));
  assert.equal(ranked.byContent.filter(row => row.surface === 'city').length, 30);
  assert.equal(ranked.byContent.filter(row => row.surface !== 'city').length, 30);
  assert.ok(parseJourneyFlowReport(ranked));
  assert.ok(parseJourneyFlowReport(prunedWeekly));
  assert.ok(prunedWeekly.stages.every(row => row.flows === 0));
  assert.ok(Object.values(journeyFlowRates(prunedWeekly)).every(rate => rate === null));
  assert.equal(counts(prunedEvents).account_trip_saved, 3);
  assert.doesNotMatch(JSON.stringify([weekly,events,ranked,prunedWeekly,prunedEvents]), /[a-f0-9]{64}|digest|actorId|tripId|flowId/i);
});
