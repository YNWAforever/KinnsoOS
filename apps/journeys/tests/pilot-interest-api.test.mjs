import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { draftPilotInterestNotice as notice } from '../lib/pilot-interest/notice.ts';

const actor = '00000000-0000-0000-0000-000000000001';
const origin = 'https://example.test';
const own = { status: 'interested', revision: 1, chosenLanguage: 'en',
  noticeVersion: notice.version, noticeDigest: notice.digest, userId: actor };
let signedIn, roles, calls, result;
globalThis.pilotApiFixture = {
  serverClient: async () => ({
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: actor } : null } }) },
    rpc: async name => {
      assert.equal(name, 'kinnso_actor');
      return { data: { id: actor, roles } };
    },
  }),
  observeRequest: () => assert.fail('Pilot interest must not record telemetry'),
  createClient: (url, key) => {
    assert.equal(url, origin);
    assert.equal(key, process.env.KINNSO_SUPABASE_SECRET_KEY);
    return { rpc: async (name, args) => {
      calls.push([name, args]);
      return result;
    } };
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const mock = {
      '../supabase/server': 'serverClient',
      '../telemetry/server': 'observeRequest',
      '@supabase/supabase-js': 'createClient',
      'next/headers': 'serverClient',
    }[specifier];
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' +
      encodeURIComponent('export const ' + mock + ' = globalThis.pilotApiFixture.' + mock) };
    if (specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier)) specifier += '.ts';
    return nextResolve(specifier, context);
  },
});

const user = await import('../app/api/pilot-interest/route.ts');
const ops = await import('../app/api/ops/pilot-interest/route.ts');
const join = { action: 'join', expectedRevision: 0, language: 'en',
  noticeVersion: notice.version, noticeDigest: notice.digest };
const withdraw = { action: 'withdraw', expectedRevision: 1 };

beforeEach(() => {
  Object.assign(process.env, {
    KINNSO_ENVIRONMENT: 'preview', KINNSO_SITE_URL: origin,
    KINNSO_SUPABASE_URL: origin, KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
    KINNSO_LEGACY_AUTH_ORIGIN: origin, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    KINNSO_SUPABASE_SECRET_KEY: 'sb_secret_fixture',
    KINNSO_ENABLED_CAPABILITIES: 'pilotInterest,ops',
    KINNSO_PILOT_INTEREST_NOTICE_VERSION: notice.version,
  });
  signedIn = true;
  roles = ['ops'];
  calls = [];
  result = { data: own };
});

const get = (path = '') => new Request(origin + '/api/pilot-interest' + path);
const post = (body, source = origin) => user.POST(new Request(get().url, {
  method: 'POST', headers: { origin: source, host: 'example.test' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}));
async function check(pending, status, code) {
  const response = await pending;
  assert.equal(response.status, status);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('vary'), 'Cookie');
  const body = await response.json();
  if (code) {
    assert.equal(body.code, code);
    assert.deepEqual(Object.keys(body).sort(), ['code', 'ok', 'requestId', 'retryable']);
  }
  return body.data;
}

test('signed-out requests never reach the service RPC', async () => {
  signedIn = false;
  await check(user.GET(get()), 401, 'AUTH_REQUIRED');
  await check(post(join), 401, 'AUTH_REQUIRED');
  assert.deepEqual(calls, []);
});

for (const setting of ['KINNSO_ENABLED_CAPABILITIES', 'KINNSO_PILOT_INTEREST_NOTICE_VERSION']) {
  test('own read and withdrawal work with invalid ' + setting, async () => {
    process.env[setting] = 'ops';
    assert.deepEqual(await check(user.GET(get()), 200), {
      status: 'interested-stale', revision: 1, chosenLanguage: 'en', noticeMatches: false,
    });
    await check(post(join), 503, 'UNAVAILABLE');
    await check(post({ ...join, action: 'updateLanguage' }), 503, 'UNAVAILABLE');
    result = { data: { status: 'withdrawn', revision: 2 } };
    await check(post(withdraw), 200);
    assert.deepEqual(calls, [
      ['get_kinnso_pilot_interest', { p_actor: actor }],
      ['apply_kinnso_pilot_interest', { p_actor: actor, p_action: 'withdraw', p_expected_revision: 1 }],
    ]);
  });
}

test('rejects malformed, oversized, cross-origin and stale-notice commands before RPC', async () => {
  for (const body of ['{', ' '.repeat(4097), { ...join, userId: actor }, { ...join, email: 'x' },
    { ...join, expectedRevision: '0' }, { ...withdraw, language: 'en' }]) {
    await check(post(body), 400, 'INVALID');
  }
  await check(post(join, 'https://other.test'), 403, 'FORBIDDEN');
  await check(post({ ...join, noticeVersion: 'previous' }), 409, 'NOTICE_CHANGED');
  await check(post({ ...join, noticeDigest: 'a'.repeat(64) }), 409, 'NOTICE_CHANGED');
  assert.deepEqual(calls, []);
});

