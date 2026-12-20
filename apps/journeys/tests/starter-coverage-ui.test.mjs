import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspaceHarness } from './helpers/workspace-harness.mjs';

const a = crypto.randomUUID(), b = crypto.randomUUID();
const routes = [{ key: 'walk', route: 'River walk', locale: 'en', city: 'Tokyo',
  stops: [a, b].map(placeId => ({ placeId, title: 'Stop' })) }];

for (const [locale, heading, empty, unmatched, partial, full, note] of [
  ['en', 'Reviewed starter coverage', 'Add Places', 'Places library', '1 of 2', '2 of 2', 'publication readiness'],
  ['zh-HK', '已核對起步路線涵蓋', '加入地點', '地點庫', '涵蓋 1 / 2', '涵蓋 2 / 2', '發布準備'],
]) test(locale + ' coverage follows the current draft and stays read-only', async () => {
  const h = await workspaceHarness('StarterCoverage', { fetch: assert.fail }, { locale });
  assert.equal(h.render(), null);
  h.props.routes = routes;
  const routesBefore = structuredClone(routes);
  for (const [ids, expected] of [[[null, 'invalid'], empty], [[crypto.randomUUID()], unmatched],
    [[a, a], partial], [[b, a], full], [[], empty]]) {
    const payload = { title: '', city: '', summary: '', content: { days: [{ stops: ids.map(placeId => ({ placeId })) }] } };
    const before = structuredClone(payload);
    h.props.payload = payload;
    const panel = h.render();
    assert.equal(panel.type, 'section');
    assert.ok(panel.props['aria-labelledby'] || panel.props['aria-label']);
    for (const copy of [heading, note, expected]) assert.ok(h.text().includes(copy), h.text());
    assert.equal(h.text().includes('River walk'), ids.includes(a));
    if (ids.includes(a)) {
      const row = h.elements().find(e => e.type === 'li');
      const count = expected === partial ? 1 : 2;
      assert.equal(h.text(row).trim(), 'River walk ' + (locale === 'en' ? `${count} of 2 stops` : `涵蓋 ${count} / 2 個站點`));
    }
    assert.ok(!h.elements().some(e => ['a', 'button', 'form', 'input', 'select', 'textarea'].includes(e.type)));
    assert.deepEqual(payload, before);
    assert.deepEqual(routes, routesBefore);
  }
});

const guide = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', title: 'Temple walk', creatorHandle: 'named-creator' };
const supply = [
  { status: 'uncovered', matchedStopCount: 0, totalStopCount: 2 },
  { status: 'partial', matchedStopCount: 1, totalStopCount: 2, guide },
  { status: 'covered', matchedStopCount: 2, totalStopCount: 2, guide },
  { status: 'unavailable' },
];
const supplyRoutes = supply.map(publishedCoverage => ({ ...routes[0], key: publishedCoverage.status,
  route: publishedCoverage.status + ' route', publishedCoverage }));
const hiddenRoutes = supplyRoutes.map(route => ({ ...route, key: 'hidden-' + route.key, route: 'Hidden ' + route.route,
  stops: [crypto.randomUUID(), crypto.randomUUID()].map(placeId => ({ placeId, title: 'Stop' })) }));

