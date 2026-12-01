import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyDatabase,
  verifyPreview,
  verifyBackendBinding,
  protectionCookies,
  sharedProject,
} from '../scripts/walk-hosted-target.mjs';
import { previewArgs } from '../scripts/walk-preview-bindings.mjs';
import { pilotSeedTarget } from '../scripts/seed-walk-pilot.mjs';
import {publicPreviewProfile} from '../scripts/pilot-release.mjs';

test('deployment input contains only public settings', () => {
  const profile = {KINNSO_SUPABASE_URL:'https://example.test', KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture', KINNSO_SUPABASE_SECRET_KEY:'private', KINNSO_UNKNOWN:'private'};
  assert.doesNotMatch(publicPreviewProfile(profile), /private|SECRET|UNKNOWN/);
  assert.throws(() => publicPreviewProfile({...profile, KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixture'}), /public Supabase key/);
});

test('browser receives only unexpired exact-host protection cookies', () => {
  const host='walk-preview.vercel.app';
  const cookie=`#HttpOnly_${host}\tFALSE\t/\tTRUE\t200\t_vercel_jwt\tfixture`;
  assert.deepEqual(protectionCookies(cookie,host,100000).map(c=>c.name),['_vercel_jwt']);
  assert.throws(()=>protectionCookies(cookie,host,200000),/Refresh/);
  assert.throws(()=>protectionCookies(cookie,'other.vercel.app',100000),/Refresh/);
  assert.throws(()=>protectionCookies(cookie.replace('_vercel_jwt','application_session'),host,100000),/Refresh/);
});

const ref = 'abcdefghijklmnopqrst',
  sha = '1'.repeat(40),
  version = '20261130200544';
const profile = (r) => ({ KINNSO_PILOT_PROJECT_REF: r, KINNSO_SUPABASE_URL: `https://${r}.supabase.co` });
const metadata = { ref, status: 'ACTIVE_HEALTHY', name: 'kinnso-os-pilot' };
function run(p, responses) {
  const calls = [];
  const promise = verifyDatabase(p, sha, {
    expectedVersions: [version],
    request: async (ref, path, options) => {
      calls.push(path);
      assert.ok(!options.query || path.endsWith('/read-only'));
      const item = responses.shift();
      if (item instanceof Error) throw item;
      return item;
    },
  });
  return { calls, promise };
}
test('shared project and shared override fail before any provider call', async () => {
  for (const p of [profile(sharedProject), { ...profile(ref), KINNSO_PILOT_ALLOW_SHARED: 'true' }]) {
    const attempt = run(p, []);
    await assert.rejects(attempt.promise, /shared production/);
    assert.deepEqual(attempt.calls, []);
    assert.throws(
      () => pilotSeedTarget({ ...p, KINNSO_PILOT_SEED: 'true', KINNSO_PILOT_ALLOW_REMOTE: 'true' }),
      /shared production/,
    );
  }
});
test('expired credential, wrong identity and schema drift stop preflight', async () => {
  for (const [responses, message] of [
    [[Error('HTTP 401')], /401/],
    [[{ ...metadata, ref: sharedProject }], /identity/],
    [[metadata, [{ version: '0' }]], /ledger/],
  ])
    await assert.rejects(run(profile(ref), responses).promise, message);
  assert.deepEqual(await run(profile(ref), [metadata, [{ version }]]).promise, {
    ref,
    sha,
    migrationHead: version,
  });
});
test('only non-default branch identity satisfies the parent lookup', async () => {
  const p = { ...profile(ref), KINNSO_PILOT_PARENT_REF: sharedProject };
  await assert.rejects(
    run(p, [metadata, [{ project_ref: ref, is_default: true }]]).promise,
    /development branch/,
  );
  await run(p, [metadata, [{ project_ref: ref, is_default: false }], [{ version }]]).promise;
});
test('wrong release, alias, production deployment and wrong backend are rejected', () => {
  const args = previewArgs('Journeys', profile(ref));
  const names = args.filter((_, i) => args[i - 1] === '--env').map((entry) => entry.split('=')[0]);
  const binding = { env: names, build: { env: names }, meta: { walkBackendBinding: args[1].split('=')[1] } };
  const host = 'walk-example.vercel.app',
    origin = 'https://' + host,
    deployment = {
      url: host,
      projectId: 'prj_walk',
      readyState: 'READY',
      target: null,
      gitSource: { sha },
      ...binding,
    };
  verifyPreview(origin, deployment, 'prj_walk', sha);
  verifyBackendBinding('Journeys', deployment, ref);
  for (const patch of [
    { url: 'other.vercel.app' },
    { projectId: 'prj_wrong' },
    { target: 'production' },
    { gitSource: { sha: '2'.repeat(40) } },
  ])
    assert.throws(() => verifyPreview(origin, { ...deployment, ...patch }, 'prj_walk', sha));
  for (const patch of [
    { env: {} },
    { env: { KINNSO_SUPABASE_URL: profile(sharedProject).KINNSO_SUPABASE_URL } },
  ])
    assert.throws(() => verifyBackendBinding('Journeys', { ...deployment, ...patch }, ref));
});
