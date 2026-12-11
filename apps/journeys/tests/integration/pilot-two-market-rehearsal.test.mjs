import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

// Two markets, two creators each, four independently approved walks, one closed window.
// Rollback-only: approvals, merchant coverage and funnel counts must agree with the public readers.
test('four authored walks survive a revision, an expiring note and one revocation in both markets', () => {
  const { dbContainer } = verifyTestTarget();
  const migration = name => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), 'utf8');
  const sql = String.raw`begin;
select to_regclass('kinnso_internal.walk_shop_stops') is null as needs_notes \gset
\if :needs_notes
${migration('20261122082220_kinnso_walk_branch_notes.sql')}
\endif
select to_regclass('kinnso_internal.walk_publications') is null as needs_publications \gset
\if :needs_publications
${migration('20261122100039_kinnso_walk_publications.sql')}
\endif
select not exists(select 1 from information_schema.columns
  where table_schema='kinnso_internal' and table_name='pilot_events' and column_name='walk_id') as needs_events \gset
\if :needs_events
${migration('20261122101428_kinnso_walk_events.sql')}
\endif
select not exists(select 1 from information_schema.columns
  where table_schema='kinnso_internal' and table_name='pilot_events' and column_name='walk_version') as needs_attribution \gset
\if :needs_attribution
${migration('20261125103000_kinnso_walk_event_attribution.sql')}
\endif
select to_regprocedure('public.get_kinnso_article_walk(text)') is null as needs_articles \gset
\if :needs_articles
${migration('20261126092000_kinnso_article_walk_links.sql')}
\endif
select to_regprocedure('public.list_kinnso_public_walks(text,text)') is null as needs_listing \gset
\if :needs_listing
${migration('20261126091000_kinnso_public_walk_listing.sql')}
\endif
${migration('20261129080000_kinnso_pilot_publication_attribution.sql')}
${migration('20261129192652_kinnso_pilot_report_approval_funnel.sql')}
create temporary table rehearsal_windows (stage text primary key, report jsonb);
do $$
declare
  window_end date := (now() at time zone 'UTC')::date - 1;
  fixture_time timestamptz := (window_end + time '12:00') at time zone 'UTC';
  creator_a uuid := gen_random_uuid(); creator_b uuid := gen_random_uuid(); ops_user uuid := gen_random_uuid();
  merchant_user uuid := gen_random_uuid(); ops_member uuid := gen_random_uuid(); merchant uuid := gen_random_uuid();
  guide_wa uuid := gen_random_uuid(); guide_wb uuid := gen_random_uuid(); guide_xa uuid := gen_random_uuid(); guide_xb uuid := gen_random_uuid();
  branch_west uuid := gen_random_uuid(); branch_xinyi uuid := gen_random_uuid();
  walk_wa text := 'west-rehearsal-a'; walk_wb text := 'west-rehearsal-b';
  walk_xa text := 'xinyi-rehearsal-a'; walk_xb text := 'xinyi-rehearsal-b';
  p_wa uuid; p_wb uuid; p_xa uuid; p_xb uuid;
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  field_run uuid := gen_random_uuid(); slot_a uuid := gen_random_uuid(); slot_b uuid := gen_random_uuid();
  result jsonb; market jsonb; other jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
    (creator_a, creator_a || '@rehearsal.test', now(), '{}', '{}'),
    (creator_b, creator_b || '@rehearsal.test', now(), '{}', '{}'),
    (ops_user, ops_user || '@rehearsal.test', now(), '{}', '{}'),
    (merchant_user, merchant_user || '@rehearsal.test', now(), '{}', '{}');
  insert into auth.sessions(id, user_id, created_at, updated_at) values
    (ops_user, ops_user, now(), now()), (creator_a, creator_a, now(), now()), (creator_b, creator_b, now(), now());
  update public.creators set status = 'active', display_name = 'Rehearsal A', handle = 'rehearsal-a-' || creator_a,
    public_profile = '{}' where id = creator_a;
  update public.creators set status = 'active', display_name = 'Rehearsal B', handle = 'rehearsal-b-' || creator_b,
    public_profile = '{}' where id = creator_b;
  insert into public.kinnso_ops_members(id, user_id, display_name, status, role)
    values (ops_member, ops_user, 'Rehearsal ops', 'active', 'admin');
  insert into public.destinations(slug, name, status, published_at) values
    ('west-kowloon', 'West Kowloon', 'published', now()),
    ('xinyi', 'Xinyi', 'published', now());
  insert into public.guides(id, creator_id, creator_handle, creator_name, slug, title, summary, city, status, published_at) values
    (guide_wa, creator_a, 'rehearsal-a-' || creator_a, 'Rehearsal A', 'rehearsal-wa-' || creator_a, 'West A', 'Fixture', 'Hong Kong', 'published', now()),
    (guide_wb, creator_b, 'rehearsal-b-' || creator_b, 'Rehearsal B', 'rehearsal-wb-' || creator_b, 'West B', 'Fixture', 'Hong Kong', 'published', now()),
    (guide_xa, creator_a, 'rehearsal-a-' || creator_a, 'Rehearsal A', 'rehearsal-xa-' || creator_a, 'Xinyi A', 'Fixture', 'Taipei', 'published', now()),
    (guide_xb, creator_b, 'rehearsal-b-' || creator_b, 'Rehearsal B', 'rehearsal-xb-' || creator_b, 'Xinyi B', 'Fixture', 'Taipei', 'published', now());
  insert into public.guide_versions(guide_id, version, content, published_at) values
    (guide_wa, 1, '{"days":[{"stops":[]}]}'::jsonb, fixture_time - interval '2 hours'),
    (guide_wb, 1, '{"days":[{"stops":[]}]}'::jsonb, fixture_time - interval '2 hours'),
    (guide_xa, 1, '{"days":[{"stops":[]}]}'::jsonb, fixture_time - interval '2 hours'),
    (guide_xb, 1, '{"days":[{"stops":[]}]}'::jsonb, fixture_time - interval '2 hours');

  insert into public.merchant_profiles(id, user_id, company_name, contact_email)
    values (merchant, merchant_user, 'Rehearsal merchant', 'rehearsal@example.test');
  insert into kinnso_internal.merchant_branches(id, merchant_id, name, active) values
    (branch_west, merchant, 'West branch', true), (branch_xinyi, merchant, 'Xinyi branch', true);
  insert into kinnso_internal.walk_shop_stops(walk_id, stop_id, branch_id) values
    (walk_wa, 'stop-1', branch_west), (walk_xa, 'stop-1', branch_xinyi);
  insert into kinnso_internal.branch_visitor_notes(branch_id, note, expires_at) values
    (branch_west, 'Open the side door.', now() + interval '1 hour'),
    (branch_xinyi, 'Use exit 3.', now() + interval '1 day');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  p_wa := (public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object('type','approve','walkId',walk_wa,
    'destinationSlug','west-kowloon','locale','zh-hk','guideId',guide_wa,'guideVersion',1,'reason','Rehearsal','articleSlug','rehearsal-west-a'))->>'id')::uuid;
  p_wb := (public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object('type','approve','walkId',walk_wb,
    'destinationSlug','west-kowloon','locale','zh-hk','guideId',guide_wb,'guideVersion',1,'reason','Rehearsal','articleSlug','rehearsal-west-b'))->>'id')::uuid;
  p_xa := (public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object('type','approve','walkId',walk_xa,
    'destinationSlug','xinyi','locale','zh-tw','guideId',guide_xa,'guideVersion',1,'reason','Rehearsal','articleSlug','rehearsal-xinyi-a'))->>'id')::uuid;
  p_xb := (public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object('type','approve','walkId',walk_xb,
    'destinationSlug','xinyi','locale','zh-tw','guideId',guide_xb,'guideVersion',1,'reason','Rehearsal','articleSlug','rehearsal-xinyi-b'))->>'id')::uuid;
  reset role;

  if public.get_kinnso_article_walk('rehearsal-west-a')->>'walkId' is distinct from walk_wa
    or public.get_kinnso_article_walk('rehearsal-west-b')->>'walkId' is distinct from walk_wb
    or public.get_kinnso_article_walk('rehearsal-xinyi-a')->>'walkId' is distinct from walk_xa
    or public.get_kinnso_article_walk('rehearsal-xinyi-b')->>'walkId' is distinct from walk_xb then
    raise exception 'an article does not resolve its own approved walk';
  end if;
  set local role anon;
  if jsonb_array_length(public.list_kinnso_public_walks('zh-hk','west-kowloon')) <> 2
    or jsonb_array_length(public.list_kinnso_public_walks('zh-tw','xinyi')) <> 2 then
    raise exception 'the public listing does not show both authored walks in each market';
  end if;
  reset role;

  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_saved','requestId',gen_random_uuid(),
    'sessionId',s1,'flowId',gen_random_uuid(),'walkId',walk_wa,'publicationId',p_wa));
  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_stop_visited','requestId',gen_random_uuid(),
    'sessionId',s1,'flowId',gen_random_uuid(),'walkId',walk_wa,'publicationId',p_wa));
  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_saved','requestId',gen_random_uuid(),
    'sessionId',s2,'flowId',gen_random_uuid(),'walkId',walk_wb,'publicationId',p_wb));
  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_saved','requestId',gen_random_uuid(),
    'sessionId',s3,'flowId',gen_random_uuid(),'walkId',walk_xa,'publicationId',p_xa));
  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_stop_visited','requestId',gen_random_uuid(),
    'sessionId',s3,'flowId',gen_random_uuid(),'walkId',walk_xa,'publicationId',p_xa));
  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_saved','requestId',gen_random_uuid(),
    'sessionId',s4,'flowId',gen_random_uuid(),'walkId',walk_xb,'publicationId',p_xb));
  update kinnso_internal.walk_publications set approved_at = fixture_time - interval '1 hour' where id in (p_wa,p_wb,p_xa,p_xb);
  update kinnso_internal.pilot_events set recorded_at = case phase
      when 'walk_saved' then fixture_time - interval '6 minutes' else fixture_time - interval '5 minutes' end
    where session_id in (s1, s3);
  update kinnso_internal.pilot_events set recorded_at = fixture_time - interval '4 minutes' where session_id in (s2, s4);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  result := public.get_kinnso_pilot_report(window_end - 13, window_end);
  reset role;
  insert into rehearsal_windows values ('initial',result);
  select value into market from jsonb_array_elements(result->'markets') where value->>'destinationSlug' = 'west-kowloon';
  select value into other from jsonb_array_elements(result->'markets') where value->>'destinationSlug' = 'xinyi';
  if market is null or other is null then raise exception 'missing markets: %', result; end if;
  if (market->>'publishedWalks')::int <> 2 or (market->>'approvedInWindow')::int <> 2
    or (market->>'creatorsInWindow')::int <> 2 or (market->>'savedSessions')::int <> 2
    or (market->>'firstStopAfterSaveSessions')::int <> 1 or (market->>'branchesWithCurrentNote')::int <> 1
    or (other->>'publishedWalks')::int <> 2 or (other->>'approvedInWindow')::int <> 2
    or (other->>'creatorsInWindow')::int <> 2 or (other->>'savedSessions')::int <> 2
    or (other->>'firstStopAfterSaveSessions')::int <> 1 or (other->>'branchesWithCurrentNote')::int <> 1 then
    raise exception 'initial two-market report is wrong: % %', market, other;
  end if;

  -- Bind one measured walk, leave the other West walk unrelated, and give the Xinyi
  -- walk a binding that starts after its events. The unscoped figures above stay two per market.
  if to_regprocedure('public.get_kinnso_walk_run_report(uuid,date,date)') is not null then
    insert into kinnso_internal.pilot_runs(id,name,run_type,data_classification,candidate_release_sha,environment_origin,created_by_ops_member_id)
    values(field_run,'Scoped fixture','walk','synthetic','synthetic-fixture','http://localhost',ops_member);
    insert into kinnso_internal.pilot_participants(id,run_id,role,pilot_cohort_role,display_label,user_id,status) values
      (slot_a,field_run,'creator','required_creator','West',creator_a,'active'),(slot_b,field_run,'creator','required_creator','Xinyi',creator_b,'active');
    insert into kinnso_internal.pilot_walk_assignments(run_id,participant_id,market) values(field_run,slot_a,'west-kowloon'),(field_run,slot_b,'xinyi');
    insert into kinnso_internal.pilot_walk_bindings(run_id,participant_id,market,publication_id,bound_at) values
      (field_run,slot_a,'west-kowloon',p_wa,fixture_time-interval '1 hour'),(field_run,slot_b,'xinyi',p_xb,fixture_time);
    set local role authenticated;
    result:=public.get_kinnso_walk_run_report(field_run,window_end-13,window_end);
    reset role;
    insert into rehearsal_windows values('field',result);
    select value into strict market from jsonb_array_elements(result->'markets') where value->>'market'='west-kowloon';
    select value into strict other from jsonb_array_elements(result->'markets') where value->>'market'='xinyi';
    if market#>>'{window,savedSessions}' is distinct from '1' or market#>>'{window,firstStopAfterSaveSessions}' is distinct from '1'
      or market#>>'{comparison,savedSessions}' is distinct from '0' or other#>>'{window,savedSessions}' is distinct from '0' then
      raise exception 'run-scoped funnel crossed a run or assignment boundary: %',result;
    end if;
    insert into kinnso_internal.pilot_walk_decisions(run_id,market,decision,reason,snapshot)
      values(field_run,'west-kowloon','revise','Private decision fixture',result);
    update public.kinnso_ops_members set role='moderator' where id=ops_member;
    set local role authenticated;
    if jsonb_array_length(public.get_kinnso_ops_pilot(field_run)#>'{walk,decisions}') is distinct from 0 then
      raise exception 'moderator snapshot exposed a decision';
    end if;
    begin
      perform public.get_kinnso_walk_run_report(field_run,window_end-13,window_end);
      raise exception 'moderator read a private run report';
    exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise; end if; end;
    reset role;
    update public.kinnso_ops_members set role='admin' where id=ops_member;
    update kinnso_internal.pilot_participants set status='withdrawn' where id=slot_a;
    if not exists(select 1 from kinnso_internal.pilot_walk_bindings where run_id=field_run and participant_id=slot_a and ended_at is not null) then
      raise exception 'withdrawal did not close the membership interval';
    end if;
  end if;
  update kinnso_internal.branch_visitor_notes set expires_at = clock_timestamp() - interval '1 minute' where branch_id = branch_west;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  result := public.get_kinnso_pilot_report(window_end - 13, window_end);
  reset role;
  insert into rehearsal_windows values ('expired',result);
  select value into market from jsonb_array_elements(result->'markets') where value->>'destinationSlug' = 'west-kowloon';
  if (market->>'branchesWithCurrentNote')::int <> 0 or (market->>'savedSessions')::int <> 2
    or (market->>'firstStopAfterSaveSessions')::int <> 1 then
    raise exception 'expired note changed the closed funnel or kept coverage: %', market;
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  perform public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object('type','revoke','walkId',walk_wb,'reason','Rehearsal revoke'));
  reset role;
  if public.get_kinnso_walk_publication(walk_wb) is not null or public.get_kinnso_walk_publication(walk_wa) is null
    or public.get_kinnso_walk_publication(walk_xa) is null or public.get_kinnso_walk_publication(walk_xb) is null then
    raise exception 'revocation retired the wrong walk';
  end if;
  if public.get_kinnso_article_walk('rehearsal-west-b') is not null
    or public.get_kinnso_article_walk('rehearsal-west-a')->>'walkId' is distinct from walk_wa then
    raise exception 'revocation retired the wrong article link';
  end if;
  set local role anon;
  if jsonb_array_length(public.list_kinnso_public_walks('zh-hk','west-kowloon')) <> 1
    or jsonb_array_length(public.list_kinnso_public_walks('zh-tw','xinyi')) <> 2 then
    raise exception 'revocation changed the neighbouring market listing';
  end if;
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  result := public.get_kinnso_pilot_report(window_end - 13, window_end);
  reset role;
  insert into rehearsal_windows values ('revoked',result);
  select value into market from jsonb_array_elements(result->'markets') where value->>'destinationSlug' = 'west-kowloon';
  select value into other from jsonb_array_elements(result->'markets') where value->>'destinationSlug' = 'xinyi';
  if (market->>'publishedWalks')::int <> 1 or (market->>'savedSessions')::int <> 2
    or (market->>'firstStopAfterSaveSessions')::int <> 1 or (market->>'approvedInWindow')::int <> 2
    or (other->>'publishedWalks')::int <> 2 or (other->>'savedSessions')::int <> 2
    or (other->>'firstStopAfterSaveSessions')::int <> 1 or (other->>'branchesWithCurrentNote')::int <> 1 then
    raise exception 'closed window changed after revocation: % %', market, other;
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  result := public.get_kinnso_pilot_report(window_end - 27, window_end - 14);
  reset role;
  insert into rehearsal_windows values ('prior',result);
  if (result->>'windowDays')::int <> 14 or exists (
    select 1 from jsonb_array_elements(result->'markets') m
    where m->>'destinationSlug' in ('west-kowloon','xinyi') and (
      (m->>'approvedInWindow')::int <> 0 or (m->>'savedSessions')::int <> 0
      or (m->>'firstStopAfterSaveSessions')::int <> 0 or (m->>'creatorsInWindow')::int <> 0)) then
    raise exception 'the earlier equal window is not empty: %', result;
  end if;
end $$;
select jsonb_object_agg(stage,report) from rehearsal_windows;
rollback;`;
  const output = execFileSync('docker', ['exec', '-i', dbContainer, 'psql', '-XAtq', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] });
  if (process.env.WALK_REHEARSAL_DIR) {
    const reports = JSON.parse(output.trim().split(/\r?\n/).at(-1));
    writeFileSync(path.join(process.env.WALK_REHEARSAL_DIR, 'reporting.json'), JSON.stringify(reports, null, 2));
  }
});