for (const [locale, draftCounts, viewGuide, statuses] of [
  ['en', ['1 of 2 stops', '2 of 2 stops'], 'View published guide', [
    'No eligible published guide yet', 'Best eligible guide covers 1 of 2 reviewed stops',
    'Eligible published guide covers all 2 reviewed stops', 'Published guide coverage could not be checked',
  ]],
  ['zh-HK', ['涵蓋 1 / 2 個站點', '涵蓋 2 / 2 個站點'], '查看已發布攻略', [
    '暫未有符合資格的已發布攻略', '最符合的已發布攻略涵蓋 2 個已核對站點中的 1 個',
    '已發布攻略涵蓋全部 2 個已核對站點', '暫時未能核對已發布攻略涵蓋情況',
  ]],
]) {
  test(locale + ' published supply stays separate from changing draft coverage', async () => {
    const h = await workspaceHarness('StarterCoverage', { fetch: assert.fail }, { locale });
    h.props.routes = [...supplyRoutes, ...hiddenRoutes];
    const routesBefore = structuredClone(h.props.routes);
    for (const [i, ids] of [[0, [a]], [1, [a, b]], [0, [b]], [null, []]]) {
      const payload = { content: { days: [{ stops: ids.map(placeId => ({ placeId })) }] } };
      const payloadBefore = structuredClone(payload);
      h.props.payload = payload;
      h.render();
      const rows = h.elements().filter(e => e.type === 'li');
      assert.equal(rows.length, ids.length ? 4 : 0);
      for (const [index, row] of rows.entries()) {
        const text = h.text(row);
        assert.ok(text.startsWith(`${supplyRoutes[index].route} ${draftCounts[i]} `), text);
        assert.ok(h.elements(row).some(e => h.text(e) === statuses[index]), text);
        assert.ok(text.indexOf(draftCounts[i]) < text.indexOf(statuses[index]), text);
        const links = h.elements(row).filter(e => e.type === 'a');
        const hasGuide = index === 1 || index === 2;
        assert.equal(links.length, hasGuide ? 1 : 0);
        if (hasGuide) {
          for (const label of [guide.title, '@' + guide.creatorHandle]) {
            assert.equal(h.elements(row).find(e => h.text(e) === label)?.props.lang, '', label);
          }
          assert.equal(links[0].props.href, `/${locale}/g/${guide.id}`);
          assert.ok(links[0].props['aria-label'].includes(guide.title));
          assert.equal(h.text(links[0]), viewGuide);
          assert.equal(links[0].props.prefetch, false);
        }
      }
      assert.ok(!h.elements().some(e => ['button', 'form', 'input', 'select', 'textarea'].includes(e.type)));
      assert.deepEqual(payload, payloadBefore);
      assert.deepEqual(h.props.routes, routesBefore);
    }
  });

  test(locale + ' defined malformed supply fails closed while undefined keeps draft-only copy', async () => {
    const h = await workspaceHarness('StarterCoverage', { fetch: assert.fail }, { locale });
    h.props.payload = { content: { days: [{ stops: [{ placeId: a }] }] } };
    const malformed = [
      { ...supply[2], matchedStopCount: 3, totalStopCount: 3 },
      { ...supply[1], totalStopCount: 3 }, { ...supply[0], totalStopCount: 3 },
      null, false, 0, '', [], {}, { status: 'unknown' }, { status: 'uncovered' },
      { ...supply[0], matchedStopCount: 1 }, { ...supply[0], totalStopCount: 0 },
      { ...supply[1], matchedStopCount: 2 }, { ...supply[1], matchedStopCount: 0 },
      { ...supply[1], matchedStopCount: 0.5 }, { ...supply[1], totalStopCount: '2' },
      { ...supply[2], matchedStopCount: 1 }, { ...supply[2], guide: null },
      { ...supply[2], guide: { ...guide, id: 'invalid' } },
      { ...supply[2], guide: { ...guide, title: ' ' } },
      { ...supply[2], guide: { ...guide, creatorHandle: 'bad handle' } },
    ];
    for (const publishedCoverage of [undefined, ...malformed]) {
      h.props.routes = [{ ...routes[0], publishedCoverage }];
      h.render();
      const row = h.elements().find(e => e.type === 'li');
      const expected = `River walk ${draftCounts[0]}` + (publishedCoverage === undefined ? '' : ` ${statuses[3]}`);
      assert.equal(h.text(row).trim(), expected);
      assert.equal(h.elements(row).filter(e => e.type === 'a').length, 0);
    }

    const stops = [...routes[0].stops, { ...routes[0].stops[0], placeId: a.toUpperCase() }];
    for (const [index, publishedCoverage] of supply.entries()) {
      h.props.routes = [{ ...routes[0], stops, publishedCoverage }];
      h.render();
      const row = h.elements().find(e => e.type === 'li');
      assert.ok(h.text(row).includes(draftCounts[0]));
      assert.ok(h.elements(row).some(e => h.text(e) === statuses[index]));
      assert.equal(h.elements(row).filter(e => e.type === 'a').length, index === 1 || index === 2 ? 1 : 0);
    }
  });
}
