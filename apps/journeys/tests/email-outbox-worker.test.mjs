import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const compiled = await build({
  entryPoints: [fileURLToPath(new URL('../lib/email/flush.ts', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{
    name: 'outbox-ports',
    setup(builder) {
      builder.onResolve({ filter: /^@supabase\/supabase-js$/ }, () => ({ path: 'supabase', namespace: 'outbox' }));
      builder.onResolve({ filter: /^\.\/provider$/ }, () => ({ path: 'provider', namespace: 'outbox' }));
      builder.onResolve({ filter: /^\.\/templates$/ }, () => ({ path: 'templates', namespace: 'outbox' }));
      builder.onLoad({ filter: /.*/, namespace: 'outbox' }, args => ({
        loader: 'js',
        contents: args.path === 'supabase'
          ? 'export function createClient(){ return globalThis.__outboxClient; }'
          : args.path === 'provider'
            ? 'export function emailProvider(){ return { name: "fixture", configured: true, send: message => globalThis.__outboxSend(message) }; } export function emailServiceKey(){ return "crypto.randomUUID-service-key"; }'
            : 'export function renderBookingEmail(event){ return { subject: "Fixture " + event, text: "Fixture body" }; }',
      }));
    },
  }],
});
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);
const { flushEmailOutbox } = module.exports;

function fakeOutbox(t, { rows, mode = 'global', pilotId = null, sends = [], finishFailures = 0, claimError = false, reapError = false } = {}) {
  const state = { rows, sends, rpcCalls: [], finishFailures, now: Date.now() };
  const client = {
    rpc: async (name, args) => {
      state.rpcCalls.push({ name, args });
      if (name === 'kinnso_booking_email_worker_scope') return { data: mode === 'pilot' ? { mode, id: pilotId } : { mode }, error: null };
      if (name === 'kinnso_reap_email_deliveries') {
        if (reapError) return { data: null, error: { message: 'unavailable' } };
        let count = 0;
        for (const row of state.rows) {
          if (row.status === 'sending' && row.lease_until < state.now) {
            row.attempts += 1; count++;
            row.status = row.attempts >= args.p_max_attempts ? 'failed' : 'pending';
            row.last_error = row.booking_email_pilot_id ? 'pilot-claim-expired' : 'delivery-lease-expired';
            if (row.attempts < args.p_max_attempts) row.next_attempt_at = new Date(state.now + 60_000).toISOString();
            row.claim_token = null; row.lease_until = null;
          }
        }
        return { data: count, error: null };
      }
      if (name === 'kinnso_claim_email_delivery') {
        if (claimError) return { data: null, error: { message: 'unavailable' } };
        const row = state.rows.find(item => item.id === args.p_row);
        const eligible = mode === 'global'
          ? !args.p_pilot && row?.status === 'pending' && !row.booking_email_pilot_id
          : args.p_pilot === pilotId && row?.status === 'pending' && row.booking_email_pilot_id === pilotId;
        if (!eligible) return { data: false, error: null };
        row.status = 'sending'; row.claim_token = args.p_claim_token; row.lease_until = state.now + args.p_lease_seconds * 1000;
        state.claimArgs = args;
        return { data: true, error: null };
      }
      if (name === 'kinnso_finish_email_delivery') {
        if (state.finishFailures > 0) { state.finishFailures--; return { data: null, error: { message: 'lost acknowledgement' } }; }
        const row = state.rows.find(item => item.id === args.p_row);
        if (!row || row.status !== 'sending' || row.claim_token !== args.p_claim_token) return { data: false, error: null };
        row.status = args.p_outcome; row.attempts = args.p_attempts;
        row.provider_message_id = args.p_provider_message_id;
        row.last_error = args.p_last_error;
        if (args.p_next_attempt_at) row.next_attempt_at = args.p_next_attempt_at;
        row.claim_token = null; row.lease_until = null;
        return { data: true, error: null };
      }
      throw new Error(`unexpected RPC ${name}`);
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'recipient@example.test' } }, error: null }) } },
    from(table) {
      assert.equal(table, 'email_outbox');
      let action = 'select';
      const filters = [];
      const query = {
        select() { return query; },
        eq(column, value) { filters.push([column, value]); return query; },
        lte(column, value) { if (column === 'next_attempt_at') filters.push([column, value]); return query; }, order() { return query; }, limit() { return query; }, is() { return query; },
        in() { return query; }, lt() { return query; },
        delete() { action = 'delete'; return query; },
        then(resolve) {
          if (action === 'delete') return resolve({ error: null });
          const values = state.rows.filter(row => filters.every(([column, value]) =>
            column === 'status' ? row.status === value : column === 'booking_email_pilot_id' ? row.booking_email_pilot_id === value : column === 'next_attempt_at' ? row.next_attempt_at <= value : true));
          return resolve({ data: values.map(row => ({ ...row })), error: null });
        },
      };
      return query;
    },
  };
  globalThis.__outboxClient = client;
  globalThis.__outboxSend = async message => {
    state.sends.push(message);
    if (state.sendError) throw state.sendError;
    return { id: `receipt-${state.sends.length}` };
  };
  t.after(() => { delete globalThis.__outboxClient; delete globalThis.__outboxSend; });
  return state;
}

