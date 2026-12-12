import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test, { beforeEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parseAgentDraft } from '../lib/agent-connect/draft.ts';
import { heldArticle, referencesFor, reviewExpiresAt } from '../lib/agent-connect/references.ts';
import { publicLanguages } from '../lib/seo/public-language.ts';

const site = 'https://kinnso-os.vercel.app';
const enabled = { KINNSO_PUBLIC_DISCOVERY_ENABLED: 'true' };
const pilot = referencesFor('en').articles;
const date = '2026-12-10';
const rows = [
  ...[...pilot, heldArticle].map(({ slug }) => ['dining', slug, 'Archive alias', date, '']),
  ['destinations', 'seine', 'Seine', date, 'Q90'],
  ['destinations', 'seine', 'Seine duplicate', date, 'Q90'],
  ['shopping', 'seine', 'Seine shops', '2026-12-09', ''],
  ['dining', 'unsafe?draft', 'Seine secret', date, ''],
  ['dining', 'x'.repeat(181), 'Seine long', date, ''],
  ...Array.from({ length: 12 }, (_, i) => ['shopping', 'shop-' + i, 'Market ' + i, '2026-12-01', '']),
];
const archive = { version: 1, checkedOn: '2026-12-12', languages: Object.fromEntries(publicLanguages.map(l => [l, rows])) };
const world = { cities: { Q90: { names: { en: 'Paris', 'zh-HK': '巴黎' }, countryCode: 'FR' } }, places: [] };

// Exercise both real handlers and the archive's own validation without reading release inventories.
const { outputFiles } = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    contents: `export { GET } from './app/api/agent-catalog/route';
      export { POST } from './app/mcp/route';
      export { searchCatalog } from './lib/agent-connect/catalog';`,
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  plugins: [{ name: 'archive-fixtures', setup(builder) {
    builder.onLoad({ filter: /(?:archive|world)-data\.json$/ }, ({ path }) => ({
      contents: JSON.stringify(path.endsWith('archive-data.json') ? archive : world), loader: 'json',
    }));
  } }],
});
function fixture(env = enabled) {
  const module = { exports: {} };
  new Function('module', 'require', 'process', 'fetch', outputFiles[0].text)(
    module, createRequire(import.meta.url), { env }, async () => assert.fail('unexpected fetch'),
  );
  return module.exports;
}
const query = (q = '', locale = 'en', limit = 10) => ({ q, locale, limit });
beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-13T00:00:00Z') }));

test('JSON and MCP return identical localized, draft-compatible original links and only factual metadata', async () => {
  const { GET, POST } = fixture();
  const args = query('Seine', 'zh-HK');
  const json = await GET(new Request(site + '/api/agent-catalog?kind=articles&' + new URLSearchParams(args)));
  const mcp = await POST(new Request(site + '/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: 1,
      params: { name: 'kinnso_search_articles', arguments: args } }),
  }));
  assert.equal(json.status, 200);
  const result = await json.json();
  assert.deepEqual((await mcp.json()).result.structuredContent, result);
  const base = 'https://www.kinnso.ai/zh-hk/articles/';
  assert.deepEqual(result.items, [
    { id: 'article:destinations/seine', title: 'Seine', city: '巴黎', language: 'zh-hk', attribution: 'Kinnso',
      summary: '2026-12-10 · destinations · 巴黎', url: base + 'destinations/seine', sourceUrl: base + 'destinations/seine' },
    { id: 'article:shopping/seine', title: 'Seine shops', city: '', language: 'zh-hk', attribution: 'Kinnso',
      summary: '2026-12-09 · shopping', url: base + 'shopping/seine', sourceUrl: base + 'shopping/seine' },
  ]);
  for (const { sourceUrl } of result.items) {
    parseAgentDraft({ version: 1, kind: 'trip', title: 'Walk', city: 'Paris', summary: 'Review',
      stops: [{ name: 'River', note: 'Walk', sourceUrl }] });
  }
});

test('only eligible archive matches fill remaining slots after the four pilot articles', async () => {
  const { searchCatalog } = fixture();
  for (const locale of publicLanguages) {
    const { items } = await searchCatalog('articles', query('', locale, 5), enabled);
    assert.deepEqual(items.map(i => i.id), [...pilot.map(a => 'article:' + a.id), 'article:destinations/seine']);
    assert.equal(items[4].language, locale.toLowerCase());
    assert.equal(items[4].city, locale === 'zh-HK' ? '巴黎' : 'Paris');
    assert.deepEqual((await searchCatalog('articles', query('Archive alias', locale), enabled)).items, []);
  }
  const market = await searchCatalog('articles', query('Market', 'ja', 2), enabled);
  // The existing Raohe Night Market alias takes the first slot even in Japanese.
  assert.deepEqual(market.items.map(i => i.id), ['article:2585', 'article:shopping/shop-0']);
  assert.equal(market.items[1].city, '');
});

test('archive holds follow the supplied environment per request and pilot holds never fall back', async () => {
  const { searchCatalog } = fixture();
  const held = { ...enabled, KINNSO_ARCHIVE_WITHDRAWALS: '["destinations/seine:zh-hk"]' };
  const ids = async (locale, env) => (await searchCatalog('articles', query('Seine', locale), env)).items.map(i => i.id);
  assert.deepEqual(await ids('zh-HK', held), ['article:shopping/seine']);
  assert.equal((await ids('en', held)).length, 2);
  assert.equal((await ids('zh-HK', enabled)).length, 2);
  assert.deepEqual(await ids('en', { ...enabled, KINNSO_ARCHIVE_WITHDRAWALS: 'invalid' }), []);
  const withdrawn = { ...enabled, KINNSO_AGENT_WITHDRAWALS: '["1429:en"]' };
  assert.deepEqual((await searchCatalog('articles', query('West Kowloon'), withdrawn)).items, []);
  assert.deepEqual((await searchCatalog('articles', query('Archive alias'), withdrawn)).items, []);
});

test('disabled, invalid, and mirror modes do not expose the archive', async () => {
  const { searchCatalog } = fixture();
  for (const flag of [undefined, 'false', '1']) {
    const result = await searchCatalog('articles', query(), { KINNSO_PUBLIC_DISCOVERY_ENABLED: flag });
    assert.deepEqual(result.items.map(i => i.id), pilot.map(a => 'article:' + a.id));
  }
  for (const extra of [{ KINNSO_AGENT_REFERENCE_MODE: 'mirror' }, { KINNSO_AGENT_REFERENCE_MODE: 'other' },
    { KINNSO_AGENT_WITHDRAWALS: 'invalid' }]) {
    assert.deepEqual(await searchCatalog('articles', query(), { ...enabled, ...extra }),
      { kind: 'articles', locale: 'en', items: [], status: 'unavailable' });
  }
  assert.deepEqual((await searchCatalog('places', query('Seine'), enabled)).items, []);
});

test('pilot expiry withdraws pilot articles and dependent places while independent readings stay available', async t => {
  t.mock.timers.setTime(Date.parse(reviewExpiresAt));
  const { searchCatalog } = fixture();
  assert.equal((await searchCatalog('articles', query(), {})).status, 'unavailable');
  assert.equal((await searchCatalog('places', query(), enabled)).status, 'unavailable');
  const result = await searchCatalog('articles', query(), enabled);
  assert.equal(result.status, 'ready');
  assert.equal(result.items[0].id, 'article:destinations/seine');
  assert.deepEqual((await searchCatalog('articles', query('Archive alias'), enabled)).items, []);
});
