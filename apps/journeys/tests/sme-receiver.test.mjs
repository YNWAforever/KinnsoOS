import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const actor = randomUUID(), session = randomUUID(), merchantId = randomUUID(), branchId = randomUUID();
const other = randomUUID(), id = randomUUID(), codeHash = randomBytes(32).toString('hex');
const secret = randomBytes(32).toString('hex');
const site = 'https://app.example.test', origin = 'https://db.example.test';
const issue = { action: 'issue', merchantId, branchId };
const preview = { version: 1, action: 'preview', codeHash };
const recipient = { recipient: 'Company', branch: 'Branch', expiresAt: '2026-12-13T00:15:00Z' };
const offer = { title: '茶', details: 'One\nTwo', terms: '', priceAmount: '10.02', currency: 'HKD',
  validFrom: '2024-02-29', validUntil: '2099-12-31', revision: 1 };
const snapshot = { businessName: '茶室', market: 'hk', locationName: 'Central', address: null,
  district: null, industry: null, offer };
const deliver = { ...preview, action: 'deliver', snapshot };

async function route(kind) {
  const stubs = {
    '../supabase/server': 'export const serverClient = () => globalThis.fixture.client',
    '../telemetry/server': 'export function observeRequest() {}',
    '@supabase/supabase-js': 'export const createClient = (...args) => globalThis.fixture.service(...args)',
    'server-only': '',
  };
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../app/api/' + kind + '/smeassistant/route.ts', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'receiver', setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path }) =>
        Object.hasOwn(stubs, path) ? { path, namespace: 'fixture' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: stubs[path] }));
    } }],
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}

const owner = await route('merchant'), partner = await route('partners');
function setup(t) {
  const previous = process.env;
  process.env = { KINNSO_SITE_URL: site, KINNSO_SUPABASE_URL: origin, KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
    KINNSO_LEGACY_AUTH_ORIGIN: origin, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    KINNSO_SUPABASE_SECRET_KEY: 'sb_secret_fixture', KINNSO_SME_BRIDGE_SECRET: secret,
    KINNSO_ENABLED_CAPABILITIES: 'merchant' };
  t.after(() => { process.env = previous; delete globalThis.fixture; });
  const f = globalThis.fixture = {
    calls: [], sub: actor, role: 'owner', branches: [branchId],
    inbox: { actorId: actor, merchantId, companyName: 'Company', enabled: true,
      branches: [{ id: branchId, name: 'Branch' }], codes: [], receipts: [] },
    client: {
      auth: { getUser: () => ({ data: { user: { id: actor } } }),
        getClaims: () => ({ data: { claims: { sub: f.sub, session_id: session } } }) },
      rpc(name, args) {
        if (name === 'kinnso_actor') return { data: { id: actor } };
        if (name === 'get_kinnso_merchant_memberships')
          return { data: [{ merchantId, role: f.role, branchIds: f.branches }] };
        f.calls.push({ name, args });
        return { data: name === 'kinnso_sme_inbox' ? f.inbox : { id }, error: f.error };
      },
    },
    service(url, key, options) {
      f.config = { url, key, options };
      return { rpc(name, args) {
        f.calls.push({ name, args });
        const result = { kinnso_sme_issue: { id, expiresAt: recipient.expiresAt, digest: codeHash },
          kinnso_sme_preview: { ...recipient, actor, merchantId }, kinnso_sme_deliver: id };
        return { abortSignal: () => ({ data: result[name], error: f.error }) };
      } };
    },
  };
  return f;
}

function account(body, intent = actor, from = site, query = body ? '' : '?merchantId=' + merchantId) {
  const method = body ? 'POST' : 'GET';
  return owner[method](new Request(site + '/api/merchant/smeassistant' + query, { method,
    headers: { origin: from, host: new URL(site).host, 'content-type': 'application/json',
      ...(intent ? { 'X-Kinnso-Intent-Actor': intent } : {}) }, body: JSON.stringify(body) }));
}

