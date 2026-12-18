import {readFile} from 'node:fs/promises';
import {build, transform} from 'esbuild';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import test from 'node:test';
import assert from 'node:assert/strict';
import {safeReturnPath} from '../lib/auth/return-path.ts';
import {parseReport, summarize, resultPath, parseWindow} from '../lib/discovery-metrics/report.ts';

const frame = {
  days: 7, from: '2024-02-26', to: '2024-03-03', started: '2024-02-28',
  timezone: 'Asia/Hong_Kong', rows: [], top: [],
};
const row = (event, count, fields = {}) => ({
  day: '2024-02-29', event, source: 'unknown', surface: 'articles', locale: 'en', outcome: 'ok', count, ...fields,
});
const result = {event: 'api_result', surface: 'articles', locale: 'zh-HK', content: 'dining/Test-menu_2', count: 2};

test('only canonical inclusive ranges, including a leap day, and localized sign-in returns', () => {
  for (const days of [7, 28, 90]) {
    assert.equal(parseWindow(String(days)), days);
    const from = new Date(Date.UTC(2024, 2, 4 - days)).toISOString().slice(0, 10);
    assert.equal(parseReport({...frame, days, from}, days).from, from);
  }
  for (const value of ['', '07', '+7', '7.0', '1', '91', ' 28']) assert.equal(parseWindow(value), null);
  for (const locale of ['en', 'zh-HK']) {
    const path = '/' + locale + '/ops/discovery';
    assert.equal(safeReturnPath(path, locale, true), path);
  }
  assert.deepEqual(summarize(parseReport({...frame, started: null}, 7)).daily, []);
  const daily = summarize(parseReport(frame, 7)).daily;
  assert.deepEqual(daily.map(d => d.day), ['2024-02-28','2024-02-29','2024-03-01','2024-03-02','2024-03-03']);
  assert.ok(daily.every(d => d.landings === 0));
});

test('separates consented referrals, actions, claimed clients, requests and link appearances', () => {
  const report = parseReport({...frame, rows: [
    row('landing', 3, {source: 'google', surface: 'home'}),
    row('landing', 2, {source: 'chatgpt', surface: 'place', locale: 'ja'}),
    row('open_article', 4, {source: 'google', surface: 'home'}),
    row('search_crawl', 13, {source: 'google', surface: 'robots', locale: 'none'}),
    row('ai_crawl', 7, {source: 'openai', surface: 'guide'}),
    row('ai_retrieval', 5, {source: 'chatgpt', surface: 'place'}),
    row('mcp_init', 2, {surface: 'catalog', locale: 'none'}),
    row('mcp_list', 8, {surface: 'catalog', locale: 'none'}),
    row('mcp_search', 6, {surface: 'places', locale: 'ja', source: 'chatgpt'}),
    row('mcp_search', 3, {surface: 'places', outcome: 'empty'}),
    row('mcp_search', 1, {surface: 'guides', outcome: 'unavailable'}),
    row('api_search', 2, {outcome: 'partial'}),
    row('api_search', 1, {outcome: 'invalid'}),
    row('api_result', 2), row('mcp_result', 9, {surface: 'places'}),
  ], top: [result, {event: 'mcp_result', surface: 'places', locale: 'ja', content: 'q123', count: 9}]}, 7);
  const s = summarize(report);
  assert.deepEqual(s.daily[1], {day: '2024-02-29', landings: 5, bots: 25, searches: 13, actions: 4});
  assert.equal(s.searchReferrals, 3);
  assert.equal(s.aiReferrals, 2);
  assert.equal(s.providers.get('google').search_crawl, 13);
  assert.equal(s.providers.get('chatgpt').landing, 2);
  assert.equal(s.providers.get('chatgpt').ai_retrieval, 5);
  assert.equal(s.providers.get('chatgpt').mcp_search, 6);
  assert.equal(s.providers.get('unknown').api_search, 3);
  assert.equal(s.locales.get('ja').searches, 6);
  assert.equal(s.actions.open_article, 4);
  assert.equal(s.init, 2);
  assert.equal(s.list, 8);
  assert.equal(s.tools.get('places').empty, 3);
  assert.equal(s.mcp.total, 10);
  assert.equal(s.mcp.unavailable, 1);
  assert.equal(s.api.partial, 2);
  assert.equal(s.api.invalid, 1);
  assert.equal(s.api.total, 3);
  assert.equal(resultPath(report.top[0]), 'https://www.kinnso.ai/zh-hk/articles/dining/Test-menu_2');
  assert.equal(resultPath(report.top[1]), '/ja/places/q123');
});

