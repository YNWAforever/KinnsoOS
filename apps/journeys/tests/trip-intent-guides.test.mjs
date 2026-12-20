import assert from 'node:assert/strict';
import test from 'node:test';
import {createContext, runInContext} from 'node:vm';
import {build} from 'esbuild';
import {BOOKING_DATE_HINT_KEY} from '../lib/trips/booking-date-hint.ts';
import {tick, workspaceHarness} from './helpers/workspace-harness.mjs';

const tripId = '11111111-1111-4111-8111-111111111111';
const destinationId = '22222222-2222-4222-8222-222222222222';
const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const guides = Array.from({length: 4}, (_, i) => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa' + i,
  title: 'Guide ' + i, summary: 'Original summary', city: 'Tokyo', coverUrl: null,
  creatorHandle: 'creator-' + i, savesCount: 0,
}));

const locales = [
  ['en', 'Guides for this trip', 'Guides for this device trip', 'Open matching guide',
    'No published guides match this destination yet.', 'Some matching guides could not be loaded.',
    'Matching guides are temporarily unavailable.', 'Retry matching guides'],
  ['zh-HK', '此行程的攻略', '此裝置行程的攻略', '開啟相符攻略',
    '暫時沒有已發布的攻略符合此目的地。', '部分相符攻略未能載入。',
    '暫時未能載入相符攻略。', '重試載入相符攻略'],
];

const navigationBundle = await build({
  stdin: {resolveDir: process.cwd(), contents: `
    export {TripIntentGuides} from './app/travel/TripIntentGuides';
    export {UnsavedDraftNavigationProvider} from './app/travel/UnsavedDraftGuard';
  `},
  bundle: true, write: false, format: 'cjs', jsx: 'automatic', loader: {'.module.css': 'empty'},
  external: ['react', 'next/navigation', './ui', '../../lib/journey-flow/client'],
});
const dates = {startsOn: '2099-04-30', endsOn: '2099-05-01'};
const fragment = '#guide-match-33333333-3333-4333-8333-333333333333';
const now = Date.UTC(2026, 11, 18);

async function navigationShelf(props, guard) {
  const entries = new Map(), changes = [], requests = [], pushes = [], opened = [];
  const sessionStorage = {
    getItem: key => entries.get(key) ?? null,
    setItem(key, value) { changes.push(key); entries.set(key, value); },
    removeItem(key) { changes.push(key); entries.delete(key); },
  };
  const hooks = [], links = [], headings = [], buttons = new Map();
  let cursor = 0, navigation;
  const react = {
    createContext: () => ({Provider: 'provider'}),
    useContext: () => ({requestNavigation(destination, prepareDestination) {
      requests.push({destination, prepareDestination});
      if (guard) navigation.requestNavigation(destination, prepareDestination);
    }}),
    useId: () => 'shelf', useCallback: callback => callback, useMemo: create => create(),
    useRef(initial) { return hooks[cursor++] ??= {current: initial}; },
    useState(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = initial;
      return [hooks[index], value => {
        hooks[index] = typeof value === 'function' ? value(hooks[index]) : value;
      }];
    },
    useInsertionEffect() {},
    useEffect(work, deps) {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || deps.some((value, position) => value !== previous[position])) work();
      hooks[index] = deps;
    },
  };
  function jsx(type, props) {
    if (typeof type === 'function') return type(props);
    if (type === 'a') links.push(props);
    if (type === 'h2') headings.push(props.children);
    if (type === 'button') buttons.set(props.children, props);
    return {type, props};
  }
  const module = {exports: {}};
  runInContext(navigationBundle.outputFiles[0].text, createContext({
    module, exports: module.exports, URL, AbortController, Date: class extends Date { static now() { return now; } },
    window: {sessionStorage, addEventListener() {}}, document: {addEventListener() {}},
    fetch: async () => Response.json({ok: true, data: {status: 'ready', items: guides}}),
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx};
      if (name === 'next/navigation') return {usePathname: () => '/en/trips', useRouter: () => ({push: path => pushes.push(path)})};
      if (name.endsWith('/ui')) return {Modal: 'dialog'};
      if (name.endsWith('/journey-flow/client')) return {
        recordShelf() {},
        recordMatchedGuideOpened(trip, guide, enabled) {
          opened.push([trip, guide, enabled]);
          return enabled ? fragment : '';
        },
      };
      throw Error('Unexpected dependency ' + name);
    },
  }));
  function render() {
    cursor = 0;
    links.length = 0;
    headings.length = 0;
    buttons.clear();
    navigation = module.exports.UnsavedDraftNavigationProvider({children: null}).props.value;
    module.exports.TripIntentGuides({tripId, actorId, destinationId, cityId: 'Q1490', locale: 'en',
      deviceOnly: true, measurementEnabled: false, ...props});
  }
  render();
  if (guard) navigation.register(Symbol('draft'), () => guard);
  await tick();
  render();
  const link = links[1];
  function click(event = {}) {
    let prevented = false;
    link.onClick({button: 0, preventDefault() { prevented = true; }, ...event});
    return prevented;
  }
  function choose(label) {
    render();
    const button = buttons.get(label);
    assert.ok(button && !button.disabled, label);
    button.onClick();
  }
  const hint = () => JSON.parse(sessionStorage.getItem(BOOKING_DATE_HINT_KEY));
  return {click, choose, link, requests, pushes, opened, entries, changes, hint, sessionStorage, headings};
}

