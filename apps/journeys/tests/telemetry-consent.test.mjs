import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {createWebLocks} from './helpers/web-locks.mjs';
import {clearJourneyTracking, journeyConsentVersion, journeyMeasurementEnabled, readConsent} from '../lib/journey-flow/consent.ts';

import {expiresAt, preference, preferenceCookie} from '../lib/discovery-metrics/referral.ts';
import {
  analyticsConsentDecisionKey, analyticsConsentSessionKey, analyticsConsentVersionKey,
  readConsent as readAggregateConsent, readJourneyConsent,
} from '../lib/telemetry/events.ts';

const origin = 'https://journeys.example';
const lifetime = 604800;
const trackingKeys = ['kinnso.trip-intent.flow.v1', 'kinnso.trip-intent.trips.v1', 'kinnso.trip-intent.returns.v1'];
const generationKey = 'kinnso.trip-intent.generation';
const withdrawalPendingKey = 'kinnso.analytics.withdrawal-pending';

test('journey flow requires an explicit v2 acceptance', () => {
  assert.equal(journeyConsentVersion, 'v2');
  assert.equal(readConsent('v2:accepted'), true);
  for (const value of [undefined, 'v2:denied', 'v1:accepted', 'v1:denied', 'v2:accepted:extra']) {
    assert.equal(readConsent(value), false);
  }
});

