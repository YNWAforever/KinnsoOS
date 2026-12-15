import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { readConfirmedSession } from '../lib/auth/session-client.ts';
import {runtimeFixture} from './helpers/target-runtime.mjs';
const auth = await import('../lib/auth/return-path.ts').catch(() => ({}));
test('safe return preserves a local task and rejects foreign or encoded navigation', () => {
  assert.equal(typeof auth.safeReturnPath, 'function');
  assert.equal(auth.safeReturnPath('/en/trips/123?intent=save', 'en'), '/en/trips/123?intent=save');
  for(const locale of ['zh-tw','zh-cn','ja','ko','th'])assert.equal(auth.safeReturnPath(`/${locale}/g/11111111-1111-4111-8111-111111111111?bookmark=1`,'en'),`/${locale}/g/11111111-1111-4111-8111-111111111111?bookmark=1`);
  for (const value of ['https://evil.test/', '//evil.test/', '/\\evil.test',
    '/en/%2f%2fevil.test', '/en/../auth/callback', '/en/sign-in', '/en/%0aHeader:x']) {
    assert.equal(auth.safeReturnPath(value, 'en'), '/en/trips', value);
  }
});

const sessionRouteBundle = await build({
  entryPoints: [fileURLToPath(new URL('../app/api/session/route.ts', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{
    name: 'session-and-observation-ports',
    setup(builder) {
      builder.onResolve({ filter: /supabase\/server$/ }, () => ({ path: 'session', namespace: 'ports' }));
      builder.onResolve({ filter: /telemetry\/server$/ }, () => ({ path: 'observe', namespace: 'ports' }));
      builder.onLoad({ filter: /.*/, namespace: 'ports' }, ({ path }) => ({
        loader: 'js', contents: path === 'session'
          ? 'export const serverClient=()=>globalThis.__serverClient();'
          : 'export const observeRequest=()=>{};',
      }));
    },
  }],
});
function sessionRoute(serverClient) {
  const module = { exports: {} };
  const context = createContext({
    module, exports: module.exports, Response, Request, Headers, URL, URLSearchParams,
    crypto: globalThis.crypto, __serverClient: serverClient, process: { env: {} },
  });
  context.globalThis = context;
  runInContext(sessionRouteBundle.outputFiles[0].text, context);
  return module.exports;
}
const actorId = '11111111-1111-4111-8111-111111111111';
function sessionClient({user = {id: actorId, email: 'actor@example.test', user_metadata: {name: 'Actor'}},
  authError = null, facts = {data: {id: actorId, roles: ['traveller'], merchantMemberships: []}, error: null},
  authThrows = false} = {}) {
  const calls = [];
  return {
    calls,
    auth: {getUser: async () => {
      if (authThrows) throw Error('network detail');
      return {data: {user}, error: authError};
    }},
    rpc: async name => {
      calls.push(name);
      return facts;
    },
  };
}
test('session route separates confirmed anonymous from unavailable backend states', async () => {
  for (const [client, expectedStatus, expectedId] of [
    [() => sessionClient(), 200, actorId],
    [() => sessionClient({user: null, authError: null}), 200, null],
    [() => sessionClient({user: null, authError: {name: 'AuthSessionMissingError', status: 400}}), 200, null],
    [() => null, 503],
    [() => { throw Error('configuration unavailable'); }, 503],
    [() => sessionClient({authThrows: true}), 503],
    [() => sessionClient({user: null, authError: {status: 0, message: 'fetch failed'}}), 503],
    [() => sessionClient({facts: {data: null, error: {status: 500, message: 'backend unavailable'}}}), 503],
    [() => sessionClient({facts: {data: {id: '22222222-2222-4222-8222-222222222222', roles: []}, error: null}}), 503],
  ]) {
    const response = await sessionRoute(client).GET();
    assert.equal(response.status, expectedStatus);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const body = await response.json();
    if (expectedStatus === 200) {
      assert.equal(body.ok, true);
      assert.equal(body.data?.id ?? null, expectedId);
    } else {
      assert.equal(body.ok, false);
      assert.equal(body.code, 'UNAVAILABLE');
      assert.equal('data' in body, false);
    }
  }
});
test('browser session checks accept only confirmed actor or anonymous responses', async () => {
  const response = (status, body) => async () => ({
    ok: status >= 200 && status < 300, status, json: async () => body,
  });
  assert.deepEqual(await readConfirmedSession(response(503, {ok: false, code: 'UNAVAILABLE'})), {status: 'unavailable'});
  assert.deepEqual(await readConfirmedSession(response(200, {ok: true, data: {}})), {status: 'unavailable'});
  assert.deepEqual(await readConfirmedSession(response(200, {ok: false, data: null})), {status: 'unavailable'});
  assert.deepEqual(await readConfirmedSession(async () => { throw Error('offline'); }), {status: 'unavailable'});
  assert.deepEqual(await readConfirmedSession(response(200, {ok: true, data: null})), {status: 'anonymous'});
  assert.deepEqual(await readConfirmedSession(response(200, {ok: true, data: {id: actorId}})), {status: 'actor', actorId});
});
const guard = await import('../scripts/verify-test-target.mjs').catch(() => ({}));
test('integration target fails closed before any database writes', () => {
  assert.equal(typeof guard.verifyTestTarget, 'function');
  assert.throws(() => guard.verifyTestTarget({}));
  const env = { KINNSO_TEST_TARGET: 'local', KINNSO_TEST_PROJECT: 'kinnsoos-b1-20261002',
    SUPABASE_URL: 'http://127.0.0.1:58421',
    KINNSO_TEST_API_ORIGIN: 'http://127.0.0.1:58421', KINNSO_TEST_DB_CONTAINER: 'supabase_db_kinnsoos-b1-20261002' };
  assert.equal(guard.verifyTestTarget(env,runtimeFixture(env.KINNSO_TEST_PROJECT).run).apiOrigin, env.KINNSO_TEST_API_ORIGIN);
  for (const change of [{ KINNSO_TEST_TARGET: 'production' },
    { KINNSO_TEST_API_ORIGIN: 'https://unknown.supabase.co' },
    { KINNSO_TEST_PROJECT: 'kinnso-v3' }, { KINNSO_TEST_DB_CONTAINER: 'supabase_db_kinnso-v3' }]) {
    assert.throws(() => guard.verifyTestTarget({ ...env, ...change }));
  }
});
