import assert from 'node:assert/strict';
import test from 'node:test';
import {tick, workspaceHarness} from './helpers/workspace-harness.mjs';

const tripId = '11111111-1111-4111-8111-111111111111';
const destinationId = '22222222-2222-4222-8222-222222222222';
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
  async function mount(responses, deviceOnly = false, destination = destinationId) {
    const calls = [];
    const view = await workspaceHarness('TripIntentGuides', {fetch: async url => {
      calls.push(url);
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return Response.json({ok: true, data: response});
    }}, {tripId, deviceOnly, destinationId: destination, cityId:'Q1490', locale});
    return {view, calls};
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
}