function send(body, { headers, query = '', timestamp = String(Math.floor(Date.now() / 1000)), signed } = {}) {
  const raw = typeof body === 'object' && !(body instanceof Uint8Array) ? JSON.stringify(body) : body;
  const signature = createHmac('sha256', secret).update('kinnso.sme.v1\n' + timestamp + '\n')
    .update(signed ?? raw).digest('hex');
  return partner.POST(new Request(site + '/api/partners/smeassistant' + query, { method: 'POST', body: raw,
    headers: { 'content-type': 'application/json', 'x-kinnso-timestamp': timestamp,
      'x-kinnso-signature': signature, ...headers } }));
}

test('matching owner, active branch, intent, verified session and write origin are mandatory', async t => {
  const f = setup(t);
  for (const body of [undefined, issue, { action: 'discard', merchantId, id }]) {
    for (const intent of [null, other]) assert.equal((await account(body, intent)).status, 401);
    for (const role of ['clerk', 'finance', 'marketing']) {
      f.role = role;
      assert.equal((await account(body)).status, 403);
    }
    f.role = 'owner';
  }
  assert.equal((await account(issue, actor, 'https://other.example.test')).status, 403);
  assert.equal((await account({ ...issue, merchantId: other })).status, 403);
  assert.equal((await account({ ...issue, branchId: other })).status, 403);
  for (const body of [{ ...issue, actor }, { action: 'issue', merchantId }, { ...issue, branchId: '' },
    { action: 'publish', merchantId, id }, { action: 'discard', merchantId, id, branchId }])
    assert.equal((await account(body)).status, 400);
  for (const q of ['', '?merchantId=' + merchantId + '&merchantId=' + other, '?merchantId=' + merchantId + '&extra=1'])
    assert.equal((await account(undefined, actor, site, q)).status, 400);
  f.sub = other;
  assert.equal((await account(issue)).status, 401);
  assert.deepEqual(f.calls, []);
  delete process.env.KINNSO_ENABLED_CAPABILITIES;
  assert.equal((await account()).status, 503);
});

