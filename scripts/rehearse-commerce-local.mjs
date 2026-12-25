import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { assertMigrationLedger, migrationInventory, verifyDatabaseTypes } from './db-type-provenance.mjs';
import { authorizeRehearsalTarget } from './isolated-rehearsal.mjs';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
assert.ok(process.argv.length <= 3, 'Usage: node scripts/rehearse-commerce-local.mjs [local state file]');
assert.equal(process.env.BOOKING_LIVE, 'false', 'Explicitly set BOOKING_LIVE=false before running');
assert.equal(process.env.KINNSO_PAYMENTS_ENABLED, 'false', 'Explicitly set KINNSO_PAYMENTS_ENABLED=false before running');
assert.ok(!process.env.DOCKER_HOST, 'Use a local Docker context, not a DOCKER_HOST override');
const privateRoot = realpathSync(path.join(root, '.local-private'));
const stateFile = realpathSync(path.resolve(root, process.argv[2] ?? '.local-private/stage0-20261225/STAGE0_STATE.json'));
const relativeState = path.relative(privateRoot, stateFile);
assert.ok(relativeState && !relativeState.startsWith('..') && !path.isAbsolute(relativeState), 'State must be inside the local rehearsal workspace');
const state = JSON.parse(readFileSync(stateFile, 'utf8'));
assert.equal(realpathSync(state.root), root);
assert.match(state.project, /^kinnsoos-rehearsal-[a-f0-9]{12}$/);
assert.equal(state.container, `supabase_db_${state.project}`);
assert.equal(state.network, `supabase_network_${state.project}`);

const docker = (args, options = {}) => execFileSync('docker', args, {
  stdio: ['pipe', 'pipe', 'pipe'], timeout: 90000, maxBuffer: 32 * 1024 * 1024, ...options,
});
const text = (args, options) => docker(args, options).toString('utf8').trim();
assert.match(text(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']), /^(npipe|unix):\/\//,
  'A local named pipe or Unix socket is required');
const inspection = JSON.parse(text(['inspect', state.container]))[0];
const marker = JSON.parse(readFileSync(path.join(state.workdir, 'OWNER.json'), 'utf8'));
authorizeRehearsalTarget({
  root, workdir: state.workdir, marker, inspection,
  config: readFileSync(path.join(state.workdir, 'supabase', 'config.toml'), 'utf8'),
  linked: existsSync(path.join(state.workdir, 'supabase', '.temp', 'project-ref')),
});
assert.equal(marker.portBase, state.portBase);
assert.equal(inspection.State.Running, true, 'Start only the owned rehearsal database before running');
assert.deepEqual(inspection.HostConfig.PortBindings['5432/tcp'], [{ HostIp: '127.0.0.1', HostPort: String(state.portBase + 2) }]);
assert.deepEqual(Object.keys(inspection.NetworkSettings.Networks), [state.network]);
const source = text(['exec', state.container, 'printenv', 'POSTGRES_DB']);
assert.match(source, /^[a-z_]+$/);
const sql = (database, statement) => text(['exec', '-i', state.container, 'psql', '-XqAt', '-U', 'supabase_admin',
  '-d', database, '-v', 'ON_ERROR_STOP=1'], { input: statement + '\n' });
const flags = 'select kinnso_internal.payments_enabled(), kinnso_internal.fake_checkout_enabled(), kinnso_internal.email_outbox_enabled();';
const empty = `select (select count(*) from public.bookings), (select count(*) from public.booking_settlements),
  (select count(*) from kinnso_internal.booking_refund_attempts), (select count(*) from public.email_outbox),
  (select count(*) from public.notifications), (select count(*) from kinnso_internal.booking_pilot_approvals);`;
assertMigrationLedger(migrationInventory(root), sql(source, 'select version from supabase_migrations.schema_migrations order by version;').split(/\r?\n/));
const provenance = verifyDatabaseTypes(root);
assert.ok(provenance.migrationHead >= '20261225220000', 'Stage 9 pilot operations must already be migrated');
assert.equal(sql(source, flags), 'f|f|f');
assert.equal(sql(source, empty), '0|0|0|0|0|0');

const suffix = randomBytes(6).toString('hex');
const database = `stage8_${suffix}`;
const dbRole = `stage8_api_${suffix}`;
const origin = `http://127.0.0.1:${state.portBase + 1}`;
const fixtureKey = randomBytes(32).toString('hex');
const fixturePassword = randomBytes(32).toString('hex');
const fixtureWebhook = randomUUID();
const fixtureCron = randomBytes(32).toString('hex');
const operatorContext = new AsyncLocalStorage();
const requestTraces = [];
const rejectedRequests = [];
const fakeCheckouts = [];
const fakeRefunds = [];
const fakeRefundReceipts = [];
const fakeRefundReads = [];
const fakeReads = [];
const raceGate = Promise.withResolvers();
let raceArrivals = 0;
let loseCheckoutEvent = null;
let interruptRefundLedger = null;
let cloned = false;
let createdRole = false;
let sidecar = null;
let receipt;
const local = statement => sql(database, statement);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(claims) {
  const unsigned = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 });
  return `${unsigned}.${createHmac('sha256', fixtureKey).update(unsigned).digest('base64url')}`;
}

