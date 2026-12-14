import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {clearJourneyTracking, journeyConsentVersion, readConsent} from '../lib/journey-flow/consent.ts';

import {expiresAt, preference, preferenceCookie} from '../lib/discovery-metrics/referral.ts';
import {
  analyticsConsentDecisionKey, analyticsConsentSessionKey, analyticsConsentVersionKey,
  readConsent as readAggregateConsent, readJourneyConsent,
} from '../lib/telemetry/events.ts';

const origin = 'https://journeys.example';
const lifetime = 604800;
const trackingKeys = ['kinnso.trip-intent.flow.v1', 'kinnso.trip-intent.trips.v1'];

test('journey flow requires an explicit v2 acceptance', () => {
  assert.equal(journeyConsentVersion, 'v2');
  assert.equal(readConsent('v2:accepted'), true);
  for (const value of [undefined, 'v2:denied', 'v1:accepted', 'v1:denied', 'v2:accepted:extra']) {
    assert.equal(readConsent(value), false);
  }
});

test('active browser v1 grants stay aggregate-only and v2 expires at seven days', () => {
  const now = Date.UTC(2026, 11, 14);
  const entries = new Map([
    [analyticsConsentDecisionKey, 'accepted'],
    [analyticsConsentSessionKey, '11111111-1111-4111-8111-111111111111'],
    [analyticsConsentVersionKey, 'v1:' + (now + 1000)],
  ]);
  const storage = {getItem: key => entries.get(key) ?? null};
  assert.equal(readAggregateConsent(storage, now).consent, 'accepted');
  assert.equal(readJourneyConsent(storage, now), false);

  const expiry = now + lifetime * 1000;
  entries.set(analyticsConsentVersionKey, 'v2:' + expiry);
  assert.equal(readAggregateConsent(storage, now).consent, 'accepted');
  assert.equal(readJourneyConsent(storage, now), true);
  assert.equal(readJourneyConsent(storage, expiry), false);
  for (const grant of ['v2:' + (expiry + 1), 'v2:1e99', 'v2:' + expiry + ':extra']) {
    entries.set(analyticsConsentVersionKey, grant);
    assert.equal(readJourneyConsent(storage, now), false);
  }
  entries.set(analyticsConsentVersionKey, 'v2:' + expiry);
  entries.set(analyticsConsentDecisionKey, 'denied');
  assert.equal(readJourneyConsent(storage, now), false);
});

test('discovery retains its own v1 grant and respects general choices in both versions', () => {
  const now = Date.UTC(2026, 11, 14);
  const expiry = expiresAt(now);
  const ownGrant = preferenceCookie + '=v1:accepted:' + expiry;
  const decision = (...parts) => preference(new Headers({cookie:parts.join('; ')}), now);
  for (const version of ['v1', 'v2']) {
    const allowed = 'kinnso-analytics-consent=' + version + '%3Aaccepted';
    assert.equal(decision(allowed), 'unknown');
    assert.equal(decision(ownGrant, allowed), expiry);
    assert.equal(decision(ownGrant, 'kinnso-analytics-consent=' + version + ':denied'), 'denied');
  }
});

test('browser withdrawal removes both tracking entries and preserves other storage', () => {
  const storage = new Map([...trackingKeys.map(key => [key, 'tracking']), ['draft', 'keep']]);
  clearJourneyTracking({removeItem: key => storage.delete(key)});
  assert.deepEqual([...storage], [['draft', 'keep']]);
});

test('the telemetry consent route sets a seven-day v2 decision and expires tracking cookies on denial', async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../app/api/telemetry/consent/route.ts', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['next/server', 'next/headers', '@supabase/ssr'],
  });
  const module = {exports: {}};
  const backend = 'https://backend.example';
  const env = {
    KINNSO_SITE_URL: origin,
    KINNSO_SUPABASE_URL: backend,
    KINNSO_APPROVED_SUPABASE_ORIGIN: backend,
    KINNSO_LEGACY_AUTH_ORIGIN: backend,
    KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    KINNSO_ENABLED_CAPABILITIES: 'telemetry',
  };
  new Function('require', 'module', 'exports', 'process', result.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports, {env},
  );
  const post = body => module.exports.POST(new Request(origin + '/api/telemetry/consent', {
    method: 'POST', headers: {origin, host:new URL(origin).host, 'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  }));
  const legacy = await post({accepted:true});
  assert.equal(legacy.status, 200);
  assert.equal(legacy.cookies.get('kinnso-analytics-consent').value, 'v1:accepted');
  assert.equal(readConsent(legacy.cookies.get('kinnso-analytics-consent').value), false);
  assert.equal((await post({accepted:true, version:'v3'})).status, 400);
  for (const accepted of [true, false]) {
    const response = await post({accepted, version:'v2'});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.cookies.get('kinnso-analytics-consent').value, accepted ? 'v2:accepted' : 'v2:denied');
    const cookies = response.headers.getSetCookie();
    assert.match(cookies[0], new RegExp('Max-Age=' + lifetime, 'i'));
    assert.match(cookies[0], /Path=\//i);
    assert.match(cookies[0], /HttpOnly/i);
    assert.match(cookies[0], /Secure/i);
    assert.match(cookies[0], /SameSite=Strict/i);
    for (const key of trackingKeys) {
      const cookie = cookies.find(value => value.startsWith(key + '='));
      if (accepted) assert.equal(cookie, undefined);
      else assert.match(cookie, /Max-Age=0/);
    }
  }
});
