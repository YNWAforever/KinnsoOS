import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const actor = randomUUID(), other = randomUUID(), session = randomUUID(), id = randomUUID();
const site = 'https://app.example.test', origin = 'https://backend.example.test';
const draft = { version: 1, kind: 'trip', city: 'Kyoto', title: 'Walk', summary: 'Private',
  stops: [{ name: 'Station', note: 'Start' }] };
const connect = { action: 'connect', label: ' Planner ', kind: 'trip' };
const digest = token => createHash('sha256').update(token).digest('hex');

async function route(path) {
  const stubs = {
    '../supabase/server': 'export const serverClient = () => globalThis.fixture.client',
    '../telemetry/server': 'export function observeRequest() {}',
    '@supabase/supabase-js': 'export const createClient = (...args) => globalThis.fixture.service(...args)',
    'server-only': '',
  };
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../app/' + path + '/route.ts', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'inbox', setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path }) =>
        Object.hasOwn(stubs, path) ? { path, namespace: 'fixture' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: stubs[path] }));
    } }],
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}

function setup(t) {
  const previous = process.env;
  process.env = { KINNSO_SITE_URL: site, KINNSO_SUPABASE_URL: origin, KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
    KINNSO_LEGACY_AUTH_ORIGIN: origin, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    KINNSO_SUPABASE_SECRET_KEY: 'sb_secret_fixture', KINNSO_AGENT_DELIVERY_ENABLED: 'true' };
  t.after(() => { process.env = previous; delete globalThis.fixture; });
  const calls = [];
  const fixture = globalThis.fixture = {
    calls, roles: ['traveller'], sub: actor, enabled: true, valid: true,
    client: {
      auth: { getUser: () => ({ data: { user: { id: actor } } }),
        getClaims: () => ({ data: { claims: { sub: fixture.sub, session_id: session } } }) },
      rpc(name, args) {
        if (name === 'kinnso_actor') return { data: { id: actor, roles: fixture.roles } };
        calls.push({ name, args });
        if (fixture.missing) return { error: { message: 'private diagnostic' } };
        return { data: name === 'kinnso_agent_inbox' ?
          { actorId: actor, enabled: fixture.enabled, connections: [], drafts: [] } : { id } };
      },
    },
    service(url, key, options) {
      fixture.config = { url, key, options };
      return { rpc(name, args) {
        calls.push({ name, args });
        const result = { kinnso_agent_issue: { id, expiresAt: '2026-12-13T01:00:00Z' },
          kinnso_agent_authorized: fixture.valid, kinnso_agent_submit: id };
        return { abortSignal: () => fixture.error && name === 'kinnso_agent_submit' ?
          { error: { message: fixture.error } } : { data: result[name] } };
      } };
    },
  };
  return fixture;
}

function account(route, body, intent = actor, from = site) {
  const method = body ? 'POST' : 'GET';
  return route[method](new Request(site + '/api/agent-connections', { method,
    headers: { origin: from, host: new URL(site).host, 'content-type': 'application/json',
      ...(intent ? { 'X-Kinnso-Intent-Actor': intent } : {}) }, body: JSON.stringify(body) }));
}

