import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {createWebLocks} from './helpers/web-locks.mjs';
import * as destinations from '../lib/seo/public-destinations.ts';
import {
  analyticsConsentDecisionKey, analyticsConsentSessionKey, analyticsConsentVersionKey,
} from '../lib/telemetry/events.ts';

const env = {
  KINNSO_SUPABASE_URL: 'https://approved.supabase.co',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://approved.supabase.co',
  KINNSO_LEGACY_AUTH_ORIGIN: 'https://approved.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
};
const destinationId = '11111111-1111-4111-8111-111111111111';
const row = {destination_id: destinationId};

test('city resolution makes one bounded anonymous read from the approved mappings', async () => {
  const requests = [];
  const transport = async (url, options) => {
    requests.push({url: new URL(url), options});
    return Response.json([row]);
  };
  assert.equal(await destinations.resolveDestinationIdForCity('Q90', env, transport), destinationId);
  assert.equal(requests.length, 1);
  const [{url, options}] = requests;
  assert.equal(url.origin, env.KINNSO_SUPABASE_URL);
  assert.equal(url.pathname, '/rest/v1/kinnso_trip_destination_approvals');
  assert.deepEqual(Object.fromEntries(url.searchParams), {city_qid: 'eq.Q90', select: 'destination_id', limit: '2'});
  assert.deepEqual(Object.fromEntries(new Headers(options.headers)), {apikey: env.KINNSO_SUPABASE_PUBLISHABLE_KEY});
  assert.equal(options.method, 'GET');
  assert.equal(options.cache, 'no-store');
});

test('city resolution returns null for absent, ambiguous, malformed and unavailable results', async () => {
  for (const rows of [[], [row, row], [row, row, row], [{destination_id: null}], [{destination_id: 'Paris'}], row]) {
    assert.equal(await destinations.resolveDestinationIdForCity('Q90', env, async () => Response.json(rows)), null);
  }
  for (const transport of [async () => new Response(null, {status: 503}), async () => {throw Error('offline');}]) {
    assert.equal(await destinations.resolveDestinationIdForCity('Q90', env, transport), null);
  }
});

test('city resolution does not query for a title, UUID, unbounded QID or an unapproved origin', async () => {
  let calls = 0;
  const transport = async () => { calls++; return Response.json([row]); };
  for (const value of ['Paris', destinationId, 'Q123456789012', 'Q01', 'Q90,other']) {
    assert.equal(await destinations.resolveDestinationIdForCity(value, env, transport), null);
  }
  assert.equal(await destinations.resolveDestinationIdForCity('Q90', {}, transport), null);
  assert.equal(calls, 0);
});

const context = {planSource: 'place', cityId: 'Q90', destinationId, placeId: 'Q243', locale: 'en'};
const href = '/en/workroom/plan?planSource=place&cityId=Q90&destinationId=11111111-1111-4111-8111-111111111111&placeId=Q243';
const flowKey = 'kinnso.trip-intent.flow.v1';
const tripsKey = 'kinnso.trip-intent.trips.v1';
const require = createRequire(import.meta.url);
let bundle;

