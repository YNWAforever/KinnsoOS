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
    assert.ok(!h.elements().some(e => ['a', 'button', 'form', 'input', 'select', 'textarea'].includes(e.type)));
    assert.deepEqual(payload, before);
  }
});
