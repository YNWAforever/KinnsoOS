import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test, {beforeEach} from 'node:test';
import {fileURLToPath} from 'node:url';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {publicLanguages} from '../lib/seo/public-language.ts';
import {heldArticle, referencesFor, reviewExpiresAt} from '../lib/agent-connect/references.ts';

const require = createRequire(import.meta.url);
const host = 'kinnso-os.vercel.app';
const origin = 'https://' + host;
const source = 'https://www.kinnso.ai/en/articles/';
const checkedOn = '2026-12-13';
const pilot = referencesFor('en').articles;
const release = ['destinations', 'shopping', 'dining'].flatMap(category =>
  Array.from({length: 24}, (_, i) => [category,
    category === 'destinations' && pilot[i] ? pilot[i].slug : category + '-' + i,
    'Earlier article ' + i, '2026-12-10', category === 'destinations' && !i ? 'Q90' : '']));
const fresh = {version: 1, locale: 'en', checkedOn, rows: [
  ...release.slice(1), ['destinations', 'river-walk', 'London river walk', '2026-12-11', 'Q84'],
  ['dining', 'river-walk-restaurants', 'River walk dining', checkedOn, ''],
]};
const cities = {Q90: {names: {en: 'Paris'}}, Q84: {names: {en: 'London'}}};
const places = Object.entries(cities).flatMap(([cityId, {names}]) => Array.from({length: 6}, (_, i) => ({
  id: cityId + i, slug: cityId.toLowerCase() + i, cityId, city: names.en, title: 'Museum ' + i,
  category: 'museum', region: 'europe', lat: 51 + i * .001, lng: 0, country: 'UK',
})));
const enabled = {NODE_ENV: 'production', VERCEL_ENV: 'production', KINNSO_PUBLIC_DISCOVERY_ENABLED: 'true',
  KINNSO_EDITORIAL_SYNC_ENABLED: 'true'};

const {outputFiles} = await build({
  stdin: {resolveDir: fileURLToPath(new URL('../', import.meta.url)), contents: [
    "export * as archive from './app/[locale]/readings/page';",
    "export * as directory from './app/[locale]/places/page';",
    "export * as city from './app/[locale]/places/cities/[city]/page';",
    "export * as detail from './app/[locale]/places/[slug]/page';",
    "export {default as robots} from './app/robots';",
    "export {default as sitemap} from './app/sitemap';",
    "export {GET} from './app/api/agent-catalog/route';",
    "export {POST} from './app/mcp/route';",
  ].join('\n')},
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', packages: 'external',
  plugins: [{name: 'offline', setup(builder) {
    builder.onLoad({filter: /(?:archive|world)-data\.json$/}, ({path}) => ({loader: 'json', contents: JSON.stringify(
      path.endsWith('archive-data.json') ? {version: 1, checkedOn, languages: Object.fromEntries(publicLanguages.map(locale => [locale, release]))} : {cities, places})}));
    // Keep dynamic catalogue imports and static page imports on the same offline fixture.
    builder.onLoad({filter: /places[\\/]world\.ts$/}, () => ({contents: "export {activeWorldDirectory, readWorldPlace, searchWorldPlaces, worldPlanningSelection} from 'world'"}));
    builder.onResolve({filter: /\.module\.css$|integration\/LocalizedEntryPage$/}, () => ({path: 'frame', external: true}));
  }}],
});
function fixture(env = {...enabled}, cached, bundle = outputFiles[0].text) {
  const module = {exports: {}};
  const calls = [], accepted = [];
  let respond = () => Response.json(fresh);
  const dependencies = {
    'server-only': {},
    'next/headers': {headers: async () => new Headers({host})},
    'next/cache': {unstable_cache: (read, keys, options) => async (...args) => {
      if (cached) return structuredClone(cached);
      const value = await read(...args);
      accepted.push({value, options});
      return structuredClone(value);
    }},
    world: {activeWorldDirectory: async () => places, readWorldPlace: async () => places[6], worldPlanningSelection: () => null,
      searchWorldPlaces: async () => ({status: 'ready', items: [{...places[6], sourceUrl: 'https://www.wikidata.org/wiki/Q84'}]})},
    frame: {PublicEntryFrame: ({children}) => children},
  };
  new Function('require', 'module', 'process', 'fetch', bundle)(
    name => dependencies[name] ?? require(name), module, {env}, async (url, options) => {
      calls.push({url: String(url), options});
      return respond(String(url));
    });
  return {...module.exports, env, calls, accepted, refresh(fn) {respond = fn;}};
}
const props = (city = 'q84', query = {}, locale = 'en') => ({params: Promise.resolve({locale, city, slug: 'q840'}),
  searchParams: Promise.resolve(query)});
