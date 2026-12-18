import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createMcpHandler } from '../lib/agent-connect/protocol.ts';

const site = 'https://kinnso-os.vercel.app';
const article = 'https://www.kinnso.ai/zh-hk/articles/';
const wiki = 'https://www.wikidata.org/wiki/';
const rpc = (method, params) => new Request(site + '/mcp', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 'private-id', method, params }),
});
const initialize = () => rpc('initialize', {
  protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'private-client', version: 'private-version' },
});
const call = (kind, args = { q: 'private-query' }) => rpc('tools/call', { name: 'kinnso_search_' + kind, arguments: args });
const api = (kind, locale = 'zh-HK') => new Request(site + '/api/agent-catalog?kind=' + kind + '&locale=' + locale + '&q=private-query');

// Run the public routes with a fixture catalog and no Next runtime or persistence.
const { outputFiles } = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    contents: "export { GET } from './app/api/agent-catalog/route'; export { POST } from './app/mcp/route';",
  },
  bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{ name: 'offline-tools', setup(builder) {
    builder.onResolve({ filter: /^\.\/(catalog\.ts|sources(?:\.ts)?)$/ },
      ({ path }) => ({ path, namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
      contents: path.includes('catalog') ? 'export const searchCatalog = fixture.search;'
        : 'export const toolSource = () => fixture.source;',
    }));
    builder.onResolve({ filter: /^(next\/|server-only)/ }, () => { throw Error('unexpected server dependency'); });
  } }],
});

function routes({ enabled = true, status = 'ready', urls = [], source = 'claude', observe, fail = false } = {}) {
  const batches = [];
  const fixture = {
    loaded: 0, source,
    observe: observe ?? ((_request, events) => { batches.push(events); }),
    search(kind, query) {
      if (fail) throw Error('private-upstream-detail');
      const items = urls.map(sourceUrl => ({
        sourceUrl, url: article + 'shopping/private-fallback', id: 'private-item', title: query.q,
      }));
      return { kind, locale: query.locale, status, items };
    },
  };
  const module = {
    exports: {},
    require(path) {
      assert.equal(path, './observe.server');
      fixture.loaded++;
      return { observeDiscovery: fixture.observe };
    },
  };
  const env = enabled ? { KINNSO_DISCOVERY_METRICS_ENABLED: 'true' } : {};
  new Function('module', 'process', 'fixture', outputFiles[0].text)(module, { env }, fixture);
  return { ...module.exports, batches, fixture };
}

test('optional discovery hook only receives validated lifecycle methods and cannot break RPC', async () => {
  const seen = [];
  const handler = createMcpHandler({
    env: {}, serverInfo: { name: 'fixture', version: '1' }, tools: [],
    onDiscovery(...args) {
      seen.push(args);
      if (seen.length === 1) throw Error('observer failed');
      return Promise.reject(Error('observer failed'));
    },
  });
  assert.ok((await (await handler(initialize())).json()).result);
  assert.deepEqual((await (await handler(rpc('tools/list'))).json()).result.tools, []);
  await handler(rpc('initialize', {}));
  await handler(rpc('tools/list', { cursor: 'invalid' }));
  await handler(rpc('ping'));
  assert.deepEqual(seen, [['initialize'], ['tools/list']]);
});

test('only public init and list emit fixed catalog counters, with no client info or RPC id', async () => {
  const { POST, GET, batches } = routes({ source: 'google' });
  await POST(initialize());
  await POST(rpc('tools/list', { _meta: { id: 'private-meta' } }));
  await POST(call('places', { q: null }));
  await POST(call('unknown'));
  await GET(api('articles', 'invalid'));
  await GET(new Request(api('places'), { method: 'HEAD' }));
  await GET(new Request(site + '/api/agent-catalog?kind=places', { headers: { origin: 'https://example.org' } }));
  assert.deepEqual(batches, ['mcp_init', 'mcp_list'].map(event => [
    { event, surface: 'catalog', locale: 'none', outcome: 'ok', content: '', source: 'unknown' },
  ]));
});

test('ready article results preserve category and exact slug case at the length limit', async () => {
  const key = 'destinations/A' + 'x'.repeat(115);
  const base = 'https://www.kinnso.ai/en/articles/';
  const { POST, batches } = routes({ urls: [
    base + key, base + key + 'x', base + 'shopping/_bad', base + 'shopping/a#b',
    base.replace('www.', 'www.fake.') + 'shopping/fake', base + 'shopping/A', base + 'shopping/a',
  ] });
  await POST(call('articles', { locale: 'en', q: 'private-query', limit: 10 }));
  const fields = { source: 'claude', locale: 'en', surface: 'articles', outcome: 'ok' };
  assert.deepEqual(batches, [[
    { ...fields, event: 'mcp_search', content: '' },
    ...[key, 'shopping/A', 'shopping/a'].map(content => ({ ...fields, event: 'mcp_result', content })),
  ]]);
});