test('owner receives a one-time code and the service receives only its digest and verified scope', async t => {
  const f = setup(t);
  for (const branch of [branchId, null]) {
    const result = await account({ ...issue, branchId: branch });
    assert.match(result.headers.get('cache-control'), /no-store/);
    const { data } = await result.json();
    assert.deepEqual(Object.keys(data).sort(), ['code', 'expiresAt', 'id']);
    assert.match(data.code, /^ks1_[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(f.calls.at(-1), { name: 'kinnso_sme_issue', args: {
      p_actor: actor, p_session: session, p_merchant: merchantId, p_branch: branch,
      p_digest: createHash('sha256').update(data.code).digest('hex') } });
  }
  assert.deepEqual(await (await account()).json(), { ok: true, data: f.inbox });
  f.inbox.merchantId = other;
  assert.equal((await account()).status, 503);
  f.inbox.actorId = other;
  f.inbox.merchantId = merchantId;
  assert.equal((await account()).status, 503);
});

test('transfer switches fail closed while private history and controls remain available', async t => {
  const f = setup(t);
  for (const bad of ['', 'a'.repeat(63), 'A'.repeat(64), secret + ' ']) {
    process.env.KINNSO_SME_BRIDGE_SECRET = bad;
    assert.equal((await account(issue)).status, 503);
    assert.equal((await send(preview)).status, 503);
    assert.equal((await (await account()).json()).data.enabled, false);
  }
  for (const action of ['revoke', 'discard', 'review']) {
    assert.deepEqual(await (await account({ action, merchantId, id })).json(), { ok: true, data: { id } });
    assert.deepEqual(f.calls.at(-1), { name: 'kinnso_sme_manage', args: {
      p_actor: actor, p_merchant: merchantId, p_action: action, p_id: id } });
  }
  process.env.KINNSO_SME_BRIDGE_SECRET = secret;
  f.inbox.enabled = false;
  assert.equal((await (await account()).json()).data.enabled, false);
  process.env.KINNSO_SUPABASE_SECRET_KEY = 'sb_publishable_other';
  assert.equal((await send(deliver)).status, 503);
  assert.equal(f.config, undefined);
});

test('authenticate exact bounded bytes before parsing and reject alternate transports', async t => {
  const f = setup(t);
  const now = Math.floor(Date.now() / 1000);
  for (const timestamp of ['0', String(now - 100), String(now + 100), '0' + now, String(now) + '.0'])
    assert.equal((await send(preview, { timestamp })).status, 401);
  for (const signed of ['bad', 'x'.repeat(64), 'A'.repeat(64)])
    assert.equal((await send('{', { headers: { 'x-kinnso-signature': signed } })).status, 401);
  assert.equal((await send(JSON.stringify(preview) + ' ', { signed: JSON.stringify(preview) })).status, 401);
  for (const headers of [{ 'content-type': 'text/plain' }, { cookie: 'session=fixture' },
    { authorization: 'Bearer fixture' }, { 'content-encoding': 'gzip' }])
    assert.equal((await send(preview, { headers })).status, 400);
  assert.equal((await send(preview, { query: '?extra=1' })).status, 400);
  for (const bad of ['{', ' '.repeat(65536) + JSON.stringify(preview),
    Buffer.concat([Buffer.from('{"test":"'), Buffer.from([255]), Buffer.from('"}')])])
    assert.equal((await send(bad)).status, 400);
  assert.deepEqual(f.calls, []);
});

test('v1 accepts only exact fields, safe Unicode, calendar dates, amounts and revisions', async t => {
  const f = setup(t);
  for (const bad of [{ ...preview, id }, { ...preview, version: '1' }, { ...preview, codeHash: 'Z'.repeat(64) },
    { ...preview, snapshot }, { ...deliver, action: 'publish' }, { ...deliver, snapshot: [] },
    ...[{ industry: '' }, { address: ' leading' }, { district: 'x\nx' }, { locationName: '\u200b' },
      { businessName: 'x\u202ey' }, { businessName: '茶'.repeat(201) }, { industry: '\ud800' },
      { market: 'tw' }, { address: undefined }, { offer: undefined }, { contactEmail: 'x' },
      ...[{ priceAmount: '03' }, { priceAmount: 3 }, { priceAmount: null }, { priceAmount: '1.222' },
        { priceAmount: '10000000000' }, { revision: 0 }, { revision: 1.2 }, { revision: 2 ** 53 },
        { title: ' ' }, { details: 'x\r\ny' }, { details: 'x'.repeat(10001) }, { terms: null },
        { validFrom: '2023-02-29' }, { validUntil: '2024-02-28' }, { validFrom: '2024-1-1' },
        { sourceId: id }].map(change => ({ offer: { ...offer, ...change } }))]
      .map(change => ({ ...deliver, snapshot: { ...snapshot, ...change } }))])
    assert.equal((await send(bad)).status, 400);
  assert.deepEqual(f.calls, []);
});

test('only recipient names and expiry or a receipt leave the service boundary', async t => {
  const f = setup(t);
  const result = await send(JSON.stringify(preview, null, 2));
  assert.match(result.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await result.json(), { ok: true, data: recipient });
  assert.deepEqual(f.calls, [{ name: 'kinnso_sme_preview', args: { p_digest: codeHash } }]);
  assert.equal(f.config.url, origin);
  assert.equal(f.config.key, 'sb_secret_fixture');
  assert.equal(f.config.options.global.headers, undefined);
  assert.equal(f.config.options.auth.persistSession, false);
  for (const value of [snapshot, { ...snapshot, businessName: '🍵'.repeat(200), offer: null },
    { ...snapshot, market: 'tw', offer: { ...offer, currency: 'TWD' } },
    { ...snapshot, offer: { ...offer, priceAmount: null, currency: null } }]) {
    const res = await send({ ...deliver, snapshot: value });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, data: { receiptId: id } });
    assert.deepEqual(f.calls.at(-1), { name: 'kinnso_sme_deliver', args: { p_digest: codeHash, p_snapshot: value } });
  }
  for (const [message, status] of [['sme_disabled', 503], ['sme_limit', 429],
    ['idempotency_conflict', 409], ['invalid_snapshot', 400], ['sensitive diagnostic', 503]]) {
    f.error = { message };
    const error = await send(deliver);
    assert.equal(error.status, status);
    assert.match(error.headers.get('cache-control'), /no-store/);
    const payload = await error.json();
    assert.deepEqual(Object.keys(payload).sort(), ['code', 'ok']);
    assert.equal(payload.ok, false);
    assert.equal(JSON.stringify(payload).includes(message), false);
  }
});