test('pilot run configuration suppresses v2 even when its feature flag is enabled', () => {
  const runId = '11111111-1111-4111-8111-111111111111';
  assert.equal(journeyMeasurementEnabled({KINNSO_JOURNEY_FLOW_ENABLED: 'true'}), true);
  assert.equal(journeyMeasurementEnabled({KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_RUN_ID: ''}), true);
  for (const env of [
    {}, {KINNSO_JOURNEY_FLOW_ENABLED: 'false'},
    {KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_RUN_ID: runId},
    {KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646'},
    {KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_RUN_ID: runId, KINNSO_TRAVELLER_PILOT_CITY_IDS: ''},
    {KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_RUN_ID: 'invalid'},
    {KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_RUN_ID: '   '},
    {KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_CITY_IDS: '   '},
    {KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_RUN_ID: '', KINNSO_TRAVELLER_PILOT_CITY_IDS: '  '},
    {KINNSO_JOURNEY_FLOW_ENABLED: 'false', KINNSO_TRAVELLER_PILOT_RUN_ID: runId},
  ]) assert.equal(journeyMeasurementEnabled(env), false);
  assert.equal(journeyMeasurementEnabled({
    KINNSO_JOURNEY_FLOW_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_RUN_ID: '', KINNSO_TRAVELLER_PILOT_CITY_IDS: '',
  }), true);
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

test('browser withdrawal removes all tracking entries and preserves other storage', () => {
  const storage = new Map([...trackingKeys.map(key => [key, 'tracking']), ['draft', 'keep']]);
  clearJourneyTracking({removeItem: key => storage.delete(key)});
  assert.deepEqual([...storage], [['draft', 'keep']]);
});

const noticeBundle = await build({
  entryPoints: [fileURLToPath(new URL('../app/travel/TelemetryConsent.tsx', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'next/web-vitals', './ui'],
});

function findButton(node, name) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'button' && node.props.children === name) return node;
  for (const child of [node.props?.children].flat(Infinity)) {
    const button = findButton(child, name);
    if (button) return button;
  }
}

function renderText(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  return [node.props?.children].flat(Infinity).map(renderText).join(' ');
}

function consentBrowser(entries, post, navigator = {locks: createWebLocks()}, measurementEnabled = true) {
  const require = createRequire(import.meta.url);
  const window = new EventTarget();
  const localStorage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
  let activeMount;
  const hooks = {
    useState(initial) {
      const mount = activeMount;
      mount.decision ??= initial;
      return [mount.decision, value => { mount.decision = value; }];
    },
    useRef: initial => ({current: initial}),
    useCallback: callback => callback,
    useEffect: effect => { activeMount.effect ??= effect; },
  };
  const stubbedRequire = name => {
    if (name === 'react') return hooks;
    if (name === 'next/web-vitals') return {useReportWebVitals() {}};
    if (name === './ui') return {useApp: () => ({t: en => en})};
    return require(name);
  };
  const module = {exports: {}};
  new Function('require', 'module', 'exports', 'localStorage', 'window', 'navigator', 'fetch', noticeBundle.outputFiles[0].text)(
    stubbedRequire, module, module.exports, localStorage, window, navigator,
    async (url, options) => {
      assert.equal(url, '/api/telemetry/consent');
      const {accepted, version, flowId} = JSON.parse(options.body);
      if (measurementEnabled) assert.equal(version, 'v2');
      return post(accepted, flowId, version);
    },
  );
  return {
    storageEvent(key, newValue) {
      window.dispatchEvent(Object.assign(new Event('storage'), {key, newValue}));
    },
    mount() {
      const mount = {};
      const render = () => {
        activeMount = mount;
        return module.exports.TelemetryConsent({enabled: true, fieldEnabled: false, journeyMeasurementEnabled: measurementEnabled});
      };
      render();
      const unmount = mount.effect();
      const button = name => findButton(render(), name);
      return {
        unmount,
        button,
        text: () => renderText(render()),
        click(name) {
          const control = button(name);
          assert.ok(control && !control.props.disabled, 'Expected an enabled ' + name + ' button');
          control.props.onClick();
        },
      };
    },
  };
}

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const browserGrant = expiry => new Map([
  [analyticsConsentDecisionKey, 'accepted'],
  [analyticsConsentSessionKey, '11111111-1111-4111-8111-111111111111'],
  [analyticsConsentVersionKey, 'v2:' + expiry],
  ...trackingKeys.map(key => [key, 'tracking']),
]);

test('pilot notice keeps v1 aggregate consent and creates no journey storage', async t => {
  const entries = new Map();
  const posts = [];
  const notice = consentBrowser(entries, (accepted, flowId, version) => {
    posts.push({accepted, flowId, version});
    return new Response(null, {status: 200});
  }, {}, false).mount();
  t.after(notice.unmount);
  assert.match(notice.text(), /Allow anonymous activity counts and performance measurements/);
  assert.doesNotMatch(notice.text(), /pseudonymous identifier/);
  assert.ok(notice.button('Allow measurement'));
  notice.click('Allow measurement');
  await nextTurn();
  assert.deepEqual(posts, [{accepted: true, flowId: undefined, version: undefined}]);
  assert.match(entries.get(analyticsConsentVersionKey) ?? '', /^v1:\d+$/);
  assert.equal(entries.get(analyticsConsentDecisionKey), 'accepted');
  assert.ok(entries.has(analyticsConsentSessionKey));
  const storage = {getItem: key => entries.get(key) ?? null};
  assert.equal(readJourneyConsent(storage), false);
  assert.equal(readAggregateConsent(storage).consent, 'accepted');
  for (const key of [...trackingKeys, generationKey]) assert.equal(entries.has(key), false);
});

test('legacy withdrawal waits for an in-flight grant across remounts without Web Locks', async t => {
  const entries = new Map();
  const firstResponse = Promise.withResolvers();
  const requests = [];
  let cookie;
  const browser = consentBrowser(entries, async (accepted, flowId, version) => {
    requests.push({accepted, flowId, version});
    if (requests.length === 1) await firstResponse.promise;
    cookie = accepted ? 'v1:accepted' : 'v2:denied';
    return new Response();
  }, {}, false);
  const first = browser.mount();
  first.click('Allow measurement');
  await nextTurn();
  first.unmount();
  const second = browser.mount();
  t.after(() => {
    firstResponse.resolve();
    second.unmount();
  });
  second.click('Decline measurement');
  await nextTurn();
  assert.deepEqual(requests, [{accepted:true, flowId:undefined, version:undefined}]);
  assert.equal(entries.get(analyticsConsentDecisionKey), 'denied');
  assert.ok(entries.has(withdrawalPendingKey));

  firstResponse.resolve();
  await nextTurn();
  assert.deepEqual(requests[1], {accepted:false, flowId:undefined, version:'v2'});
  assert.equal(cookie, 'v2:denied');
  assert.deepEqual([...entries], [[analyticsConsentDecisionKey, 'denied']]);

  second.click('Allow measurement');
  await nextTurn();
  assert.equal(cookie, 'v1:accepted');
  assert.equal(entries.get(analyticsConsentDecisionKey), 'accepted');
  assert.match(entries.get(analyticsConsentVersionKey) ?? '', /^v1:\d+$/);
});

async function withdrawBeforeLegacyResponse(t) {
  const tabs = legacyTabs(t);
  tabs.first.click('Allow measurement');
  await nextTurn();
  tabs.second.click('Decline measurement');
  await nextTurn();
  await tabs.respond(1);
  assert.equal(tabs.cookie, 'v2:denied');
  assert.equal(tabs.entries.has(withdrawalPendingKey), false);
  assert.equal(tabs.entries.get(analyticsConsentDecisionKey), 'denied');
  return tabs;
}

test('a late v1 Allow cannot undo a confirmed withdrawal in another tab without Web Locks', async t => {
  const race = await withdrawBeforeLegacyResponse(t);
  await race.respond(0);
  await race.respond(2);
  assert.deepEqual([...race.entries], [[analyticsConsentDecisionKey, 'denied']]);
  assert.equal(race.cookie, 'v2:denied');
  assert.deepEqual(race.requests, [
    ['first', true, undefined, undefined],
    ['second', false, 'v2', undefined],
    ['first', false, 'v2', undefined],
  ]);
  race.first.click('Allow measurement');
  await nextTurn();
  await race.respond(3);
  assert.equal(race.cookie, 'v1:accepted');
  assert.match(race.entries.get(analyticsConsentVersionKey) ?? '', /^v1:\d+$/);
  assert.equal(race.entries.get(analyticsConsentDecisionKey), 'accepted');
});

test('a failed correction for a late v1 Allow keeps withdrawal retryable', async t => {
  const race = await withdrawBeforeLegacyResponse(t);
  await race.respond(0);
  await race.respond(2, 503);
  assert.equal(race.cookie, 'v1:accepted');
  assert.equal(race.entries.get(analyticsConsentDecisionKey), 'denied');
  assert.ok(race.entries.has(withdrawalPendingKey));
  assert.equal(race.entries.has(analyticsConsentSessionKey), false);
  assert.equal(race.entries.has(analyticsConsentVersionKey), false);
  assert.equal(race.first.button('Allow measurement'), undefined);
  race.first.click('Retry withdrawal');
  await nextTurn();
  await race.respond(3);
  assert.equal(race.cookie, 'v2:denied');
  assert.deepEqual([...race.entries], [[analyticsConsentDecisionKey, 'denied']]);
});

test('a late v1 Allow preserves a newer explicit grant after withdrawal', async t => {
  const race = await withdrawBeforeLegacyResponse(t);
  race.second.click('Allow measurement');
  await nextTurn();
  await race.respond(2);
  const granted = new Map(race.entries);
  assert.equal(granted.get(analyticsConsentDecisionKey), 'accepted');
  assert.match(granted.get(analyticsConsentVersionKey) ?? '', /^v1:\d+$/);
  await race.respond(0);
  assert.equal(race.cookie, 'v1:accepted');
  assert.deepEqual(race.entries, granted);
  assert.equal(race.requests.length, 3);
});

test('a v1 Allow also honors a denial written by an older notice without a storage event', async t => {
  const entries = new Map();
  const response = Promise.withResolvers();
  const requests = [];
  const notice = consentBrowser(entries, accepted => {
    requests.push(accepted);
    return accepted ? response.promise : new Response();
  }, {}, false).mount();
  t.after(notice.unmount);
  notice.click('Allow measurement');
  await nextTurn();
  entries.set(analyticsConsentDecisionKey, 'denied');
  response.resolve(new Response());
  await nextTurn();
  assert.deepEqual(requests, [true, false]);
  assert.deepEqual([...entries], [[analyticsConsentDecisionKey, 'denied']]);
});

function legacyTabs(t, entries = new Map()) {
  const requests = [];
  const replies = [];
  let cookie;
  function tab(name) {
    const browser = consentBrowser(entries, async (accepted, flowId, version) => {
      const reply = Promise.withResolvers();
      replies.push(reply);
      requests.push([name, accepted, version, flowId]);
      const status = await reply.promise;
      if (status === 200) cookie = accepted ? 'v1:accepted' : 'v2:denied';
      return new Response(null, {status});
    }, {}, false);
    const notice = browser.mount();
    t.after(notice.unmount);
    return {...notice, sync: () => browser.storageEvent(withdrawalPendingKey, entries.get(withdrawalPendingKey) ?? null)};
  }
  return {
    first: tab('first'), second: tab('second'), entries, requests,
    get cookie() { return cookie; },
    async respond(index, status = 200) {
      assert.ok(replies[index], 'Expected consent request ' + index);
      replies[index].resolve(status);
      await nextTurn();
    },
  };
}

test('a queued v1 withdrawal still corrects an Allow that finishes after another tab retries', async t => {
  const tabs = legacyTabs(t);
  tabs.first.click('Allow measurement');
  await nextTurn();
  tabs.first.click('Decline measurement');
  tabs.second.sync();
  tabs.second.click('Retry withdrawal');
  await nextTurn();
  await tabs.respond(1);
  assert.equal(tabs.cookie, 'v2:denied');
  assert.equal(tabs.entries.has(withdrawalPendingKey), false);

  await tabs.respond(0);
  assert.deepEqual(tabs.requests, [
    ['first', true, undefined, undefined],
    ['second', false, 'v2', undefined],
    ['first', false, 'v2', undefined],
  ]);
  assert.ok(tabs.entries.has(withdrawalPendingKey));
  await tabs.respond(2);
  assert.equal(tabs.cookie, 'v2:denied');
  assert.deepEqual([...tabs.entries], [[analyticsConsentDecisionKey, 'denied']]);
});

test('an outstanding v1 withdrawal covers a late Allow without a duplicate denial racing re-consent', async t => {
  const tabs = legacyTabs(t);
  tabs.first.click('Allow measurement');
  await nextTurn();
  tabs.second.click('Decline measurement');
  await nextTurn();
  await tabs.respond(0);
  assert.deepEqual(tabs.requests, [
    ['first', true, undefined, undefined],
    ['second', false, 'v2', undefined],
  ]);
  assert.ok(tabs.entries.has(withdrawalPendingKey));
  assert.equal(tabs.first.button('Allow measurement'), undefined);
  await tabs.respond(1);
  assert.equal(tabs.cookie, 'v2:denied');
  tabs.first.sync();
  tabs.first.click('Allow measurement');
  await nextTurn();
  await tabs.respond(2);
  assert.equal(tabs.requests.length, 3);
  assert.equal(tabs.cookie, 'v1:accepted');
  assert.equal(tabs.entries.get(analyticsConsentDecisionKey), 'accepted');
});

test('a queued v1 withdrawal joins an outstanding retry and becomes retryable on failure', async t => {
  const tabs = legacyTabs(t);
  tabs.first.click('Allow measurement');
  await nextTurn();
  tabs.first.click('Decline measurement');
  tabs.second.sync();
  tabs.second.click('Retry withdrawal');
  await nextTurn();
  await tabs.respond(0);
  assert.equal(tabs.requests.length, 2);
  assert.equal(tabs.first.button('Retry withdrawal'), undefined);
  assert.equal(tabs.first.button('Allow measurement'), undefined);
  await tabs.respond(1, 503);
  tabs.first.sync();
  tabs.first.click('Retry withdrawal');
  await nextTurn();
  await tabs.respond(2);
  assert.equal(tabs.cookie, 'v2:denied');
  assert.deepEqual([...tabs.entries], [[analyticsConsentDecisionKey, 'denied']]);
});

test('a stale Retry button cannot withdraw a newer v1 grant', async t => {
  const tabs = legacyTabs(t);
  tabs.first.click('Decline measurement');
  await nextTurn();
  await tabs.respond(0, 503);
  tabs.second.sync();
  tabs.second.click('Retry withdrawal');
  await nextTurn();
  await tabs.respond(1);
  tabs.second.click('Allow measurement');
  await nextTurn();
  await tabs.respond(2);
  const granted = new Map(tabs.entries);
  tabs.first.click('Retry withdrawal');
  await nextTurn();
  assert.equal(tabs.requests.length, 3);
  assert.equal(tabs.cookie, 'v1:accepted');
  assert.deepEqual(tabs.entries, granted);
  assert.ok(tabs.first.button('Withdraw permission'));
});

test('an abandoned withdrawal becomes retryable after the request timeout and still blocks Allow', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 15)});
  const tabs = legacyTabs(t);
  tabs.first.click('Decline measurement');
  await nextTurn();
  tabs.second.sync();
  assert.equal(tabs.second.button('Retry withdrawal'), undefined);
  t.mock.timers.tick(5000);
  assert.equal(tabs.second.button('Allow measurement'), undefined);
  assert.ok(tabs.second.button('Retry withdrawal'));
  assert.ok(tabs.entries.has(withdrawalPendingKey));
});

