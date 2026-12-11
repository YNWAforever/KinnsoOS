import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

// Operations must be able to approve two different walks for the same destination, then
// revoke one without disturbing the other. Rollback-only: any migration applied on the way
// and every fixture row disappears at the end.
test('operations approves and revokes one of two walks on the same destination', () => {
  const { dbContainer } = verifyTestTarget();
  const migration = readFileSync(new URL('../../../../supabase/migrations/20261122100039_kinnso_walk_publications.sql', import.meta.url), 'utf8');
  const sql = String.raw`begin;
select to_regclass('kinnso_internal.walk_publications') is null as needs_publications \gset
\if :needs_publications
${migration}
\endif
do $$
declare
  ops_user uuid := gen_random_uuid(); ops_member uuid := gen_random_uuid();
  creator_a uuid := gen_random_uuid(); creator_b uuid := gen_random_uuid();
  guide_a uuid := gen_random_uuid(); guide_b uuid := gen_random_uuid();
  dest text := 'two-walk-destination-' || substr(creator_a::text, 1, 8);
  first jsonb; second jsonb; after jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
    (ops_user, ops_user || '@two-walk.test', now(), '{}', '{}'),
    (creator_a, creator_a || '@two-walk.test', now(), '{}', '{}'),
    (creator_b, creator_b || '@two-walk.test', now(), '{}', '{}');
  insert into auth.sessions(id, user_id, created_at, updated_at) values (ops_user, ops_user, now(), now());
  update public.creators set status = 'active', display_name = 'Walk author',
    handle = 'two-walk-' || creator_a, public_profile = '{}' where id = creator_a;
  update public.creators set status = 'active', display_name = 'Second walk author',
    handle = 'two-walk-' || creator_b, public_profile = '{}' where id = creator_b;
  insert into public.kinnso_ops_members(id, user_id, display_name, status, role)
    values(ops_member, ops_user, 'Two walk ops', 'active', 'admin');
  insert into public.destinations(slug, name, status, published_at) values(dest, 'Two walk destination', 'published', now());
  insert into public.guides(id, creator_id, creator_handle, creator_name, slug, title, summary, city, status, published_at) values
    (guide_a, creator_a, 'two-walk-' || creator_a, 'Walk author', 'two-walk-a-' || creator_a, 'First route guide', 'Fixture', 'Hong Kong', 'published', now()),
    (guide_b, creator_b, 'two-walk-' || creator_b, 'Second walk author', 'two-walk-b-' || creator_b, 'Second route guide', 'Fixture', 'Hong Kong', 'published', now());
  insert into public.guide_versions(guide_id, version, content) values
    (guide_a, 1, '{"days":[{"stops":[]}]}'::jsonb),
    (guide_b, 1, '{"days":[{"stops":[]}]}'::jsonb);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  first := public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'approve', 'walkId', 'two-walk-first', 'destinationSlug', dest, 'locale', 'zh-hk',
    'guideId', guide_a, 'guideVersion', 1, 'reason', 'Operations review'));
  second := public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'approve', 'walkId', 'two-walk-second', 'destinationSlug', dest, 'locale', 'zh-hk',
    'guideId', guide_b, 'guideVersion', 1, 'reason', 'Operations review'));
  reset role;

  if first->>'status' is distinct from 'approved' or second->>'status' is distinct from 'approved' then
    raise exception 'both approvals were not accepted: %, %', first, second;
  end if;
  if (select count(*) from kinnso_internal.walk_publications where destination_slug = dest and status = 'approved') <> 2 then
    raise exception 'the destination does not carry two approved walks';
  end if;

  -- Each walk resolves to its own creator's guide.
  if public.get_kinnso_walk_publication('two-walk-first')->>'guideId' is distinct from guide_a::text
    or public.get_kinnso_walk_publication('two-walk-second')->>'guideId' is distinct from guide_b::text then
    raise exception 'the two approvals resolve to the wrong guides';
  end if;

  -- Revoking one walk leaves the other approved and downloadable.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  after := public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'revoke', 'walkId', 'two-walk-first', 'reason', 'Operations revoke'));
  reset role;
  if after->>'status' is distinct from 'revoked' then raise exception 'revoke was not applied: %', after; end if;
  if public.get_kinnso_walk_publication('two-walk-first') is not null then
    raise exception 'revoked walk still resolves publicly';
  end if;
  if public.get_kinnso_walk_publication('two-walk-second')->>'guideId' is distinct from guide_b::text then
    raise exception 'revoking one walk changed the other';
  end if;
end $$;
rollback;`;
  execFileSync('docker', ['exec', '-i', dbContainer, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
});