const realFetch = globalThis.fetch;
const { Request, Response, FormData } = globalThis;
const routes = new Set([
  '/experiences', '/merchant_public_profiles', '/guides', '/kinnso_ops_members', '/merchant_profiles', '/creators',
  '/creator_social_handles', '/booking_payment_exceptions', '/rpc/list_public_availability', '/rpc/list_my_booking_pilot_slots',
  '/rpc/check_and_increment_checkout_rate_limit', '/rpc/reserve_booking_checkout', '/rpc/attach_booking_checkout_session',
  '/rpc/release_booking_reservation', '/rpc/expire_booking_reservations', '/rpc/ingest_stripe_booking_event',
  '/rpc/confirm_booking_from_webhook', '/rpc/get_booking_by_checkout_session', '/rpc/get_held_booking_callback_reference',
  '/rpc/reconcile_held_booking_callback', '/rpc/mark_booking_completed', '/rpc/record_booking_payout_receipt',
  '/rpc/list_booking_payout_reconciliation', '/rpc/begin_booking_refund_attempt', '/rpc/record_booking_refund_issue',
  '/rpc/admin_cancel_and_refund_booking', '/rpc/creator_earnings_summary', '/rpc/get_kinnso_creator_earnings',
  '/rpc/list_ops_commerce_attention', '/rpc/get_commerce_alert_snapshot', '/rpc/kinnso_public_health',
  '/rpc/kinnso_public_launch_digest', '/rpc/kinnso_email_outbox_health_v1',
  '/rpc/get_ops_booking_pilot_console', '/rpc/admin_set_booking_pilot_approval',
  '/rpc/admin_revoke_booking_pilot_approval', '/rpc/get_booking_refund_verification_terms',
]);

function actor(name) {
  return { id: randomUUID(), session: randomUUID(), email: `${name}@stage6.example.invalid` };
}
const merchant = actor('merchant'), creator = actor('creator'), admin = actor('admin'), analyst = actor('analyst');
const traveler = actor('traveler'), visitor = actor('visitor'), secondBuyer = actor('second-buyer');
const actors = [merchant, creator, admin, analyst, traveler, visitor, secondBuyer];
const merchantProfile = randomUUID(), experience = randomUUID(), guide = randomUUID();
const raceSlot = randomUUID(), lateSlot = randomUUID(), legacySlot = randomUUID(), failedSlot = randomUUID();
const quotaSlot = randomUUID();
const loadDeps = app => createRequire(new URL(`../apps/${app}/package.json`, import.meta.url));
const webRequire = loadDeps('web');
const journeysRequire = loadDeps('journeys');
const { createClient } = webRequire('@supabase/supabase-js');
const { build } = journeysRequire('esbuild');
const Stripe = webRequire('stripe');
let anonClient;
let service;

async function load(app, entry, { exerciseCheckout = false } = {}) {
  const directory = new URL(`../apps/${app}/`, import.meta.url);
  const fixtures = {
    'server-only': '',
    'next/cache': 'export const revalidatePath = () => {};',
    '@/lib/supabase/server': 'export const createSupabaseServerClient = async () => globalThis.stage6Session();',
    '@/lib/stripe/client': 'export { toStripeAmount } from "./lib/stripe/client.ts"; export const getStripeClient = () => globalThis.stage6StripeFixture;',
  };
  if (exerciseCheckout) fixtures['@/lib/product-state'] = 'export const resolveConfiguredProductState = () => globalThis.stage6CheckoutDecision();';
  const compiled = await build({
    entryPoints: [fileURLToPath(new URL(entry, directory))],
    absWorkingDir: fileURLToPath(directory), bundle: true, packages: 'external', format: 'cjs', platform: 'node', write: false,
    plugins: [{
      name: 'isolated-commerce-fixture-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^(server-only|next\/cache|@\/lib\/supabase\/server|@\/lib\/stripe\/client|@\/lib\/product-state)$/ },
          args => Object.hasOwn(fixtures, args.path) ? { path: args.path, namespace: 'stage6' } : undefined);
        builder.onLoad({ filter: /.*/, namespace: 'stage6' }, args => ({
          contents: fixtures[args.path], resolveDir: fileURLToPath(directory),
        }));
      },
    }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
    app === 'web' ? webRequire : journeysRequire, module, module.exports,
  );
  return module.exports;
}

function lookup(id) {
  return JSON.parse(local(`select to_jsonb(booking) from public.bookings as booking where id='${id}';`));
}

function noticeCounts() {
  return local('select (select count(*) from public.notifications),(select count(*) from public.email_outbox);');
}

