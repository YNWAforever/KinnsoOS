import {readFile} from 'node:fs/promises';
import {transform} from 'esbuild';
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
const result = {event: 'api_result', surface: 'articles', content: 'dining/Test-menu_2', count: 2};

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
  ], top: [result, {event: 'mcp_result', surface: 'places', content: 'q123', count: 9}]}, 7);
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
  assert.equal(resultPath(report.top[0], 'zh-HK'), '/zh-HK/articles/dining/Test-menu_2');
  assert.equal(resultPath(report.top[1], 'en'), '/en/places/q123');
});

test('projects only contracted fields and rejects untrusted dimensions and links', () => {
  const extra = {privateField: 'discard'};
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
    assert.equal(resultPath({...result, ...change}, 'en'), null);
  }
});

test('city rankings are preserved separately from eligible result links and limits apply per event', () => {
  const city = {event: 'landing', content: 'q123', surface: 'city', count: 1};
  const items = Array.from({length: 30}, (_, i) => ({...result, content: 'shopping/item-' + i}));
  const top = [city, ...items];
  assert.deepEqual(parseReport({...frame, top}, 7).top, top);
  assert.equal(resultPath(city, 'en'), null);
  assert.equal(parseReport({...frame, top: [...top, result]}, 7), null);
  assert.equal(parseReport({...frame, top: [{...city, content: 'q123/other'}]}, 7), null);
});

test('ops endpoint closes on denied, disabled, malformed and failed reads, returning private projections only', async () => {
  const source = await readFile(new URL('../app/api/ops/discovery/route.ts', import.meta.url), 'utf8');
  const {code} = await transform(source, {loader: 'ts', format: 'cjs'});
  const module = {exports: {}}, env = {}, calls = [];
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
    id => id.endsWith('/api/server') ? server : {parseReport, parseWindow});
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
  rpc = {data: frame, error: {message: 'forbidden'}};
  await read(403);
  rpc = {data: {...frame, timezone: 'invalid'}};
  await read(503);
});
