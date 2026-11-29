import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

// A route changes hands between two creators. Each creator must be credited only for the
// approved revision travellers actually saw, and pre-attribution events must stay route-only.
// Everything, including any migration applied on the way, runs in one rolled-back transaction.
test('two creators on one walk are credited separately and old totals stay route-only', () => {
  const { dbContainer } = verifyTestTarget();
  const migration = name => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), 'utf8');
  const publications = migration('20261122100039_kinnso_walk_publications.sql');
  const events = migration('20261122101428_kinnso_walk_events.sql');
  const attribution = migration('20261125103000_kinnso_walk_event_attribution.sql');
  const sql = String.raw`begin;
select to_regclass('kinnso_internal.walk_publications') is null as needs_publications \gset
\if :needs_publications
${publications}
\endif
select not exists(
  select 1 from information_schema.columns
  where table_schema = 'kinnso_internal' and table_name = 'pilot_events' and column_name = 'walk_id'
) as needs_events \gset
\if :needs_events
${events}
\endif
select not exists(
  select 1 from information_schema.columns
  where table_schema = 'kinnso_internal' and table_name = 'pilot_events' and column_name = 'walk_version'
) as needs_attribution \gset
\if :needs_attribution
${attribution}
\endif
do $$
declare
  creator_a uuid := gen_random_uuid(); creator_b uuid := gen_random_uuid(); ops_user uuid := gen_random_uuid();
  ops_member uuid := gen_random_uuid(); guide_a uuid := gen_random_uuid(); guide_b uuid := gen_random_uuid();
  walk constant text := 'xinyi-taipei-101';
  dest text := 'attribution-fixture-' || substr(creator_a::text, 1, 8);
  req_a uuid := gen_random_uuid(); req_b uuid := gen_random_uuid(); req_legacy uuid := gen_random_uuid();
  result jsonb; payload jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
    (creator_a, creator_a || '@attribution.test', now(), '{}', '{}'),
    (creator_b, creator_b || '@attribution.test', now(), '{}', '{}'),
    (ops_user, ops_user || '@attribution.test', now(), '{}', '{}');
  insert into auth.sessions(id, user_id, created_at, updated_at) values
    (creator_a, creator_a, now(), now()), (creator_b, creator_b, now(), now());
  update public.creators set status = 'active', display_name = 'Attribution A',
    handle = 'attribution-a-' || creator_a, public_profile = '{}' where id = creator_a;
  update public.creators set status = 'active', display_name = 'Attribution B',
    handle = 'attribution-b-' || creator_b, public_profile = '{}' where id = creator_b;
  insert into public.kinnso_ops_members(id, user_id, display_name, status, role)
    values(ops_member, ops_user, 'Attribution ops', 'active', 'admin');
  insert into public.destinations(slug, name, status, published_at) values(dest, 'Attribution fixture', 'published', now());
  insert into public.guides(id, creator_id, creator_handle, creator_name, slug, title, summary, city, status, published_at) values
    (guide_a, creator_a, 'attribution-a-' || creator_a, 'Attribution A', 'attribution-a-' || creator_a, 'Guide A', 'Fixture', 'Taipei', 'published', now()),
    (guide_b, creator_b, 'attribution-b-' || creator_b, 'Attribution B', 'attribution-b-' || creator_b, 'Guide B', 'Fixture', 'Taipei', 'published', now());
  insert into public.guide_versions(guide_id, version, content) values
    (guide_a, 1, '{"days":[{"stops":[]}]}'::jsonb),
    (guide_b, 2, '{"days":[{"stops":[]}]}'::jsonb);
  insert into kinnso_internal.walk_publications(destination_slug, walk_id, locale, guide_id, guide_version, decided_by_ops_member_id)
    values(dest, walk, 'zh-tw', guide_a, 1, ops_member);

  -- Creator A's revision is the one the public page serves for this view.
  payload := jsonb_build_object('phase', 'walk_viewed', 'requestId', req_a,
    'sessionId', gen_random_uuid(), 'flowId', gen_random_uuid(), 'walkId', walk);
  result := public.record_kinnso_pilot_event(null, payload);
  if coalesce((result ->> 'accepted')::boolean, false) is not true then
    raise exception 'creator A walk event rejected: %', result;
  end if;
  if (select guide_id from kinnso_internal.pilot_events where request_id = req_a) is distinct from guide_a
    or (select walk_version from kinnso_internal.pilot_events where request_id = req_a) is distinct from 1 then
    raise exception 'event was not stamped with the revision that was served';
  end if;
  update kinnso_internal.pilot_events set recorded_at = now() - interval '2 days' where request_id = req_a;

  -- Operations revokes A and approves B's later revision of the same route.
  update kinnso_internal.walk_publications set status = 'revoked', updated_at = now() where walk_id = walk and guide_id = guide_a;
  insert into kinnso_internal.walk_publications(destination_slug, walk_id, locale, guide_id, guide_version, decided_by_ops_member_id)
    values(dest, walk, 'zh-tw', guide_b, 2, ops_member);
  payload := jsonb_build_object('phase', 'walk_viewed', 'requestId', req_b,
    'sessionId', gen_random_uuid(), 'flowId', gen_random_uuid(), 'walkId', walk);
  result := public.record_kinnso_pilot_event(null, payload);
  if coalesce((result ->> 'accepted')::boolean, false) is not true then
    raise exception 'creator B walk event rejected: %', result;
  end if;
  if (select guide_id from kinnso_internal.pilot_events where request_id = req_b) is distinct from guide_b
    or (select walk_version from kinnso_internal.pilot_events where request_id = req_b) is distinct from 2 then
    raise exception 'second creator event was not stamped with version 2';
  end if;
  update kinnso_internal.pilot_events set recorded_at = now() - interval '1 day' where request_id = req_b;

  -- One view from before walk events carried a revision. It cannot belong to either creator.
  insert into kinnso_internal.pilot_events(scope_digest, phase, request_id, flow_id, session_id, walk_id, payload_digest, recorded_at)
    values(kinnso_internal.request_digest(gen_random_uuid()::text), 'walk_viewed', req_legacy,
      gen_random_uuid(), gen_random_uuid(), walk, 'legacy', now() - interval '3 days');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_a, 'role', 'authenticated', 'session_id', creator_a)::text, true);
  set local role authenticated;
  result := public.get_kinnso_creator_walks();
  reset role;
  if result #>> '{walks,0,status}' is distinct from 'revoked' then
    raise exception 'creator A should still see their revoked approval: %', result -> 'walks';
  end if;
  if result #>> '{metrics,0,views}' is distinct from '1' or result #>> '{metrics,0,sessions}' is distinct from '1' then
    raise exception 'creator A credited funnel is wrong: %', result -> 'metrics';
  end if;
  if result #>> '{routeMetrics,0,views}' is distinct from '1' then
    raise exception 'creator A route-only totals are wrong: %', result -> 'routeMetrics';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_b, 'role', 'authenticated', 'session_id', creator_b)::text, true);
  set local role authenticated;
  result := public.get_kinnso_creator_walks();
  reset role;
  if result #>> '{walks,0,status}' is distinct from 'approved' then
    raise exception 'creator B should see their approved revision: %', result -> 'walks';
  end if;
  if result #>> '{metrics,0,views}' is distinct from '1' then
    raise exception 'creator B inherited events from the previous creator: %', result -> 'metrics';
  end if;
  if result #>> '{routeMetrics,0,views}' is distinct from '1' then
    raise exception 'creator B route-only totals are wrong: %', result -> 'routeMetrics';
  end if;
end $$;
rollback;`;
  execFileSync('docker', ['exec', '-i', dbContainer, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
});
