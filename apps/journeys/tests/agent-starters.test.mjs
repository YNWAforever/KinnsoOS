import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test, { beforeEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import recipes from '../lib/editorial/starters.json' with { type: 'json' };
import archiveData from '../lib/editorial/archive-data.json' with { type: 'json' };
import worldData from '../lib/places/world-data.json' with { type: 'json' };
import { publicLanguages } from '../lib/seo/public-language.ts';
import { reviewExpiresAt } from '../lib/agent-connect/references.ts';

const site = 'https://kinnso-os.vercel.app';
const origin = 'https://fixture.supabase.co';
const settings = {
  KINNSO_SUPABASE_URL: origin, KINNSO_LEGACY_AUTH_ORIGIN: origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN: origin, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  KINNSO_SUPABASE_SECRET_KEY: 'sb_secret_fixture',
};
const nara = recipes.find(r => r.key === 'nara-kofukuji-yakushiji-rail');
const kl = recipes.find(r => r.locale === 'ja' && r !== nara);
const world = { cities: worldData.cities, places: worldData.places.filter(p => recipes.some(r => r.placeIds.includes(p.id))) };
const archive = {
  version: 1, checkedOn: archiveData.checkedOn,
  languages: Object.fromEntries(publicLanguages.map(locale => [locale, archiveData.languages[locale]
    .filter(row => recipes.some(r => r.locale === locale && r.id === row[0] + '/' + row[1]))])),
};
// A small complete Japanese feed also needs a row in each non-starter category.
for (const category of ['shopping', 'dining']) {
  archive.languages.ja.push(archiveData.languages.ja.find(row => row[0] === category));
}

async function bundle(source = archive, places = world) {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL('../', import.meta.url)),
      contents: `export { GET } from './app/api/agent-catalog/route';
        export { POST } from './app/mcp/route';
        export { observeDiscovery } from './lib/discovery-metrics/observe.server';`,
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'starter-fixtures', setup(builder) {
      builder.onLoad({ filter: /(?:archive|world)-data\.json$/ }, ({ path }) => ({
        contents: JSON.stringify(path.endsWith('archive-data.json') ? source : places), loader: 'json',
      }));
    } }],
  });
  return outputFiles[0].text;
}
const bundled = await bundle();

function fixture({ env = {}, inactive = [], offline = false, feed, releases, code = bundled } = {}) {
  const unexpected = [], calls = [], scheduled = [], written = [];
  const transport = async (input, options) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.origin === origin && url.pathname === '/rest/v1/places') {
      assert.equal(options.method ?? 'GET', 'GET');
      assert.equal(url.searchParams.get('status'), 'eq.active');
      if (offline) return Response.json([], { status: 503 });
      return Response.json(world.places.filter(p => url.searchParams.get('id').includes(p.id))
        .map(p => ({ id: p.id, status: inactive.includes(p.id) ? 'inactive' : 'active',
          provider_place_id: 'wikidata:' + p.qid })).reverse());
    }
    if (url.origin === 'https://raw.githubusercontent.com' && url.pathname.endsWith('/archive/ja.json') && feed) {
      return feed();
    }
    if (url.origin === origin && url.pathname === '/rest/v1/rpc/newsroom_public' && releases) {
      assert.equal(options.method, 'POST');
      return Response.json(releases);
    }
    if (url.origin === origin && url.pathname === '/rest/v1/rpc/record_discovery_metrics') {
      assert.equal(options.method, 'POST');
      written.push(JSON.parse(options.body));
      return Response.json(1);
    }
    unexpected.push(url.href);
    throw Error('unexpected network request');
  };
  const require = createRequire(import.meta.url);
  const module = { exports: {}, require(path) {
    assert.equal(path, './observe.server');
    return module.exports;
  } };
  new Function('module', 'require', 'process', 'fetch', code)(module, name => {
    if (name === 'server-only') return {};
    if (name === 'next/cache') return { unstable_cache: fn => fn };
    if (name === 'next/server') return { after: fn => scheduled.push(fn) };
    return require(name);
  }, { env: { ...settings, ...env } }, transport);
  return { ...module.exports, calls, written, async flush() {
    for (const fn of scheduled.splice(0)) await fn();
    assert.deepEqual(unexpected, []);
  } };
}