const html = async (page, input = props()) => renderToStaticMarkup(await page.default(input));
const args = (q, limit = 10) => ({q, locale: 'en', limit});
const catalog = async (api, query, kind = 'articles') =>
  (await api.GET(new Request(origin + '/api/agent-catalog?kind=' + kind + '&' + new URLSearchParams(query)))).json();
async function mcp(api, query) {
  const response = await api.POST(new Request(origin + '/mcp', {
    method: 'POST', headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream'},
    body: JSON.stringify({jsonrpc: '2.0', method: 'tools/call', id: 1,
      params: {name: 'kinnso_search_articles', arguments: query}}),
  }));
  return (await response.json()).result;
}
beforeEach(t => t.mock.timers.enable({apis: ['Date'], now: Date.parse(checkedOn + 'T12:00Z')}));

test('one complete snapshot controls search, related links, canonical, crawl, JSON and MCP including pilot removals', async () => {
  const api = fixture();
  const url = source + 'destinations/river-walk';
  const [archive, detail, city, directory] = await Promise.all([api.archive, api.detail, api.city, api.directory].map(page => html(page)));
  assert.match(archive, /<main[^>]*data-archive-source="feed"[^>]*data-archive-checked="2026-12-13"/);
  for (const markup of [archive, detail, city]) {
    assert.ok(markup.includes(url));
    assert.match(markup, /London river walk/);
    assert.doesNotMatch(markup, /"cityIds"|raw\.githubusercontent/);
  }
  for (const markup of [archive, directory]) {
    assert.match(markup, /href="\/en\/places\/cities\/q84"/);
    assert.doesNotMatch(markup, /href="\/en\/places\/cities\/q90"/);
  }
  assert.equal(api.calls.length, 1);
  assert.equal(api.calls[0].url, 'https://raw.githubusercontent.com/YNWAforever/KinnsoOS/codex/editorial-feed/archive/en.json');
  const {method, redirect, cache, credentials, signal, headers} = api.calls[0].options;
  assert.deepEqual([method, redirect, cache, credentials], ['GET', 'error', 'no-store', 'omit']);
  assert.ok(signal instanceof AbortSignal);
  assert.equal(new Headers(headers).has('authorization'), false);
  assert.ok(api.accepted[0].options.revalidate > 0);
  const search = await html(api.archive, props('q84', {q: 'river-walk'}));
  assert.ok(search.indexOf('London river walk') < search.indexOf('River walk dining'));
  assert.equal((await api.city.generateMetadata(props())).alternates.canonical, origin + '/en/places/cities/q84');
  assert.equal((await api.city.generateMetadata(props('q90'))).robots.index, false);
  assert.equal((await api.archive.generateMetadata(props())).alternates.canonical, origin + '/en/readings');
  const paths = (await api.sitemap()).map(entry => new URL(entry.url).pathname);
  const {rules} = await api.robots();
  assert.deepEqual(paths.filter(p => p.startsWith('/en/')).sort(), ['/en/places','/en/places/cities/q84','/en/readings']);
  assert.deepEqual(rules.allow, ['/sitemap.xml$', ...paths.map(path => path + '$')]);
  const query = args('river-walk', 1);
  const json = await catalog(api, query);
  assert.equal(json.items[0].sourceUrl, url);
  assert.deepEqual((await mcp(api, query)).structuredContent, json);
  for (const kind of ['articles', 'places']) {
    const items = (await catalog(api, args(''), kind)).items;
    assert.ok(items.some(item => item.sourceUrl === pilot[1].sourceUrl));
    if (kind === 'articles') {
      assert.equal(items[0].id, 'article:' + pilot[1].id);
      assert.equal(items[0].title, 'Earlier article 1');
      assert.equal((await catalog(api, args(pilot[1].title))).items[0].id, items[0].id);
    }
    assert.ok(!items.some(item => item.sourceUrl === pilot[0].sourceUrl));
  }
  assert.deepEqual((await catalog(api, args(pilot[0].slug))).items, []);
  api.env.KINNSO_ARCHIVE_WITHDRAWALS = '["destinations/river-walk:en"]';
  api.env.KINNSO_AGENT_WITHDRAWALS = '["2585:en"]';
  assert.doesNotMatch(await html(api.detail), /London river walk/);
  assert.equal((await api.city.generateMetadata(props())).robots.index, false);
  assert.ok(!(await catalog(api, query)).items.some(item => item.url === url));
  assert.deepEqual((await catalog(api, args(pilot[1].slug))).items, []);
});

