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
const withdrawalPendingKey = 'kinnso.analytics.withdrawal-pending';
const allowPendingKey = 'kinnso.analytics.allow-pending';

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

function consentBrowser(entries, post, navigator = globalThis.navigator) {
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
      const {accepted, version} = JSON.parse(options.body);
      assert.equal(version, 'v2');
      return post(accepted);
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
        return module.exports.TelemetryConsent({enabled: true, fieldEnabled: false});
      };
      render();
      const unmount = mount.effect();
      const button = name => findButton(render(), name);
      return {
        unmount,
        button,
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

test('a confirmed withdrawal clears Retry in a tab whose duplicate fails', async t => {
  for (const successFirst of [true, false]) {
    await t.test(successFirst ? 'success before duplicate failure' : 'duplicate failure before success', async t => {
      const entries = browserGrant(Date.now() + 1000 * lifetime);
      const firstResponse = Promise.withResolvers();
      const duplicateResponse = Promise.withResolvers();
      const requests = [];
      const first = consentBrowser(entries, accepted => {
        requests.push(['first', accepted]);
        return firstResponse.promise;
      });
      const second = consentBrowser(entries, accepted => {
        requests.push(['second', accepted]);
        return duplicateResponse.promise;
      });
      const firstNotice = first.mount();
      const secondNotice = second.mount();
      t.after(firstNotice.unmount);
      t.after(secondNotice.unmount);

      firstNotice.click('Withdraw permission');
      second.storageEvent(analyticsConsentDecisionKey, 'denied');
      await nextTurn();
      assert.deepEqual(requests, [['first', false], ['second', false]]);
      assert.equal(entries.has(withdrawalPendingKey), true);

      const confirmWithdrawal = async () => {
        firstResponse.resolve(new Response(null, {status: 200}));
        await nextTurn();
        assert.equal(entries.has(withdrawalPendingKey), false);
        second.storageEvent(withdrawalPendingKey, null);
      };
      if (successFirst) {
        await confirmWithdrawal();
        assert.equal(secondNotice.button('Allow measurement'), undefined);
      }
      duplicateResponse.resolve(new Response(null, {status: 503}));
      await nextTurn();
      if (!successFirst) {
        assert.ok(secondNotice.button('Retry withdrawal'));
        assert.equal(secondNotice.button('Allow measurement'), undefined);
        await confirmWithdrawal();
      }

      assert.ok(firstNotice.button('Allow measurement'));
      assert.equal(secondNotice.button('Retry withdrawal'), undefined);
      assert.ok(secondNotice.button('Allow measurement'));
      assert.deepEqual([...entries], [[analyticsConsentDecisionKey, 'denied']]);
    });
  }
});

test('a delayed denial storage event does not reopen a confirmed withdrawal', async t => {
  const entries = browserGrant(Date.now() + 1000 * lifetime);
  const first = consentBrowser(entries, () => new Response(null, {status: 200})).mount();
  let duplicatePosts = 0;
  const second = consentBrowser(entries, () => {
    duplicatePosts++;
    return new Response(null, {status: 503});
  });
  const secondNotice = second.mount();
  t.after(first.unmount);
  t.after(secondNotice.unmount);

  first.click('Withdraw permission');
  await nextTurn();
  assert.equal(entries.has(withdrawalPendingKey), false);
  second.storageEvent(analyticsConsentDecisionKey, 'denied');
  await nextTurn();
  assert.equal(duplicatePosts, 0);
  assert.equal(secondNotice.button('Retry withdrawal'), undefined);
  assert.ok(secondNotice.button('Allow measurement'));
});

test('a denial from another tab supersedes an in-flight Allow', async t => {
  for (const delayed of [true, false]) {
    await t.test(delayed ? 'denial event after confirmation' : 'denial event before confirmation', async t => {
      const entries = new Map();
      const allowResponse = Promise.withResolvers();
      const followUpResponse = Promise.withResolvers();
      const secondRequests = [];
      let cookie;
      const first = consentBrowser(entries, accepted => {
        assert.equal(accepted, false);
        cookie = 'v2:denied';
        return new Response(null, {status: 200});
      }).mount();
      const second = consentBrowser(entries, accepted => {
        secondRequests.push(accepted);
        if (accepted) return allowResponse.promise;
        if (secondRequests.length === 2) return followUpResponse.promise;
        cookie = 'v2:denied';
        return new Response(null, {status: 200});
      });
      const secondNotice = second.mount();
      t.after(first.unmount);
      t.after(secondNotice.unmount);
      const denialEvent = () => second.storageEvent(analyticsConsentDecisionKey, 'denied');

      secondNotice.click('Allow measurement');
      await nextTurn();
      assert.deepEqual(secondRequests, [true]);
      first.click('Decline measurement');
      if (!delayed) denialEvent();
      await nextTurn();
      assert.equal(cookie, 'v2:denied');
      assert.equal(entries.has(withdrawalPendingKey), false);
      if (delayed) denialEvent();
      await nextTurn();
      assert.deepEqual(secondRequests, [true], 'Denial must wait for the older Allow response');
      assert.equal(secondNotice.button('Allow measurement'), undefined);

      cookie = 'v2:accepted';
      allowResponse.resolve(new Response(null, {status: 200}));
      await nextTurn();
      assert.equal(entries.get(analyticsConsentDecisionKey), 'denied', 'The old Allow must not restore local consent');
      assert.equal(entries.has(analyticsConsentSessionKey), false);
      assert.equal(entries.has(analyticsConsentVersionKey), false);
      assert.deepEqual(secondRequests, [true, false]);

      followUpResponse.resolve(new Response(null, {status: 503}));
      await nextTurn();
      assert.equal(entries.has(withdrawalPendingKey), true);
      assert.equal(secondNotice.button('Allow measurement'), undefined);
      secondNotice.click('Retry withdrawal');
      await nextTurn();
      assert.deepEqual(secondRequests, [true, false, false]);
      assert.equal(cookie, 'v2:denied');
      assert.deepEqual([...entries], [[analyticsConsentDecisionKey, 'denied']]);
      assert.ok(secondNotice.button('Allow measurement'));
    });
  }
});

test('a queued denial respects a newer explicit Allow in another tab', async t => {
  const rejected = {locks: {request: async () => { throw new DOMException('Lock unavailable', 'SecurityError'); }}};
  for (const {name, newerFirst, navigator, failed, missedEvent, abandoned} of [
    {name: 'new grant confirmed before old Allow settles', newerFirst: true},
    {name: 'new grant still pending when old Allow settles'},
    {name: 'new grant pending without Web Locks', navigator: {}},
    {name: 'new grant pending when lock acquisition rejects', navigator: rejected},
    {name: 'failed Allow still requires the corrective denial without Web Locks', navigator: {}, failed: true},
    {name: 'recheck the grant if the cleanup event is lost', navigator: {}, missedEvent: true},
    {name: 'resume withdrawal if the newer tab closes during Allow', navigator: {}, abandoned: true},
  ]) {
    await t.test(name, async t => {
      if (missedEvent || abandoned) t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: Date.now()});
      const entries = new Map();
      const oldAllow = Promise.withResolvers();
      const newAllow = Promise.withResolvers();
      const lateDenial = Promise.withResolvers();
      const requests = [];
      let cookie;
      const post = async (tab, accepted) => {
        requests.push([tab, accepted]);
        if (accepted) await (tab === 'B' ? oldAllow : newAllow).promise;
        if (tab === 'A' && accepted && failed) return new Response(null, {status: 503});
        if (tab === 'B' && !accepted) await lateDenial.promise;
        cookie = accepted ? 'v2:accepted' : 'v2:denied';
        return new Response(null, {status: 200});
      };
      const a = consentBrowser(entries, accepted => post('A', accepted), navigator).mount();
      const tabB = consentBrowser(entries, accepted => post('B', accepted), navigator);
      const b = tabB.mount();
      t.after(a.unmount);
      t.after(b.unmount);

      b.click('Allow measurement');
      await nextTurn();
      a.click('Decline measurement');
      tabB.storageEvent(analyticsConsentDecisionKey, 'denied');
      await nextTurn();
      assert.equal(cookie, 'v2:denied');
      assert.equal(entries.has(withdrawalPendingKey), false);
      a.click('Allow measurement');
      await nextTurn();
      assert.deepEqual(requests, [['B', true], ['A', false], ['A', true]]);

      // Withhold the acceptance event so B has to check the shared decision itself.
      if (!newerFirst) {
        oldAllow.resolve();
        await nextTurn();
      }
      const pendingRequests = [...requests];
      assert.equal(entries.has(withdrawalPendingKey), false);
      assert.equal(entries.has(analyticsConsentSessionKey), false);
      assert.equal(entries.has(analyticsConsentVersionKey), false);
      if (!abandoned) newAllow.resolve();
      await nextTurn();
      const grant = new Map(entries);
      // Withhold all events on timeout, otherwise deliver only the pending marker's removal.
      if (missedEvent || abandoned) t.mock.timers.tick(15000);
      else tabB.storageEvent(allowPendingKey, null);
      await nextTurn();
      if (newerFirst) {
        oldAllow.resolve();
        await nextTurn();
      }
      // If B raced A, its denial response arrives last and overwrites the cookie.
      lateDenial.resolve();
      await nextTurn();
      assert.equal(cookie, failed || abandoned ? 'v2:denied' : 'v2:accepted');
      assert.deepEqual(pendingRequests, [['B', true], ['A', false], ['A', true]]);
      if (failed || abandoned) {
        assert.deepEqual(requests, [...pendingRequests, ['B', false]]);
        assert.deepEqual([...entries], [[analyticsConsentDecisionKey, 'denied']]);
        assert.ok(b.button('Allow measurement'));
        return;
      }
      assert.deepEqual(requests, pendingRequests);
      assert.ok(a.button('Withdraw permission'));
      assert.equal(readJourneyConsent({getItem: key => entries.get(key) ?? null}), true);
      assert.equal(entries.has(withdrawalPendingKey), false);
      assert.equal(entries.has(allowPendingKey), false);
      assert.deepEqual(entries, grant);
      assert.ok(b.button('Withdraw permission'));
    });
  }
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