for (const [locale, measurementEnabled] of [['en', false], ['zh-HK', true], ['ja', false]]) {
  test(locale + ' writes one hint for the selected device guide only when navigation commits', async context => {
    const savedTripDates = context.mock.fn(() => dates);
    const view = await navigationShelf({locale, measurementEnabled, savedTripDates, ...(locale === 'ja' ? {presentationLocale:'ja'} : {})});
    const href = '/' + locale + '/g/' + guides[1].id;
    assert.equal(view.link.href, href);
    if(locale==='ja') assert.deepEqual(view.headings,['この端末の旅程に合うガイド']);
    assert.deepEqual(view.changes, []);
    assert.equal(view.click(), true);
    assert.equal(view.requests.length, 1);
    assert.equal(savedTripDates.mock.callCount(), 0);
    assert.deepEqual(view.changes, []);
    assert.deepEqual(view.opened, []);
    const {destination, prepareDestination} = view.requests[0];
    assert.equal(destination, href);
    assert.equal(prepareDestination(destination), href + (measurementEnabled ? fragment : ''));
    assert.equal(savedTripDates.mock.callCount(), 1);
    assert.deepEqual(view.changes, [BOOKING_DATE_HINT_KEY]);
    assert.deepEqual(view.hint(), {version: 1, guideId: guides[1].id, ...dates, expiresAt: now + 1800000});
    assert.deepEqual(view.opened, [[tripId, guides[1].id, measurementEnabled]]);
  });
}

test('a device trip without saved dates clears the previous guide hint only on commit', async () => {
  const view = await navigationShelf({savedTripDates: () => null});
  const prior = {version: 1, guideId: guides[0].id, ...dates, expiresAt: now + 1800000};
  view.entries.set(BOOKING_DATE_HINT_KEY, JSON.stringify(prior));
  view.click();
  assert.deepEqual(view.hint(), prior);
  const {destination, prepareDestination} = view.requests[0];
  assert.equal(prepareDestination(destination), view.link.href);
  assert.equal(view.hint(), null);
});

test('account shelves and device shelves without a getter leave hints alone', async () => {
  for (const props of [{deviceOnly: false, savedTripDates: () => assert.fail('account read device dates')}, {}]) {
    const view = await navigationShelf(props);
    view.click();
    const {destination, prepareDestination} = view.requests[0];
    assert.equal(prepareDestination(destination), view.link.href);
    assert.deepEqual(view.changes, []);
  }
});

test('plain locale links, modified clicks and prevented clicks bypass guarded navigation', async () => {
  const savedTripDates = () => assert.fail('plain link read device dates');
  const plain = await navigationShelf({locale: 'ja', savedTripDates});
  assert.equal(plain.link.href, '/ja/g/' + guides[1].id);
  assert.equal(plain.click(), false);
  assert.deepEqual(plain.requests, []);
  assert.deepEqual(plain.changes, []);
  const view = await navigationShelf({savedTripDates});
  for (const event of [{button: 1}, {metaKey: true}, {ctrlKey: true}, {shiftKey: true}, {altKey: true}, {defaultPrevented: true}]) {
    assert.equal(view.click(event), false);
  }
  assert.deepEqual(view.requests, []);
  assert.deepEqual(view.changes, []);
});