const env = { KINNSO_SUPABASE_URL: 'https://fixture.supabase.co', KINNSO_SITE_URL: 'https://journeys.example', KINNSO_EMAIL_RETENTION_DAYS: '0' };
const row = (extra = {}) => ({ id: '00000000-0000-4000-8000-000000000010', recipient_user_id: '00000000-0000-4000-8000-000000000011', event_type: 'booking.requested', payload: {}, attempts: 0, status: 'pending', next_attempt_at: new Date(0).toISOString(), booking_email_pilot_id: null, claim_token: null, lease_until: null, ...extra });

test('a sent email with a lost completion is left leased, then reaped and retried with the same idempotency key', async t => {
  const first = row();
  const state = fakeOutbox(t, { rows: [first], finishFailures: 1 });

  const lost = await flushEmailOutbox(env);
  assert.equal(lost.sent, 0);
  assert.equal(lost.processed, 1);
  assert.equal(lost.reason, 'outbox-record-unavailable');
  assert.equal(first.status, 'sending');
  assert.ok(first.lease_until > state.now);
  assert.equal(state.sends.length, 1);

  first.lease_until = state.now - 1;
  const reaped = await flushEmailOutbox(env);
  assert.equal(reaped.reaped, 1);
  assert.equal(reaped.sent, 0);
  assert.equal(first.status, 'pending');
  assert.equal(first.attempts, 1);
  first.next_attempt_at = new Date(Date.now() - 1).toISOString();
  const recovered = await flushEmailOutbox(env);
  assert.equal(recovered.reaped, undefined);
  assert.equal(recovered.sent, 1);
  assert.equal(first.status, 'sent');
  assert.equal(first.attempts, 2);
  assert.equal(first.claim_token, null);
  assert.equal(first.lease_until, null);
  assert.deepEqual(state.sends.map(send => send.idempotencyKey), [first.id, first.id]);
  assert.equal(state.rpcCalls.some(call => call.name === 'kinnso_claim_booking_pilot_email'), false);
});

test('a thrown completion after provider acceptance never falls through to a send-failure retry', async t => {
  const first = row();
  const state = fakeOutbox(t, { rows: [first] });
  const originalRpc = globalThis.__outboxClient.rpc;
  let completions = 0;
  globalThis.__outboxClient.rpc = async (name, args) => {
    if (name === 'kinnso_finish_email_delivery' && args.p_outcome === 'sent' && ++completions === 1) {
      await originalRpc(name, args);
      throw new Error('transport closed after commit');
    }
    return originalRpc(name, args);
  };

  const result = await flushEmailOutbox(env);
  assert.equal(result.sent, 0);
  assert.equal(result.failed, 0);
  assert.equal(result.reason, 'outbox-record-unavailable');
  assert.equal(state.sends.length, 1);
  assert.equal(first.status, 'sent');
  assert.equal(state.rpcCalls.filter(call => call.name === 'kinnso_finish_email_delivery').length, 1);
  const retry = await flushEmailOutbox(env);
  assert.equal(retry.processed, 0);
  assert.equal(state.sends.length, 1);
});