async function clickAction({
  version, locks = createWebLocks(), measurementEnabled = true, modifiers = {},
  blockStorage = false, withdrawing = false, tracking = false, initialize = false,
  contextOverride = context, expectedHref = href,
} = {}) {
  bundle ??= await build({
    entryPoints: [fileURLToPath(new URL('../app/travel/TripIntentAction.tsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', packages: 'external',
  });
  const entries = new Map();
  const expiry = Date.now() + 60000;
  if (version) {
    entries.set(analyticsConsentDecisionKey, 'accepted');
    entries.set(analyticsConsentSessionKey, destinationId);
    entries.set(analyticsConsentVersionKey, (version === 'expired' ? 'v2:' + (Date.now() - 1) : version + ':' + expiry));
  }
  if (tracking) {
    const expiresAt = version === 'expired' ? Date.now() - 1 : expiry;
    entries.set(flowKey, JSON.stringify({id: destinationId, expiresAt}));
    entries.set(tripsKey, JSON.stringify({trip: {flowId: destinationId, expiresAt}}));
    entries.set('draft', 'keep');
  }
  if (withdrawing) entries.set('kinnso.analytics.withdrawal-pending', '1');
  const storage = {
    getItem: key => entries.get(key) ?? null,
    removeItem: key => entries.delete(key),
    setItem: (key, value) => {
      if (blockStorage) throw new DOMException('Storage blocked', 'SecurityError');
      entries.set(key, value);
    },
  };
  const calls = [];
  const window = Object.assign(new EventTarget(), {location: {assign: path => calls.push(['navigate', path])}});
  const document = {referrer: 'https://www.google.com/search?q=private'};
  const fetch = async (path, options) => {
    calls.push(['post', path, options]);
    throw Error('network unavailable');
  };
  const module = {exports: {}};
  let effect;
  const browserRequire = name => name === 'react' ? {useEffect: callback => { effect = callback; }} : require(name);
  new Function('require', 'module', 'exports', 'window', 'document', 'navigator', 'localStorage', 'fetch',
    bundle.outputFiles[0].text)(browserRequire, module, module.exports, window, document, {locks}, storage, fetch);
  const anchor = module.exports.TripIntentAction({context: contextOverride, label: 'Plan this trip', measurementEnabled});
  assert.equal(anchor.type, 'a');
  assert.equal(anchor.props.href, expectedHref);
  assert.equal(anchor.props.children, 'Plan this trip');
  const event = {
    button: 0, defaultPrevented: false, ...modifiers,
    preventDefault() { this.defaultPrevented = true; },
  };
  if (initialize) {
    module.exports.TripIntentTrackingCleanup();
    const stop = effect();
    stop?.();
  } else {
    await anchor.props.onClick?.(event);
  }
  return {event, calls, entries, flow: JSON.parse(entries.get(flowKey) ?? 'null'), expiry};
}

test('v2 alone starts the flow without reading a referral source before navigating', async () => {
  const {event, calls, flow, expiry} = await clickAction({version: 'v2'});
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(calls.map(call => call[0]), ['post', 'navigate']);
  assert.equal(calls[0][1], '/api/journey-flow');
  assert.equal(calls[0][2].keepalive, true);
  const request = JSON.parse(calls[0][2].body);
  assert.deepEqual(request, {flowId: flow.id, stage: 'plan_started', context, source: 'unknown'});
  assert.match(flow.id, /^[a-f0-9-]{36}$/);
  assert.deepEqual(flow.context, context);
  assert.equal(flow.source, 'unknown');
  assert.equal(flow.expiresAt, expiry);
  assert.ok(Number.isFinite(Date.parse(flow.createdAt)));
  assert.deepEqual(calls[1], ['navigate', href]);
});

test('disabled measurement, missing or expired consent, no Web Locks and modified clicks stay native', async () => {
  for (const options of [{}, {version: 'v1'}, {version: 'expired'}, {version: 'v2', locks: null},
    {version: 'v2', measurementEnabled: false}, {version: 'v2', modifiers: {ctrlKey: true}}]) {
    const {event, calls, flow} = await clickAction(options);
    assert.equal(event.defaultPrevented, false);
    assert.deepEqual(calls, []);
    assert.equal(flow, null);
  }
});

test('blocked storage or an unusable lock skips the flow and still opens Studio', async () => {
  for (const options of [{blockStorage: true}, {locks: {request: async () => {throw Error('unavailable');}}}]) {
    const {calls, flow} = await clickAction({version: 'v2', ...options});
    assert.deepEqual(calls, [['navigate', href]]);
    assert.equal(flow, null);
  }
});

test('a pending withdrawal or busy consent lock prevents flow creation', async () => {
  const locks = createWebLocks();
  const result = await locks.request('kinnso.analytics.withdrawal-pending', () => clickAction({version: 'v2', locks}));
  assert.deepEqual(result.calls, [['navigate', href]]);
  assert.equal(result.flow, null);
  const pending = await clickAction({version: 'v2', withdrawing: true});
  assert.equal(pending.event.defaultPrevented, false);
  assert.deepEqual(pending.calls, []);
  assert.equal(pending.flow, null);
});

test('public initialization removes expired tracking before any click and preserves active tracking', async () => {
  const expired = await clickAction({version: 'expired', tracking: true, initialize: true});
  assert.equal(expired.entries.has(flowKey), false);
  assert.equal(expired.entries.has(tripsKey), false);
  assert.equal(expired.entries.get('draft'), 'keep');
  assert.deepEqual(expired.calls, []);

  const active = await clickAction({version: 'v2', tracking: true, initialize: true});
  assert.equal(active.entries.has(flowKey), true);
  assert.equal(active.entries.has(tripsKey), true);
  assert.deepEqual(active.calls, []);
});

test('an expired grant clears existing tracking on click and leaves navigation native', async () => {
  const {event, calls, entries} = await clickAction({version: 'expired', tracking: true});
  assert.equal(entries.has(flowKey), false);
  assert.equal(entries.has(tripsKey), false);
  assert.equal(entries.get('draft'), 'keep');
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(calls, []);
});

test('answer actions retain their own verified city and topic without manufacturing destination authority', async () => {
  const answer = {
    planSource: 'answer', cityId: 'Q8646', destinationId, locale: 'zh-HK', topic: 'star-ferry-piers',
  };
  const answerHref = '/zh-HK/workroom/plan?planSource=answer&cityId=Q8646&destinationId='
    + destinationId + '&topic=star-ferry-piers';
  const verified = await clickAction({
    contextOverride: answer, expectedHref: answerHref, measurementEnabled: false,
  });
  assert.equal(verified.event.defaultPrevented, false);
  assert.deepEqual(verified.calls, []);

  const unresolvedHref = '/zh-HK/workroom/plan?planSource=answer&cityId=Q8646&topic=star-ferry-piers';
  const unresolved = await clickAction({
    contextOverride: {...answer, destinationId: null},
    expectedHref: unresolvedHref,
    measurementEnabled: false,
  });
  assert.equal(unresolved.event.defaultPrevented, false);
  assert.deepEqual(unresolved.calls, []);
  assert.equal(unresolvedHref.includes('destinationId'), false);
});