test('projects only contracted fields and rejects untrusted dimensions and links', () => {
  const extra = {privateField: 'discard', label: 'discard'};
  const clean = { ...frame, rows: [row('api_result', 2)], top: [result]};
  assert.deepEqual(parseReport({...clean, ...extra, rows: [{...clean.rows[0], ...extra}], top: [{...result, ...extra}]}, 7), clean);
  for (const change of [
    {days: 28}, {from: '2024-02-25'}, {started: '2024-02-30'}, {started: null}, {timezone: 'UTC'},
    {rows: null}, {top: {}}, {rows: [null]}, {top: [null]},
  ]) assert.equal(parseReport({...clean, ...change}, 7), null);
  for (const change of [
    {day: '2024-02-27'}, {day: '2024-03-04'}, {event: 'private'}, {surface: 'orders'},
    {source: 'https://example.invalid'}, {locale: 'en-US'}, {locale: 'none'}, {outcome: 'error'},
    {count: -1}, {count: 1.5}, {count: '2'}, {count: Number.MAX_SAFE_INTEGER + 1},
  ]) assert.equal(parseReport({...frame, rows: [row('api_search', 1, change)]}, 7), null);
  for (const change of [
    {content: 'dining/../x'}, {content: 'shopping/x?key=foo'}, {content: 'destinations/a%2fb'},
    {content: 'dining/' + 'x'.repeat(117)}, {content: '//example.invalid'}, {content: 'guides/private'},
    {surface: 'guides'}, {event: 'api_search'}, {surface: 'places', content: 'q01'},
    {surface: 'places', content: 'q123456789012'}, {surface: 'places', content: 'Q1'},
  ]) {
    assert.equal(parseReport({...frame, top: [{...result, ...change}]}, 7), null);
    assert.equal(resultPath({...result, ...change}), null);
  }
});

test('city rankings are preserved separately from eligible result links and limits apply per event', () => {
  const city = {event: 'landing', content: 'q123', surface: 'city', locale: 'zh-tw', count: 1};
  const items = Array.from({length: 30}, (_, i) => ({...result, content: 'shopping/item-' + i}));
  const top = [city, ...items];
  assert.deepEqual(parseReport({...frame, top}, 7).top, top);
  assert.equal(resultPath(city), '/zh-tw/places/cities/q123');
  assert.equal(parseReport({...frame, top: [...top, result]}, 7), null);
  assert.equal(parseReport({...frame, top: [{...city, content: 'q123/other'}]}, 7), null);
});

const city = {event: 'ai_retrieval', content: 'q1490', surface: 'city', locale: 'zh-HK', count: 1};
const place = {event: 'search_crawl', content: 'q243', surface: 'place', locale: 'en', count: 2};
const top = [city, place, {...place, event: 'ai_crawl', locale: 'ja'}, result, {...result, locale: 'th'},
  {...place, event: 'mcp_result', surface: 'places', locale: 'zh-HK'}];

test('rankings require an exact public locale and link to each original language', () => {
  assert.deepEqual(parseReport({...frame, top}, 7).top.map(resultPath), [
    '/zh-HK/places/cities/q1490', '/en/places/q243', '/ja/places/q243',
    'https://www.kinnso.ai/zh-hk/articles/dining/Test-menu_2',
    'https://www.kinnso.ai/th/articles/dining/Test-menu_2', '/zh-HK/places/q243',
  ]);
  for (const item of top) {
    for (const locale of [undefined, null, '', 'none', 'zh-hk', 'en-US', 'ja/..', 'en?x', ['en']]) {
      assert.equal(parseReport({...frame, top: [{...item, locale}]}, 7), null);
      assert.equal(resultPath({...item, locale}), null);
    }
  }
  for (const item of [{...place, surface: 'places'}, {...city, content: 'q1490?query'},
    {...result, event: 'ai_crawl'}, {...city, event: 'mcp_result'}]) {
    assert.equal(resultPath(item), null);
    assert.equal(parseReport({...frame, top: [item]}, 7), null);
  }
});

