import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const site = 'https://journeys.example';
const actor = '4d20e6ea-a3ec-42a5-bdbc-d24066610ef3';
const otherActor = 'd8bdf7af-2f67-4103-99ba-7c90e30c6bf9';
const key = '8cbf68fc-174a-4de0-8cac-8c4798355b9e';
const fixtures = {
  session: 'export async function serverClient() { return globalThis.__opsEmailSession; }',
  admin: 'export function createClient() { if (!globalThis.__opsEmailAdmin) throw new Error("Unexpected admin client"); return globalThis.__opsEmailAdmin; }',
  worker: 'export async function flushEmailOutbox() { return globalThis.__opsEmailWorker(); }',
};
async function loadRoute(relative) {
  const compiled = await build({
    entryPoints: [fileURLToPath(new URL(relative, import.meta.url))], bundle: true, write: false,
    platform: 'node', format: 'cjs', external: ['next/server', 'next/headers'], plugins: [{ name: 'email-fixtures', setup(builder) {
      builder.onResolve({ filter: /supabase\/server$/ }, () => ({ path: 'session', namespace: 'fixture' }));
      builder.onResolve({ filter: /^@supabase\/supabase-js$/ }, () => ({ path: 'admin', namespace: 'fixture' }));
      builder.onResolve({ filter: /email\/flush$/ }, () => ({ path: 'worker', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: fixtures[args.path] }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}
const route = await loadRoute('../app/api/ops/email/test/route.ts');
const cron = await loadRoute('../app/api/cron/email-outbox/route.ts');
const healthAlert = await loadRoute('../app/api/cron/health-alert/route.ts');
const pilot = await loadRoute('../app/api/ops/email/pilot/route.ts');
const worker = await loadRoute('../lib/email/flush.ts');

function setup(t, { roles = ['ops'], user = actor, providerResponse } = {}) {
  const env = {
    KINNSO_SUPABASE_URL: 'https://test.supabase.co', KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://test.supabase.co',
    KINNSO_LEGACY_AUTH_ORIGIN: 'https://test.supabase.co', KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    KINNSO_SUPABASE_SERVICE_ROLE_KEY: 'private-service-fixture',
    KINNSO_SITE_URL: site, KINNSO_ENABLED_CAPABILITIES: 'ops', KINNSO_EMAIL_PROVIDER: 'resend',
    KINNSO_EMAIL_API_KEY: 'private-provider-fixture', KINNSO_EMAIL_FROM: 'Kinnso <business@fimmick.com>',
    KINNSO_EMAIL_API_BASE: 'https://mail.example', CRON_SECRET: 'k'.repeat(32),
    VERCEL_ENV: '', VERCEL_URL: 'production-fixture.vercel.app', KINNSO_ALERT_WEBHOOK_URL: 'https://internal-fixture.example/alerts',
    KINNSO_COMMERCE_ALERTS_MODE: 'off',
  };
  const originalEnv = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, env);
  const state = { email: 'operator@example.test', sends: [], runs: 0, roles, user };
  globalThis.__opsEmailSession = {
    auth: { getUser: async () => ({ data: { user: state.user ? { id: state.user, email: state.email } : null } }) },
    rpc: async (name, args) => {
      if (name === 'kinnso_actor') return { data: { id: state.user, roles: state.roles } };
      if (name === 'kinnso_ops_booking_email_pilot_creator') {
        assert.deepEqual(args, { p_guide: key });
        return { data: otherActor };
      }
      assert.equal(name, 'kinnso_ops_booking_email_pilot');
      return { data: { eligible: true } };
    },
  };
  globalThis.__opsEmailWorker = () => ({ processed: ++state.runs });
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://mail.example/emails');
    state.sends.push({ payload: JSON.parse(init.body), key: init.headers['Idempotency-Key'] });
    return providerResponse ? providerResponse() : Response.json({ id: 'fixture-receipt' });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const name of ['__opsEmailSession', '__opsEmailWorker', '__opsEmailAdmin']) delete globalThis[name];
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  return state;
}

function request(method = 'GET', headers = {}, body) {
  return new Request(site + '/api/ops/email/test', { method, headers: { host: 'journeys.example', origin: site, ...headers }, body });
}

test('pilot readiness is Ops-only and checks both worker mailboxes without sending', async t => {
  const state = setup(t, { roles: ['traveller'] });
  const lookups = [];
  globalThis.__opsEmailAdmin = {
    rpc: async name => {
      assert.equal(name, 'kinnso_booking_email_worker_scope');
      return { data: { mode: 'off' } };
    },
    auth: { admin: { getUserById: async id => {
      lookups.push(id);
      return { data: { user: { email: 'fixture@example.test' } }, error: null };
    } } },
  };
  const body = { action: 'check', id: key, guideId: key, travellerId: actor,
    startsOn: '2026-12-01', endsOn: '2026-12-01' };
  const submit = (input, headers) => pilot.POST(request('POST', headers, JSON.stringify(input)));
  assert.equal((await submit(body)).status, 403);
  state.roles = ['ops'];
  assert.equal((await submit(body, { origin: 'https://other.example' })).status, 403);
  assert.equal((await submit({ ...body, startsOn: '2026-02-30' })).status, 400);
  assert.equal((await submit({ ...body, to: 'other@example.test' })).status, 400);
  assert.deepEqual(lookups, []);
  const response = await submit(body);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, { eligible: true, workerRecipientsAvailable: true, creatorId: otherActor });
  assert.deepEqual(lookups, [otherActor, actor]);
  assert.deepEqual(state.sends, []);
});

test('pilot worker filters due rows, checks the recipient, and sends only after a successful claim', async t => {
  const state = setup(t);
  const row = { id: otherActor, recipient_user_id: actor, event_type: 'booking.requested', attempts: 0 };
  const calls = [];
  let allowClaim = false;
  let available = true;
  let scopeStatus = 401;
  let claimToken = null;
  const query = {
    select: () => query, eq: (field, value) => { calls.push([field, value]); return query; },
    lte: () => query, order: () => query, limit: () => query,
    update: values => { calls.push(values.status); return query; },
    delete: () => query, in: () => query, lt: () => query,
    then: resolve => resolve({ data: [row], error: null }),
  };
  globalThis.__opsEmailAdmin = {
    from: () => query,
    auth: { admin: { getUserById: async () => ({ data: { user: { email: available ? 'creator@example.test' : null } } }) } },
    rpc: async (name, args) => {
      if (name === 'kinnso_booking_email_worker_scope') {
        return scopeStatus === 200 ? { data: { mode: 'pilot', id: key } } : { error: {}, status: scopeStatus };
      }
      if (name === 'kinnso_reap_email_deliveries') return { data: 0, error: null };
      if (name === 'kinnso_claim_email_delivery') {
        assert.equal(args.p_pilot, key);
        assert.equal(args.p_row, row.id);
        assert.equal(args.p_lease_seconds, 300);
        claimToken = args.p_claim_token;
        return { data: allowClaim, error: null };
      }
      assert.equal(name, 'kinnso_finish_email_delivery');
      assert.equal(args.p_row, row.id);
      assert.equal(args.p_claim_token, claimToken);
      assert.equal(args.p_outcome, 'sent');
      return { data: true, error: null };
    },
  };
  assert.equal((await worker.flushEmailOutbox()).reason, 'outbox-credential-rejected');
  scopeStatus = 503;
  assert.equal((await worker.flushEmailOutbox()).reason, 'outbox-scope-unavailable');
  assert.deepEqual(calls, []);
  scopeStatus = 200;
  assert.equal((await worker.flushEmailOutbox()).sent, 0);
  assert.deepEqual(state.sends, []);
  allowClaim = true;
  available = false;
  assert.equal((await worker.flushEmailOutbox()).reason, 'pilot-recipient-unavailable');
  available = true;
  assert.equal((await worker.flushEmailOutbox()).sent, 1);
  assert.deepEqual(calls.filter(value => Array.isArray(value) && value[0] === 'booking_email_pilot_id'),
    Array.from({ length: 3 }, () => ['booking_email_pilot_id', key]));
  assert.deepEqual(state.sends.map(send => [send.payload.to, send.key]), [[['creator@example.test'], row.id]]);
});

test('configuration is private, masked and send-free', async t => {
  const state = setup(t);
  const response = await route.GET(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual((await response.json()).data, { provider: 'resend', configured: true, siteUrlPresent: true, serviceKeyPresent: true, from: 'b***@fimmick.com', recipientPresent: true });
  assert.deepEqual(state.sends, []);
});

test('anonymous, non-Ops, cross-origin, stale actor and invalid key requests never reach the provider', async t => {
  const state = setup(t, { user: null });
  assert.equal((await route.GET(request())).status, 401);
  assert.equal((await route.POST(request('POST'))).status, 401);
  state.user = actor;
  state.roles = ['traveller'];
  assert.equal((await route.GET(request())).status, 403);
  assert.equal((await route.POST(request('POST'))).status, 403);
  state.roles = ['ops'];
  assert.equal((await route.POST(request('POST', { origin: 'https://other.example' }))).status, 403);
  assert.equal((await route.POST(request('POST', { 'X-Kinnso-Intent-Actor': otherActor }))).status, 401);
  assert.equal((await route.POST(request('POST', { 'Idempotency-Key': 'invalid' }))).status, 400);
  assert.deepEqual(state.sends, []);
});

test('an Operations account without an email address never reaches the provider', async t => {
  const state = setup(t);
  state.email = null;
  assert.equal((await (await route.GET(request())).json()).data.recipientPresent, false);
  const response = await route.POST(request('POST'));
  assert.equal((await response.json()).data.reason, 'recipient-email-missing');
  assert.deepEqual(state.sends, []);
});

test('an explicit send uses the authenticated mailbox and actor-bound key without a service role key', async t => {
  const state = setup(t);
  process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY = '';
  for (const idempotencyKey of [key.toUpperCase(), key]) {
    const response = await route.POST(request('POST', { 'Idempotency-Key': idempotencyKey }, JSON.stringify({ to: 'override@example.test' })));
    assert.deepEqual((await response.json()).data, { delivered: true, provider: 'resend', messageId: 'fixture-receipt' });
  }
  assert.equal(state.sends.length, 2);
  for (const send of state.sends) {
    assert.deepEqual(send.payload.to, ['operator@example.test']);
    assert.equal(send.payload.from, 'Kinnso <business@fimmick.com>');
    assert.equal(send.key, `self-test:${actor}:${key}`);
  }
  state.user = otherActor;
  await route.POST(request('POST', { 'Idempotency-Key': key }));
  assert.equal(state.sends.at(-1).key, `self-test:${otherActor}:${key}`);
  await route.POST(request('POST'));
  assert.match(state.sends.at(-1).key, new RegExp(`^self-test:${otherActor}:[a-f0-9-]{36}$`));
});

for (const [status, reason] of [[403, 'provider-rejected'], [409, 'send-outcome-unknown'], [503, 'send-outcome-unknown'], [null, 'send-outcome-unknown']]) {
  test(`send failure ${status ?? 'transport'} returns a bounded classification`, async t => {
    setup(t, { providerResponse() {
      if (status === null) throw new Error('private transport detail');
      return new Response('private provider response', { status });
    } });
    const response = await route.POST(request('POST', { 'Idempotency-Key': key }));
    assert.deepEqual((await response.json()).data, { delivered: false, provider: 'resend', reason });
  });
}

test('cron checks its credential and exact origin before invoking the worker', async t => {
  const state = setup(t);
  const secret = process.env.CRON_SECRET;
  const cronRequest = (origin, token) => new Request(origin + '/api/cron/email-outbox', { headers: token ? { authorization: `Bearer ${token}` } : {} });
  delete process.env.CRON_SECRET;
  assert.equal((await cron.GET(cronRequest(site, secret))).status, 401);
  process.env.CRON_SECRET = secret;
  assert.equal((await cron.GET(cronRequest(site))).status, 401);
  assert.equal((await cron.GET(cronRequest(site, 'w'.repeat(32)))).status, 401);
  assert.equal((await cron.GET(cronRequest('https://other.example', secret))).status, 403);
  assert.equal(state.runs, 0);
  const accepted = await cron.GET(cronRequest(site, secret));
  assert.equal(accepted.status, 200);
  assert.equal(state.runs, 1);

  const generated = 'https://production-fixture.vercel.app';
  process.env.VERCEL_ENV = 'preview';
  assert.equal((await cron.GET(cronRequest(generated, secret))).status, 403);
  process.env.VERCEL_ENV = 'production';
  assert.equal((await cron.GET(cronRequest(generated))).status, 401);
  assert.equal((await cron.GET(cronRequest('https://another-fixture.vercel.app', secret))).status, 403);
  assert.equal((await cron.GET(cronRequest(generated, secret))).status, 200);
  assert.equal(state.runs, 2);
  delete process.env.KINNSO_SITE_URL;
  assert.equal((await cron.GET(cronRequest(generated, secret))).status, 403);
  assert.equal(state.runs, 2);
});

test('scheduled health checks accept only the exact production host and alert on an outage', async t => {
  setup(t);
  const secret = process.env.CRON_SECRET;
  const generated = 'production-fixture.vercel.app';
  const scheduled = (host = generated, token = secret) => new Request('http://localhost/api/cron/health-alert', {
    headers: { host, 'x-forwarded-proto': 'https', authorization: token ? `Bearer ${token}` : '' },
  });
  const reads = [];
  const alerts = [];
  let available = true;
  globalThis.fetch = async (url, options) => {
    if (url === 'https://internal-fixture.example/alerts') {
      alerts.push(JSON.parse(options.body));
      return Response.json({ ok: true });
    }
    reads.push(url);
    if (url.endsWith('/kinnso_public_health')) {
      return available ? Response.json({ verifiedGuides: 3, chatTurnsUsedThisHour: 0 }) : Response.json({}, { status: 503 });
    }
    if (url.endsWith('/kinnso_email_outbox_health_v1')) return Response.json({ sending: 0, staleSending: 0 });
    assert(url.endsWith('/kinnso_public_launch_digest'));
    return Response.json({ waiversExpiringSoon: 0, waiversExpired: 0 });
  };

  process.env.VERCEL_ENV = 'preview';
  assert.equal((await healthAlert.GET(scheduled())).status, 403);
  process.env.VERCEL_ENV = 'production';
  assert.equal((await healthAlert.GET(scheduled(generated, ''))).status, 401);
  assert.equal((await healthAlert.GET(scheduled('different-fixture.vercel.app'))).status, 403);
  assert.equal(reads.length, 0);
  assert.equal(alerts.length, 0);

  const healthy = await healthAlert.GET(scheduled());
  assert.equal(healthy.status, 200);
  assert.equal((await healthy.json()).data.state, 'ok');
  assert.equal(reads.length, 3);
  assert.equal(alerts.length, 0);

  available = false;
  const outage = await healthAlert.GET(scheduled());
  assert.equal(outage.status, 200);
  assert.equal((await outage.json()).data.delivered, true);
  assert.deepEqual(alerts.map(alert => alert.state), ['unavailable']);
});

test('commerce preview and explicit dry runs never send even with a configured destination', async t => {
  setup(t);
  process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_offline_fixture';
  const headers = { authorization: `Bearer ${process.env.CRON_SECRET}` };
  const send = (query = '') => healthAlert.GET(new Request(`${site}/api/cron/health-alert${query}`, { headers }));
  const calls = [];
  let databaseAvailable = true;
  globalThis.fetch = async (url, options) => {
    calls.push(url);
    assert.ok(url.startsWith('https://test.supabase.co/rest/v1/rpc/'), url);
    if (url.endsWith('/get_commerce_alert_snapshot')) {
      assert.equal(options.headers.apikey, 'sb_secret_offline_fixture');
      return databaseAvailable
        ? Response.json({ agingPaymentExceptions: 4, refundIssues: 2, overdueBookingPayouts: 1, overduePayoutBatches: 3 })
        : Response.json({}, { status: 503 });
    }
    if (url.endsWith('/kinnso_public_health')) return Response.json({ verifiedGuides: 3, chatTurnsUsedThisHour: 0 });
    return Response.json({});
  };
  process.env.KINNSO_COMMERCE_ALERTS_MODE = 'preview';
  const preview = (await (await send()).json()).data;
  assert.equal(preview.delivered, false);
  assert.equal(preview.dryRun, true);
  assert.deepEqual(preview.states, ['refunds-need-review', 'payment-exceptions-aging', 'payouts-overdue']);
  assert.equal(preview.commerce.agingPaymentExceptions, 4);
  assert.equal(calls.length, 4);
  const selfTest = (await (await send('?test=1')).json()).data;
  assert.deepEqual(selfTest, { test: true, dryRun: true, delivered: false });
  assert.equal(calls.length, 4);

  process.env.KINNSO_COMMERCE_ALERTS_MODE = 'live';
  databaseAvailable = false;
  const missing = await send('?dryRun=1');
  assert.equal(missing.status, 503);
  assert.deepEqual((await missing.json()).data.states, ['commerce-alerts-unavailable']);
  assert.equal(calls.length, 8);
});

test('enabled commerce delivery sends one combined aggregate alert through the stub', async t => {
  setup(t);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T08:04:00Z') });
  process.env.KINNSO_COMMERCE_ALERTS_MODE = 'live';
  process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_offline_fixture';
  const payloads = [];
  globalThis.fetch = async (url, options) => {
    if (url === 'https://internal-fixture.example/alerts') {
      payloads.push(JSON.parse(options.body));
      return Response.json({ ok: true });
    }
    if (url.endsWith('/get_commerce_alert_snapshot')) return Response.json({
      agingPaymentExceptions: 4, refundIssues: 2, overdueBookingPayouts: 1, overduePayoutBatches: 3, unsafe: 'pi_private',
    });
    if (url.endsWith('/kinnso_public_health')) return Response.json({ verifiedGuides: 3, chatTurnsUsedThisHour: 30 });
    assert.ok(url.endsWith('/kinnso_email_outbox_health_v1') || url.endsWith('/kinnso_public_launch_digest'));
    return Response.json({});
  };
  const request = new Request(`${site}/api/cron/health-alert`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  const response = await healthAlert.GET(request);
  assert.equal(response.status, 200);
  assert.equal(payloads.length, 1);
  assert.deepEqual(payloads[0].states, ['cost-exhausted', 'refunds-need-review', 'payment-exceptions-aging', 'payouts-overdue']);
  assert.ok(!JSON.stringify(payloads[0]).includes('pi_private'));
  assert.ok(!JSON.stringify(payloads[0]).includes('sb_secret_'));
});