test('a late v1 response waits for a newer explicit Allow before correcting a denied cookie', async t => {
  for (const status of [200, 503]) {
    await t.test('newer Allow returns ' + status, async t => {
      const tabs = await withdrawBeforeLegacyResponse(t);
      tabs.second.click('Allow measurement');
      await nextTurn();
      await tabs.respond(0);
      assert.equal(tabs.requests.length, 3);
      assert.equal(tabs.entries.get(analyticsConsentDecisionKey), 'denied');
      await tabs.respond(2, status);
      if (status === 200) {
        assert.equal(tabs.requests.length, 3);
        assert.equal(tabs.cookie, 'v1:accepted');
        assert.equal(tabs.entries.get(analyticsConsentDecisionKey), 'accepted');
      } else {
        await tabs.respond(3);
        assert.equal(tabs.cookie, 'v2:denied');
        assert.deepEqual([...tabs.entries], [[analyticsConsentDecisionKey, 'denied']]);
      }
    });
  }
});

test('a failed competing v1 Allow never turns a successful Allow into an unsolicited denial', async t => {
  for (const initiallyDenied of [false, true]) {
    await t.test(initiallyDenied ? 're-consent' : 'first grant', async t => {
      const tabs = legacyTabs(t, new Map(initiallyDenied ? [[analyticsConsentDecisionKey, 'denied']] : []));
      tabs.first.click('Allow measurement');
      await nextTurn();
      tabs.second.click('Allow measurement');
      await nextTurn();
      await tabs.respond(1, 503);
      await tabs.respond(0);
      assert.deepEqual(tabs.requests, [
        ['first', true, undefined, undefined],
        ['second', true, undefined, undefined],
      ]);
      assert.equal(tabs.cookie, 'v1:accepted');
      assert.equal(tabs.entries.get(analyticsConsentDecisionKey), 'accepted');
      assert.match(tabs.entries.get(analyticsConsentVersionKey) ?? '', /^v1:\d+$/);
      assert.equal(tabs.entries.has(withdrawalPendingKey), false);
    });
  }
});