const require = createRequire(import.meta.url);
async function loadEnrichment() {
  const url = new URL('../lib/discovery-metrics/enrich.server.ts', import.meta.url);
  const bundle = await build({entryPoints: [fileURLToPath(url)], write: false, bundle: true,
    platform: 'node', format: 'cjs', external: ['server-only', '*.json'], supported: {'dynamic-import': false}});
  const module = {exports: {}}, imports = [];
  new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, id => {
    imports.push(id);
    if (id === 'server-only') return {};
    assert.equal(id, '../places/world-data.json');
    return createRequire(url)(id);
  });
  return {...module.exports, imports};
}

test('only verified public names reach the dashboard, with no inventory in the browser bundle', async () => {
  const {enrichReport, imports} = await loadEnrichment();
  await enrichReport({...frame, top: [result]});
  assert.deepEqual(imports, ['server-only']);
  const input = parseReport({...frame, top: [...top, {...place, content: 'q99999999999', label: 'discard'},
    {...city, content: 'q243'}, {...place, label: 'discard', locale: 'zh-cn'}]}, 7);
  const enriched = await enrichReport(input);
  assert.deepEqual(imports, ['server-only', '../places/world-data.json']);
  assert.deepEqual(enriched.top.map(item => item.label), [
    '東京', 'Eiffel Tower', 'エッフェル塔', undefined, undefined, '艾菲爾鐵塔', undefined, undefined, '埃菲尔铁塔',
  ]);
  assert.deepEqual(parseReport(enriched, 7, 'api'), enriched);
  assert.deepEqual(parseReport(enriched, 7), input);
  const client = await build({entryPoints: [fileURLToPath(new URL('../app/[locale]/ops/discovery/DiscoveryDashboard.tsx', import.meta.url))],
    platform: 'browser', bundle: true, metafile: true, write: false, outdir: 'memory', external: ['react', 'react/*']});
  assert.doesNotMatch(Object.keys(client.metafile.inputs).join(' '), /world-data|enrich\.server/);
});

async function loadReportView() {
  const source = await readFile(new URL('../app/[locale]/ops/discovery/ReportView.tsx', import.meta.url), 'utf8');
  const {code} = await transform(source, {loader: 'tsx', format: 'cjs', jsx: 'automatic'});
  const module = {exports: {}};
  const reportModule = await import('../lib/discovery-metrics/report.ts');
  new Function('module', 'exports', 'require', code)(module, module.exports,
    id => id.endsWith('/report') ? reportModule : id.endsWith('.css') ? {} : require(id));
  return module.exports.ReportView;
}

test('starter counts are search-only across writer and report', async () => {
  const search = {event:'api_search', source:'unknown', surface:'starters', locale:'ja', outcome:'ok', content:''};
  const {content, event, ...dimensions} = search;
  const rows = [
    row(event, 1, dimensions), row('mcp_search', 1, {...dimensions, outcome: 'empty'}),
    row('mcp_search', 3, {surface: 'places', outcome: 'partial'}), row('api_result', 2),
    row('landing', 4, {surface: 'home', source: 'google'}),
  ];
  const mixed = {...frame, rows, top: [result]};
  const ReportView = await loadReportView();
  for (const origin of ['rpc', 'api']) {
    for (const event of ['api_search', 'mcp_search']) {
      for (const outcome of ['partial', 'invalid']) {
        const rejected = row(event, 1, {...dimensions, outcome});
        assert.equal(parseReport({...frame, rows: [rejected]}, 7, origin), null, origin+' '+event+' '+outcome);
      }
      for (const outcome of ['ok', 'empty', 'unavailable']) {
        const accepted = row(event, 1, {...dimensions, outcome});
        const input = {...frame, rows: [accepted]};
        const parsed = parseReport(input, 7, origin);
        assert.deepEqual(parsed, input, origin+' '+event+' '+outcome);
        assert.equal(summarize(parsed).tools.get('starters')[outcome], 1);
      }
    }
    const parsed = parseReport(mixed, 7, origin);
    assert.deepEqual(parsed, mixed);
    const summary = summarize(parsed);
    assert.equal(summarize(parsed).tools.get('starters').total, 2);
    assert.equal(summary.tools.get('starters').ok, 1);
    assert.equal(summary.tools.get('starters').empty, 1);
    assert.equal(summary.tools.get('places').partial, 3);
    assert.equal(summary.api.total, 1);
    assert.equal(summary.mcp.total, 4);
    assert.equal(summary.totals.landings, 4);
    assert.deepEqual(parseReport({...mixed, rows: [{...rows[0], content}, ...rows.slice(1)]}, 7, origin), mixed);
    for (const change of [
      {locale: 'none'}, {content: 'starter:nara-kofukuji-yakushiji-rail:ja'},
      ...['landing','open_article','start_guide','plan_studio','booking_entry','ai_crawl',
        'ai_retrieval','search_crawl','mcp_init','mcp_list','api_result','mcp_result'].map(event => ({event})),
    ]) assert.equal(parseReport({...frame, rows: [{...rows[0], ...change}]}, 7, origin), null);
    for (const event of ['api_result', 'mcp_result']) {
      const bad = {...result, event, surface: 'starters', content: 'q123'};
      assert.equal(parseReport({...frame, top: [bad]}, 7, origin), null);
    }
    for (const [locale, label] of [['en', 'Starter routes'], ['zh-HK', '起步路線']]) {
      const html = renderToStaticMarkup(createElement(ReportView, {locale, report: parsed}));
      assert.ok(html.includes(label));
      assert.ok(html.includes('href="' + resultPath(result) + '"'));
    }
  }
  assert.equal(resultPath({...search, event:'mcp_result', content:'q123'}), null);
});