const api = (args = {}, headers) => new Request(site + '/api/agent-catalog?kind=starters&' + new URLSearchParams(args), { headers });
const rpc = (args = {}, headers) => new Request(site + '/mcp', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: 1,
    params: { name: 'kinnso_search_starters', arguments: args } }),
});
async function both(routes, args, status = 200, headers) {
  const response = await routes.GET(api(args, headers));
  const json = await response.json();
  const result = await (await routes.POST(rpc(args, headers))).json();
  assert.equal(response.status, status, JSON.stringify(json));
  assert.deepEqual(result.result.structuredContent, json);
  assert.deepEqual(JSON.parse(result.result.content[0].text), json);
  assert.equal(result.result.isError, status === 503 ? true : undefined);
  await routes.flush();
  return json;
}
const identity = r => 'starter:' + r.key + ':' + r.locale;
const ids = result => result.items.map(i => i.id);
beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-18T00:00:00Z') }));

test('MCP and JSON return the same reviewed Japanese route', async () => {
  const routes = fixture();
  const args = { q: '奈良市', locale: 'ja' };
  const response = await routes.GET(api(args));
  const json = await response.json();
  const rpc = await (await routes.POST(new Request(site + '/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: 1,
      params: { name: 'kinnso_search_starters', arguments: args } }),
  }))).json();
  assert.equal(response.status, 200);
  assert.deepEqual(rpc.result.structuredContent, json)
  assert.deepEqual(JSON.parse(rpc.result.content[0].text), json)
  assert.deepEqual(json.items, [{
    id:'starter:nara-kofukuji-yakushiji-rail:ja', title:nara.route, city:'奈良市',
    url:'https://kinnso-os.vercel.app/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&lang=ja',
    planUrl: 'https://kinnso-os.vercel.app/en/workroom/plan?starter=nara-kofukuji-yakushiji-rail&lang=ja',
    studioUrl: 'https://kinnso-os.vercel.app/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&lang=ja',
    sourceUrl:'https://www.kinnso.ai/ja/articles/destinations/nara-things-to-do',
    language:'ja', summary:'興福寺 → 薬師寺', attribution:'Kinnso',
  }])
  const empty = await both(routes, { locale: 'ja', q: 'no reviewed route' });
  assert.equal(empty.status, 'ready')
  assert.deepEqual(empty.items, [])
  const offline = fixture({ offline: true });
  const offlineResponse = await offline.GET(api(args));
  const offlineRpc = await (await offline.POST(new Request(site + '/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: 1,
      params: { name: 'kinnso_search_starters', arguments: args } }),
  }))).json();
  assert.equal(offlineResponse.status, 503)
  assert.equal(offlineRpc.result.isError, true)
  assert.deepEqual(offlineRpc.result.structuredContent, await offlineResponse.json());
  assert.equal(offlineRpc.result.structuredContent.error.code, 'source_unavailable');
  await offline.flush();
});

test('all locales browse only their eligible recipes in reviewed order, with default and explicit limits', async () => {
  const routes = fixture();
  for (const locale of publicLanguages) {
    const expected = recipes.filter(r => r.locale === locale);
    const result = await both(routes, { locale, limit: 10 });
    assert.equal(result.status, 'ready');
    assert.deepEqual(ids(result), expected.map(identity));
    for (const [index, item] of result.items.entries()) {
      const r = expected[index];
      assert.equal(item.language, locale.toLowerCase());
      assert.equal(item.sourceUrl, 'https://www.kinnso.ai/' + locale.toLowerCase() + '/articles/' + r.id);
      const prefix = locale === 'zh-HK' ? 'zh-HK' : 'en';
      assert.equal(item.planUrl, site + '/' + prefix + '/workroom/plan?starter=' + r.key + '&lang=' + locale);
      assert.equal(item.studioUrl, site + '/' + prefix + '/studio/guides/new?starter=' + r.key + '&lang=' + locale);
      assert.equal(item.url, item.studioUrl);
      assert.equal(new URL(item.planUrl).protocol, 'https:');
      assert.equal(new URL(item.studioUrl).origin, site);
      assert.deepEqual([...new URL(item.planUrl).searchParams.keys()], ['starter', 'lang']);
    }
    assert.deepEqual(ids(await both(routes, { locale, limit: 1 })), expected.slice(0, 1).map(identity));
  }
  const defaults = await both(routes, {});
  assert.equal(defaults.locale, 'zh-HK');
  assert.deepEqual(ids(defaults), recipes.filter(r => r.locale === 'zh-HK').slice(0, 5).map(identity));
  for (const locale of ['zh-HK', 'zh-tw']) {
    assert.deepEqual(ids(await both(routes, { locale, q: '大創' })), ['starter:tokyo-daiso:' + locale]);
  }
});