test('pilot leaves a warm v2 browser idle until withdrawal clears and deletes its flow', async t => {
  const expiresAt = Date.now() + 60000;
  const entries = browserGrant(expiresAt);
  const flowId = crypto.randomUUID();
  entries.set(trackingKeys[0], JSON.stringify({
    id: flowId, createdAt: new Date().toISOString(), expiresAt, source: 'google',
    context: {planSource: 'city', cityId: 'Q1490', locale: 'en', destinationId: null},
  }));
  const before = new Map(entries);
  const posts = [];
  const notice = consentBrowser(entries, (accepted, id, version) => {
    posts.push({accepted, flowId: id, version, cleared: trackingKeys.every(key => !entries.has(key))});
    return new Response(null, {status: 200});
  }, {}, false).mount();
  t.after(notice.unmount);
  await nextTurn();
  assert.deepEqual(posts, []);
  assert.deepEqual([...entries], [...before]);
  assert.equal(notice.button('Allow measurement'), undefined);
  assert.ok(notice.button('Withdraw permission'));
  notice.click('Withdraw permission');
  await nextTurn();
  assert.deepEqual(posts, [{accepted: false, flowId, version: 'v2', cleared: true}]);
  for (const key of [...trackingKeys, analyticsConsentSessionKey, analyticsConsentVersionKey, generationKey]) {
    assert.equal(entries.has(key), false, 'Expected removal of ' + key);
  }
  assert.equal(entries.get(analyticsConsentDecisionKey), 'denied');
});