test('both dashboard languages show crawls, retrievals and returned links in the original locales', async () => {
  const ReportView = await loadReportView();
  const {enrichReport} = await loadEnrichment();
  const report = await enrichReport({...frame, rows: [row('api_result', 2)], top});
  for (const locale of ['en', 'zh-HK']) {
    const html = renderToStaticMarkup(createElement(ReportView, {locale, report}));
    for (const item of top) assert.ok(html.includes('href="' + resultPath(item) + '"'));
    assert.match(html, /東京/);
    assert.match(html, /Eiffel Tower/);
    assert.match(html, /エッフェル塔/);
    assert.doesNotMatch(html, /href="\/(en|zh-HK)\/articles/);
  }
});

test('ops endpoint closes on denied, disabled, malformed and failed reads, returning private projections only', async () => {
  const source = await readFile(new URL('../app/api/ops/discovery/route.ts', import.meta.url), 'utf8');
  const {code} = await transform(source, {loader: 'ts', format: 'cjs'});
  const module = {exports: {}}, env = {}, calls = [];
  const enrichment = await loadEnrichment();
  const reply = (data, status = 200) => Response.json(data, {status, headers: {'Cache-Control': 'private, no-store'}});
  const failure = (code, status) => reply({ok: false, code}, status);
  let roles = null, rpc = {data: {...frame, privateField: 'discard'}};
  const server = {
    reply, failure, backendFailure: () => failure('FORBIDDEN', 403),
    apiContext: async (_, capability) => {
      assert.equal(capability, 'ops');
      return roles ? {actor: {roles}, client: {rpc: async (...args) => {calls.push(args); return rpc;}}}
        : {response: failure('AUTH_REQUIRED', 401)};
    },
  };
  new Function('module', 'exports', 'process', 'require', code)(module, module.exports, {env},
    id => id.endsWith('/api/server') ? server : id.endsWith('/enrich.server') ? enrichment : {parseReport, parseWindow});
  async function read(status, query = 'days=7') {
    const response = await module.exports.GET(new Request('https://example.invalid/api/ops/discovery?' + query));
    assert.equal(response.status, status);
    assert.match(response.headers.get('cache-control'), /private.*no-store/);
    assert.match(response.headers.get('x-robots-tag'), /noindex/);
    const body = await response.json();
    if (status !== 200) assert.equal('data' in body, false);
    return body;
  }
  await read(401);
  roles = ['merchant'];
  await read(403);
  roles = ['ops'];
  await read(503);
  env.KINNSO_DISCOVERY_METRICS_ENABLED = 'true';
  await read(400, 'days=28&days=7');
  await read(400, 'days=8');
  assert.equal(calls.length, 0);
  assert.deepEqual(await read(200), {ok: true, data: frame});
  assert.deepEqual(calls, [['get_discovery_metrics', {p_days: 7}]]);
  assert.deepEqual(enrichment.imports, ['server-only']);
  rpc = {data: {...frame, top: [{...city, locale: 'none'}]}};
  await read(503);
  assert.deepEqual(enrichment.imports, ['server-only']);
  rpc = {data: {...frame, top: [{...city, label: 'discard', privateField: 'discard'}]}};
  assert.deepEqual(await read(200), {ok: true, data: {...frame, top: [{...city, label: '東京'}]}});
  rpc = {data: frame, error: {message: 'forbidden'}};
  await read(403);
  rpc = {data: {...frame, timezone: 'invalid'}};
  await read(503);
});