test('partial searches emit only distinct original article keys for the requested language', async () => {
  const { GET, POST, batches } = routes({ status: 'partial', urls: [
    article + 'shopping/A_2-B', article + 'shopping/A_2-B', article + 'dining/food', article + 'other/food',
    article.replace('zh-hk', 'en') + 'dining/wrong', article.replace('www.kinnso.ai', 'kinnso-os.vercel.app') + 'shopping/copy',
    article + 'shopping/' + 'a'.repeat(117), article + 'shopping/%41', article + 'shopping/abc?secret',
    article + 'dining/../shopping/unsafe',
  ] });
  const response = await GET(api('articles'));
  assert.equal(response.status, 200);
  const { result } = await (await POST(call('articles'))).json();
  assert.deepEqual(result.structuredContent, await response.json());
  const base = { surface: 'articles', locale: 'zh-HK', source: 'claude' };
  assert.deepEqual(batches, ['api', 'mcp'].map(channel => [
    { ...base, event: channel + '_search', outcome: 'partial', content: '' },
    ...['shopping/A_2-B', 'dining/food'].map(content => ({ ...base, event: channel + '_result', outcome: 'ok', content })),
  ]));
});

test('place exposures are bounded canonical Wikidata keys, never item IDs or editorial links', async () => {
  const { GET, batches } = routes({ urls: [
    article + 'destinations/kyoto', wiki + 'Q01', wiki + 'Q0', wiki + 'Q123456789012', wiki + 'Q1#foo',
    wiki.replace('www.', 'user@www.') + 'Q2', wiki + 'Q243', wiki + 'Q243', ...Array.from({ length: 11 }, (_, i) => wiki + 'Q' + (i + 1)),
  ] });
  await GET(api('places', 'ja'));
  const base = { surface: 'places', locale: 'ja', source: 'claude', outcome: 'ok' };
  assert.deepEqual(batches, [[
    { ...base, event: 'api_search', content: '' },
    ...['q243', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9'].map(content => ({ ...base, event: 'api_result', content })),
  ]]);
});

test('guide, empty, partial and failed searches keep one outcome each and preserve errors', async () => {
  for (const [options, outcome] of [
    [{ urls: [wiki + 'Q243'] }, 'ok'], [{}, 'empty'], [{ status: 'partial' }, 'partial'],
    [{ status: 'unavailable' }, 'unavailable'], [{ fail: true }, 'unavailable'],
  ]) {
    const { GET, POST, batches } = routes({ ...options, source: 'private-identity' });
    const response = await GET(api('guides'));
    const { result } = await (await POST(call('guides'))).json();
    assert.equal(response.status, outcome === 'unavailable' ? 503 : 200);
    assert.equal(result.isError, outcome === 'unavailable' ? true : undefined);
    assert.deepEqual(result.structuredContent, await response.json());
    assert.deepEqual(batches, ['api_search', 'mcp_search'].map(event => [
      { event, source: 'unknown', surface: 'guides', locale: 'zh-HK', outcome, content: '' },
    ]));
  }
});

test('disabled routes never load persistence and observer failures or pending work do not change responses', async () => {
  const disabled = routes({ enabled: false });
  for (const observe of [() => { throw Error('failed'); }, async () => { throw Error('failed'); }, () => new Promise(() => {})]) {
    const active = routes({ observe });
    for (const send of [r => r.POST(initialize()), r => r.POST(call('places')), r => r.GET(api('articles'))]) {
      const a = await send(disabled);
      const b = await send(active);
      assert.equal(a.status, b.status);
      assert.deepEqual([...a.headers], [...b.headers]);
      assert.equal(await a.text(), await b.text());
    }
    assert.equal(active.fixture.loaded, 3);
  }
  assert.equal(disabled.fixture.loaded, 0);
  assert.deepEqual(disabled.batches, []);
});

test('starter search emits a single aggregate event even when a result has an original article URL', async () => {
  for (const [options, outcome] of [
    [{ urls: [article + 'destinations/nara-things-to-do'] }, 'ok'],
    [{}, 'empty'], [{ status: 'unavailable' }, 'unavailable'], [{ fail: true }, 'unavailable'],
  ]) {
    const { GET, POST, batches } = routes(options);
    const response = await GET(api('starters'));
    const { result } = await (await POST(call('starters'))).json();
    assert.equal(response.status, outcome === 'unavailable' ? 503 : 200);
    assert.deepEqual(result.structuredContent, await response.json());
    assert.deepEqual(batches, ['api_search', 'mcp_search'].map(event => [
      { event, source: 'claude', surface: 'starters', locale: 'zh-HK', outcome, content: '' },
    ]));
  }
});