test('Continue editing cancels the callback and Save and leave waits for the new saved dates', async context => {
  const save = Promise.withResolvers();
  let confirmed = dates;
  const savedTripDates = context.mock.fn(() => confirmed);
  const view = await navigationShelf({savedTripDates}, {
    dirty: true, busy: false, scopeKey: tripId,
    async saveLatest() { confirmed = await save.promise; return true; },
  });
  view.click();
  view.choose('Continue editing');
  assert.equal(savedTripDates.mock.callCount(), 0);
  assert.deepEqual(view.changes, []);
  assert.deepEqual(view.opened, []);
  assert.deepEqual(view.pushes, []);
  view.click();
  view.choose('Save and leave');
  assert.equal(savedTripDates.mock.callCount(), 0);
  assert.deepEqual(view.changes, []);
  const updated = {startsOn: '2099-06-10', endsOn: '2099-06-12'};
  save.resolve(updated);
  await tick();
  assert.equal(savedTripDates.mock.callCount(), 1);
  assert.deepEqual(view.hint(), {version: 1, guideId: guides[1].id, ...updated, expiresAt: now + 1800000});
  assert.deepEqual(view.pushes, [view.link.href]);
});

test('discard after a failed guard save uses the previously confirmed dates', async () => {
  const view = await navigationShelf({savedTripDates: () => dates}, {
    dirty: true, busy: false, scopeKey: tripId, saveLatest: async () => false,
  });
  view.click();
  view.choose('Save and leave');
  await tick();
  assert.deepEqual(view.changes, []);
  assert.deepEqual(view.pushes, []);
  view.choose('Discard unsaved edits');
  await tick();
  assert.deepEqual(view.hint(), {version: 1, guideId: guides[1].id, ...dates, expiresAt: now + 1800000});
  assert.deepEqual(view.pushes, [view.link.href]);
});

test('a failed hint replacement clears the previous guide hint and still pushes the tracked destination', async () => {
  const view = await navigationShelf({measurementEnabled: true, savedTripDates: () => dates},
    {dirty: false, busy: false, scopeKey: tripId});
  const previous = {version: 1, guideId: guides[1].id, startsOn: '2099-03-01', endsOn: '2099-03-02', expiresAt: now + 1800000};
  view.entries.set(BOOKING_DATE_HINT_KEY, JSON.stringify(previous));
  view.sessionStorage.setItem = () => { throw Error('storage unavailable'); };
  view.click();
  assert.equal(view.sessionStorage.getItem(BOOKING_DATE_HINT_KEY), null);
  assert.deepEqual(view.pushes, [view.link.href + fragment]);
  assert.deepEqual(view.opened, [[tripId, guides[1].id, true]]);
});