try {
  const dump = docker(['exec', state.container, 'pg_dump', '-Fc', '-U', 'supabase_admin', '-d', source]);
  sql('_supabase', `create database ${database} template template0 owner "${source}";`);
  cloned = true;
  docker(['exec', '-i', state.container, 'pg_restore', '-U', 'supabase_admin', '-d', database, '--exit-on-error', '--single-transaction'], { input: dump });
  local(`begin; create role ${dbRole} noinherit login password '${fixturePassword}'; grant anon, authenticated, service_role to ${dbRole}; commit;`);
  createdRole = true;
  local(`
    insert into auth.users(id,email,email_confirmed_at) values
      ${actors.map(member => `('${member.id}','${member.email}',now())`).join(',')};
    insert into auth.sessions(id,user_id) values ${actors.map(member => `('${member.session}','${member.id}')`).join(',')};
    insert into public.kinnso_ops_members(user_id,display_name,role,status) values
      ('${admin.id}','Fixture admin','admin','active'), ('${analyst.id}','Fixture analyst','analyst','active');
    insert into public.creators(id,display_name,handle,status) values ('${creator.id}','Fixture creator','stage6-creator','active')
      on conflict (id) do update set display_name=excluded.display_name, handle=excluded.handle, status='active';
    begin;
    select set_config('request.jwt.claims', jsonb_build_object('sub','${admin.id}','session_id','${admin.session}')::text, true);
    set local role authenticated;
    select public.admin_set_creator_listed('${creator.id}', true, 'Fixture guide source');
    reset role;
    commit;
    insert into public.guides(id,creator_id,creator_handle,creator_name,slug,title,summary,cover_url,city,status,published_at) values
      ('${guide}','${creator.id}','stage6-creator','Fixture creator','stage6-guide','Fixture guide','Fixture guide summary','https://stage6.example.invalid/cover','Hong Kong','published',now());
    insert into public.merchant_profiles(id,user_id,company_name,contact_email,status,slug) values
      ('${merchantProfile}','${merchant.id}','Fixture merchant','${merchant.email}','active','stage6-merchant');
    insert into public.experiences(id,merchant_profile_id,slug,title,city,price_amount,currency,status,published_at) values
      ('${experience}','${merchantProfile}','stage6-walk','Fixture HKD walk','Hong Kong',1200,'HKD','published',now());
    insert into public.experience_availability(id,experience_id,date,capacity) values
      ('${raceSlot}','${experience}',current_date+7,1), ('${lateSlot}','${experience}',current_date+8,1),
      ('${legacySlot}','${experience}',current_date+9,1), ('${failedSlot}','${experience}',current_date+10,1),
      ('${quotaSlot}','${experience}',current_date+11,5);
  `);
  sidecar = text(['run', '-d', '--pull', 'never', '--name', `stage8-rest-${suffix}`, '--label', `com.supabase.cli.project=${state.project}`,
    '--network', state.network, '-p', `127.0.0.1:${state.portBase + 1}:3000`,
    '-e', 'PGRST_DB_URI', '-e', 'PGRST_JWT_SECRET', '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon',
    'public.ecr.aws/supabase/postgrest:v16.6'], {
    env: { ...process.env, PGRST_DB_URI: `postgresql://${dbRole}:${fixturePassword}@${state.container}:5432/${database}`, PGRST_JWT_SECRET: fixtureKey },
  });
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    ready = await realFetch(origin, { signal: AbortSignal.timeout(1000), redirect: 'error' }).then(response => response.ok, () => false);
    if (ready) break;
    await wait(250);
  }
  assert.ok(ready, 'The loopback PostgREST fixture did not start');
  for (const key of Object.keys(process.env)) if (/STRIPE|SUPABASE|DATABASE_URL|RESEND|EMAIL_PROVIDER|KINNSO_EMAIL_|ALERT|CRON_SECRET|VERCEL/.test(key)) delete process.env[key];
  const anonKey = jwt({ role: 'anon' });
  const serviceKey = jwt({ role: 'service_role' });
  Object.assign(process.env, {
    BOOKING_LIVE: 'false', KINNSO_PAYMENTS_ENABLED: 'false', KINNSO_ENVIRONMENT: 'local',
    KINNSO_SITE_URL: origin, NEXT_PUBLIC_SITE_URL: origin,
    SUPABASE_URL: origin, SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    KINNSO_SUPABASE_URL: origin, KINNSO_APPROVED_SUPABASE_ORIGIN: origin, KINNSO_LEGACY_AUTH_ORIGIN: origin,
    KINNSO_SUPABASE_PUBLISHABLE_KEY: anonKey, KINNSO_SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    STRIPE_WEBHOOK_SECRET: fixtureWebhook, CRON_SECRET: fixtureCron,
    KINNSO_COMMERCE_ALERTS_MODE: 'preview', KINNSO_ALERT_WEBHOOK_URL: 'https://stage6-no-delivery.invalid/notify',
  });
  globalThis.fetch = async (input, options) => {
    const request = new Request(input, options);
    const url = new URL(request.url);
    const endpoint = url.pathname.replace(/^\/rest\/v1/, '');
    if (url.origin !== origin || !url.pathname.startsWith('/rest/v1/') || !routes.has(endpoint) || !['GET', 'POST'].includes(request.method)) {
      rejectedRequests.push(url.origin);
      throw new Error('Only approved loopback Supabase traffic is permitted');
    }
    requestTraces.push(endpoint);
    const payload = request.body ? await request.clone().json() : null;
    if (endpoint === '/rpc/reserve_booking_checkout' && payload?.p_availability_id === raceSlot) {
      raceArrivals++;
      if (raceArrivals === 2) raceGate.resolve(true);
      assert.equal(await Promise.race([raceGate.promise, wait(7000, false, { ref: false })]), true,
        'Both buyers must pass the public precheck and reach reservation');
    }
    if (endpoint === '/rpc/admin_cancel_and_refund_booking' && payload?.p_booking_id === interruptRefundLedger) {
      return Response.json({ code: 'PGRST000', message: 'Fixture interrupted the booking ledger request' }, { status: 503 });
    }
    const response = await realFetch(origin + endpoint + url.search, {
      method: request.method, headers: request.headers, signal: request.signal, redirect: 'error',
      ...(request.body ? { body: request.body, duplex: 'half' } : {}),
    });
    if (endpoint === '/rpc/ingest_stripe_booking_event' && payload?.p_event_id === loseCheckoutEvent && response.ok) {
      await response.arrayBuffer();
      return Response.json({ code: 'PGRST000', message: 'Fixture dropped the committed provider acknowledgement' }, { status: 503 });
    }
    return response;
  };
  const sessions = new Map();
  anonClient = createClient(origin, anonKey);
  service = createClient(origin, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  for (const member of [...actors, null]) {
    const claims = member ? { role: 'authenticated', sub: member.id, session_id: member.session } : { role: 'anon' };
    const client = createClient(origin, anonKey, { accessToken: async () => jwt(claims) });
    Object.defineProperty(client, 'auth', { value: {
      getUser: async () => ({ data: { user: member } }),
      getClaims: async () => ({ data: { claims } }),
    } });
    sessions.set(member?.id, client);
  }
  const as = (member, callback) => operatorContext.run({ member }, callback);
  globalThis.stage6Session = () => {
    const context = operatorContext.getStore();
    assert.ok(context, 'An explicit fixture caller is required');
    return sessions.get(context.member?.id);
  };
  globalThis.stage6CheckoutDecision = () => {
    assert.equal(process.env.BOOKING_LIVE, 'false');
    assert.ok(operatorContext.getStore(), 'Fixture checkout is in-process only');
    return { bookingLive: true, agentLive: false };
  };
  globalThis.stage6StripeFixture = {
    checkout: { sessions: {
      create: async params => {
        const label = fakeCheckouts.length ? `run_${fakeCheckouts.length + 1}` : 'winner';
        const id = `cs_stage6_${label}`;
        fakeCheckouts.push({ id, params });
        if (operatorContext.getStore()?.member?.id === visitor.id) throw new Error('Fixture checkout not created');
        return { id, url: `https://stage6-checkout.invalid/${id}`, expires_at: params.expires_at };
      },
      expire: async () => { throw new Error('Unexpected fixture expiry request'); },
      retrieve: async id => {
        fakeReads.push(id);
        return { id, mode: 'payment', status: 'complete', payment_status: 'paid', payment_intent: 'pi_stage6_legacy', amount_total: 120000, currency: 'hkd' };
      },
    } },
    refunds: { create: async (params, options) => {
      fakeRefunds.push({ intent: params.payment_intent, key: options.idempotencyKey });
      await wait(150);
      assert.equal(params.amount, 120000);
      const object = { id: `re_stage6_${fakeRefunds.length}`, status: 'succeeded',
        payment_intent: params.payment_intent, amount: 120000, currency: 'hkd' };
      fakeRefundReceipts.push(object);
      return object;
    }, retrieve: async (id, _params, options) => {
      fakeRefundReads.push({ id, options });
      const object = fakeRefundReceipts.find(row => row.id === id);
      if (!object) throw new Error('Fixture refund not found');
      return object;
    } },
  };

  const checkout = await load('web', 'lib/experiences/booking-actions.ts');
  const fixtureCheckout = await load('web', 'lib/experiences/booking-actions.ts', { exerciseCheckout: true });
  const webhook = await load('web', 'app/api/stripe/webhook/route.ts');
  const confirmation = await load('web', 'lib/experiences/booking-confirmation-queries.ts');
  const expiry = await load('web', 'app/api/cron/booking-reservation-expire/route.ts');
  const bookingActions = await load('web', 'lib/bookings/actions.ts');
  const held = await load('web', 'lib/bookings/reconciliation-actions.ts');
  const exceptions = await load('web', 'lib/bookings/payment-exception-queue.ts');
  const payoutActions = await load('web', 'lib/bookings/payout-reconciliation-actions.ts');
  const payout = await load('web', 'lib/bookings/payout-reconciliation.ts');
  const csv = await load('web', 'app/api/admin/booking-payout-reconciliation/route.ts');
  const alerts = await load('web', 'lib/bookings/commerce-attention.ts');
  const cron = await load('journeys', 'app/api/cron/health-alert/route.ts');
  const adminClient = sessions.get(admin.id);
  const analystClient = sessions.get(analyst.id);

  const checkoutInput = availabilityId => ({ availabilityId, qty: '1', guestEmail: 'guest@stage6.example.invalid' });
  const attribution = { locale: 'en', sourceSurface: 'guide', guideSlug: 'stage6-guide' };
  const create = (member, slot) => as(member, () => fixtureCheckout.createCheckoutSessionAction(experience, checkoutInput(slot), attribution));
  const notifyOff = () => assert.equal(noticeCounts(), '0|0');
  const remaining = async slot => {
    const result = await anonClient.rpc('list_public_availability', { p_experience_id: experience });
    assert.equal(result.error, null);
    return result.data.find(value => value.id === slot)?.remaining;
  };
  const checkedOut = async result => {
    assert.ok(result.ok, JSON.stringify(result));
    const url = new URL(result.checkoutUrl);
    assert.equal(url.origin, 'https://stage6-checkout.invalid');
    const sessionId = url.pathname.slice(1);
    assert.match(sessionId, /^cs_stage6_[A-Za-z0-9_]+$/);
    const row = await confirmation.getBookingByCheckoutSession(sessionId);
    assert.equal(row?.status, 'pending_payment');
    return { id: row.bookingId, session: sessionId };
  };
  function deliver(eventId, sessionId, intent, { status = 'paid', type = 'checkout.session.completed', secret = fixtureWebhook } = {}) {
    const raw = JSON.stringify({
      id: eventId, object: 'event', type, livemode: false,
      data: { object: { id: sessionId, mode: 'payment', status: 'complete', payment_status: status, payment_intent: intent,
        amount_total: 120000, currency: 'hkd', customer_email: 'discarded@stage6.example.invalid' } },
    }, null, 2);
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: raw, secret });
    return webhook.POST(new Request(`${origin}/api/stripe/webhook`, {
      method: 'POST', headers: { 'stripe-signature': signature }, body: raw,
    })).then(response => response.status);
  }
  const poll = async () => {
    const response = await cron.GET(new Request(`${origin}/api/cron/health-alert`, { headers: { authorization: `Bearer ${fixtureCron}` } }));
    assert.equal(response.status, 200);
    const body = (await response.json()).data;
    assert.equal(body.delivered, false);
    assert.equal(body.dryRun, true);
    assert.equal(body.webhookConfigured, true);
    assert.ok(!JSON.stringify(body).includes('stage6.example.invalid'));
    return body;
  };
  const confirmByPayout = async (id, leg, outcome, amount, reference, member = admin) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ outcome, reference, amountMinor: String(amount), currency: 'HKD', reason: 'Fixture rail evidence' })) form.set(key, value);
    return as(member, () => payoutActions.recordPayoutReceipt('en', id, leg, form));
  };
  const oneSettlement = async id => (await payout.listPayoutReconciliation(adminClient, { booking: id })).rows[0];
  const approve = async (member, slot, seatLimit, reference, hours = 1) => {
    const result = await adminClient.rpc('admin_set_booking_pilot_approval', {
      p_traveler_email: member.email, p_availability_id: slot, p_seat_limit: seatLimit,
      p_approval_reference: reference, p_expires_in_hours: hours, p_reason: 'Local rehearsal approval',
    });
    assert.equal(result.error, null, result.error?.message);
    return result.data;
  };

  const requestCount = requestTraces.length;
  assert.equal((await as(traveler, () => checkout.createCheckoutSessionAction(experience, checkoutInput(raceSlot), attribution))).ok, false);
  assert.equal(requestTraces.length, requestCount, 'Booking-off gate must not hit even local dependencies');
  assert.equal(fakeCheckouts.length, 0);
  assert.equal(local(empty), '0|0|0|0|0|0');

  assert.equal((await create(null, raceSlot)).ok, false);
  assert.equal((await create(traveler, raceSlot)).ok, false);
  assert.equal(local(empty), '0|0|0|0|0|0');
  const analystGrant = await analystClient.rpc('admin_set_booking_pilot_approval', {
    p_traveler_email: traveler.email, p_availability_id: raceSlot, p_seat_limit: 1,
    p_approval_reference: 'denied', p_expires_in_hours: 1, p_reason: 'Denied local check',
  });
  assert.equal(analystGrant.error?.message, 'forbidden');
  for (const item of [
    [traveler, raceSlot, 1, 'local-race'], [secondBuyer, raceSlot, 1, 'local-race'],
    [traveler, lateSlot, 1, 'local-late'], [traveler, legacySlot, 1, 'local-legacy'],
    [secondBuyer, legacySlot, 1, 'local-reuse'], [visitor, failedSlot, 1, 'local-failure'],
    [traveler, failedSlot, 1, 'local-quota'], [secondBuyer, quotaSlot, 2, 'local-volume'],
  ]) await approve(...item);
  const analystConsole = await analystClient.rpc('get_ops_booking_pilot_console');
  assert.equal(analystConsole.error, null);
  assert.equal(analystConsole.data.canManage, false);
  assert.equal(analystConsole.data.approvals.length, 8);
  assert.ok(analystConsole.data.slots.some(slot => slot.availabilityId === raceSlot));
  const pilotProbeStart = requestTraces.length;
  const denied = await as(merchant, () => fixtureCheckout.createCheckoutSessionAction(experience,
    { ...checkoutInput(lateSlot), travelerUserId: traveler.id, pilot: true }, attribution));
  assert.equal(denied.ok, false);
  assert.equal((await create(secondBuyer, lateSlot)).ok, false);
  assert.equal((await as(secondBuyer, () => fixtureCheckout.createCheckoutSessionAction(experience,
    { ...checkoutInput(quotaSlot), qty: '3' }, attribution))).ok, false);
  assert.ok(requestTraces.slice(pilotProbeStart).every(pathname => pathname === '/rpc/list_my_booking_pilot_slots'));
  assert.equal(fakeCheckouts.length, 0);
  assert.equal(local('select count(*) from public.bookings;'), '0');

  const reserve = (member, slot, qty) => service.rpc('reserve_booking_checkout', {
    p_experience_id: experience, p_availability_id: slot, p_qty: qty, p_traveler_user_id: member.id,
  });
  const volumeRace = await Promise.all([reserve(secondBuyer, quotaSlot, 2), reserve(secondBuyer, quotaSlot, 2)]);
  assert.equal(volumeRace.filter(result => !result.error).length, 1);
  assert.equal(volumeRace.find(result => result.error).error.message, 'booking_pilot_denied');
  const volumeHold = volumeRace.find(result => !result.error).data;
  assert.equal(await remaining(quotaSlot), 3);
  assert.equal((await adminClient.rpc('admin_revoke_booking_pilot_approval', {
    p_traveler_user_id: secondBuyer.id, p_availability_id: quotaSlot, p_reason: 'Local quota suspension',
  })).error, null);
  const revoked = await service.rpc('attach_booking_checkout_session', {
    p_booking_id: volumeHold.bookingId, p_stripe_checkout_session_id: 'cs_stage8_revoked', p_stripe_expires_at: volumeHold.expiresAt,
  });
  assert.equal(revoked.error?.message, 'booking_pilot_denied');
  assert.equal(lookup(volumeHold.bookingId).stripe_checkout_session_id, null);
  assert.equal((await service.rpc('release_booking_reservation', { p_booking_id: volumeHold.bookingId })).error, null);
  assert.equal(await remaining(quotaSlot), 5);
  assert.equal((await create(secondBuyer, quotaSlot)).ok, false);
  await approve(secondBuyer, quotaSlot, 2, 'local-volume');

  assert.equal(await remaining(raceSlot), 1);
  const race = await Promise.all([create(traveler, raceSlot), create(secondBuyer, raceSlot)]);
  assert.equal(raceArrivals, 2);
  assert.equal(race.filter(result => result.ok).length, 1);
  assert.match(race.find(result => !result.ok).errors.form[0], /not enough spots/i);
  assert.equal(fakeCheckouts.length, 1);
  const winner = await checkedOut(race.find(result => result.ok));
  const persisted = lookup(winner.id);
  assert.equal(persisted.traveler_user_id, race[0].ok ? traveler.id : secondBuyer.id);
  assert.equal(persisted.guest_email, null);
  assert.equal(persisted.guide_id, guide);
  assert.equal(persisted.creator_id, creator.id);
  assert.equal(persisted.source_surface, 'guide');
  assert.equal(await remaining(raceSlot), 0);
  assert.equal(Number(local(`select extract(epoch from expires_at)::bigint from kinnso_internal.booking_reservations where booking_id='${winner.id}';`)), fakeCheckouts[0].params.expires_at);
  assert.equal(fakeCheckouts[0].params.line_items[0].price_data.unit_amount, 120000);
  assert.equal((await adminClient.rpc('admin_revoke_booking_pilot_approval', {
    p_traveler_user_id: persisted.traveler_user_id, p_availability_id: raceSlot, p_reason: 'Local post-checkout revocation',
  })).error, null);

  assert.equal(await deliver('evt_stage6_invalid', winner.session, 'pi_stage6_winner', { secret: randomUUID() }), 400);
  assert.equal(await deliver('evt_stage6_unpaid', winner.session, null, { status: 'unpaid' }), 200);
  assert.equal((await confirmation.getBookingByCheckoutSession(winner.session)).status, 'pending_payment');
  loseCheckoutEvent = 'evt_stage6_delayed';
  const delayed = { type: 'checkout.session.async_payment_succeeded' };
  assert.equal(await deliver(loseCheckoutEvent, winner.session, 'pi_stage6_winner', delayed), 500);
  loseCheckoutEvent = null;
  assert.equal((await confirmation.getBookingByCheckoutSession(winner.session)).status, 'confirmed');
  const replays = await Promise.all(Array.from({ length: 6 }, () => deliver('evt_stage6_delayed', winner.session, 'pi_stage6_winner', delayed)));
  assert.deepEqual(replays, Array(6).fill(200));
  assert.equal(await deliver('evt_stage6_delayed', winner.session, 'pi_stage6_conflict', delayed), 409);
  assert.equal(local(`select count(*) from public.booking_settlements where booking_id='${winner.id}';`), '1');
  assert.equal(local(`select count(*) from public.booking_events where booking_id='${winner.id}' and event_type='webhook_confirmed';`), '1');
  assert.equal(local("select count(*) from kinnso_internal.stripe_webhook_inbox where event_id='evt_stage6_invalid';"), '0');

  assert.equal((await as(visitor, () => bookingActions.markBookingCompletedAction(winner.id))).ok, false);
  assert.equal((await as(merchant, () => bookingActions.markBookingCompletedAction(winner.id))).ok, true);
  assert.equal((await confirmation.getBookingByCheckoutSession(winner.session)).status, 'completed');
  assert.equal((await confirmByPayout(winner.id, 'creator', 'paid', 12000, 'offline:analyst', analyst)).ok, false);
  assert.equal((await confirmByPayout(winner.id, 'merchant', 'paid', 96001, 'offline:wrong-amount')).ok, false);
  const failed = await confirmByPayout(winner.id, 'creator', 'failed', 12000, 'offline:failed');
  assert.equal(failed.ok, true);
  assert.equal((await oneSettlement(winner.id)).legs.find(item => item.kind === 'creator').state, 'retry_required');
  const receipted = await confirmByPayout(winner.id, 'creator', 'paid', 12000, 'offline:creator-paid');
  const receiptReplay = await confirmByPayout(winner.id, 'creator', 'paid', 12000, 'offline:creator-paid');
  assert.ok(receipted.ok && receiptReplay.ok && receiptReplay.replayed);
  assert.equal(receipted.receiptId, receiptReplay.receiptId);
  assert.equal((await confirmByPayout(winner.id, 'merchant', 'paid', 96000, 'offline:merchant-paid')).ok, true);
  assert.equal((await oneSettlement(winner.id)).settlementStatus, 'partially_paid');
  assert.equal((await confirmByPayout(winner.id, 'platform', 'paid', 12000, 'offline:platform-paid')).ok, true);
  assert.equal((await oneSettlement(winner.id)).settlementStatus, 'paid');

  interruptRefundLedger = winner.id;
  const refundResults = await Promise.all(Array.from({ length: 5 }, () =>
    as(admin, () => bookingActions.adminCancelAndRefundBookingAction({ bookingId: winner.id, reason: 'Fixture customer refund' }))));
  interruptRefundLedger = null;
  assert.equal(fakeRefunds.length, 1);
  assert.deepEqual(fakeRefunds[0], { intent: 'pi_stage6_winner', key: `booking-refund-${winner.id}` });
  assert.equal(refundResults.filter(result => !result.ok && /awaiting reconciliation/.test(result.errors.form[0])).length, 4);
  assert.ok(refundResults.some(result => !result.ok && /do not send another refund/.test(result.errors.form[0])));
  assert.equal(lookup(winner.id).status, 'completed');
  assert.equal((await poll()).commerce.refundIssues, 1);
  assert.ok((await alerts.getCommerceAttention(analystClient)).items.some(item =>
    item.bookingId === winner.id && item.state === 'ledger_unrecorded' && !item.canClose));
  const verificationForm = new FormData();
  verificationForm.set('refundId', 're_stage6_1');
  verificationForm.set('reason', 'Fixture provider receipt verified for reconciliation');
  const recorded = await as(admin, () => bookingActions.reconcileVerifiedStripeRefund('en', winner.id, verificationForm));
  assert.deepEqual(recorded, { ok: true, id: winner.id, stripeRefundId: 're_stage6_1' });
  assert.equal(fakeRefundReads.length, 1);
  assert.deepEqual(fakeRefundReads[0], { id: 're_stage6_1', options: { timeout: 10_000, maxNetworkRetries: 0 } });
  assert.equal(fakeRefunds.length, 1);
  assert.equal((await confirmation.getBookingByCheckoutSession(winner.session)).status, 'refunded');
  assert.equal((await oneSettlement(winner.id)).legs.filter(item => item.state === 'recovery_required').length, 3);
  for (const [leg, amount] of [['creator', 12000], ['merchant', 96000], ['platform', 12000]]) {
    assert.equal((await confirmByPayout(winner.id, leg, 'recovered', amount, `offline:${leg}-returned`)).ok, true);
  }
  const recovered = await oneSettlement(winner.id);
  assert.ok(recovered.legs.every(item => item.state === 'recovered' && item.paidReference && item.recoveryReference));
  assert.equal(recovered.refundId, 're_stage6_1');
  assert.equal(recovered.settlementStatus, 'disputed');
  const earnings = await sessions.get(creator.id).rpc('get_kinnso_creator_earnings');
  assert.equal(earnings.error, null);
  assert.deepEqual(earnings.data.totals, []);
  const exportRequest = () => new Request(`${origin}/api/admin/booking-payout-reconciliation?booking=${winner.id}`);
  assert.equal((await as(visitor, () => csv.GET(exportRequest()))).status, 403);
  const exportResult = await as(analyst, () => csv.GET(exportRequest()));
  assert.equal(exportResult.status, 200);
  assert.equal(exportResult.headers.get('cache-control'), 'private, no-store');
  const csvText = await exportResult.text();
  assert.ok(csvText.includes('"offline:creator-paid"') && csvText.includes('"offline:creator-returned"'));
  assert.ok(!csvText.includes('stage6.example.invalid'));

  const late = await checkedOut(await create(traveler, lateSlot));
  local(`update kinnso_internal.booking_reservations set expires_at=clock_timestamp()-interval '1 second' where booking_id='${late.id}';`);
  assert.equal(await remaining(lateSlot), 1);
  const cronHeaders = { authorization: `Bearer ${fixtureCron}` };
  const expired = await expiry.GET(new Request(`${origin}/api/cron/booking-reservation-expire`, { headers: cronHeaders }));
  assert.deepEqual(await expired.json(), { ok: true, expired: 1 });
  assert.equal(await deliver('evt_stage6_late', late.session, 'pi_stage6_late'), 200);
  const lateException = (await exceptions.listOpsPaymentExceptions(adminClient, { status: 'open', page: 1 })).rows.find(row => row.bookingId === late.id);
  assert.equal(lateException.reason, 'reservation_expired');
  assert.equal(lookup(late.id).stripe_payment_intent_id, null);
  assert.equal(local(`select count(*) from public.booking_settlements where booking_id='${late.id}';`), '0');
  assert.equal((await as(admin, () => bookingActions.adminCancelAndRefundBookingAction({ bookingId: late.id, reason: 'Fixture late payment' }))).ok, true);
  assert.equal(fakeRefunds.find(item => item.intent === 'pi_stage6_late')?.key, `booking-refund-${late.id}`);
  assert.equal(await remaining(lateSlot), 1);
  assert.ok((await exceptions.listOpsPaymentExceptions(adminClient, { status: 'resolved', page: 1 })).rows.some(row => row.bookingId === late.id));

  const legacy = await checkedOut(await create(traveler, legacySlot));
  const older = await service.rpc('confirm_booking_from_webhook', {
    p_stripe_payment_intent_id: 'pi_stage6_legacy', p_stripe_checkout_session_id: legacy.session,
  });
  assert.equal(older.error, null);
  assert.equal(lookup(legacy.id).status, 'pending_payment');
  assert.equal((await as(analyst, () => held.reconcileHeldBookingCallback(legacy.id, 'Fixture analyst denied'))).ok, false);
  assert.deepEqual(await as(admin, () => held.reconcileHeldBookingCallback(legacy.id, 'Fixture rollback payment verified')),
    { ok: true, outcome: 'confirmed' });
  assert.deepEqual(await as(admin, () => held.reconcileHeldBookingCallback(legacy.id, 'Fixture duplicate reconciliation')),
    { ok: true, outcome: 'no_longer_held' });
  assert.deepEqual(fakeReads, [legacy.session]);
  assert.equal(await remaining(legacySlot), 0);
  assert.equal((await as(admin, () => bookingActions.adminCancelAndRefundBookingAction({ bookingId: legacy.id, reason: 'Fixture cancellation before payout' }))).ok, true);
  assert.ok((await oneSettlement(legacy.id)).legs.every(item => item.state === 'void'));
  assert.equal(await remaining(legacySlot), 1);
  assert.equal(await remaining(raceSlot), 0);
  const receiptRetries = await Promise.all(Array.from({ length: 4 }, () => adminClient.rpc('admin_cancel_and_refund_booking', {
    p_booking_id: legacy.id, p_stripe_refund_id: 're_stage6_3', p_reason: 'Fixture verified receipt replay',
  })));
  assert.ok(receiptRetries.every(result => !result.error));
  assert.equal(await remaining(legacySlot), 1);
  assert.equal(local(`select count(*) from public.booking_events where booking_id='${legacy.id}'
    and event_type='ops_cancelled_refunded' and metadata->>'seats_released'='1';`), '1');
  assert.equal(local(`select count(*) from public.booking_events where booking_id in ('${late.id}','${winner.id}')
    and event_type='ops_cancelled_refunded' and metadata->>'seats_released'='0';`), '2');
  assert.equal((await create(traveler, legacySlot)).ok, false);
  const reused = await reserve(secondBuyer, legacySlot, 1);
  assert.equal(reused.error, null);
  assert.equal(await remaining(legacySlot), 0);
  assert.equal((await service.rpc('release_booking_reservation', { p_booking_id: reused.data.bookingId })).error, null);
  assert.equal(await remaining(legacySlot), 1);

  assert.equal((await create(visitor, failedSlot)).ok, false);
  assert.equal(await remaining(failedSlot), 1);
  assert.equal(local(`select reservation.status || ':' || booking.status from public.bookings as booking
    join kinnso_internal.booking_reservations as reservation on reservation.booking_id=booking.id where booking.availability_id='${failedSlot}';`), 'released:cancelled');
  assert.match((await create(traveler, failedSlot)).errors.form[0], /too many attempts/i);
  assert.equal(fakeCheckouts.length, 4);

  assert.deepEqual((await poll()).commerce, { agingPaymentExceptions: 0, refundIssues: 0, overdueBookingPayouts: 0, overduePayoutBatches: 0 });
  assert.equal(local("select count(*) from kinnso_internal.booking_refund_attempts where closed_at is null;"), '0');
  assert.equal(local(`select count(*) from kinnso_internal.booking_payout_receipts where settlement_id='${recovered.settlementId}';`), '7');
  assert.equal(local("select count(*) from public.booking_events where event_type='ops_cancelled_refunded';"), '3');
  assert.equal(local('select count(*) from public.booking_settlements;'), '2');
  assert.equal(fakeRefunds.length, 3);
  assert.equal(local(flags), 'f|f|f');
  assert.equal(process.env.BOOKING_LIVE, 'false');
  assert.equal(process.env.STRIPE_SECRET_KEY, undefined);
  assert.equal(rejectedRequests.length, 0);
  notifyOff();
  const externalRefGrants = JSON.parse(local(`select jsonb_build_object(
    'anonCheckoutInsert', has_column_privilege('anon', 'public.bookings', 'stripe_checkout_session_id', 'INSERT'),
    'authenticatedCheckoutInsert', has_column_privilege('authenticated', 'public.bookings', 'stripe_checkout_session_id', 'INSERT'),
    'anonPaymentIntentInsert', has_column_privilege('anon', 'public.bookings', 'stripe_payment_intent_id', 'INSERT'),
    'authenticatedPaymentIntentInsert', has_column_privilege('authenticated', 'public.bookings', 'stripe_payment_intent_id', 'INSERT')
  );`));
  assert.deepEqual(externalRefGrants, {
    anonCheckoutInsert: false, authenticatedCheckoutInsert: false,
    anonPaymentIntentInsert: false, authenticatedPaymentIntentInsert: false,
  });
  receipt = {
    checkedAt: new Date().toISOString(), evidenceScope: 'isolated local database and compiled working-tree modules, not a hosted candidate',
    ...provenance, bookingLive: false, checkoutOffSideEffects: 0, notificationsSent: 0, outboundAttempts: rejectedRequests.length,
    stripeNetworkCalls: 0, stripeProviderMode: 'in-process fixtures; locally signed webhook requests',
    pilot: { guestDenied: true, emptyDenied: true, outsiderDenied: true, otherSlotDenied: true,
      overLimitDenied: true, concurrentTwoSeatHoldsAccepted: 1, revokedAttachDenied: true, existingCallbackAccepted: true },
    refundSeats: { confirmedReleased: 1, completedReleased: 0, unconfirmedReleased: 0, receiptRetries: receiptRetries.length,
      approvalLimitRetained: true, reusedByAnotherApprovedBuyer: true },
    pilotOperations: { analystDenied: true, approvalsProvisioned: 8, revokedAndRegranted: true,
      providerReceiptsRead: fakeRefundReads.length, reconciledWithoutAnotherRefund: true },
    lastSeat: { reservationRequestsAtBarrier: raceArrivals, checkoutSessions: 1, settlements: 1 },
    lostCheckoutAcknowledgement: [500, 200], checkoutEventReplays: replays.length, conflictingEventStatus: 409,
    postPayoutRefund: { providerStubCalls: 1, duplicateSubmissionsBlocked: 4, payoutLegRecoveries: 3, payoutReceiptCount: 7 },
    latePayment: { exception: 'reservation_expired', refundRecorded: true, settlements: 0 },
    legacyCallback: { heldBeforeOpsVerification: true, confirmedAfterVerification: true, refundBeforePayout: true },
    checkoutCreateFailureReleased: true, rejectedByRateLimit: true, healthAlertCountsAfterRecovery: [0, 0, 0, 0],
    testNotifications: { inAppRows: 0, emailOutboxRows: 0, deliveryAttempts: 0 },
    observedCatalog: { ...externalRefGrants, remainingAfterRefundOfCompletedBooking: await remaining(raceSlot), remainingAfterRefundBeforeCompletion: await remaining(legacySlot) },
  };
} finally {
  globalThis.fetch = realFetch;
  delete globalThis.stage6Session;
  delete globalThis.stage6CheckoutDecision;
  delete globalThis.stage6StripeFixture;
  if (sidecar) {
    assert.equal(text(['inspect', sidecar, '--format', '{{index .Config.Labels "com.supabase.cli.project"}}']), state.project);
    docker(['rm', '-f', sidecar]);
  }
  if (cloned) sql('_supabase', `drop database ${database} with (force);`);
  if (createdRole) sql('_supabase', `drop role ${dbRole};`);
  assert.equal(sql(source, flags), 'f|f|f');
  assert.equal(sql(source, empty), '0|0|0|0|0|0');
}
const evidenceFile = path.join(path.dirname(stateFile), `STAGE8-${suffix}.json`);
writeFileSync(evidenceFile, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ ...receipt, evidenceFile: path.relative(root, evidenceFile) }, null, 2));