test('failed refreshes preserve withdrawals and never enter the cache, then retry and accept a newer snapshot', async t => {
  const api = fixture();
  const check = async () => {
    assert.match(await html(api.detail), /London river walk/);
    assert.deepEqual((await catalog(api, args(pilot[0].slug))).items, []);
  };
  await check();
  t.mock.timers.tick(2 * 3600_000);
  for (const bad of [
    {...fresh, version: 2}, {...fresh, locale: 'zh-HK'}, {...fresh, checkedOn: '2026-12-12'},
    {...fresh, checkedOn: '2026-12-14'}, {...fresh, rows: release.slice(0, 25)},
    {...fresh, rows: [...fresh.rows, fresh.rows[0]]},
    ...[['dining', heldArticle.slug, 'Withdrawn article', checkedOn, ''],
      ['dining', heldArticle.slug.toUpperCase(), 'Withdrawn article', checkedOn, ''],
      ['shopping', 'Dining-1', 'Duplicate identity', checkedOn, ''],
      ['shopping', 'test', '言語が違います', checkedOn, ''],
      ['shopping', 'unsafe', '<img>', checkedOn, ''], ['shopping', 'test', 'Unknown city', checkedOn, 'Q555'],
      ['shopping', 'test', 'Tomorrow story', '2026-12-14', ''], ['shopping', '../bad', 'Wrong slug', checkedOn, ''],
    ].map(row => ({...fresh, rows: [...fresh.rows, row]})),
  ]) {
    api.refresh(() => Response.json(bad));
    await check();
  }
  for (const fail of [() => Response.error(), () => new Response('{'), () => new Response('x'.repeat(2_000_001)),
    () => {throw Error('unavailable');}]) {
    api.refresh(fail);
    await check();
  }
  assert.equal(api.accepted.length, 1);
  t.mock.timers.tick(86400_000);
  api.refresh(() => Response.json({...fresh, checkedOn: '2026-12-14', rows: fresh.rows.slice(0, -2)}));
  assert.doesNotMatch(await html(api.detail), /London river walk/);
  assert.equal(api.accepted.length, 2);
  assert.match(await html(api.archive), /data-archive-checked="2026-12-14"/);
  t.mock.timers.setTime(Date.parse(reviewExpiresAt));
  assert.deepEqual((await catalog(api, args(pilot[1].slug))).items, []);
});

test('disabled and preview reads stay offline with the original bundle and pilot references', async () => {
  for (const flags of [{KINNSO_EDITORIAL_SYNC_ENABLED: undefined}, {NODE_ENV: 'test'}, {VERCEL_ENV: 'preview'}]) {
    const api = fixture({...enabled, ...flags});
    const markup = await html(api.archive);
    assert.match(markup, /Earlier article/);
    assert.match(markup, /<main[^>]*data-archive-source="bundled"[^>]*data-archive-checked="2026-12-13"/);
    assert.equal((await catalog(api, args(pilot[0].slug))).items[0].title, pilot[0].title);
    assert.equal(api.calls.length, 0);
  }
});