test('only signed partner requests get a generic 410 for unusable destinations', async t => {
  const f = setup(t);
  f.error = { message: 'forbidden' };
  for (const body of [preview, deliver]) {
    const before = f.calls.length;
    assert.equal((await send(body, { signed: 'tampered' })).status, 401);
    assert.equal((await send({ ...body, actorId: actor })).status, 400);
    assert.equal(f.calls.length, before);
    const result = await send(body);
    assert.equal(result.status, 410);
    assert.match(result.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await result.json(), { ok: false, code: 'GONE' });
  }
  assert.equal((await account()).status, 403);
  assert.equal((await account(issue)).status, 403);
  assert.equal((await account({ action: 'revoke', merchantId, id })).status, 403);
});

test('inbox refuses unexpected private fields, preserves expired offer history, and strips database errors', async t => {
  const f = setup(t);
  const historical = { ...snapshot, offer: { ...offer, validUntil: '2024-03-01' } };
  const receipt = { id, branchId, branchName: 'Branch', receivedAt: recipient.expiresAt,
    reviewedAt: null, snapshot: historical };
  f.inbox.receipts = [receipt];
  assert.deepEqual((await (await account()).json()).data.receipts, [receipt]);
  f.inbox.receipts = [{ ...receipt, snapshot: { ...historical, privateField: 'sensitive' } }];
  assert.equal((await account()).status, 503);
  f.inbox.receipts = [];
  f.inbox.codes = [{ id, branchId, branchName: 'Branch', createdAt: recipient.expiresAt, expiresAt: recipient.expiresAt,
    revokedAt: null, usedAt: null, codeHash }];
  assert.equal((await account()).status, 503);
  f.error = { message: 'sensitive diagnostic' };
  const response = await account(issue);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /sensitive diagnostic/);
  f.error = { message: 'sme_limit' };
  assert.equal((await account(issue)).status, 429);
});

test('reject misdirected service clients and oversized streamed bodies before any RPC', async t => {
  const f = setup(t);
  const chunk = new Uint8Array(32769);
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(chunk);
    controller.enqueue(chunk);
    controller.close();
  } });
  const response = await partner.POST(new Request(site + '/api/partners/smeassistant', { method: 'POST',
    headers: { 'content-type': 'application/json' }, duplex: 'half', body: stream }));
  assert.equal(response.status, 400);
  const key = process.env.KINNSO_SUPABASE_SECRET_KEY;
  delete process.env.KINNSO_SUPABASE_SECRET_KEY;
  const jwt = claims => 'h.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.s';
  for (const value of ['sb_secret_', 'sb_secret_bad value', jwt({ role: 'anon' }),
    jwt({ role: 'service_role', ref: 'other' })]) {
    process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY = value;
    assert.equal((await send(deliver)).status, 503);
  }
  process.env.KINNSO_SUPABASE_SECRET_KEY = key;
  process.env.KINNSO_APPROVED_SUPABASE_ORIGIN = site;
  assert.equal((await send(preview)).status, 503);
  assert.deepEqual(f.calls, []);
});