test('pilot keeps an existing v1 grant withdrawable without offering a v2 upgrade', async t => {
  const entries = new Map([
    [analyticsConsentDecisionKey, 'accepted'],
    [analyticsConsentSessionKey, '11111111-1111-4111-8111-111111111111'],
    [analyticsConsentVersionKey, 'v1:' + (Date.now() + 60000)],
  ]);
  const notice = consentBrowser(entries, () => new Response(null, {status: 200}), {}, false).mount();
  t.after(notice.unmount);
  assert.equal(notice.button('Allow measurement'), undefined);
  assert.ok(notice.button('Withdraw permission'));
  assert.match(notice.text(), /You can change your measurement preference/);
});

test('disabled journey client leaves warm v2 storage and network untouched', async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../lib/journey-flow/client.ts', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'cjs',
  });
  const expiresAt = Date.now() + 60000;
  const storage = browserGrant(expiresAt);
  const flowId = crypto.randomUUID();
  const tripId = '22222222-2222-4222-8222-222222222222';
  const guideId = '33333333-3333-4333-8333-333333333333';
  const actor = '44444444-4444-4444-8444-444444444444';
  const context = {planSource: 'city', cityId: 'Q1490', locale: 'en', destinationId: null};
  storage.set(trackingKeys[0], JSON.stringify({
    id: flowId, createdAt: new Date().toISOString(), expiresAt, source: 'google', context,
  }));
  const before = new Map(storage);
  const calls = [];
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  const window = {localStorage, location: {hash: ''}};
  const module = {exports: {}};
  new Function('module', 'exports', 'localStorage', 'navigator', 'fetch', 'window', 'Date', bundle.outputFiles[0].text)(
    module, module.exports, localStorage, {locks: createWebLocks()},
    async (...args) => { calls.push(args); throw Error('disabled journey client must not fetch'); }, window, Date,
  );
  const api = module.exports;
  assert.equal(api.hasJourneyConsent(false), false);
  assert.equal(api.readTripFlow(tripId, false), null);
  assert.deepEqual(api.journeyFlowHeaders(flowId, false), {});
  assert.equal(api.bindTripFlow(tripId, flowId, false), undefined);
  await api.startJourneyFlow(context, 'google', false);
  await api.recordPlannerOpened(context, false);
  api.recordShelf(tripId, 'ready', false);
  api.recordMatchedGuideOpened(tripId, guideId, false);
  assert.deepEqual(api.guideJourneyHeaders(guideId, undefined, false, undefined, false), {});
  await api.recordDeviceTripSaved(context, tripId, false);
  await api.recordTripReturn(tripId, actor, new Date(Date.now() - 86400000).toISOString(), false);
  assert.deepEqual([...storage], [...before]);
  assert.deepEqual(calls, []);
});

