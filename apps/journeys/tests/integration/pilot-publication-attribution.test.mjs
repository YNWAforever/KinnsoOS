import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

// A closed pilot window must survive revocation, re-approval and delayed page events. Rollback-only.
test('walk telemetry keeps the served approval and closed cohort totals stay reproducible', () => {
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
${migration('20261129080000_kinnso_pilot_publication_attribution.sql')}
${migration('20261129192652_kinnso_pilot_report_approval_funnel.sql')}
do $$
declare
  creator uuid := gen_random_uuid(); ops_user uuid := gen_random_uuid(); ops_member uuid := gen_random_uuid();
  guide uuid := gen_random_uuid(); p1 uuid; p2 uuid; walk text := 'history-walk';
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid(); f3 uuid := gen_random_uuid();
  r3 uuid := gen_random_uuid(); accepted jsonb; result jsonb; market jsonb;
  report_day date := (now() at time zone 'UTC')::date - 1;
  fixture_time timestamptz := (report_day + time '12:00') at time zone 'UTC';
  row_version integer; row_guide uuid; row_publication uuid;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
    (creator, creator || '@history.test', now(), '{}', '{}'),
    (ops_user, ops_user || '@history.test', now(), '{}', '{}');
  insert into auth.sessions(id, user_id, created_at, updated_at) values
    (creator, creator, now(), now()), (ops_user, ops_user, now(), now());
  update public.creators set status = 'active', display_name = 'History creator',
    handle = 'history-' || creator, public_profile = '{}' where id = creator;
  insert into public.kinnso_ops_members(id, user_id, display_name, status, role)
    values (ops_member, ops_user, 'History ops', 'active', 'admin');
  insert into public.destinations(slug, name, status, published_at)
    values ('history-destination', 'History destination', 'published', now());
  insert into public.guides(id, creator_id, creator_handle, creator_name, slug, title, summary, city, status, published_at)
    values (guide, creator, 'history-' || creator, 'History creator', 'history-' || creator, 'History walk', 'Fixture',
      'Hong Kong', 'published', now());
  insert into public.guide_versions(guide_id, version, content, published_at) values
    (guide, 1, '{"days":[{"stops":[]}]}'::jsonb, fixture_time - interval '4 hours'),
    (guide, 2, '{"days":[{"stops":[]}]}'::jsonb, fixture_time - interval '3 hours');

  insert into kinnso_internal.walk_publications(destination_slug, walk_id, locale, guide_id, guide_version,
    status, decided_by_ops_member_id, approved_at)
    values ('history-destination', walk, 'zh-hk', guide, 1, 'approved', ops_member, fixture_time - interval '2 hours')
    returning id into p1;
  update kinnso_internal.walk_publications set status = 'revoked', revision = revision + 1,
    updated_at = clock_timestamp() where id = p1;
  insert into kinnso_internal.walk_publications(destination_slug, walk_id, locale, guide_id, guide_version,
    status, decided_by_ops_member_id, approved_at)
    values ('history-destination', walk, 'zh-hk', guide, 2, 'approved', ops_member, fixture_time - interval '1 hour')
    returning id into p2;

  -- Events name the approval the page served, including one that arrives after the revision changed.
  accepted := public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_saved',
    'requestId',gen_random_uuid(),'sessionId',s1,'flowId',f1,'walkId',walk,'publicationId',p1));
  if accepted->>'accepted' <> 'true' then raise exception 'v1 save rejected: %', accepted; end if;
  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_stop_visited',
    'requestId',gen_random_uuid(),'sessionId',s1,'flowId',f1,'walkId',walk,'publicationId',p1));
  accepted := public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_saved',
    'requestId',gen_random_uuid(),'sessionId',s2,'flowId',f2,'walkId',walk,'publicationId',p2));
  if accepted->>'accepted' <> 'true' then raise exception 'v2 save rejected: %', accepted; end if;
  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_stop_visited',
    'requestId',gen_random_uuid(),'sessionId',s2,'flowId',f2,'walkId',walk,'publicationId',p2));

  -- The old page still names v1 after v2 is approved; it must be recorded against v1.
  accepted := public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_saved',
    'requestId',r3,'sessionId',s3,'flowId',f3,'walkId',walk,'publicationId',p1));
  if accepted->>'accepted' <> 'true' then raise exception 'delayed v1 save rejected: %', accepted; end if;
  select walk_version, guide_id, publication_id into row_version, row_guide, row_publication
    from kinnso_internal.pilot_events where request_id = r3;
  if row_version <> 1 or row_guide <> guide or row_publication <> p1 then
    raise exception 'delayed event was not stamped from its served approval: % % %', row_version, row_guide, row_publication;
  end if;
  if (public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_saved',
    'requestId',gen_random_uuid(),'sessionId',gen_random_uuid(),'flowId',gen_random_uuid(),
    'walkId','another-walk','publicationId',p1))->>'accepted') <> 'false' then
    raise exception 'a publication for another walk was accepted';
  end if;
  -- RPC rows share the transaction timestamp; order them so the funnel can prove the sequence.
  update kinnso_internal.pilot_events set recorded_at = case phase
      when 'walk_saved' then fixture_time - interval '10 minutes'
      else fixture_time - interval '9 minutes' end
    where session_id = s1;
  update kinnso_internal.pilot_events set recorded_at = case phase
      when 'walk_saved' then fixture_time - interval '8 minutes'
      else fixture_time - interval '7 minutes' end
    where session_id = s2;
  update kinnso_internal.pilot_events set recorded_at = fixture_time - interval '6 minutes' where session_id = s3;
  -- The session saved v1, then visited v2. Only a visit on v1 would complete the funnel.
  perform public.record_kinnso_pilot_event(null, jsonb_build_object('phase','walk_stop_visited',
    'requestId',gen_random_uuid(),'sessionId',s3,'flowId',f3,'walkId',walk,'publicationId',p2));
  update kinnso_internal.pilot_events set recorded_at = fixture_time - interval '5 minutes'
    where session_id = s3 and phase = 'walk_stop_visited';

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated',
    'session_id', ops_user)::text, true);
  set local role authenticated;
  result := public.get_kinnso_pilot_report(report_day, report_day);
  select value into market from jsonb_array_elements(result->'markets') where value->>'destinationSlug' = 'history-destination';
  if market is null or (market->>'savedSessions')::int <> 3 or (market->>'firstStopAfterSaveSessions')::int <> 2
    or (market->>'approvedInWindow')::int <> 2 or (market->>'publishedWalks')::int <> 1
    or (market->>'creatorsInWindow')::int <> 1 or (market->>'unattributedSavedSessions')::int <> 0 then
    raise exception 'initial historical report is wrong: %', market;
  end if;

  reset role;
  update kinnso_internal.walk_publications set status = 'revoked', revision = revision + 1,
    updated_at = clock_timestamp() where id = p2;
  set local role authenticated;
  result := public.get_kinnso_pilot_report(report_day, report_day);
  select value into market from jsonb_array_elements(result->'markets') where value->>'destinationSlug' = 'history-destination';
  if (market->>'savedSessions')::int <> 3 or (market->>'firstStopAfterSaveSessions')::int <> 2
    or (market->>'approvedInWindow')::int <> 2 or (market->>'publishedWalks')::int <> 0 then
    raise exception 'revocation changed the closed window: %', market;
  end if;
  reset role;

  -- A legacy event with its original guide/version still resolves after a second approval.
  insert into kinnso_internal.pilot_events(scope_digest, phase, request_id, flow_id, session_id, walk_id,
    guide_id, walk_version, payload_digest, recorded_at) values ('legacy-version', 'walk_saved',
    gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), walk, guide, 1, 'version-digest', fixture_time);
  -- A legacy row with two pre-event approvals and no version stays ambiguous.
  insert into kinnso_internal.pilot_events(scope_digest, phase, request_id, flow_id, session_id, walk_id,
    payload_digest, recorded_at) values ('legacy-scope', 'walk_saved', gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), walk, 'legacy-digest', fixture_time);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated',
    'session_id', ops_user)::text, true);
  set local role authenticated;
  result := public.get_kinnso_pilot_report(report_day, report_day);
  select value into market from jsonb_array_elements(result->'markets') where value->>'destinationSlug' = 'history-destination';
  if (market->>'savedSessions')::int <> 4 or (market->>'unattributedSavedSessions')::int <> 1 then
    raise exception 'ambiguous legacy save was not reported: %', market;
  end if;
end $$;
rollback;`;
  execFileSync('docker', ['exec', '-i', dbContainer, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
});