function mcp(route, token, method = 'tools/list', args, path = '') {
  const params = args ? { name: 'kinnso_submit_draft', arguments: args } : {};
  return route.POST(new Request(site + '/mcp/inbox' + path, { method: 'POST',
    headers: { cookie: 'fixture=ignore', 'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }) }));
}

test('owner reads and writes require matching intent, session, origin and creator eligibility', async t => {
  const owner = await route('api/agent-connections'), f = setup(t);
  for (const intent of [null, other]) {
    for (const body of [undefined, connect, { action: 'discard', id }])
      assert.equal((await account(owner, body, intent)).status, 401);
  }
  assert.equal((await account(owner, connect, actor, 'https://other.example.test')).status, 403);
  assert.equal((await account(owner, { ...connect, kind: 'guide' })).status, 403);
  f.sub = other;
  assert.equal((await account(owner, connect)).status, 401);
  for (const body of [{ ...connect, actor }, { ...connect, kind: 'publish' }, { action: 'discard', id: 'bad' },
    ...['', ' ', '\nTest', 'a\u202e', 'a'.repeat(51), 'a'.repeat(5000)].map(label => ({ ...connect, label }))])
    assert.equal((await account(owner, body)).status, 400);
  assert.deepEqual(f.calls, []);
  f.sub = actor;
  f.roles.push('creator');
  const response = await account(owner, { ...connect, kind: 'guide' });
  assert.match(response.headers.get('cache-control'), /no-store/);
  const { data } = await response.json();
  assert.deepEqual(Object.keys(data).sort(), ['expiresAt', 'id', 'token']);
  assert.match(data.token, /^kp1_[a-zA-Z0-9_-]{43}$/);
  assert.deepEqual(f.calls, [{ name: 'kinnso_agent_issue', args: { p_actor: actor, p_session: session,
    p_label: 'Planner', p_kind: 'guide', p_digest: digest(data.token) } }]);
});

test('missing configuration or disabled delivery preserves authenticated owner controls', async t => {
  const owner = await route('api/agent-connections'), inbox = await route('mcp/inbox'), f = setup(t);
  for (const key of ['KINNSO_AGENT_DELIVERY_ENABLED', 'KINNSO_SUPABASE_SECRET_KEY']) {
    const value = process.env[key];
    delete process.env[key];
    assert.equal((await account(owner, connect)).status, 503);
    assert.equal((await mcp(inbox, 'kp1_' + 'A'.repeat(43))).status, 503);
    assert.deepEqual((await (await account(owner)).json()).data, { actorId: actor, enabled: false,
      connections: [], drafts: [] });
    for (const action of ['revoke', 'discard']) {
      assert.deepEqual(await (await account(owner, { action, id })).json(), { ok: true, data: { id } });
      assert.deepEqual(f.calls.at(-1), { name: 'kinnso_agent_' + action, args: { p_actor: actor, p_id: id } });
    }
    process.env[key] = value;
  }
  assert.equal(f.config, undefined);
  f.enabled = false;
  assert.equal((await (await account(owner)).json()).data.enabled, false);
  f.missing = true;
  assert.equal((await account(owner)).status, 503);
  process.env.KINNSO_APPROVED_SUPABASE_ORIGIN = site;
  assert.equal((await mcp(inbox, 'kp1_' + 'A'.repeat(43))).status, 503);
});

test('inbox authenticates before discovery and passes only digest, request and canonical draft to service', async t => {
  const inbox = await route('mcp/inbox'), f = setup(t);
  const token = 'kp1_' + 'A'.repeat(43), requestId = randomUUID();
  for (const bad of [undefined, 'bad', token + 'x'])
    assert.equal((await mcp(inbox, bad, 'initialize')).status, 401);
  assert.equal((await mcp(inbox, token, 'tools/list', null, '?x=1')).status, 400);
  assert.deepEqual(f.calls, []);
  f.valid = false;
  for (const method of ['initialize', 'tools/list', 'tools/call'])
    assert.equal((await mcp(inbox, token, method)).status, 401);
  f.valid = true;
  const list = await mcp(inbox, token);
  assert.equal(list.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await list.json()).result.tools.map(tool => tool.name), ['kinnso_submit_draft']);
  assert.equal(f.config.url, origin);
  assert.equal(f.config.key, 'sb_secret_fixture');
  assert.deepEqual(f.config.options.auth, { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
  assert.equal(f.config.options.global.headers, undefined);
  for (const args of [{ requestId, draft, actor }, { requestId: 'bad', draft },
    { requestId, draft: { ...draft, publish: true } }])
    assert.equal((await (await mcp(inbox, token, 'tools/call', args)).json()).error.code, -32602);
  assert.ok(f.calls.every(c => c.name === 'kinnso_agent_authorized'));
  const result = await (await mcp(inbox, token, 'tools/call', { requestId, draft: { ...draft, title: ' Walk ' } })).json();
  assert.deepEqual(result.result.structuredContent, { receiptId: id });
  assert.deepEqual(JSON.parse(result.result.content[0].text), { receiptId: id });
  assert.deepEqual(f.calls.slice(-2), [
    { name: 'kinnso_agent_authorized', args: { p_digest: digest(token) } },
    { name: 'kinnso_agent_submit', args: { p_digest: digest(token), p_request: requestId, p_draft: draft } },
  ]);
  for (const error of ['idempotency_conflict', 'agent_limit', 'forbidden', 'private diagnostic']) {
    f.error = error;
    const failed = await (await mcp(inbox, token, 'tools/call', { requestId, draft })).json();
    assert.equal(failed.result.isError, true);
    assert.doesNotMatch(JSON.stringify(failed), /private diagnostic|receiptId|Kyoto|kp1_/);
  }
});

test('rejects a malformed or wrong-project service key before creating a client', async t => {
  const inbox = await route('mcp/inbox'), owner = await route('api/agent-connections'), f = setup(t);
  const jwt = (role, ref) => 'fixture.' + Buffer.from(JSON.stringify({ role, ref })).toString('base64url') + '.fixture';
  const target = 'https://fixture.supabase.co';
  process.env.KINNSO_SUPABASE_URL = target;
  process.env.KINNSO_APPROVED_SUPABASE_ORIGIN = target;
  process.env.KINNSO_LEGACY_AUTH_ORIGIN = target;
  delete process.env.KINNSO_SUPABASE_SECRET_KEY;
  for (const value of ['sb_secret_', 'bad', 'sb_publishable_other', jwt('anon', 'fixture'), jwt('service_role', 'other')]) {
    process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY = value;
    assert.equal((await (await account(owner)).json()).data.enabled, false);
    assert.equal((await mcp(inbox, 'kp1_' + 'A'.repeat(43))).status, 503);
    assert.equal(f.config, undefined);
  }
  process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY = jwt('service_role', 'fixture');
  assert.equal((await (await account(owner)).json()).data.enabled, true);
  assert.equal((await mcp(inbox, 'kp1_' + 'A'.repeat(43))).status, 200);
});

test('private delivery accepts localized marks only within slugs and rejects invisible grant labels', async t => {
  const inbox = await route('mcp/inbox'), owner = await route('api/agent-connections'), f = setup(t);
  for (const label of ['Plan\u200Bner', '\u200B', 'a\u00ADb', 'a\u2028b', 'a\u2029b', 'a\u{E0001}b'])
    assert.equal((await account(owner, { ...connect, label })).status, 400);
  assert.deepEqual(f.calls, []);
  const token = 'kp1_' + 'A'.repeat(43);
  async function send(sourceUrl) {
    const stops = [{ ...draft.stops[0], sourceUrl }];
    const response = await mcp(inbox, token, 'tools/call', { requestId: randomUUID(), draft: { ...draft, stops } });
    return response.json();
  }
  for (const sourceUrl of [
    'https://www.kinnso.ai/en/g/दिल्ली',
    'https://www.kinnso.ai/en/g/' + encodeURIComponent('दिल्ली'),
    'https://www.kinnso.ai/th/g/กรุงเทพฯ',
    'https://kinnso-os.vercel.app/ja/g/か\u3099く',
  ]) {
    assert.equal((await send(sourceUrl)).result.structuredContent.receiptId, id);
    assert.equal(f.calls.at(-1).args.p_draft.stops[0].sourceUrl, sourceUrl);
  }
  for (const slug of ['\u093fDelhi', 'a%E2%80%8Bb', 'a%2Fb'])
    assert.equal((await send('https://www.kinnso.ai/en/g/' + slug)).error.code, -32602);
});