test('withdrawal sends just the current active flow ID after clearing local tracking', async t => {
  const expiresAt = Date.now() + 60000;
  const entries = browserGrant(expiresAt);
  const id = crypto.randomUUID();
  entries.set(trackingKeys[0], JSON.stringify({
    id, createdAt:new Date().toISOString(), expiresAt, source:'google',
    context:{planSource:'city', cityId:'Q1490', locale:'en', destinationId:null},
  }));
  const posts = [];
  const notice = consentBrowser(entries, (accepted, flowId) => {
    posts.push({accepted, flowId, cleared:trackingKeys.every(key => !entries.has(key))});
    return new Response(null, {status:200});
  }).mount();
  t.after(notice.unmount);
  notice.click('Withdraw permission');
  await nextTurn();
  assert.deepEqual(posts, [{accepted:false, flowId:id, cleared:true}]);
});

test('no v2 consent is posted without a usable Web Lock', async t => {
  const unavailable = [
    {name: 'missing API', navigator: {}},
    {name: 'rejected lock', navigator: {locks: {request: async () => {
      throw new DOMException('Lock unavailable', 'SecurityError');
    }}}},
  ];
  for (const {name, navigator} of unavailable) {
    for (const choice of ['Allow measurement', 'Decline measurement']) {
      await t.test(name + ' ' + choice, async t => {
        const entries = new Map();
        const posts = [];
        const notice = consentBrowser(entries, accepted => {
          posts.push(accepted);
          return new Response(null, {status: 200});
        }, navigator).mount();
        t.after(notice.unmount);
        // The choice may be hidden when the browser cannot use Web Locks.
        if (notice.button(choice)) notice.click(choice);
        await nextTurn();
        assert.deepEqual(posts, []);
        assert.equal(entries.has(analyticsConsentSessionKey), false);
        assert.equal(entries.has(analyticsConsentVersionKey), false);
      });
    }
  }
});

test('withdrawal clears local tracking immediately and can be retried after timeout and HTTP failure', async t => {
  const entries = browserGrant(Date.now() + 1000 * lifetime);
  let cookie = 'v2:accepted';
  let attempts = 0;
  const post = accepted => {
    assert.equal(accepted, false);
    attempts++;
    if (attempts === 1) throw new DOMException('Request timed out', 'TimeoutError');
    if (attempts === 2) return new Response(null, {status: 503});
    cookie = 'v2:denied';
    return new Response(null, {status: 200});
  };
  const notice = consentBrowser(entries, post).mount();
  t.after(notice.unmount);
  notice.click('Withdraw permission');
  for (const key of [analyticsConsentSessionKey, analyticsConsentVersionKey, ...trackingKeys]) {
    assert.equal(entries.has(key), false);
  }
  assert.equal(cookie, 'v2:accepted');
  assert.equal(notice.button('Allow measurement'), undefined);
  await nextTurn();
  assert.ok(notice.button('Retry withdrawal'));
  assert.equal(cookie, 'v2:accepted');

  // A new document has the same storage and cookies but no in-memory pending state.
  const reloaded = consentBrowser(entries, post).mount();
  t.after(reloaded.unmount);
  reloaded.click('Retry withdrawal');
  await nextTurn();
  assert.ok(reloaded.button('Retry withdrawal'));
  assert.equal(cookie, 'v2:accepted');
  reloaded.click('Retry withdrawal');
  await nextTurn();
  assert.equal(attempts, 3);
  assert.equal(cookie, 'v2:denied');
  assert.deepEqual([...entries], [[analyticsConsentDecisionKey, 'denied']]);
  assert.equal(reloaded.button('Retry withdrawal'), undefined);
  assert.ok(reloaded.button('Allow measurement'));
});

