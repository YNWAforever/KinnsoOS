import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const require = createRequire(import.meta.url);
const owner = '00000000-0000-4000-8000-000000000001';
const booking = '00000000-0000-4000-8000-00000000000b';
const payment = '00000000-0000-4000-8000-00000000000c';
async function handler(path, fixtureProvider = false) {
  const r = await build({ entryPoints: [fileURLToPath(new URL(path, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['next/server', 'next/headers'], plugins: [{ name: 'author-session', setup(b) {
    b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: 'owner', namespace: 'test' }));
    b.onLoad({ filter: /^owner$/, namespace: 'test' }, () => ({ contents: 'export async function serverClient(){return globalThis.__checkoutClient}' }));
    b.onResolve({ filter: /\/service$/ }, args => {
      if (args.path.endsWith('/payments/service') || (args.path === './service' && args.importer.endsWith('stripe-checkout.ts'))) {
        return { path: 'service', namespace: 'test' };
      }
    });
    b.onLoad({ filter: /^service$/, namespace: 'test' }, () => ({ contents: 'export function paymentsServiceClient(){return globalThis.__checkoutService}' }));
    if (fixtureProvider) {
      b.onResolve({ filter: /payments\/provider$/ }, () => ({ path: 'provider', namespace: 'test' }));
      b.onLoad({ filter: /^provider$/, namespace: 'test' }, () => ({ contents: 'export function paymentsProvider(){return globalThis.__checkoutProvider}' }));
    }
  } }] });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', r.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}
const start = await handler('../app/api/booking-requests/[id]/payment/route.ts');
const hostedStart = await handler('../app/api/booking-requests/[id]/payment/route.ts', true);
const confirm = await handler('../app/api/payments/fake/confirm/route.ts');
const checkoutPage = await handler('../app/api/payments/fake/checkout/[paymentId]/route.ts');
const summary = { enabled: true, fakeCheckoutEnabled: true, provider: 'fake', paymentId: payment, bookingRequestId: booking, bookingStatus: 'awaiting_payment', paymentStatus: 'requires_payment', amountMinor: 75050, currency: 'HKD', deadlineAt: '2026-11-18T08:30:00Z', guideTitle: 'Harbour walk' };
function setup(t, { enabled = true, anonymous = false, errorFor = {}, paymentSummary = {}, serviceRpc } = {}) {
  const env = {
    KINNSO_SUPABASE_URL: 'https://test.supabase.co',
    KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://test.supabase.co',
    KINNSO_LEGACY_AUTH_ORIGIN: 'https://test.supabase.co',
    KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    KINNSO_SITE_URL: 'https://journeys.example',
    KINNSO_ENABLED_CAPABILITIES: 'trips',
    KINNSO_PAYMENTS_PROVIDER: 'fake',
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  const calls = [];
  globalThis.__checkoutClient = {
    auth: { getUser: async () => (anonymous ? { data: { user: null }, error: { status: 401 } } : { data: { user: { id: owner } } }) },
    rpc: async (name, args) => {
      calls.push({ role: 'authenticated', name, args });
      if (name === 'kinnso_actor') return anonymous ? { data: null, error: { message: 'unauthenticated' } } : { data: { id: owner, roles: ['trips'] }, error: null };
      if (errorFor[name]) return { data: null, error: { message: errorFor[name] } };
      if (name === 'kinnso_traveller_payment') return { data: { ...summary, enabled, ...paymentSummary }, error: null };
      if (name === 'kinnso_traveller_start_checkout') return { data: { paymentId: payment, bookingRequestId: booking, amountMinor: 75050, currency: 'HKD', guideTitle: 'Harbour walk', deadlineAt: summary.deadlineAt, provider: 'fake' }, error: null };
      return { data: null, error: { message: 'unexpected_rpc:' + name } };
    },
  };
  globalThis.__checkoutService = {
    rpc: async (name, args) => {
      calls.push({ role: 'service_role', name, args });
      if (serviceRpc) return serviceRpc(name, args);
      if (errorFor[name]) return { data: null, error: { message: errorFor[name] } };
      if (name === 'kinnso_record_fake_checkout') return { data: { paymentId: payment, checkoutUrl: args.p_url, replayed: false }, error: null };
      if (name === 'kinnso_confirm_fake_checkout') return { data: { paymentId: payment, status: 'paid', paidAt: '2026-11-12T00:00:00Z', replayed: false }, error: null };
      return { data: null, error: { message: 'unexpected_rpc:' + name } };
    },
  };
  t.after(() => {
    delete globalThis.__checkoutClient;
    delete globalThis.__checkoutService;
    delete globalThis.__checkoutProvider;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  return calls;
}
const headers = (origin = 'https://journeys.example') => ({ Host: 'journeys.example', Origin: origin, 'Sec-Fetch-Site': 'same-origin' });
const startRequest = (body = { locale: 'zh-HK' }, origin) => new Request(`https://journeys.example/api/booking-requests/${booking}/payment`, { method: 'POST', headers: { ...headers(origin), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const startContext = { params: Promise.resolve({ id: booking }) };
const confirmRequest = (body = { paymentId: payment }) => new Request('https://journeys.example/api/payments/fake/confirm', { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const confirmFormRequest = (body = `paymentId=${payment}&locale=zh-HK`) => new Request('https://journeys.example/api/payments/fake/confirm', { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/x-www-form-urlencoded' }, body });
const pageRequest = () => new Request(`https://journeys.example/api/payments/fake/checkout/${payment}?locale=zh-HK`, { method: 'GET', headers: { Host: 'journeys.example' } });
const pageContext = { params: Promise.resolve({ paymentId: payment }) };

test('starting checkout hands off to the fake test page and records the session server-side', async (t) => {
  const calls = setup(t);
  const response = await start.POST(startRequest(), startContext);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.data, {
    url: `https://journeys.example/api/payments/fake/checkout/${payment}?locale=zh-HK`,
    mode: 'test',
    paymentId: payment,
    amountMinor: 75050,
    currency: 'HKD',
    deadlineAt: summary.deadlineAt,
  });
  assert.deepEqual(calls.slice(0, 3).map(call => [call.role, call.name]), [
    ['authenticated', 'kinnso_actor'], ['authenticated', 'kinnso_traveller_payment'], ['authenticated', 'kinnso_traveller_start_checkout'],
  ]);
  assert.deepEqual(calls.slice(3), [{
    role: 'service_role', name: 'kinnso_record_fake_checkout',
    args: { p_actor: owner, p_payment_id: payment, p_session_id: 'fake_' + payment, p_url: '/api/payments/fake/checkout/' + payment + '?locale=zh-HK' },
  }]);
});

test('a disabled payments flag refuses to start checkout before any provider call', async (t) => {
  const calls = setup(t, { enabled: false });
  const response = await start.POST(startRequest(), startContext);
  assert.equal(response.status, 403);
  const text = await response.text();
  assert.match(text, /FORBIDDEN/);
  assert.deepEqual(calls.map((call) => call.name), ['kinnso_actor', 'kinnso_traveller_payment']);
});

test('an enabled flag with no configured provider refuses instead of leaving a stuck checkout', async (t) => {
  const calls = setup(t);
  process.env.KINNSO_PAYMENTS_PROVIDER = 'none';
  const response = await start.POST(startRequest(), startContext);
  assert.equal(response.status, 503);
  assert.deepEqual(calls.map((call) => call.name), ['kinnso_actor', 'kinnso_traveller_payment']);
});

test('fake checkout requires an explicit database opt-in before starting or offering the form', async (t) => {
  const calls = setup(t, { paymentSummary: { fakeCheckoutEnabled: undefined } });
  assert.equal((await start.POST(startRequest(), startContext)).status, 403);
  assert.equal((await checkoutPage.GET(pageRequest(), pageContext)).status, 403);
  assert.deepEqual(calls.map(call => call.name), [
    'kinnso_actor', 'kinnso_traveller_payment', 'kinnso_actor', 'kinnso_traveller_payment',
  ]);
});

const attemptId = '00000000-0000-4000-8000-00000000000d';
const nextId = '00000000-0000-4000-8000-00000000000e';
function reservation(overrides = {}) {
  return {
    attemptId, paymentId: payment, sessionId: null, amountMinor: 75050, currency: 'HKD',
    guideTitle: 'Original guide', locale: 'zh-HK', returnOrigin: 'https://original.example',
    expiresAt: Math.floor(Date.now() / 1000) + 3600, deadlineAt: summary.deadlineAt, legacy: false, ...overrides,
  };
}
function hostedSession(attempt, sessionId, status = 'open') {
  return { id: sessionId, url: status === 'open' ? 'https://checkout.stripe.com/c/pay/' + sessionId : null,
    status, paymentStatus: status === 'complete' ? 'paid' : 'unpaid', paymentId: payment, attemptId: attempt.attemptId,
    amountMinor: attempt.amountMinor, currency: 'hkd', expiresAt: attempt.expiresAt };
}

test('lost creation and recording responses and concurrent retries use the same server reservation', { timeout: 10000 }, async (t) => {
  const attempt = reservation();
  const sessionId = 'cs_test_authority_fixture';
  const creates = [];
  let recordedSession = null;
  let observations = 0;
  const bothCreating = Promise.withResolvers();
  const calls = setup(t, { paymentSummary: { fakeCheckoutEnabled: false }, serviceRpc(name, args) {
    if (name === 'kinnso_reserve_stripe_checkout') {
      assert.deepEqual(args, { p_actor: owner, p_booking: booking, p_locale: 'en', p_origin: 'https://journeys.example' });
      return { data: { ...attempt, sessionId: recordedSession }, error: null };
    }
    assert.equal(name, 'kinnso_observe_stripe_checkout');
    assert.deepEqual(args, { p_actor: owner, p_attempt: attemptId, p_session: sessionId, p_state: 'open', p_url: hostedSession(attempt, sessionId).url });
    if (++observations === 1) return { error: { message: 'fixture observation unavailable' } };
    recordedSession = sessionId;
    return { data: { state: 'open' }, error: null };
  } });
  globalThis.__checkoutProvider = {
    name: 'stripe', configured: true,
    async createCheckout(input) {
      creates.push(input);
      if (creates.length === 1) throw new Error('fixture creation response lost');
      if (creates.length === 3) await bothCreating.promise;
      if (creates.length === 4) bothCreating.resolve();
      return { url: hostedSession(attempt, sessionId).url, sessionId, mode: 'hosted' };
    },
    async retrieveCheckout(id) { assert.equal(id, sessionId); return hostedSession(attempt, id); },
  };
  const startAgain = () => hostedStart.POST(startRequest({ locale: 'en' }), startContext);
  assert.equal((await startAgain()).status, 503);
  assert.equal((await startAgain()).status, 503);
  const pair = await Promise.all([startAgain(), startAgain()]);
  const recovered = await startAgain();
  for (const response of [...pair, recovered]) {
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.equal(data.url, hostedSession(attempt, sessionId).url);
    assert.equal(data.amountMinor, attempt.amountMinor);
  }
  assert.equal(creates.length, 4);
  for (const input of creates) assert.deepEqual(input, {
    paymentId: payment, amountMinor: 75050, currency: 'HKD', guideTitle: attempt.guideTitle, locale: attempt.locale,
    stripeAttempt: { id: attemptId, returnOrigin: attempt.returnOrigin, expiresAt: attempt.expiresAt },
  });
  assert.ok(calls.filter(call => call.name.includes('stripe_checkout')).every(call => call.role === 'service_role'));
});

test('only verified provider expiry allows a new attempt and a new creation identity', async (t) => {
  const old = reservation({ sessionId: 'cs_test_expired_fixture' });
  const next = reservation({ attemptId: nextId });
  let active = old;
  let status = 'complete';
  const creates = [];
  setup(t, { serviceRpc(name, args) {
    if (name === 'kinnso_reserve_stripe_checkout') return { data: active, error: null };
    assert.equal(name, 'kinnso_observe_stripe_checkout');
    assert.equal(args.p_actor, owner);
    assert.equal(args.p_attempt, active.attemptId);
    if (args.p_state === 'expired') {
      assert.equal(args.p_url, null);
      active = next;
    }
    return { data: { state: args.p_state }, error: null };
  } });
  globalThis.__checkoutProvider = {
    name: 'stripe', configured: true,
    async createCheckout(input) {
      creates.push(input.stripeAttempt.id);
      return { sessionId: 'cs_test_next_fixture', url: hostedSession(next, 'cs_test_next_fixture').url, mode: 'hosted' };
    },
    async retrieveCheckout(id) { return hostedSession(active, id, active === old ? status : 'open'); },
  };
  assert.equal((await hostedStart.POST(startRequest(), startContext)).status, 409);
  assert.deepEqual(creates, []);
  status = 'expired';
  const response = await hostedStart.POST(startRequest(), startContext);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.url, hostedSession(next, 'cs_test_next_fixture').url);
  assert.deepEqual(creates, [nextId]);
});

test('legacy session hints require independent payment and amount verification before recording', async (t) => {
  const hint = reservation({ legacy: true, sessionId: 'cs_test_legacy_fixture' });
  const calls = setup(t, { serviceRpc: () => ({ data: hint, error: null }) });
  globalThis.__checkoutProvider = {
    name: 'stripe', configured: true, createCheckout: () => assert.fail('created another legacy session'),
    async retrieveCheckout(id) { return { ...hostedSession(hint, id), attemptId: null, amountMinor: 1 }; },
  };
  assert.equal((await hostedStart.POST(startRequest(), startContext)).status, 409);
  assert.deepEqual(calls.filter(call => call.role === 'service_role').map(call => call.name), ['kinnso_reserve_stripe_checkout']);
});

test('the recorder checks the flag again and a refusal returns no checkout URL', async (t) => {
  setup(t, { errorFor: { kinnso_record_fake_checkout: 'fake_checkout_disabled' } });
  const response = await start.POST(startRequest(), startContext);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).data, undefined);
});

test('state-changing routes require the session and the service client', async (t) => {
  const calls = setup(t, { anonymous: true });
  assert.equal((await start.POST(startRequest(), startContext)).status, 401);
  assert.equal((await confirm.POST(confirmRequest())).status, 401);
  assert.equal(calls.length, 0);
  const authorized = setup(t);
  globalThis.__checkoutService = null;
  assert.equal((await start.POST(startRequest(), startContext)).status, 503);
  assert.equal((await confirm.POST(confirmRequest())).status, 503);
  assert.deepEqual(authorized.map(call => call.name), ['kinnso_actor', 'kinnso_traveller_payment', 'kinnso_actor']);
});

test('confirmation honors a database mode refusal for JSON and form posts', async (t) => {
  setup(t, { errorFor: { kinnso_confirm_fake_checkout: 'fake_checkout_disabled' } });
  assert.equal((await confirm.POST(confirmRequest())).status, 403);
  const form = await confirm.POST(confirmFormRequest());
  assert.equal(form.status, 303);
  assert.equal(form.headers.get('location'), 'https://journeys.example/zh-HK/requests?pay_error=payments-disabled');
});

test('an expired payment window is reported as a conflict without leaking backend detail', async (t) => {
  setup(t, { errorFor: { kinnso_traveller_start_checkout: 'payment_expired' } });
  const response = await start.POST(startRequest(), startContext);
  assert.equal(response.status, 409);
  const text = await response.text();
  assert.match(text, /CONFLICT/);
  assert.doesNotMatch(text, /payment_expired/);
});

test('a cross-origin checkout start is denied before any RPC runs', async (t) => {
  const calls = setup(t);
  const response = await start.POST(startRequest(undefined, 'https://foreign.example'), startContext);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test('a malformed checkout start payload is refused before any RPC runs', async (t) => {
  const calls = setup(t);
  const response = await start.POST(new Request(`https://journeys.example/api/booking-requests/${booking}/payment`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: '{not json' }), startContext);
  assert.equal(response.status, 400);
  assert.deepEqual(calls.map((call) => call.name), ['kinnso_actor']);
});

test('fake confirmation sends the session owner and payment ID to the service command', async (t) => {
  const calls = setup(t);
  const response = await confirm.POST(confirmRequest());
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.data.status, 'paid');
  assert.deepEqual(calls, [
    { role: 'authenticated', name: 'kinnso_actor', args: undefined },
    { role: 'service_role', name: 'kinnso_confirm_fake_checkout', args: { p_actor: owner, p_payment_id: payment } },
  ]);
});

test('confirmation validates the payment id and refuses foreign origins first', async (t) => {
  const calls = setup(t);
  for (const body of [{}, { paymentId: 'nope' }, { paymentId: 42 }, { other: payment }]) {
    assert.equal((await confirm.POST(confirmRequest(body))).status, 400, JSON.stringify(body));
  }
  assert.equal((await confirm.POST(new Request('https://journeys.example/api/payments/fake/confirm', { method: 'POST', headers: { ...headers('https://foreign.example'), 'Content-Type': 'application/json' }, body: JSON.stringify({ paymentId: payment }) }))).status, 403);
  assert.equal(calls.filter((call) => call.name !== 'kinnso_actor').length, 0);
});

test('confirmation maps a disabled flag and non-payable rows to refusals', async (t) => {
  setup(t, { errorFor: { kinnso_confirm_fake_checkout: 'payments_disabled' } });
  assert.equal((await confirm.POST(confirmRequest())).status, 403);
  setup(t, { errorFor: { kinnso_confirm_fake_checkout: 'payment_not_payable' } });
  assert.equal((await confirm.POST(confirmRequest())).status, 409);
});

test('confirmation is only available while the fake provider is active', async (t) => {
  const calls = setup(t);
  process.env.KINNSO_PAYMENTS_PROVIDER = 'stripe';
  const response = await confirm.POST(confirmRequest());
  assert.equal(response.status, 404);
  assert.equal(calls.filter((call) => call.name !== 'kinnso_actor').length, 0);
});

test('a start whose window just closed reports a conflict without creating a session', async (t) => {
  const calls = setup(t);
  globalThis.__checkoutClient.rpc = async (name) => {
    if (name === 'kinnso_actor') return { data: { id: owner, roles: ['trips'] }, error: null };
    if (name === 'kinnso_traveller_payment') return { data: { ...summary, enabled: true }, error: null };
    return { data: { paymentId: payment, status: 'expired', expired: true }, error: null };
  };
  const response = await start.POST(startRequest(), startContext);
  assert.equal(response.status, 409);
  assert.match(await response.text(), /CONFLICT/);
  assert.equal(calls.filter((call) => call.role === 'service_role').length, 0);
});

test('a confirmation that expires the window reports a conflict and redirects with a reason', async (t) => {
  setup(t);
  globalThis.__checkoutService.rpc = async () => ({ data: { paymentId: payment, status: 'expired', paidAt: null, expired: true }, error: null });
  const response = await confirm.POST(confirmRequest());
  assert.equal(response.status, 409);
  assert.match(await response.text(), /CONFLICT/);
  const form = await confirm.POST(confirmFormRequest());
  assert.equal(form.status, 303);
  assert.match(String(form.headers.get('location')), /\/zh-HK\/requests\?pay_error=payment-expired$/);
});

test('the checkout form post redirects back to the request list', async (t) => {
  setup(t);
  const response = await confirm.POST(confirmFormRequest());
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), 'https://journeys.example/zh-HK/requests?paid=1');
});

test('the checkout page shows the server-side amount in test mode', async (t) => {
  setup(t, { paymentSummary: { paymentStatus: 'processing', checkoutSessionId: 'fake_' + payment } });
  const response = await checkoutPage.GET(pageRequest(), pageContext);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  const html = await response.text();
  assert.match(html, /data-testid="fake-checkout"/);
  assert.match(html, /HK\$750\.50/);
  assert.match(html, /data-amount-minor="75050"/);
  assert.match(html, new RegExp(`name="paymentId" value="${payment}"`));
  assert.match(html, /Test mode/);
  assert.doesNotMatch(html, /card_number|cvc/i);
});

test('a paid payment redirects instead of showing a checkout form', async (t) => {
  setup(t);
  globalThis.__checkoutClient.rpc = async (name) => {
    if (name === 'kinnso_actor') return { data: { id: owner, roles: ['trips'] }, error: null };
    return { data: { ...summary, paymentStatus: 'paid', bookingStatus: 'paid' }, error: null };
  };
  const response = await checkoutPage.GET(pageRequest(), pageContext);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), 'https://journeys.example/zh-HK/requests?paid=1');
});

test('the checkout page is owner-only and needs a session', async (t) => {
  setup(t, { anonymous: true });
  assert.equal((await checkoutPage.GET(pageRequest(), pageContext)).status, 401);
  setup(t);
  globalThis.__checkoutClient.rpc = async (name) => {
    if (name === 'kinnso_actor') return { data: { id: owner, roles: ['trips'] }, error: null };
    return { data: null, error: { message: 'payment_not_found' } };
  };
  assert.equal((await checkoutPage.GET(pageRequest(), pageContext)).status, 404);
  setup(t);
  globalThis.__checkoutClient.rpc = async (name) => {
    if (name === 'kinnso_actor') return { data: { id: owner, roles: ['trips'] }, error: null };
    return { data: null, error: { message: 'forbidden' } };
  };
  assert.equal((await checkoutPage.GET(pageRequest(), pageContext)).status, 403);
});