test('a cold failure after withdrawal cannot restore the bundled pilot, its places or crawl eligibility', async t => {
  const api = fixture();
  api.refresh(() => Response.error());
  const markup = await html(api.archive, props('q90', {q: 'Earlier', city: 'q90'}));
  assert.match(markup, /<main[^>]*data-archive-source="unavailable"/);
  assert.doesNotMatch(markup, /data-archive-checked|Earlier article|No articles found|application\/ld/);
  assert.match(markup, /href="\/en\/readings\?q=Earlier&amp;city=q90"[^>]*>Try again/);
  assert.equal((await api.archive.generateMetadata(props())).robots.index, false);
  assert.equal((await api.city.generateMetadata(props('q90'))).robots.index, false);
  for (const kind of ['articles', 'places']) {
    const response = await api.GET(new Request(origin + '/api/agent-catalog?kind=' + kind + '&locale=en'));
    assert.equal(response.status, 503);
    const result = await response.json();
    assert.equal(result.status, 'unavailable');
    assert.deepEqual(result.items, []);
  }
  const tool = await mcp(api, args(pilot[0].slug));
  assert.equal(tool.isError, true);
  assert.equal(tool.structuredContent.status, 'unavailable');
  api.env.KINNSO_WORLD_PLACES_ENABLED = 'true';
  const independent = await catalog(api, args(''), 'places');
  assert.equal(independent.status, 'partial');
  assert.deepEqual(independent.items.map(item => item.sourceUrl), ['https://www.wikidata.org/wiki/Q84']);
  assert.equal(api.calls.length, 1);
  assert.ok((await api.sitemap()).every(entry => entry.url.endsWith('/places')));
  assert.equal(api.accepted.length, 0);
  api.refresh(() => Response.json(fresh));
  t.mock.timers.tick(30_000);
  assert.match(await html(api.archive), /London river walk/);
  assert.equal(api.accepted.length, 1);
  assert.deepEqual((await catalog(api, args(pilot[0].slug))).items, []);
});

test('an old download cannot replace a validated withdrawal, including after process restart with a warm Data Cache', async t => {
  const api = fixture();
  assert.match(await html(api.detail), /London river walk/);
  t.mock.timers.tick(16 * 86400_000);
  api.refresh(() => Response.json({...fresh, rows: release}));
  assert.match(await html(api.detail), /London river walk/);
  assert.equal(api.accepted.length, 1);
  const restart = fixture({...enabled}, api.accepted[0].value);
  assert.match(await html(restart.detail), /London river walk/);
  assert.match(await html(restart.archive), /data-archive-source="feed" data-archive-checked="2026-12-13"/);
  assert.deepEqual((await catalog(restart, args(pilot[0].slug))).items, []);
  assert.equal(restart.calls.length, 0);
  const cold = fixture();
  assert.doesNotMatch(await html(cold.detail), /London river walk/);
  assert.equal(cold.accepted.length, 0);
  assert.match(await html(cold.archive), /data-archive-source="unavailable"/);
});

test('literal public locale filenames stay separate from authored original article paths', async () => {
  const api = fixture();
  for (const [locale, title] of Object.entries({
    en: 'River walk', 'zh-HK': '泰晤士河散步', 'zh-tw': '泰晤士河漫步', 'zh-cn': '泰晤士河散步',
    ja: 'テムズ川散歩', ko: '템스강 산책', th: 'เดินริมแม่น้ำเทมส์',
  })) {
    api.refresh(() => Response.json({...fresh, locale, rows: fresh.rows.map(([category, slug, , date, city]) =>
      [category, slug, title, date, city])}));
    const result = await catalog(api, {...args('river-walk', 1), locale});
    assert.equal(result.items[0].title, title);
    assert.equal(result.items[0].sourceUrl, 'https://www.kinnso.ai/' + locale.toLowerCase() + '/articles/destinations/river-walk');
    assert.ok(api.calls.at(-1).url.endsWith('/archive/' + locale + '.json'));
  }
  assert.equal(api.accepted.length, 7);
});

test('same-count substitutions cannot hide losses against the release or the previous snapshot', async t => {
  const replacement = {...fresh, rows: fresh.rows.map(row =>
    row[1] === pilot[1].slug ? ['destinations', 'another-walk', 'Another walk', checkedOn, 'Q84'] : row)};
  const cold = fixture();
  cold.refresh(() => Response.json(replacement));
  assert.equal((await catalog(cold, args('another-walk'))).status, 'unavailable');
  assert.equal(cold.accepted.length, 0);

  const warm = fixture();
  assert.match(await html(warm.detail), /London river walk/);
  t.mock.timers.tick(3600_000);
  warm.refresh(() => Response.json(replacement));
  assert.deepEqual((await catalog(warm, args('another-walk'))).items, []);
  assert.equal(warm.accepted.length, 1);
  // Two earlier additions vanish while all original IDs remain.
  const prior = fixture();
  prior.refresh(() => Response.json({...fresh, rows: [...fresh.rows,
    ['destinations', 'second-walk', 'Another walk', checkedOn, 'Q84']]}));
  assert.match(await html(prior.detail), /London river walk/);
  t.mock.timers.tick(3600_000);
  prior.refresh(() => Response.json({...fresh, rows: release}));
  assert.match(await html(prior.detail), /London river walk/);
  assert.equal(prior.accepted.length, 1);
});