test('a provider failure is acknowledged through the claim token with backoff and terminal failure at the cap', async t => {
  const retryable = row();
  const terminal = row({ id: '00000000-0000-4000-8000-000000000012', attempts: 4 });
  const state = fakeOutbox(t, { rows: [retryable, terminal] });
  state.sendError = new Error('provider unavailable');

  const result = await flushEmailOutbox(env);
  assert.equal(result.failed, 2);
  assert.equal(result.sent, 0);
  assert.equal(retryable.status, 'pending');
  assert.equal(retryable.attempts, 1);
  assert.equal(retryable.last_error, 'provider unavailable');
  assert.ok(Date.parse(retryable.next_attempt_at) > Date.now());
  assert.equal(terminal.status, 'failed');
  assert.equal(terminal.attempts, 5);
  assert.deepEqual(state.rpcCalls.filter(call => call.name === 'kinnso_finish_email_delivery').map(call => call.args.p_outcome), ['pending', 'failed']);
});

test('pilot delivery uses the lease claim and records terminal failures without falling back to direct table updates', async t => {
  const pilotId = '00000000-0000-4000-8000-000000000020';
  const first = row({ booking_email_pilot_id: pilotId });
  const state = fakeOutbox(t, { rows: [first], mode: 'pilot', pilotId });
  assert.equal((await flushEmailOutbox(env)).sent, 1);
  assert.equal(first.status, 'sent');
  assert.equal(state.claimArgs.p_pilot, pilotId);
  assert.equal(state.claimArgs.p_lease_seconds, 300);

  const failed = row({ booking_email_pilot_id: pilotId });
  const failure = fakeOutbox(t, { rows: [failed], mode: 'pilot', pilotId });
  failure.sendError = new Error('private provider detail');
  const result = await flushEmailOutbox(env);
  assert.equal(result.failed, 1);
  assert.equal(result.reason, 'pilot-send-failed');
  assert.equal(failed.status, 'pending');
  assert.equal(failed.attempts, 1);
  assert.equal(failed.last_error, 'pilot-send-failed');
  assert.ok(Date.parse(failed.next_attempt_at) > Date.now());
  const atCap = row({ id: '00000000-0000-4000-8000-000000000021', booking_email_pilot_id: pilotId, attempts: 4 });
  const capped = fakeOutbox(t, { rows: [atCap], mode: 'pilot', pilotId });
  capped.sendError = new Error('provider unavailable');
  await flushEmailOutbox(env);
  assert.equal(atCap.status, 'failed');
  assert.equal(atCap.attempts, 5);
});

test('stale pilot leases return pending with backoff and fail only at the attempt cap', async t => {
  const pilotId = '00000000-0000-4000-8000-000000000020';
  const stale = row({
    booking_email_pilot_id: pilotId, status: 'sending', attempts: 1,
    claim_token: '00000000-0000-4000-8000-000000000030', lease_until: Date.now() - 1,
  });
  const retry = fakeOutbox(t, { rows: [stale], mode: 'pilot', pilotId });
  const retried = await flushEmailOutbox(env);
  assert.equal(retried.reaped, 1);
  assert.equal(retried.processed, 0);
  assert.equal(stale.status, 'pending');
  assert.equal(stale.attempts, 2);
  assert.equal(stale.last_error, 'pilot-claim-expired');
  assert.ok(Date.parse(stale.next_attempt_at) > Date.now());
  assert.equal(retry.sends.length, 0);

  const terminal = row({
    id: '00000000-0000-4000-8000-000000000013', booking_email_pilot_id: pilotId,
    status: 'sending', attempts: 4, claim_token: '00000000-0000-4000-8000-000000000031', lease_until: Date.now() - 1,
  });
  const capped = fakeOutbox(t, { rows: [terminal], mode: 'pilot', pilotId });
  const failed = await flushEmailOutbox(env);
  assert.equal(failed.reaped, 1);
  assert.equal(failed.processed, 0);
  assert.equal(terminal.status, 'failed');
  assert.equal(terminal.attempts, 5);
  assert.equal(capped.sends.length, 0);
});

test('a failed claim or reaper stops before any provider call', async t => {
  const first = row();
  const state = fakeOutbox(t, { rows: [first], claimError: true });
  assert.equal((await flushEmailOutbox(env)).reason, 'outbox-claim-unavailable');
  assert.equal(state.sends.length, 0);
  assert.equal(first.status, 'pending');

  const reap = fakeOutbox(t, { rows: [first], reapError: true });
  assert.equal((await flushEmailOutbox(env)).reason, 'outbox-reap-unavailable');
  assert.equal(reap.sends.length, 0);
});