test('an older Allow, a cross-tab withdrawal and a new Allow are serialized', async t => {
  const entries = new Map();
  const allowResponse = Promise.withResolvers();
  const denialResponse = Promise.withResolvers();
  const requests = [];
  let cookie;
  const post = async (tab, accepted) => {
    requests.push([tab, accepted]);
    if (tab === 'first') await allowResponse.promise;
    if (!accepted) await denialResponse.promise;
    cookie = accepted ? 'v2:accepted' : 'v2:denied';
    return new Response(null, {status: 200});
  };
  const browser = {locks: createWebLocks()};
  const firstBrowser = consentBrowser(entries, accepted => post('first', accepted), browser);
  const secondBrowser = consentBrowser(entries, accepted => post('second', accepted), browser);
  const first = firstBrowser.mount();
  const second = secondBrowser.mount();
  t.after(() => {
    allowResponse.resolve();
    denialResponse.resolve();
    first.unmount();
    second.unmount();
  });

  first.click('Allow measurement');
  await nextTurn();
  assert.deepEqual(requests, [['first', true]]);
  second.click('Decline measurement');
  firstBrowser.storageEvent(analyticsConsentDecisionKey, 'denied');
  await nextTurn();
  assert.deepEqual(requests, [['first', true]], 'Denial must wait for the older response');
  assert.equal(entries.get(analyticsConsentDecisionKey), 'denied');

  // An older tab can finish a local grant write between the initial opt-out and
  // the withdrawal acquiring the lock. The serialized withdrawal clears it.
  for (const [key, value] of browserGrant(Date.now() + 60000)) entries.set(key, value);
  allowResponse.resolve();
  await nextTurn();
  assert.deepEqual(requests, [['first', true], ['second', false]]);
  assert.equal(entries.has(analyticsConsentSessionKey), false);
  assert.equal(entries.has(analyticsConsentVersionKey), false);
  assert.equal(second.button('Allow measurement'), undefined);

  denialResponse.resolve();
  await nextTurn();
  assert.equal(cookie, 'v2:denied');
  firstBrowser.storageEvent(withdrawalPendingKey, null);
  first.click('Allow measurement');
  await nextTurn();
  assert.deepEqual(requests, [['first', true], ['second', false], ['first', true]]);
  assert.equal(cookie, 'v2:accepted');
  assert.equal(readJourneyConsent({getItem: key => entries.get(key) ?? null}), true);
});

test('a queued retry in another tab sees the confirmed denial and skips its POST', async t => {
  const entries = browserGrant(Date.now() + 1000 * lifetime);
  const firstResponse = Promise.withResolvers();
  const requests = [];
  const browser = {locks: createWebLocks()};
  const first = consentBrowser(entries, accepted => {
    requests.push(['first', accepted]);
    return firstResponse.promise;
  }, browser).mount();
  const second = consentBrowser(entries, accepted => {
    requests.push(['second', accepted]);
    return new Response(null, {status: 200});
  }, browser);
  const secondNotice = second.mount();
  t.after(() => {
    firstResponse.resolve(new Response(null, {status: 200}));
    first.unmount();
    secondNotice.unmount();
  });

  first.click('Withdraw permission');
  second.storageEvent(withdrawalPendingKey, '1');
  secondNotice.click('Retry withdrawal');
  await nextTurn();
  assert.deepEqual(requests, [['first', false]]);

  firstResponse.resolve(new Response(null, {status: 200}));
  await nextTurn();
  assert.deepEqual(requests, [['first', false]]);
  assert.deepEqual([...entries], [[analyticsConsentDecisionKey, 'denied']]);
  assert.equal(secondNotice.button('Retry withdrawal'), undefined);
});

test('declining after remount waits for the old response and prevents a stale browser grant', async t => {
  const entries = new Map();
  const started = [];
  const replies = [];
  let cookie;
  const browser = consentBrowser(entries, accepted => {
    started.push(accepted);
    return new Promise(resolve => replies.push(() => {
      cookie = accepted ? 'v2:accepted' : 'v2:denied';
      resolve(new Response(null, {status: 200}));
    }));
  });
  const first = browser.mount();
  first.click('Allow measurement');
  await nextTurn();
  assert.deepEqual(started, [true]);
  first.unmount();
  const second = browser.mount();
  t.after(second.unmount);
  second.click('Decline measurement');
  await nextTurn();
  // If the new request starts now it could respond first, leaving the old cookie last.
  assert.deepEqual(started, [true]);
  replies[0]();
  await nextTurn();
  assert.deepEqual(started, [true, false]);
  assert.equal(entries.has(analyticsConsentSessionKey), false);
  assert.equal(readJourneyConsent({getItem: key => entries.get(key) ?? null}), false);
  replies[1]();
  await nextTurn();
  assert.equal(cookie, 'v2:denied');
  assert.equal(entries.get(analyticsConsentDecisionKey), 'denied');
  assert.ok(second.button('Allow measurement'));
});

test('v2 expiry removes the identifier, grant and tracking data both in an open notice and on mount', t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 14)});
  const expires = Date.now() + 1000 * lifetime;
  const entries = browserGrant(expires);
  entries.set('draft', 'keep');
  const noPost = () => assert.fail('Expiry must not post a consent choice');
  const active = consentBrowser(entries, noPost).mount();
  t.after(active.unmount);
  assert.ok(active.button('Withdraw permission'));
  t.mock.timers.tick(1000 * lifetime - 1);
  assert.equal(entries.has(analyticsConsentSessionKey), true);
  t.mock.timers.tick(1);
  const assertCleared = storage => {
    for (const key of [analyticsConsentSessionKey, analyticsConsentVersionKey, ...trackingKeys]) {
      assert.equal(storage.has(key), false, 'Expected removal of ' + key);
    }
  };
  assertCleared(entries);
  assert.equal(entries.get('draft'), 'keep');
  assert.ok(active.button('Allow measurement'));

  const stale = browserGrant(expires);
  const fresh = consentBrowser(stale, noPost).mount();
  t.after(fresh.unmount);
  assertCleared(stale);
  assert.ok(fresh.button('Allow measurement'));

  const legacy = browserGrant(expires);
  legacy.set(analyticsConsentVersionKey, 'v1:' + (expires + 1000));
  const legacyNotice = consentBrowser(legacy, noPost).mount();
  t.after(legacyNotice.unmount);
  assert.equal(legacy.has(analyticsConsentSessionKey), true);
});