test('each reviewed headline and localized stop, city, route and locale are searchable after normalization', async () => {
  const routes = fixture();
  for (const [q, recipe] of [
    [nara.original, nara], [nara.title, nara], [nara.route, nara],
    ['奈良市', nara], ['ＫＬＣＣ', kl], ['ペトロナスツインタワー', kl],
    [kl.original, kl], [kl.title, kl],
  ]) {
    assert.deepEqual(ids(await both(routes, { q, locale: 'ja' })), [identity(recipe)], q);
  }
  assert.deepEqual(ids(await both(routes, { q: 'ja', locale: 'ja' })), [nara, kl].map(identity));
  assert.deepEqual(ids(await both(routes, { q: 'ＫＬＣＣ', locale: 'en' })), []);
});

test('invalid queries have the existing JSON and MCP transport error semantics without reads', async () => {
  const routes = fixture();
  for (const args of [
    { limit: 0 }, { limit: 11 }, { extra: 'unused' }, { locale: 'fr' },
    { q: 'bad\u202e' }, { q: '\u{1f4cd}'.repeat(121) },
  ]) {
    assert.equal((await routes.GET(api(args))).status, 400);
    const result = await (await routes.POST(rpc(args))).json();
    assert.equal(result.error.code, -32602);
  }
  for (const suffix of ['&q=one&q=two', '&kind=starters', '&q=%ff', '&q=%', '&q=%0a']) {
    assert.equal((await routes.GET(new Request(site + '/api/agent-catalog?kind=starters' + suffix))).status, 400);
  }
  assert.equal((await routes.GET(api({ q: 'a'.repeat(3000) }))).status, 414);
  const duplicate = await routes.POST(new Request(site + '/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"kinnso_search_starters","arguments":{"q":"a","q":"b"}}}',
  }));
  assert.equal(duplicate.status, 400);
  assert.equal((await duplicate.json()).error.code, -32600);
  assert.deepEqual(routes.calls, []);
  await routes.flush();
});

test('holds, stale and missing source editions, mixed cities and inactive stops fail closed', async () => {
  const hold = fixture({ env: { KINNSO_ARCHIVE_WITHDRAWALS: JSON.stringify([nara.id + ':ja']) } });
  const afterWithdrawal = await both(hold, { locale: 'ja' });
  assert.deepEqual(ids(afterWithdrawal), [identity(kl)]);
  const [remaining] = afterWithdrawal.items;
  assert.equal(remaining.planUrl, site + '/en/workroom/plan?starter=' + kl.key + '&lang=ja');
  assert.equal(remaining.studioUrl, site + '/en/studio/guides/new?starter=' + kl.key + '&lang=ja');
  assert.equal(remaining.url, remaining.studioUrl);
  const serialized = JSON.stringify(afterWithdrawal);
  assert.ok(!serialized.includes(identity(nara)));
  assert.ok(!serialized.includes(nara.key));
  const ueno = recipes.find(r => r.key === 'ueno-seven');
  const alias = 'destinations/' + ueno.id.split('/')[1];
  const scoped = fixture({ env: { KINNSO_ARCHIVE_WITHDRAWALS: JSON.stringify([alias + ':zh-tw']) } });
  assert.deepEqual(ids(await both(scoped, { locale: 'zh-tw' })), ['starter:tokyo-daiso:zh-tw']);
  assert.ok(ids(await both(scoped, { locale: 'zh-HK' })).includes('starter:ueno-seven:zh-HK'));
  for (const key of ['KINNSO_ARCHIVE_WITHDRAWALS', 'KINNSO_AGENT_WITHDRAWALS']) {
    assert.deepEqual((await both(fixture({ env: { [key]: 'invalid' } }), { locale: 'ja' }, 503)).items, []);
  }
  const inactive = fixture({ inactive: [nara.placeIds[1]] });
  assert.deepEqual(ids(await both(inactive, { locale: 'ja', limit: 1 })), [identity(kl)]);

  const changed = structuredClone(archive);
  changed.languages.ja = changed.languages.ja.filter(row => row[0] + '/' + row[1] !== kl.id)
    .map(row => row[0] + '/' + row[1] === nara.id ? [row[0], row[1], '別の奈良の記事です', row[3], row[4]] : row);
  assert.deepEqual(ids(await both(fixture({ code: await bundle(changed) }), { locale: 'ja' })), []);

  const mixed = structuredClone(world);
  mixed.places.find(p => p.id === nara.placeIds[1]).cityId = 'Q1490';
  const associated = structuredClone(archive);
  associated.languages.ja.find(row => row[0] + '/' + row[1] === nara.id)[4] += ' Q1490';
  assert.deepEqual(ids(await both(fixture({ code: await bundle(associated, mixed) }), { locale: 'ja' })), [identity(kl)]);
});

