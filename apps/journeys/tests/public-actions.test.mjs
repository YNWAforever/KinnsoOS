import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as supabase from '@supabase/supabase-js';

const require = createRequire(import.meta.url);
const site = 'https://journeys.example';
const backend = 'https://fixture.supabase.co';
const targetId = '00000000-0000-0000-0000-000000000001';
const visitor = '11111111-1111-4111-8111-111111111111';
const base = { locale: 'zh-HK', email: ' Test@Example.test ', consent: true, website: '' };
const enquiry = { ...base, action: 'creator_collab', targetId, name: ' Guest ', message: ' A test message. ' };
const rsvp = { ...base, action: 'rsvp', targetId };
const waitlist = { ...base, action: 'waitlist' };

const compiled = await build({
  entryPoints: [fileURLToPath(new URL('../app/api/public/submissions/route.ts', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs',
  external: ['server-only', '@supabase/supabase-js', 'next/headers', 'next/server'],
  plugins: [{ name: 'local-only', setup(builder) {
    builder.onResolve({ filter: /supabase\/server$/ }, () => ({ path: 'visitor', external: true }));
    builder.onResolve({ filter: /telemetry\/server$/ }, () => ({ path: 'no-telemetry', external: true }));
  } }],
});

// Exercise the real PostgREST builders against an in-memory transport, with no ambient credentials.
function fixture(overrides = {}) {
  const env = {
    KINNSO_SUPABASE_URL: backend, KINNSO_APPROVED_SUPABASE_ORIGIN: backend, KINNSO_LEGACY_AUTH_ORIGIN: backend,
    KINNSO_SITE_URL: site, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    KINNSO_SUPABASE_SECRET_KEY: 'sb_secret_fixture', ENQUIRY_SUBMISSION_SECRET: 'synthetic-enquiry-key',
    ...overrides,
  };
  const calls = [];
  const state = { allowed: true, session: 'scheduled', actor: null, receipt: visitor, listing: [] };
  const transport = async (input, options) => {
    const url = new URL(input);
    const path = url.pathname.replace('/rest/v1/', '');
    const headers = new Headers(options.headers);
    const body = options.body && JSON.parse(options.body);
    calls.push({ path, method: options.method, body, headers, url });
    if (url.origin !== backend) throw Error('Unexpected origin');
    if (path === 'rpc/submit_enquiry') return state.error ?? Response.json(state.receipt);
    if (path === 'rpc/check_and_increment_rsvp_rate_limit') return state.rateError ?? Response.json(state.allowed);
    if (path === 'rpc/kinnso_actor') return Response.json({ id: state.verified ?? state.actor });
    if (path === 'community_sessions') {
      if (!url.searchParams.has('id')) return Response.json(state.listing);
      return Response.json(state.session ? [{ id: targetId, status: state.session, starts_at: '2099-01-01T00:00:00Z', duration_minutes: 30 }] : []);
    }
    if (path === 'session_waitlist' || path === 'session_rsvps') return state.error ?? new Response(null, { status: 201 });
    throw Error('Unexpected endpoint');
  };
  const client = (origin, key, options) => supabase.createClient(origin, key, {
    ...options, auth: { persistSession: false, autoRefreshToken: false }, global: { ...options?.global, fetch: transport },
  });
  const serverClient = async () => {
    calls.push({ path: 'visitor' });
    const user = client(backend, env.KINNSO_SUPABASE_PUBLISHABLE_KEY);
    user.auth.getUser = async () => {
      calls.push({ path: 'getUser' });
      return { data: { user: state.actor ? { id: state.actor } : null }, error: state.authError ?? null };
    };
    return user;
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', 'fetch', compiled.outputFiles[0].text)(name => {
    if (name === 'server-only' || name === 'no-telemetry') return {};
    if (name === 'visitor') return { serverClient };
    if (name === '@supabase/supabase-js') return { ...supabase, createClient(origin, key, options) {
      calls.push({ path: 'service' });
      return client(origin, key, options);
    } };
    return require(name);
  }, module, module.exports, { env }, transport);
  const post = (value, headers = {}) => module.exports.POST(new Request(site + '/api/public/submissions', {
    method: 'POST', body: JSON.stringify(value),
    headers: { host: 'journeys.example', origin: site, 'content-type': 'application/json',
      'x-vercel-forwarded-for': '203.0.113.9', 'x-forwarded-for': '198.51.100.7', ...headers },
  }));
  return { state, calls, post };
}

test('public actions reject forged targets, identity, opt-in, honeypot and origin before calling Supabase', async () => {
  const { calls, post } = fixture();
  for (const payload of [
    null, [], { ...rsvp, action: 'subscribe' }, { ...rsvp, targetId: undefined }, { ...rsvp, targetId: 'invalid' },
    { ...waitlist, targetId }, { ...rsvp, name: 'Guest' }, { ...waitlist, user_id: visitor },
    { ...waitlist, consent: false }, { ...enquiry, consent: 'true' }, { ...rsvp, consent: undefined },
    { ...waitlist, locale: 'fr' }, { ...rsvp, website: 'spam' }, { ...enquiry, website: undefined },
    { ...waitlist, email: 'bad' }, { ...rsvp, email: 'a'.repeat(250) + '@x.test' },
    { ...enquiry, name: ' ' }, { ...enquiry, name: 'a'.repeat(121) }, { ...enquiry, message: '短' },
    { ...enquiry, message: '🌎'.repeat(9) }, { ...enquiry, message: 'a'.repeat(4001) },
    { ...enquiry, ip: '198.51.100.3' }, { ...enquiry, message: 'a'.repeat(40000) },
  ]) assert.equal((await post(payload)).status, 400);
  for (const headers of [{ origin: 'https://elsewhere.example' }, { host: 'elsewhere.example' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await post(waitlist, headers)).status, 403);
  }
  assert.equal((await post(enquiry, { 'content-type': 'text/plain' })).status, 400);
  assert.deepEqual(calls, []);
});

test('approved backend, trusted IP and the action-specific credentials are required', async () => {
  for (const [action, environment, headers] of [
    [enquiry, { ENQUIRY_SUBMISSION_SECRET: ' ' }], [rsvp, { KINNSO_LEGACY_AUTH_ORIGIN: site }],
    [waitlist, { KINNSO_SUPABASE_SECRET_KEY: '' }], [waitlist, { KINNSO_SUPABASE_SECRET_KEY: 'sb_publishable_anon' }],
    [waitlist, { KINNSO_SUPABASE_SECRET_KEY: 'x.' + Buffer.from('{"role":"service_role","ref":"elsewhere"}').toString('base64url') + '.x' }],
    [enquiry, {}, { 'x-vercel-forwarded-for': 'unknown' }], [rsvp, {}, { 'x-vercel-forwarded-for': 'invalid' }],
  ]) {
    const { calls, post } = fixture(environment);
    assert.equal((await post(action, headers)).status, 503);
    assert.deepEqual(calls, []);
  }
});

test('both enquiries submit a single visitor RPC with the database HMAC, exact target and fixed quota', async () => {
  for (const [action, raw, ip] of [
    ['creator_collab', '203.0.113.9', '203.0.113.9'],
    ['merchant_contact', '2001:0db8:0:0:0:0:2:1', '2001:db8::2:1'],
    ['creator_collab', '::ffff:c000:0280', '::ffff:192.0.2.128'],
  ]) {
    const { post, calls } = fixture({ KINNSO_SUPABASE_SECRET_KEY: '' });
    const response = await post({ ...enquiry, action }, { 'x-vercel-forwarded-for': raw });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(calls.map(call => call.path), ['visitor', 'rpc/submit_enquiry']);
    const { headers, body, url } = calls[1];
    assert.equal(headers.get('apikey'), 'sb_publishable_fixture');
    const [, expiry, signature] = headers.get('x-kinnso-enquiry-attestation').match(/^v1\.(\d+)\.([a-f0-9]{64})$/);
    assert.ok(Math.abs(Number(expiry) - Math.floor(Date.now() / 1000) - 120) < 3);
    assert.equal(signature, createHmac('sha256', 'synthetic-enquiry-key').update(ip + '\n' + expiry).digest('hex'));
    assert.equal(url.search, '');
    assert.deepEqual(body, { p_type: action, p_creator_id: action === 'creator_collab' ? targetId : null,
      p_merchant_profile_id: action === 'merchant_contact' ? targetId : null, p_name: 'Guest',
      p_email: 'test@example.test', p_message: 'A test message.', p_ip: ip, p_max_requests: 5, p_window_seconds: 3600 });
  }
});

const failure = (code, message, status = 400) => Response.json({ code, message }, { status });
test('enquiry rejection, stale targets and unconfirmed writes never produce a success receipt or echo personal data', async () => {
  for (const [patch, expected] of [
    [{ receipt: null }, 404], [{ receipt: 'bad' }, 503],
    [{ error: failure('22023', 'enquiry_rate_limited') }, 429],
    [{ error: failure('42501', 'invalid_enquiry_attestation test@example.test') }, 503],
  ]) {
    const { post, state } = fixture();
    Object.assign(state, patch);
    const response = await post(enquiry);
    assert.equal(response.status, expected);
    assert.doesNotMatch(await response.text(), /example\.test|attestation|message|Guest/);
  }
});

test('both session actions fail closed on throttle errors, auth failures and account mismatches', async () => {
  for (const action of [rsvp, waitlist]) {
    for (const [patch, expected] of [
      [{ allowed: false }, 429], [{ allowed: null }, 503], [{ rateError: failure('42501', 'denied') }, 503],
      [{ authError: new Error('auth offline') }, 503], [{ actor: visitor, verified: targetId }, 403],
    ]) {
      const { post, calls, state } = fixture();
      Object.assign(state, patch);
      assert.equal((await post(action)).status, expected);
      assert.equal(calls[1].path, 'rpc/check_and_increment_rsvp_rate_limit');
      assert.deepEqual(calls[1].body, { p_ip: '203.0.113.9', p_max_requests: 10, p_window_seconds: 3600 });
      assert.equal(calls.some(call => /service|session_waitlist|session_rsvps/.test(call.path)), false);
      if ('allowed' in patch || patch.rateError) assert.equal(calls.length, 2);
    }
  }
});

test('RSVP rechecks visible session state, uses visitor grants and treats duplicate addresses identically', async () => {
  for (const session of ['scheduled', 'live', 'ended', 'cancelled', null]) {
    const { post, state, calls } = fixture({ KINNSO_SUPABASE_SECRET_KEY: '', ENQUIRY_SUBMISSION_SECRET: '' });
    state.session = session;
    state.actor = session === 'scheduled' ? visitor : null;
    if (!state.actor) state.authError = new supabase.AuthSessionMissingError();
    if (session === 'live') state.error = failure('23505', 'duplicate test@example.test', 409);
    const result = await post(rsvp);
    const open = ['scheduled', 'live'].includes(session);
    assert.equal(result.status, open ? 200 : 404);
    assert.equal(calls.find(call => call.path === 'community_sessions').url.searchParams.get('id'), 'eq.' + targetId);
    assert.equal(calls.some(call => call.path === 'service'), false);
    const inserted = calls.find(call => call.path === 'session_rsvps');
    if (!open) { assert.equal(inserted, undefined); continue; }
    assert.deepEqual(await result.json(), { ok: true });
    assert.equal(inserted.headers.get('apikey'), 'sb_publishable_fixture');
    assert.deepEqual(inserted.body, { session_id: targetId, email: 'test@example.test', user_id: state.actor });
  }
});

test('waitlist normalizes every locale and only constructs a privileged writer after visitor checks', async () => {
  for (const locale of ['zh-HK', 'zh-hk', 'zh-tw', 'zh-cn', 'ko', 'ja', 'th', 'en']) {
    const { post, state, calls } = fixture({ ENQUIRY_SUBMISSION_SECRET: '' });
    if (locale === 'th') state.error = failure('23505', 'duplicate test@example.test', 409);
    if (locale === 'ja') state.actor = visitor;
    const response = await post({ ...waitlist, locale });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    const paths = calls.map(call => call.path);
    assert.equal(paths[1], 'rpc/check_and_increment_rsvp_rate_limit');
    assert.ok(paths.indexOf('getUser') > 1 && paths.indexOf('getUser') < paths.indexOf('service'));
    assert.deepEqual(paths.slice(-2), ['service', 'session_waitlist']);
    const inserted = calls.at(-1);
    assert.equal(inserted.headers.get('apikey'), 'sb_secret_fixture');
    assert.equal(inserted.method, 'POST');
    assert.equal(inserted.url.search, '');
    assert.deepEqual(inserted.body, { email: 'test@example.test', user_id: state.actor, locale: locale.toLowerCase() });
  }
});

test('a project-bound service role alone enables session writes without enabling unsigned enquiries', async () => {
  const jwt = 'e30.' + Buffer.from(JSON.stringify({ role: 'service_role', ref: 'fixture' })).toString('base64url') + '.fixture';
  const { calls, post, state } = fixture({
    KINNSO_SUPABASE_SECRET_KEY: undefined, KINNSO_SUPABASE_SERVICE_ROLE_KEY: jwt,
    ENQUIRY_SUBMISSION_SECRET: undefined,
  });
  for (const action of ['creator_collab', 'merchant_contact']) {
    assert.equal((await post({ ...enquiry, action })).status, 503);
  }
  assert.equal(calls.length, 0);
  state.authError = new supabase.AuthSessionMissingError();
  assert.equal((await post(waitlist)).status, 200);
  const listing = calls.find(call => call.path === 'community_sessions');
  assert.equal(listing.url.searchParams.get('select'), 'id');
  assert.equal(listing.url.searchParams.get('or'), '(status.in.(scheduled,live),and(status.eq.ended,replay_url.not.is.null))');
  assert.equal(listing.url.searchParams.get('limit'), '1');
  assert.equal(calls.at(-1).path, 'session_waitlist');
  assert.equal(calls.at(-1).headers.get('apikey'), jwt);
  assert.deepEqual(calls.at(-1).body, { email: 'test@example.test', locale: 'zh-hk', user_id: null });
  assert.equal((await post(rsvp)).status, 200);
  assert.equal(calls.at(-1).path, 'session_rsvps');
  for (const call of calls.filter(call => call.headers && call.path !== 'session_waitlist')) {
    assert.equal(call.headers.get('apikey'), 'sb_publishable_fixture');
    assert.equal(call.headers.has('x-kinnso-enquiry-attestation'), false);
  }
});

test('stale waitlist state and database failures never report successful registration', async () => {
  const { state, post, calls } = fixture();
  state.listing = [{ id: targetId }];
  assert.equal((await post(waitlist)).status, 404);
  assert.equal(calls.some(call => call.path === 'service'), false);
  for (const action of [waitlist, rsvp]) {
    state.listing = [];
    state.error = failure('42501', 'private test@example.test', 403);
    const response = await post(action);
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /test@example.test|private|42501/);
  }
});