test('join passes verified actor and active notice and maps database errors without details', async () => {
  const data = await check(post(join), 200);
  assert.equal(data.status, 'interested-current');
  assert.equal(Object.hasOwn(data, 'userId'), false);
  assert.deepEqual(calls[0], ['apply_kinnso_pilot_interest', {
    p_actor: actor, p_action: 'join', p_expected_revision: 0, p_language: 'en',
    p_notice_version: notice.version, p_notice_digest: notice.digest,
  }]);
  for (const [message, code] of [['revision_conflict', 'CONFLICT'], ['notice_changed', 'NOTICE_CHANGED']]) {
    result = { error: { message, details: actor } };
    await check(post(join), 409, code);
  }
});

test('Ops checks capabilities and membership and returns only a bounded roster', async () => {
  assert.equal(ops.POST, undefined);
  roles = [];
  await check(ops.GET(get()), 403, 'FORBIDDEN');
  roles = ['ops'];
  process.env.KINNSO_ENABLED_CAPABILITIES = 'pilotInterest';
  await check(ops.GET(get()), 503, 'UNAVAILABLE');
  process.env.KINNSO_ENABLED_CAPABILITIES = 'ops';
  await check(ops.GET(get()), 503, 'UNAVAILABLE');
  process.env.KINNSO_ENABLED_CAPABILITIES = 'pilotInterest,ops';
  for (const query of ['?language=fr', '?limit=51', '?limit=1.5', '?offset=-1',
    '?offset=2147483648', '?limit=1&limit=2', '?email=x']) {
    await check(ops.GET(get(query)), 400, 'INVALID');
  }
  assert.deepEqual(calls, []);
  result = { error: { message: 'forbidden', details: actor } };
  await check(ops.GET(get()), 403, 'FORBIDDEN');
  const item = { userId: actor, email: null, chosenLanguage: 'zh-HK',
    noticeVersion: notice.version, updatedAt: '2026-12-17T00:00:00Z' };
  result = { data: { rows: [{ ...item, noticeDigest: notice.digest }], total: 3, nextOffset: 2 } };
  assert.deepEqual(await check(ops.GET(get('?language=zh-HK&limit=1&offset=1')), 200),
    { items: [item], total: 3, nextOffset: 2 });
  assert.deepEqual(calls, [
    ['get_kinnso_ops_pilot_interest', { p_actor: actor, p_notice_version: notice.version,
      p_notice_digest: notice.digest, p_language: null, p_limit: 25, p_offset: 0 }],
    ['get_kinnso_ops_pilot_interest', { p_actor: actor, p_notice_version: notice.version,
      p_notice_digest: notice.digest, p_language: 'zh-HK', p_limit: 1, p_offset: 1 }],
  ]);
});

test('language updates use the active notice and avoid auth diagnostics', async t => {
  process.env.KINNSO_ENVIRONMENT = 'local';
  process.env.KINNSO_LOCAL_BUILD_IDENTITY = 'fixture';
  const warn = t.mock.method(console, 'warn', () => {});
  const command = { ...join, action: 'updateLanguage', expectedRevision: 1, language: 'zh-HK' };
  result = { data: { ...own, revision: 2, chosenLanguage: 'zh-HK' } };
  assert.equal((await check(post(command), 200)).chosenLanguage, 'zh-HK');
  assert.deepEqual(calls[0], ['apply_kinnso_pilot_interest', {
    p_actor: actor, p_action: 'updateLanguage', p_expected_revision: 1, p_language: 'zh-HK',
    p_notice_version: notice.version, p_notice_digest: notice.digest,
  }]);

  result = { error: { message: 'forbidden', details: actor } };
  await check(ops.GET(new Request(get().url, {
    headers: { 'X-Kinnso-Local-Correlation': actor },
  })), 403, 'FORBIDDEN');
  assert.equal(warn.mock.callCount(), 0);
});

test('Ops supplies empty and terminal pages and accepts each roster language', async () => {
  roles = ['ops'];
  result = { data: { rows: [], total: 0, nextOffset: null } };
  assert.deepEqual(await check(ops.GET(get()), 200), { items: [], total: 0, nextOffset: null });
  const item = { userId: actor, email: 'fixture@example.test', chosenLanguage: 'en',
    noticeVersion: notice.version, updatedAt: '2026-12-17T00:00:00Z' };
  result = { data: { rows: [item], total: 26, nextOffset: null } };
  assert.deepEqual(await check(ops.GET(get('?language=en&offset=25')), 200),
    { items: [item], total: 26, nextOffset: null });
  assert.deepEqual(calls.map(([, args]) => [args.p_language, args.p_offset]), [[null, 0], ['en', 25]]);
});