test('current feed and publication overlays control eligibility, including unavailable sources', async () => {
  const feedEnv = { NODE_ENV: 'production', KINNSO_EDITORIAL_SYNC_ENABLED: 'true' };
  const payload = { version: 1, locale: 'ja', checkedOn: archive.checkedOn, rows: archive.languages.ja };
  const live = fixture({ env: feedEnv, feed: () => Response.json(payload) });
  assert.deepEqual(ids(await both(live, { locale: 'ja' })), [nara, kl].map(identity));
  assert.equal(live.calls.filter(path => path.endsWith('/archive/ja.json')).length, 1);
  const stale = fixture({ env: feedEnv, feed: () => Response.json({ ...payload, rows: payload.rows.map(row =>
    row[0] + '/' + row[1] === nara.id ? [row[0], row[1], '新しい奈良の記事です', row[3], row[4]] : row) }) });
  assert.deepEqual(ids(await both(stale, { locale: 'ja' })), [identity(kl)]);
  const offline = fixture({ env: feedEnv, feed: () => Response.json({}, { status: 503 }) });
  assert.deepEqual((await both(offline, { locale: 'ja' }, 503)).items, []);
  const released = fixture({ env: { KINNSO_EDITORIAL_RELEASES_ENABLED: 'true' }, releases: { total: 1, items: [
    { category: 'destinations', slug: nara.id.split('/')[1], locale: 'ja', live: false, imported: true, title: nara.title },
  ] } });
  assert.deepEqual(ids(await both(released, { locale: 'ja' })), [identity(kl)]);
});

test('independent starter editions remain eligible after pilot review expiry and still obey archive holds', async t => {
  // These nine recipes are independent of the four expiring pilot identities.
  t.mock.timers.setTime(Date.parse(reviewExpiresAt));
  assert.deepEqual(ids(await both(fixture(), { locale: 'ja' })), [nara, kl].map(identity));
  const routes = fixture({ env: { KINNSO_ARCHIVE_WITHDRAWALS: JSON.stringify([nara.id]) } });
  assert.deepEqual(ids(await both(routes, { locale: 'ja' })), [identity(kl)]);
});

test('real discovery observer writes only aggregate starter counters and excludes QA, disabled and invalid requests', async () => {
  const metrics = { NODE_ENV: 'production', VERCEL_ENV: 'production', KINNSO_DISCOVERY_METRICS_ENABLED: 'true' };
  const headers = { 'user-agent': 'Claude-User/1.0' };
  for (const [args, offline, outcome] of [
    [{ locale: 'ja', q: '奈良市' }, false, 'ok'],
    [{ locale: 'ja', q: 'private-query' }, false, 'empty'],
    [{ locale: 'ja', q: 'private-query' }, true, 'unavailable'],
  ]) {
    const routes = fixture({ env: metrics, offline });
    await both(routes, args, offline ? 503 : 200, headers);
    assert.deepEqual(routes.written, ['api_search', 'mcp_search'].map(event => ({ p_events: [
      { event, source: 'claude', locale: 'ja', surface: 'starters', outcome, content: '' },
    ] })));
    await both(routes, args, offline ? 503 : 200, { ...headers, 'X-Kinnso-QA': '1' });
    await routes.GET(api({ limit: 0 }, headers));
    await routes.POST(rpc({ limit: 11 }, headers));
    await routes.flush();
    assert.equal(routes.written.length, 2);
    const disabled = fixture({ env: { ...metrics, KINNSO_DISCOVERY_METRICS_ENABLED: 'false' }, offline });
    await both(disabled, args, offline ? 503 : 200, headers);
    assert.deepEqual(disabled.written, []);
  }
});
