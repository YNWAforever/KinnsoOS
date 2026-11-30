import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

// The pilot report must aggregate the two markets without exposing identities. Rollback-only.
test('the pilot report counts independently published walks, approval latency, live notes and saved funnels', () => {
  const { dbContainer } = verifyTestTarget();
  const migration = name => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), 'utf8');
  const notes = migration('20261122082220_kinnso_walk_branch_notes.sql');
  const publications = migration('20261122100039_kinnso_walk_publications.sql');
  const events = migration('20261122101428_kinnso_walk_events.sql');
  const report = migration('20261126093000_kinnso_pilot_cohort_report.sql');
  const sql = String.raw`begin;
select to_regclass('kinnso_internal.walk_shop_stops') is null as needs_notes \gset
\if :needs_notes
${notes}
\endif
select to_regclass('kinnso_internal.walk_publications') is null as needs_publications \gset
\if :needs_publications
${publications}
\endif
select not exists(select 1 from information_schema.columns
  where table_schema='kinnso_internal' and table_name='pilot_events' and column_name='walk_id') as needs_events \gset
\if :needs_events
${events}
\endif
${report}
${migration('20261129064632_kinnso_pilot_report_session_funnel.sql')}
${migration('20261129080000_kinnso_pilot_publication_attribution.sql')}
${migration('20261129192652_kinnso_pilot_report_approval_funnel.sql')}
do $$
declare
  creator uuid := gen_random_uuid(); ops_user uuid := gen_random_uuid(); merchant_user uuid := gen_random_uuid();
  ops_member uuid := gen_random_uuid(); merchant uuid := gen_random_uuid(); guide uuid := gen_random_uuid();
  branch_live uuid := gen_random_uuid(); branch_expired uuid := gen_random_uuid(); branch_tw uuid := gen_random_uuid();
  result jsonb; market record; first jsonb; second jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
    (creator, creator || '@report.test', now(), '{}', '{}'),
    (ops_user, ops_user || '@report.test', now(), '{}', '{}'),
    (merchant_user, merchant_user || '@report.test', now(), '{}', '{}');
  insert into auth.sessions(id, user_id, created_at, updated_at) values
    (ops_user, ops_user, now(), now()), (creator, creator, now(), now());
  insert into public.kinnso_ops_members(id, user_id, display_name, status, role)
    values (ops_member, ops_user, 'Report ops', 'active', 'admin');
  insert into public.destinations(slug, name, status, published_at) values
    ('west-kowloon', 'West Kowloon', 'published', now()),
    ('xinyi', 'Xinyi', 'published', now());
  insert into public.guides(id, creator_id, creator_handle, creator_name, slug, title, summary, city, status, published_at)
    values (guide, creator, 'report-creator', 'Report creator', 'report-creator', 'Report walk', 'Fixture', 'Hong Kong', 'published', now());
  insert into public.guide_versions(guide_id, version, content, published_at) values
    (guide, 1, '{"days":[{"stops":[]}]}'::jsonb, now() - interval '12 hours'),
    (guide, 2, '{"days":[{"stops":[]}]}'::jsonb, now() - interval '5 hours');
  -- Two approved pilot walks (West Kowloon and Xinyi) plus a revoked approval that must not count.
  insert into kinnso_internal.walk_publications(destination_slug, walk_id, locale, guide_id, guide_version,
    status, decided_by_ops_member_id, approved_at) values
    ('west-kowloon', 'west-kowloon-waterfront', 'zh-hk', guide, 1, 'approved', ops_member, now() - interval '2 hours'),
    ('xinyi', 'xinyi-taipei-101', 'zh-tw', guide, 2, 'approved', ops_member, now() - interval '1 hour'),
    ('west-kowloon', 'retired-walk', 'zh-hk', guide, 1, 'revoked', ops_member, now() - interval '3 hours');

  insert into public.merchant_profiles(id, user_id, company_name, contact_email)
    values (merchant, merchant_user, 'Report merchant', 'report-merchant@example.test');
  insert into kinnso_internal.merchant_branches(id, merchant_id, name, active) values
    (branch_live, merchant, 'Live branch', true),
    (branch_expired, merchant, 'Expired branch', true),
    (branch_tw, merchant, 'Taipei branch', true);
  insert into kinnso_internal.walk_shop_stops(walk_id, stop_id, branch_id) values
    ('west-kowloon-waterfront', 'stop-a', branch_live),
    ('west-kowloon-waterfront', 'stop-b', branch_expired),
    ('xinyi-taipei-101', 'stop-c', branch_tw);
  insert into kinnso_internal.branch_visitor_notes(branch_id, note, expires_at) values
    (branch_live, 'Open the side door.', now() + interval '1 hour'),
    (branch_expired, 'Old note.', now() - interval '1 hour'),
    (branch_tw, 'Use exit 3.', now() + interval '1 day');

  -- Events in a browser session share one session id and a per-walk flow id.
  insert into kinnso_internal.pilot_events(scope_digest, phase, request_id, flow_id, session_id, walk_id, payload_digest, recorded_at)
  select scope, phase, gen_random_uuid(), md5(scope || walk)::uuid, md5(scope)::uuid, walk, 'report-digest', recorded
  from (values
    ('session-a1', 'walk_saved', 'west-kowloon-waterfront', now() - interval '30 minutes'),
    ('session-a1', 'walk_stop_visited', 'west-kowloon-waterfront', now() - interval '20 minutes'),
    ('session-a2', 'walk_saved', 'west-kowloon-waterfront', now() - interval '25 minutes'),
    ('session-a3', 'walk_stop_visited', 'west-kowloon-waterfront', now() - interval '20 minutes'),
    ('session-a3', 'walk_saved', 'west-kowloon-waterfront', now() - interval '10 minutes'),
    ('session-retired', 'walk_saved', 'retired-walk', now() - interval '10 minutes'),
    ('session-b1', 'walk_saved', 'xinyi-taipei-101', now() - interval '30 minutes'),
    ('session-b1', 'walk_stop_visited', 'xinyi-taipei-101', now() - interval '15 minutes')
  ) as fixture(scope, phase, walk, recorded);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  if (public.get_kinnso_pilot_report('2024-01-01', '2024-12-31')->>'windowDays')::int <> 366 then
    raise exception 'incorrect leap-year window';
  end if;
  begin
    perform public.get_kinnso_pilot_report('2024-01-01', '2025-01-01');
    raise exception 'a 367-day window was accepted';
  exception when others then
    if sqlerrm <> 'invalid_window' then raise; end if;
  end;
  result := public.get_kinnso_pilot_report(null, null);
  begin
    perform public.get_kinnso_pilot_report((now() at time zone 'UTC')::date, (now() at time zone 'UTC')::date - 1);
    raise exception 'an inverted window was accepted';
  exception when others then
    if sqlerrm <> 'invalid_window' then raise; end if;
  end;
  reset role;

  if result->'markets' is null or jsonb_array_length(result->'markets') <> 2 then
    raise exception 'expected two pilot markets: %', result;
  end if;
  first := result->'markets'->0;
  second := result->'markets'->1;
  if first->>'destinationSlug' <> 'west-kowloon' or second->>'destinationSlug' <> 'xinyi' then
    raise exception 'markets are not ordered by first approval: %', result->'markets';
  end if;
  if ((first->>'publishedWalks')::int <> 1 or (first->>'approvedInWindow')::int <> 2
    or (second->>'publishedWalks')::int <> 1 or (second->>'approvedInWindow')::int <> 1) then
    raise exception 'published walk counts are wrong: % %', first, second;
  end if;
  if (first->>'creatorsInWindow')::int <> 1 or (second->>'creatorsInWindow')::int <> 1 then
    raise exception 'creator counts are wrong: % %', first, second;
  end if;
  if (first->'approvalLatency'->>'sample')::int <> 2 or (first->'approvalLatency'->>'medianHours')::numeric <> 9.5
    or (second->'approvalLatency'->>'medianHours')::numeric <> 4 then
    raise exception 'approval latency is wrong: % %', first, second;
  end if;
  if (first->>'branchesWithCurrentNote')::int <> 1 or (second->>'branchesWithCurrentNote')::int <> 1 then
    raise exception 'current-note branch counts are wrong: % %', first, second;
  end if;
  if (first->>'savedSessions')::int <> 4 or (first->>'firstStopAfterSaveSessions')::int <> 1
    or (second->>'savedSessions')::int <> 1 or (second->>'firstStopAfterSaveSessions')::int <> 1 then
    raise exception 'saved funnel is wrong: % %', first, second;
  end if;
  if (first->>'unattributedSavedSessions')::int <> 0 or (second->>'unattributedSavedSessions')::int <> 0 then
    raise exception 'legacy events were wrongly left unattributed: % %', first, second;
  end if;
  if result->>'windowDays' is null or (result->>'windowDays')::int < 14 then
    raise exception 'observation window is missing: %', result;
  end if;

  -- A single signed-in scope can have several browser sessions. Check each UTC day independently.
  insert into kinnso_internal.walk_publications(destination_slug, walk_id, locale, guide_id, guide_version,
    status, decided_by_ops_member_id) values ('west-kowloon', 'second-hk', 'zh-hk', guide, 2, 'approved', ops_member);
  insert into kinnso_internal.pilot_events(scope_digest, phase, request_id, flow_id, session_id, walk_id, publication_id, payload_digest, recorded_at)
  select 'shared-actor', phase, gen_random_uuid(), md5(browser || walk)::uuid, md5(browser)::uuid, walk,
    (select id from kinnso_internal.walk_publications p where p.walk_id = walk order by p.approved_at desc limit 1),
    'report-digest', stamp::timestamptz
  from (values
    ('one', 'west-kowloon-waterfront', 'walk_saved',        '2020-01-01 23:50Z'),
    ('one', 'second-hk',              'walk_stop_visited', '2020-01-01 23:51Z'),
    ('two', 'west-kowloon-waterfront', 'walk_stop_visited', '2020-01-01 23:52Z'),
    ('two', 'second-hk',              'walk_saved',        '2020-01-01 23:53Z'),
    ('one', 'west-kowloon-waterfront', 'walk_stop_visited', '2020-01-02 00:00Z'),
    ('one', 'west-kowloon-waterfront', 'walk_saved',        '2020-01-02 00:01Z'),
    ('one', 'west-kowloon-waterfront', 'walk_stop_visited', '2020-01-02 00:02Z'),
    ('one', 'second-hk',              'walk_saved',        '2020-01-03 01:00Z'),
    ('one', 'second-hk',              'walk_stop_visited', '2020-01-03 02:00Z'),
    ('one', 'west-kowloon-waterfront', 'walk_saved',        '2020-01-03 03:00Z'),
    ('one', 'west-kowloon-waterfront', 'walk_stop_visited', '2020-01-03 04:00Z')
  ) as e(browser, walk, phase, stamp);
  set local time zone 'Asia/Hong_Kong';
  set local role authenticated;
  for market in select * from (values ('2020-01-01',2,0), ('2020-01-02',1,1), ('2020-01-03',1,1)) as v(day, saved, reached) loop
    select value into first from jsonb_array_elements(public.get_kinnso_pilot_report(market.day::date, market.day::date)->'markets')
      where value->>'destinationSlug' = 'west-kowloon';
    if (first->>'savedSessions')::int is distinct from market.saved or (first->>'firstStopAfterSaveSessions')::int is distinct from market.reached then
      raise exception 'incorrect same-walk session funnel on %: %', market.day, first;
    end if;
  end loop;
  reset role;

  -- A creator cannot read the ops report.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator, 'role', 'authenticated', 'session_id', creator)::text, true);
  set local role authenticated;
  begin
    perform public.get_kinnso_pilot_report(null, null);
    raise exception 'a creator read the pilot report';
  exception when others then
    if sqlerrm <> 'forbidden' then raise; end if;
  end;
  reset role;
end $$;
rollback;`;
  execFileSync('docker', ['exec', '-i', dbContainer, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
});