for (const [locale, account, device, open, empty, partial, unavailable, retry] of locales) {
  async function mount(responses, deviceOnly = false, destination = destinationId, props = {}) {
    const calls = [];
    const requests = [];
    const view = await workspaceHarness('TripIntentGuides', {fetch: async (url, init) => {
      calls.push(url);
      requests.push({url, init});
      const response = await responses.shift();
      if (response instanceof Error) throw response;
      if (response instanceof Response) return response;
      return Response.json({ok: true, data: response});
    }}, {tripId, deviceOnly, destinationId: destination, cityId:'Q1490', locale,
      ...(!deviceOnly ? {actorId} : {}), ...props});
    return {view, calls, requests};
  }

  const [placeA, placeB, placeC, other] = guides.map(guide => guide.id);
  const exact = {...guides[1], match: {kind: 'saved_places', matchedPlaceIds: [placeA, placeA, placeB]}};
  const fallback = {...guides[0], match: {kind: 'destination', matchedPlaceIds: []}};
  const destinationLabel = locale === 'en' ? 'Destination match · Check its stops' : '目的地相符 · 請核對站點';
  test(locale + ' applies the request limit to distinct saved Places and labels a single match', async () => {
    const singleExact = {...guides[1], match: {kind: 'saved_places', matchedPlaceIds: [placeA]}};
    const {view, requests} = await mount([{status: 'ready', items: [singleExact]}], true, destinationId,
      {savedPlaceIds: ['invalid', ...Array(200).fill(placeA), placeA.toUpperCase()]});
    assert.equal(requests[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(requests[0].init.body).placeIds, [placeA]);
    assert.ok(view.find('p', locale === 'en' ? 'Covers your saved place' : '涵蓋你已儲存的地點'));
  });

  test(locale + ' posts only normalized Places and city context and refreshes on set changes', async () => {
    const emptyShelf = {status: 'empty', items: []};
    const {view, calls, requests} = await mount([emptyShelf, emptyShelf, emptyShelf], true, destinationId,
      {actorId, savedPlaceIds: [placeB, placeA, placeA]});
    assert.deepEqual(calls, ['/api/public-guides/matched']);
    const {init} = requests[0];
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(JSON.parse(init.body), {destinationId, cityId: 'Q1490', placeIds: [placeA, placeB]});
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.equal(init.headers['X-Kinnso-Intent-Actor'], actorId);
    view.props.savedPlaceIds = [placeA.toUpperCase(), placeB];
    view.render();
    assert.equal(calls.length, 1);
    view.props.savedPlaceIds = [placeC];
    view.render();
    assert.equal(requests[1].init.method, 'POST');
    assert.deepEqual(JSON.parse(requests[1].init.body).placeIds, [placeC]);
    view.props.savedPlaceIds = [];
    view.render();
    assert.equal(calls[2], '/api/public-guides/matched?destinationId=' + destinationId + '&cityId=Q1490');
  });

  for (const [language, count, destinationLabel, separator, partialLabel] of [
    ['en', 'Covers 2 of your 3 saved places', 'Destination match · Check its stops', 'Other guides for this destination',
      'Some matching guides could not be loaded.'],
    ['zh-HK', '涵蓋你已儲存的 3 個地點中的 2 個', '目的地相符 · 請核對站點', '此目的地的其他攻略',
      '部分相符攻略未能載入。'],
    ['ja', '保存した3か所のうち2か所を掲載', '目的地の一致・立ち寄り先を確認してください', 'この目的地のほかのガイド',
      '一部のガイドを読み込めませんでした。'],
  ]) if (locale === language || (locale === 'en' && language === 'ja')) {
    test(language + ' groups by distinct saved overlap and rejects inconsistent exact metadata', async () => {
      const unrelated = {...guides[2], match: {kind: 'saved_places', matchedPlaceIds: [other]}};
      const {view} = await mount([{status: 'ready', items: [fallback, exact, unrelated]}], true, destinationId,
        {locale: language, presentationLocale: language === 'ja' ? 'ja' : undefined, savedPlaceIds: [placeA, placeB, placeC, placeC]});
      const text = view.text();
      assert.ok(text.includes(count));
      assert.equal(text.split(destinationLabel).length, 2);
      assert.ok(text.includes(partialLabel));
      assert.ok(text.indexOf(count) < text.indexOf(separator));
      assert.ok(text.indexOf(separator) < text.indexOf(fallback.title));
      assert.ok(!text.includes(unrelated.title));
      assert.ok(!text.includes('@' + unrelated.creatorHandle));
    });
  }

  test(locale + ' rejects exact metadata with zero local overlap instead of showing destination fallback', async () => {
    const zeroOverlap = {...guides[1], match: {kind: 'saved_places', matchedPlaceIds: [other]}};
    const mismatched = {...guides[2], match: {kind: 'saved_places', matchedPlaceIds: [placeA, other]}};
    const {view} = await mount([{status: 'ready', items: [zeroOverlap, mismatched]}], true, destinationId,
      {savedPlaceIds: [placeA, placeB]});
    assert.ok(view.find('p', partial));
    assert.ok(view.find('button', retry));
    assert.equal(view.find('p', destinationLabel), undefined);
    assert.equal(view.elements().filter(node => node.type === 'a').length, 0);
    assert.ok(!view.text().includes(zeroOverlap.title));
    assert.ok(!view.text().includes(mismatched.title));
  });

  test(locale + ' rejects partially mismatched exact metadata and keeps valid survivors', async () => {
    const mismatched = {...guides[1], match: {kind: 'saved_places', matchedPlaceIds: [placeA, other]}};
    const fallbackSurvivor = await mount([{status: 'ready', items: [mismatched, fallback]}], true, destinationId,
      {savedPlaceIds: [placeA, placeB]});
    assert.ok(fallbackSurvivor.view.find('p', partial));
    assert.ok(fallbackSurvivor.view.find('p', destinationLabel));
    assert.equal(fallbackSurvivor.view.elements().filter(node => node.type === 'a').length, 1);
    assert.ok(fallbackSurvivor.view.text().includes(fallback.title));
    assert.ok(!fallbackSurvivor.view.text().includes(mismatched.title));

    const validExact = {...guides[2], match: {kind: 'saved_places', matchedPlaceIds: [placeB]}};
    const exactSurvivor = await mount([{status: 'ready', items: [mismatched, validExact]}], true, destinationId,
      {savedPlaceIds: [placeA, placeB]});
    assert.ok(exactSurvivor.view.find('p', partial));
    assert.equal(exactSurvivor.view.find('p', destinationLabel), undefined);
    assert.equal(exactSurvivor.view.elements().filter(node => node.type === 'a').length, 1);
    assert.ok(exactSurvivor.view.text().includes(validExact.title));
    assert.ok(!exactSurvivor.view.text().includes(mismatched.title));
    assert.ok(exactSurvivor.view.text().includes(locale === 'en'
      ? 'Covers 1 of your 2 saved places' : '涵蓋你已儲存的 2 個地點中的 1 個'));
  });

  test(locale + ' discards an in-flight response from an older saved Place set', async () => {
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const signals = [];
    const view = await workspaceHarness('TripIntentGuides', {fetch: async (_url, init) => {
      signals.push(init.signal);
      return signals.length === 1 ? first.promise : second.promise;
    }}, {tripId, deviceOnly: true, destinationId, cityId: 'Q1490', locale, tripIntentMode: 'pilot', actorId,
      savedPlaceIds: [placeA]});
    view.props.savedPlaceIds = [placeB];
    view.render();
    assert.equal(signals.length, 2);
    assert.equal(signals[0].aborted, true);
    assert.equal(view.find('p', destinationLabel), undefined);
    first.resolve(Response.json({ok: true, data: {status: 'ready', items: [
      {...guides[1], title: 'Old saved-set guide', match: {kind: 'saved_places', matchedPlaceIds: [placeA]}},
    ]}}));
    await tick();
    view.render();
    assert.ok(!view.text().includes('Old saved-set guide'));
    assert.equal(view.find('p', destinationLabel), undefined);
    second.resolve(Response.json({ok: true, data: {status: 'ready', items: [
      {...guides[2], title: 'New saved-set guide', match: {kind: 'saved_places', matchedPlaceIds: [placeB]}},
    ]}}));
    await tick();
    view.render();
    assert.ok(view.text().includes('New saved-set guide'));
    assert.ok(!view.text().includes('Old saved-set guide'));
  });

  test(locale + ' hides a rendered response when the saved Place set changes', async () => {
    const next = Promise.withResolvers();
    let reads = 0;
    const view = await workspaceHarness('TripIntentGuides', {fetch: async () => {
      reads++;
      if (reads === 1) return Response.json({ok: true, data: {status: 'ready', items: [
        {...guides[1], match: {kind: 'saved_places', matchedPlaceIds: [placeA]}},
      ]}});
      return next.promise;
    }}, {tripId, deviceOnly: true, destinationId, cityId: 'Q1490', locale, tripIntentMode: 'pilot', actorId,
      savedPlaceIds: [placeA]});
    assert.ok(view.text().includes(guides[1].title));
    view.props.savedPlaceIds = [placeB];
    view.render();
    assert.equal(reads, 2);
    assert.ok(!view.text().includes(guides[1].title));
    assert.equal(view.find('p', destinationLabel), undefined);
    next.resolve(Response.json({ok: true, data: {status: 'empty', items: []}}));
    await tick();
    view.render();
  });

  test(locale + ' account GET labels legacy cards as destination and rejects invalid metadata', async () => {
    const {view, requests} = await mount([{status: 'ready', items: [guides[0],
      {...guides[1], match: {kind: 'saved_places', matchedPlaceIds: ['bad']}},
      {...guides[2], match: {kind: 'destination', matchedPlaceIds: [placeA]}}]}], false, destinationId, {savedPlaceIds: [placeA]});
    assert.equal(requests[0].init.body, undefined);
    assert.ok(view.find('p', partial));
    assert.ok(view.find('p', locale === 'en' ? 'Destination match · Check its stops' : '目的地相符 · 請核對站點'));
    assert.equal(view.elements().filter(node => node.type === 'a').length, 1);
  });

  test(locale + ' presents at most three canonical guide links with original attribution', async () => {
    const {view, calls} = await mount([{status: 'ready', items: guides}]);
    assert.ok(view.find('h2', account));
    assert.equal(view.find('h2', device), undefined);
    assert.deepEqual(calls, ['/api/trips/' + tripId + '/matched-guides']);
    const links = view.elements().filter(node => node.type === 'a' && node.props['aria-label'] === open);
    assert.deepEqual(links.map(link => link.props.href), guides.slice(0, 3).map(guide => '/' + locale + '/g/' + guide.id));
    for (const guide of guides.slice(0, 3)) assert.match(view.text(), new RegExp('@' + guide.creatorHandle));
    assert.doesNotMatch(view.text(), /creator-3/);
    assert.match(view.text(),locale==='en'?/Language not recorded/:/未記錄語言/);
  });

  test(locale + ' preserves attribution when a match is missing a creator handle', async () => {
    const {view} = await mount([{status: 'ready', items: [{...guides[0], creatorHandle: null}, guides[1]]}]);
    assert.ok(view.find('p', partial));
    assert.equal(view.elements().filter(node => node.type === 'a').length, 1);
    assert.match(view.text(), /@creator-1/);
  });

  test(locale + ' device shelf looks up only its saved destination', async () => {
    const {view, calls} = await mount([{status: 'empty', items: []}], true);
    assert.ok(view.find('h2', device));
    assert.equal(view.find('h2', account), undefined);
    assert.ok(view.find('p', empty));
    assert.deepEqual(calls, ['/api/public-guides/matched?destinationId=' + destinationId + '&cityId=Q1490']);
    const unresolved = await mount([], true, null);
    assert.deepEqual(unresolved.calls, []);
    assert.equal(unresolved.view.find('h2', device), undefined);
  });

  test(locale + ' renders partial results and recovers from an unavailable read with one retry action', async () => {
    const {view, calls} = await mount([Error('offline'), {status: 'partial', items: guides.slice(0, 1)}]);
    assert.ok(view.find('p', unavailable));
    const buttons = view.elements().filter(node => node.type === 'button');
    assert.equal(buttons.length, 1);
    view.find('button', retry).props.onClick();
    view.render();
    await tick();
    view.render();
    assert.equal(calls.length, 2);
    assert.ok(view.find('p', partial));
    assert.ok(view.find('a', open));
  });

  test(locale + ' device shelf carries the browser session and only bounded city context', async () => {
    const {view, calls, requests} = await mount([{status: 'empty', items: []}], true, destinationId, {
      actorId: '11111111-1111-4111-8111-111111111111',
    });
    assert.deepEqual(calls, ['/api/public-guides/matched?destinationId=' + destinationId + '&cityId=Q1490']);
    assert.equal(requests[0].init.credentials, 'same-origin');
    assert.equal(requests[0].init.mode, 'same-origin');
    assert.equal(requests[0].init.cache, 'no-store');
    assert.equal(requests[0].init.headers['X-Kinnso-Intent-Actor'], '11111111-1111-4111-8111-111111111111');
    assert.ok(view.find('p', empty));
  });

  test(locale + ' explicit public device GET and POST omit credentials and the actor header', async () => {
    const get = await mount([{status: 'empty', items: []}], true, destinationId, {tripIntentMode: 'public', actorId});
    assert.equal(get.calls[0], '/api/public-guides/matched?destinationId=' + destinationId + '&cityId=Q1490');
    assert.equal(get.requests[0].init.method, undefined);
    assert.equal(get.requests[0].init.credentials, 'omit');
    assert.equal(get.requests[0].init.mode, 'same-origin');
    assert.equal(get.requests[0].init.headers['X-Kinnso-Intent-Actor'], undefined);
    assert.equal(get.requests[0].init.headers['Content-Type'], undefined);

    const post = await mount([{status: 'empty', items: []}], true, destinationId,
      {tripIntentMode: 'public', actorId, savedPlaceIds: [placeA]});
    assert.equal(post.calls[0], '/api/public-guides/matched');
    assert.equal(post.requests[0].init.method, 'POST');
    assert.equal(post.requests[0].init.credentials, 'omit');
    assert.equal(post.requests[0].init.mode, 'same-origin');
    assert.equal(post.requests[0].init.headers['X-Kinnso-Intent-Actor'], undefined);
    assert.equal(post.requests[0].init.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(post.requests[0].init.body), {destinationId, cityId: 'Q1490', placeIds: [placeA]});
  });

  test(locale + ' explicit pilot device GET and POST keep same-origin credentials and the actor header', async () => {
    const get = await mount([{status: 'empty', items: []}], true, destinationId, {tripIntentMode: 'pilot', actorId});
    assert.equal(get.requests[0].init.credentials, 'same-origin');
    assert.equal(get.requests[0].init.mode, 'same-origin');
    assert.equal(get.requests[0].init.headers['X-Kinnso-Intent-Actor'], actorId);

    const post = await mount([{status: 'empty', items: []}], true, destinationId,
      {tripIntentMode: 'pilot', actorId, savedPlaceIds: [placeA]});
    assert.equal(post.calls[0], '/api/public-guides/matched');
    assert.equal(post.requests[0].init.method, 'POST');
    assert.equal(post.requests[0].init.credentials, 'same-origin');
    assert.equal(post.requests[0].init.headers['X-Kinnso-Intent-Actor'], actorId);
  });

  test(locale + ' closed device mode omits identity and legacy callers keep the prior transport', async () => {
    const closed = await mount([new Response(null, {status: 403})], true, destinationId, {tripIntentMode: 'closed', actorId});
    assert.equal(closed.requests[0].init.credentials, 'omit');
    assert.equal(closed.requests[0].init.headers['X-Kinnso-Intent-Actor'], undefined);
    assert.deepEqual(closed.view.elements(), []);

    const legacy = await mount([{status: 'empty', items: []}], true, destinationId, {actorId});
    assert.equal(legacy.requests[0].init.credentials, 'same-origin');
    assert.equal(legacy.requests[0].init.headers['X-Kinnso-Intent-Actor'], actorId);
  });

  test(locale + ' account shelf requires a signed-in actor and binds requests to that actor', async () => {
    const memberId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const denied = await mount([{status: 'empty', items: []}], false, destinationId, { actorId: null });
    assert.equal(denied.calls.length, 0);
    assert.equal(denied.view.find('h2', account), undefined);

    const allowed = await mount([{status: 'empty', items: []}], false, destinationId, { actorId: memberId });
    assert.deepEqual(allowed.calls, ['/api/trips/' + tripId + '/matched-guides']);
    assert.equal(allowed.requests[0].init.credentials, 'same-origin');
    assert.equal(allowed.requests[0].init.mode, 'same-origin');
    assert.equal(allowed.requests[0].init.headers['X-Kinnso-Intent-Actor'], memberId);

    const publicAccount = await mount([{status: 'empty', items: []}], false, destinationId,
      {actorId: memberId, tripIntentMode: 'public'});
    assert.deepEqual(publicAccount.calls, ['/api/trips/' + tripId + '/matched-guides']);
    assert.equal(publicAccount.requests[0].init.credentials, 'same-origin');
    assert.equal(publicAccount.requests[0].init.mode, 'same-origin');
    assert.equal(publicAccount.requests[0].init.headers['X-Kinnso-Intent-Actor'], memberId);
  });

  test(locale + ' account shelf invalidates cards when the shell mode changes and keeps account transport', async () => {
    const memberId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const exact = {...guides[0], match: {kind: 'saved_places', matchedPlaceIds: [placeA]}};
    const {view, calls, requests} = await mount([
      {status: 'ready', items: [exact]},
      {status: 'empty', items: []},
      new Response(null, {status: 403}),
    ], false, destinationId, {actorId: memberId, tripIntentMode: 'public', savedPlaceIds: [placeA]});
    assert.ok(view.find('a', open));
    assert.equal(calls.length, 1);
    view.render();
    assert.equal(calls.length, 1);
    view.props.tripIntentMode = 'pilot';
    view.render();
    assert.equal(calls.length, 2);
    assert.equal(view.find('a', open), undefined);
    await tick();
    view.render();
    assert.ok(view.find('p', empty));
    view.props.tripIntentMode = 'closed';
    view.render();
    assert.equal(calls.length, 3);
    assert.equal(view.find('a', open), undefined);
    await tick();
    view.render();
    assert.deepEqual(view.elements(), []);
    for (const request of requests) {
      assert.equal(request.url, '/api/trips/' + tripId + '/matched-guides');
      assert.equal(request.init.method, undefined);
      assert.equal(request.init.credentials, 'same-origin');
      assert.equal(request.init.mode, 'same-origin');
      assert.equal(request.init.cache, 'no-store');
      assert.equal(request.init.headers['X-Kinnso-Intent-Actor'], memberId);
    }
  });

  test(locale + ' access denial hides the entire shelf for device and account trips', async () => {
    for (const [deviceOnly, status, tripIntentMode] of [
      [true, 401, undefined], [true, 403, undefined], [true, 403, 'public'], [true, 401, 'pilot'], [true, 403, 'closed'],
      [false, 403, undefined], [false, 404, undefined],
    ]) {
      const {view} = await mount([new Response(null, {status})], deviceOnly, destinationId,
        {actorId, ...(tripIntentMode ? {tripIntentMode} : {})});
      assert.deepEqual(view.elements(), []);
    }
  });

  test(locale + ' refresh clears previously loaded cards and hides the shelf if the same actor loses access', async () => {
    const revoked = Promise.withResolvers();
    const {view, calls, requests} = await mount([{status: 'ready', items: guides}, revoked.promise]);
    assert.ok(view.find('a', open));
    view.props.refreshKey = 1;
    view.render();
    assert.equal(view.find('a', open), undefined);
    assert.equal(view.find('button', retry), undefined);
    assert.equal(calls.length, 2);
    assert.equal(calls[0], calls[1]);
    assert.equal(requests[0].init.headers['X-Kinnso-Intent-Actor'], actorId);
    assert.equal(requests[1].init.headers['X-Kinnso-Intent-Actor'], actorId);
    revoked.resolve(new Response(null, {status: 403}));
    await tick();
    view.render();
    assert.deepEqual(view.elements(), []);
  });
}

test('public device shelves omit the actor header after an account change while pilot shelves send the new actor', async () => {
  const nextActor = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  for (const [tripIntentMode, expected] of [['public', undefined], ['pilot', nextActor]]) {
    const requests = [];
    const view = await workspaceHarness('TripIntentGuides', {fetch: async (_url, init) => {
      requests.push(init);
      return Response.json({ok: true, data: {status: 'empty', items: []}});
    }}, {tripId, deviceOnly: true, destinationId, cityId: 'Q1490', locale: 'en', tripIntentMode, actorId, savedPlaceIds: []});
    view.props.actorId = nextActor;
    view.render();
    assert.equal(requests.length, 2);
    assert.equal(requests[1].credentials, tripIntentMode === 'public' ? 'omit' : 'same-origin');
    assert.equal(requests[1].headers['X-Kinnso-Intent-Actor'], expected);
  }
});

test('the shelf is scoped to the actor and city even when the trip and destination UUIDs stay the same', async () => {
  const calls = [];
  const view = await workspaceHarness('TripIntentGuides', {fetch: async (url, init) => {
    calls.push({url, actor: init.headers?.['X-Kinnso-Intent-Actor']});
    return Response.json({ok: true, data: {status: 'ready', items: guides}});
  }}, {
    tripId, actorId, destinationId, cityId: 'Q1490', deviceOnly: false,
  });
  assert.ok(view.find('a', 'Open matching guide'));
  assert.deepEqual(calls, [{url: '/api/trips/' + tripId + '/matched-guides', actor: actorId}]);
  view.props.actorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  view.render();
  assert.equal(view.find('a', 'Open matching guide'), undefined);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].actor, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  await tick();
  view.render();
  assert.ok(view.find('a', 'Open matching guide'));
  view.props.cityId = 'Q1867';
  view.render();
  assert.equal(view.find('a', 'Open matching guide'), undefined);
  assert.equal(calls.length, 3);
  await tick();
  view.render();
  assert.ok(view.find('a', 'Open matching guide'));
});

