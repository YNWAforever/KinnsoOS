import assert from 'node:assert/strict';
import test from 'node:test';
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
  });

  test(locale + ' access denial hides the entire shelf for device and account trips', async () => {
    for (const [deviceOnly, status] of [[true, 401], [true, 403], [false, 403], [false, 404]]) {
      const {view} = await mount([new Response(null, {status})], deviceOnly, destinationId, {actorId});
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