test('the telemetry consent route sets a seven-day v2 decision and expires tracking cookies on denial', async t => {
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
    KINNSO_JOURNEY_FLOW_ENABLED: 'true',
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
  env.KINNSO_JOURNEY_FLOW_ENABLED = 'false';
  const blocked = await post({accepted:true, version:'v2'});
  assert.equal(blocked.status, 403);
  assert.deepEqual(blocked.headers.getSetCookie(), []);
  const entries = new Map();
  let attempts = 0;
  const notice = consentBrowser(entries, () => { attempts++; return blocked; }).mount();
  t.after(notice.unmount);
  notice.click('Allow measurement');
  await nextTurn();
  assert.equal(attempts, 1);
  assert.deepEqual([...entries], []);
  assert.ok(notice.button('Allow measurement'));
});

test('account sign-out uses the server measurement policy for both invalidations', async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../app/travel/AccountSignOut.tsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', './ui', '../[locale]/sign-in/actions', '../../lib/trips/local-drafts'],
  });
  const require = createRequire(import.meta.url);
  for (const journeyFlowEnabled of [false, true]) {
    const effects = [];
    const actor = crypto.randomUUID();
    const dependencies = {
      react: {
        useLayoutEffect(effect) { effect(); },
        useRef: current => ({current}),
        useState: initial => [initial, () => {}],
      },
      './ui': {useApp: () => ({t: en => en, href: path => '/en/' + path, journeyFlowEnabled})},
      '../[locale]/sign-in/actions': {signOut: async () => {
        effects.push('signed out');
        return {ok:true};
      }},
      '../../lib/trips/local-drafts': {
        accountCacheForSignOut: async () => ({ownerId:actor, hasUnsynced:false}),
        clearAccountCaches: async ownerId => { effects.push(['clear', ownerId]); },
        invalidateAccountViews: (...args) => { effects.push(args); },
      },
    };
    const module = {exports: {}};
    const window = {location:{assign: path => { effects.push(path); }}};
    new Function('require', 'module', 'exports', 'window', bundle.outputFiles[0].text)(
      name => dependencies[name] ?? require(name), module, module.exports, window,
    );
    findButton(module.exports.AccountSignOut({label:'Sign out'}), 'Sign out').props.onClick();
    await nextTurn();
    assert.deepEqual(effects, ['signed out', [null, journeyFlowEnabled], ['clear', actor],
      [null, journeyFlowEnabled], '/en/']);
  }
});

test('a legacy grant can be withdrawn without Web Locks but cannot be upgraded',async t=>{
  const entries=browserGrant(Date.now()+60000);
  entries.set(analyticsConsentVersionKey,'v1:'+(Date.now()+60000));
  const posts=[];
  const view=consentBrowser(entries,accepted=>{posts.push(accepted);return new Response()},{}).mount();
  t.after(view.unmount);
  assert.equal(view.button('Allow measurement'),undefined);
  view.click('Withdraw permission');
  await nextTurn();
  assert.deepEqual(posts,[false]);
  assert.equal(entries.get(analyticsConsentDecisionKey),'denied');
});

test('legacy withdrawal still reaches the server if the lock API rejects access',async t=>{
  const entries=browserGrant(Date.now()+60000);
  entries.set(analyticsConsentVersionKey,'v1:'+(Date.now()+60000));
  const posts=[];
  const view=consentBrowser(entries,accepted=>{posts.push(accepted);return new Response()},
    {locks:{request:async()=>{throw Error('disabled')}}}).mount();
  t.after(view.unmount);
  view.click('Withdraw permission');
  await nextTurn();
  assert.deepEqual(posts,[false]);
});

test('an aggregate-only grant can be upgraded explicitly when locking works',async t=>{
  const entries=browserGrant(Date.now()+60000);
  entries.set(analyticsConsentVersionKey,'v1:'+(Date.now()+60000));
  const posts=[];
  const view=consentBrowser(entries,accepted=>{posts.push(accepted);return new Response()}).mount();
  t.after(view.unmount);
  assert.ok(view.button('Withdraw permission'));
  view.click('Allow measurement');
  await nextTurn();
  assert.deepEqual(posts,[true]);
  assert.equal(readJourneyConsent({getItem:key=>entries.get(key)??null}),true);
});
