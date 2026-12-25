import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHealthAlerts } from '../lib/ops/health-alerts.ts';
import { commerceAlertMode, evaluateCommerceAlerts, readCommerceAlertSnapshot } from '../lib/ops/commerce-alerts.ts';

const snapshot = {
  publishedGuides: 3,
  syntheticGuides: 0,
  attestedGuides: 3,
  verifiedGuides: 0,
  chatTurnsUsedThisHour: 30,
  pendingBookingRequests: 4,
  stalePendingBookingRequests: 1,
  oldestPendingBookingHours: 100,
  emailOutboxEnabled: true,
  emailOutboxPending: 2,
  emailOutboxFailed: 1,
  emailOutboxOldestPendingHours: 2,
  emailOutboxSending: 1,
  emailOutboxStaleSending: 1,
};

test('evaluates every applicable alert instead of masking later states behind an else-if chain', () => {
  const alerts = evaluateHealthAlerts({
    snapshot,
    digest: { signoffsAccepted: 1, waiversActive: 1, waiversExpiringSoon: 1, waiversExpired: 1, rejectedGates: 0, holdBlocks: 0 },
    limit: 30,
    now: new Date('2026-12-25T08:05:00Z'),
  });
  assert.deepEqual(alerts.map(alert => alert.state), [
    'cost-exhausted',
    'booking-queue-stale',
    'email-delivery-failing',
    'content-not-ready',
    'waivers-expiring',
  ]);
  assert.match(alerts[0].text, /30\/30/);
  assert.match(alerts[2].text, /1 stale lease/);
});

test('keeps scheduled digest states within their existing UTC windows', () => {
  assert.deepEqual(evaluateHealthAlerts({
    snapshot,
    digest: { signoffsAccepted: 1, waiversActive: 1, waiversExpiringSoon: 1, waiversExpired: 0, rejectedGates: 0, holdBlocks: 0 },
    limit: 30,
    now: new Date('2026-12-25T08:15:00Z'),
  }), []);
  assert.deepEqual(evaluateHealthAlerts({
    snapshot: { ...snapshot, chatTurnsUsedThisHour: 0, stalePendingBookingRequests: 0, emailOutboxEnabled: false, emailOutboxFailed: 0, emailOutboxOldestPendingHours: 0, emailOutboxStaleSending: 0, verifiedGuides: 2 },
    digest: null,
    limit: 30,
    now: new Date('2026-12-25T12:00:00Z'),
  }), []);
});

test('an unavailable snapshot is the only alert and remains actionable on every run', () => {
  const alerts = evaluateHealthAlerts({
    snapshot,
    digest: null,
    limit: 30,
    now: new Date('2026-12-25T08:05:00Z'),
    unavailableReason: 'snapshot 503',
  });
  assert.deepEqual(alerts.map(alert => alert.state), ['unavailable']);
  assert.match(alerts[0].text, /snapshot 503/);
});

const commerce = { agingPaymentExceptions: 2, refundIssues: 1, overdueBookingPayouts: 4, overduePayoutBatches: 3 };

test('commerce distinguishes hourly refund review and daily exception and payout digests', () => {
  const states = (now, preview) => evaluateCommerceAlerts(commerce, new Date(now), preview).map(alert => alert.state);
  const all = ['refunds-need-review', 'payment-exceptions-aging', 'payouts-overdue'];
  assert.deepEqual(states('2026-12-25T08:00:00Z'), all);
  assert.deepEqual(states('2026-12-25T14:00:00Z'), ['refunds-need-review']);
  assert.deepEqual(states('2026-12-25T08:15:00Z'), []);
  assert.deepEqual(states('2026-12-25T23:55:00Z', true), all);
  assert.deepEqual(evaluateCommerceAlerts({ agingPaymentExceptions: 0, refundIssues: 0,
    overdueBookingPayouts: 0, overduePayoutBatches: 0 }, new Date('2026-12-25T08:00:00Z'), true), []);
  assert.deepEqual(evaluateCommerceAlerts(null, new Date('2026-12-25T14:15:00Z'), true).map(alert => alert.state),
    ['commerce-alerts-unavailable']);
});

test('commerce credentials never go to a mismatched project or redirect, and response details are stripped', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const origin = 'https://fixture.supabase.co';
  const token = ref => `fixture.${Buffer.from(JSON.stringify({ role: 'service_role', ref })).toString('base64url')}.fixture`;
  const env = { KINNSO_SUPABASE_URL: origin, KINNSO_APPROVED_SUPABASE_ORIGIN: origin, KINNSO_LEGACY_AUTH_ORIGIN: origin,
    KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture', KINNSO_SUPABASE_SERVICE_ROLE_KEY: token('fixture') };
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(url, `${origin}/rest/v1/rpc/get_commerce_alert_snapshot`);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, `Bearer ${token('fixture')}`);
    return Response.json({ ...commerce, ignoredProviderReference: 'pi_private' });
  };
  assert.equal(commerceAlertMode({}), 'off');
  assert.equal(commerceAlertMode({ KINNSO_COMMERCE_ALERTS_MODE: 'enabled' }), 'invalid');
  assert.equal(await readCommerceAlertSnapshot({ ...env, KINNSO_SUPABASE_SERVICE_ROLE_KEY: token('other') }), null);
  assert.equal(await readCommerceAlertSnapshot({ ...env, KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://other.supabase.co' }), null);
  assert.equal(calls, 0);
  assert.deepEqual(await readCommerceAlertSnapshot(env), commerce);
  globalThis.fetch = async () => Response.json({ ...commerce, refundIssues: '123' });
  assert.equal(await readCommerceAlertSnapshot(env), null);
});