test('normal page show keeps the existing shelf and a restored history entry revalidates it', async () => {
  let reads = 0;
  const view = await workspaceHarness('TripIntentGuides', {fetch: async () => ++reads === 1
    ? Response.json({ok: true, data: {status: 'ready', items: guides}})
    : new Response(null, {status: 403}),
  }, {tripId, actorId, destinationId, deviceOnly: false});
  view.showPage(false);
  assert.equal(reads, 1);
  assert.ok(view.find('a', 'Open matching guide'));
  view.showPage(true);
  assert.equal(reads, 2);
  assert.equal(view.find('a', 'Open matching guide'), undefined);
  await tick();
  view.render();
  assert.deepEqual(view.elements(), []);
});

test('a superseded shelf response cannot restore cards after a newer refresh is denied', async () => {
  const old = Promise.withResolvers();
  const signals = [];
  const view = await workspaceHarness('TripIntentGuides', {fetch: async (_url, init) => {
    signals.push(init.signal);
    return signals.length === 1 ? old.promise : new Response(null, {status: 403});
  }}, {tripId, actorId, destinationId, deviceOnly: false});
  view.props.refreshKey = 1;
  view.render();
  assert.equal(signals[0].aborted, true);
  await tick();
  view.render();
  assert.deepEqual(view.elements(), []);
  old.resolve(Response.json({ok: true, data: {status: 'ready', items: guides}}));
  await tick();
  view.render();
  assert.deepEqual(view.elements(), []);
});