const chinese = (locale, title = '東京青の洞窟冬季燈飾攻略') => ({
  ...fresh, locale, rows: fresh.rows.map(([category, slug, , date, city]) => [category, slug, title, date, city]),
});

test('Chinese feeds allow mixed names but reject Japanese, Korean or Thai headlines containing Han characters', async () => {
  for (const locale of ['zh-HK', 'zh-tw', 'zh-cn']) {
    for (const title of ['東京のおすすめ観光スポット', '東京の旅ガイド', '東京 여행 추천 명소', 'เที่ยว 東京 ด้วยตัวเอง',
      '東京旅行ｶﾞｲﾄﾞ', '東京観光完全ガイド', '台北温泉会館おすすめ', '台湾絶景観光モデルコース', '東京の観光名所を徹底紹介']) {
      const api = fixture();
      api.refresh(() => Response.json(chinese(locale, title)));
      assert.equal((await catalog(api, {...args('river-walk'), locale})).status, 'unavailable', title);
      assert.equal(api.accepted.length, 0);
    }
    for (const title of ['東京青の洞窟冬季燈飾攻略', '東京旅遊ガイ', '東京旅遊ｶﾞｲ', '東京・の旅遊', '東京唐吉訶德ドン・キホーテ購物優惠全攻略']) {
      const api = fixture();
      api.refresh(() => Response.json(chinese(locale, title)));
      assert.ok((await html(api.archive, props('q84', {}, locale))).includes(title), title);
    }
  }
});

test('English and Hong Kong holds remain scoped, including dependent places, and mixed-case pilot aliases fail closed', async () => {
  const api = fixture();
  api.refresh(url => Response.json(url.endsWith('/zh-HK.json') ? chinese('zh-HK') : fresh));
  for (const scope of ['en', 'zh-hk']) {
    api.env.KINNSO_AGENT_WITHDRAWALS = JSON.stringify(['2585:' + scope]);
    api.env.KINNSO_ARCHIVE_WITHDRAWALS = JSON.stringify(['destinations/river-walk:' + scope]);
    for (const locale of ['en', 'zh-HK']) {
      const visible = locale.toLowerCase() !== scope;
      const url = referencesFor(locale.toLowerCase()).articles[1].sourceUrl;
      for (const kind of ['articles', 'places']) {
        const result = await catalog(api, {...args(''), locale}, kind);
        assert.equal(result.items.some(item => item.sourceUrl === url), visible);
      }
      for (const slug of [pilot[1].slug, 'river-walk']) {
        const markup = await html(api.archive, props('q84', {q: slug}, locale));
        assert.equal(markup.includes('/articles/destinations/' + slug + '"'), visible);
      }
    }
  }
  for (const locale of ['en', 'zh-HK']) {
    const bad = fixture();
    const data = locale === 'en' ? fresh : chinese(locale);
    const alias = 'Kj' + pilot[0].slug.slice(2);
    bad.refresh(() => Response.json({...data, rows: [...data.rows, ['destinations', alias, data.rows[0][2], checkedOn, '']]}));
    assert.equal((await catalog(bad, {...args(alias), locale})).status, 'unavailable');
    assert.equal(bad.accepted.length, 0);
  }
});

test('every approved release tuple still qualifies against the installed city inventory', async t => {
  const inventory = require('../lib/editorial/archive-data.json');
  t.mock.timers.setTime(Date.parse(inventory.checkedOn + 'T12:00Z'));
  const real = await build({
    entryPoints: [fileURLToPath(new URL('../lib/editorial/archive.ts', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  });
  const api = fixture({...enabled}, undefined, real.outputFiles[0].text);
  for (const locale of publicLanguages) {
    const rows = inventory.languages[locale];
    api.refresh(() => Response.json({version: 1, locale, checkedOn: inventory.checkedOn, rows}));
    const archive = await api.readArchive(locale, api.env);
    assert.equal(archive.source, 'feed', locale);
    assert.equal(archive.checkedOn, inventory.checkedOn);
    assert.equal(archive.search('').length, api.searchReadings(locale, '', {}).length);
  }
  assert.equal(api.accepted.length, 7);
});
