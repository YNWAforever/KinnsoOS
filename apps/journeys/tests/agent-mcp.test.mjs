import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { searchCatalog } from '../lib/agent-connect/catalog.ts';

const root = new URL('../', import.meta.url);
const catalogStub = `
  export async function searchCatalog(kind, query) {
    if (arguments.length !== 3) throw Error('unexpected search dependency');
    if (query.q === 'failure') throw Error('upstream fixture detail');
    const status = ['unavailable', 'partial'].includes(query.q) ? query.q : 'ready';
    const url = 'https://www.kinnso.ai/en/articles/destinations/cheap-things-to-do-taipei';
    return { kind, locale: query.locale, status, items: status === 'unavailable' ? [] : [
      { id: 'example', title: query.q || 'Example', city: 'Kyoto', url, sourceUrl: url,
        language: 'en', summary: 'Public source', attribution: 'Kinnso' },
    ].slice(0, query.limit) };
  }
`;

async function load(path, stubs = {}) {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL(path, root))],
    bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'public-route-fixtures', setup(builder) {
      builder.onResolve({ filter: /^(?:.*agent-connect\/catalog(?:\.ts)?|\.\/catalog(?:\.ts)?|@supabase\/ssr|next\/server|\.\/lib\/contracts\/capabilities)$/ },
        ({ path }) => path.includes('catalog') || Object.hasOwn(stubs, path)
          ? { path, namespace: 'fixture' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'fixture' },
        ({ path }) => ({ contents: stubs[path] ?? catalogStub }));
    } }],
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}

const site = 'https://kinnso-os.vercel.app';
const toolNames = ['kinnso_search_guides', 'kinnso_search_articles', 'kinnso_search_places', 'kinnso_search_starters'];

function rpc(method, params, id = 1) {
  return { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) };
}

function post(body, options = {}) {
  const { path = '/mcp', headers = {}, ...init } = options;
  return new Request(site + path, {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  });
}

function initializer(protocolVersion) {
  return rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'fixture', version: '1' } });
}

function call(args, name = toolNames[2]) {
  return rpc('tools/call', { name, arguments: args });
}

function environment(t, siteUrl) {
  const previous = process.env.KINNSO_SITE_URL;
  if (siteUrl === undefined) delete process.env.KINNSO_SITE_URL;
  else process.env.KINNSO_SITE_URL = siteUrl;
  t.after(() => {
    if (previous === undefined) delete process.env.KINNSO_SITE_URL;
    else process.env.KINNSO_SITE_URL = previous;
  });
}

test('stateless MCP round-trips negotiate supported versions and expose only four strict public tools', async () => {
  const route = await load('app/mcp/route.ts');
  for (const [requested, negotiated] of [
    ['2025-11-25', '2025-11-25'], ['2025-06-18', '2025-06-18'], ['1999-01-01', '2025-11-25'],
  ]) {
    const init = await route.POST(post(initializer(requested)));
    assert.equal(init.status, 200);
    assert.equal(init.headers.get('mcp-session-id'), null);
    assert.match(init.headers.get('content-type'), /^application\/json\b/);
    assert.equal(init.headers.get('cache-control'), 'no-store');
    const { result } = await init.json();
    assert.equal(result.protocolVersion, negotiated);
    assert.deepEqual(result.capabilities, { tools: {} });
    assert.equal(result.serverInfo.websiteUrl, site);

    const headers = { 'mcp-protocol-version': negotiated };
    const ready = await route.POST(post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { headers }));
    assert.equal(ready.status, 202);
    assert.equal(await ready.text(), '');
    const ping = await route.POST(post(rpc('ping', {}, 'ping-id'), { headers }));
    assert.deepEqual(await ping.json(), { jsonrpc: '2.0', id: 'ping-id', result: {} });
    const list = await route.POST(post(rpc('tools/list'), { headers }));
    const { result: { tools } } = await list.json();
    assert.deepEqual(tools.map(tool => tool.name), toolNames);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, 'object');
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.deepEqual(tool.inputSchema.properties.locale.enum, ['en', 'zh-HK', 'zh-tw', 'zh-cn', 'ja', 'ko', 'th']);
      assert.equal(tool.inputSchema.properties.q.maxLength, 120);
      assert.equal(tool.inputSchema.properties.limit.maximum, 10);
      assert.equal(tool.annotations.readOnlyHint, true);
      if (tool.name === 'kinnso_search_starters') {
        assert.match(tool.description, /\bplanUrl\b/);
        assert.match(tool.description, /\bstudioUrl\b/);
        assert.match(tool.description, /Opening either link .*saves nothing/);
      }
      assert.equal(tool.outputSchema.type, 'object');
      assert.equal(tool.outputSchema.additionalProperties, false);
      assert.deepEqual(tool.outputSchema.required, ['kind', 'locale', 'items', 'status', 'siteUrl']);
      const itemSchema = tool.outputSchema.properties.items.items;
      assert.equal(itemSchema.additionalProperties, false);
      assert.deepEqual(itemSchema.required, ['id', 'title', 'city', 'url', 'sourceUrl', 'language', 'summary', 'attribution']);
      if (tool.name === 'kinnso_search_starters') {
        assert.deepEqual(itemSchema.properties.planUrl, { type: 'string', format: 'uri' });
        assert.deepEqual(itemSchema.properties.studioUrl, { type: 'string', format: 'uri' });
        assert.deepEqual(Object.keys(itemSchema.properties).sort(), [...itemSchema.required, 'planUrl', 'studioUrl'].sort());
      } else {
        assert.equal(Object.hasOwn(itemSchema.properties, 'planUrl'), false, tool.name);
        assert.equal(Object.hasOwn(itemSchema.properties, 'studioUrl'), false, tool.name);
        assert.deepEqual(Object.keys(itemSchema.properties).sort(), [...itemSchema.required].sort());
      }
    }

    for (const kind of ['guides', 'articles', 'places']) {
      const request = call({ q: ' Kyoto ', locale: 'en', limit: 2 }, 'kinnso_search_' + kind);
      const { result: found } = await (await route.POST(post(request, { headers }))).json();
      assert.deepEqual(JSON.parse(found.content[0].text), found.structuredContent);
      assert.equal(found.structuredContent.kind, kind);
      assert.equal(found.structuredContent.items[0].title, 'Kyoto');
      assert.equal(found.structuredContent.siteUrl, site);
      assert.equal(found.structuredContent.items[0].sourceUrl, 'https://www.kinnso.ai/en/articles/destinations/cheap-things-to-do-taipei');
      for (const item of found.structuredContent.items) {
        assert.equal(Object.hasOwn(item, 'planUrl'), false);
        assert.equal(Object.hasOwn(item, 'studioUrl'), false);
      }
    }
  }
  const get = await route.GET(new Request(site + '/mcp', { headers: { accept: 'text/event-stream' } }));
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
});

test('MCP discovery and invocation agree on permitted query characters', async () => {
  const { POST } = await load('app/mcp/route.ts');
  const { result: { tools } } = await (await POST(post(rpc('tools/list')))).json();
  for (const tool of tools) {
    const pattern = new RegExp(tool.inputSchema.properties.q.pattern, 'u');
    for (const [q, accepted] of [
      ['', true], ['\u53F0\u5317', true], ['\u{1F4CD} Taipei', true],
      ['Taipei\nTaiwan', false], ['Taipei\n', false], ['Taipei\u0085', false],
      ['Taipei\u202E', false], ['Taipei\uD800', false],
    ]) {
      const result = await (await POST(post(call({ q }, tool.name)))).json();
      assert.equal(result.error?.code, accepted ? undefined : -32602, JSON.stringify(q));
      assert.equal(pattern.test(q), accepted, JSON.stringify(q));
    }
  }
});

test('MCP rejects invalid envelopes, write attempts, duplicate keys and oversized bodies', async () => {
  const { POST } = await load('app/mcp/route.ts');
  const malformed = [
    [call({ accountId: 'x' }), 200, -32602],
    [call({ q: 'a'.repeat(121) }), 200, -32602],
    [call({ q: null }), 200, -32602],
    [call({ locale: 'fr' }), 200, -32602],
    [call({ limit: '2' }), 200, -32602],
    [call({ limit: 1.5 }), 200, -32602],
    [call({ limit: 11 }), 200, -32602],
    [call({ limit: 0 }), 200, -32602],
    [call({}, 'kinnso_submit_draft'), 200, -32602],
    [call({}, 'constructor'), 200, -32602],
    [rpc('tools/list', { cursor: 'unexpected' }), 200, -32602],
    [rpc('tools/call', { name: toolNames[0], arguments: {}, token: 'fixture' }), 200, -32602],
    [rpc('resources/list'), 200, -32601],
    [[rpc('ping')], 400, -32600],
    [{ ...rpc('ping'), id: null }, 400, -32600],
    [{ ...rpc('ping'), extra: true }, 400, -32600],
    ['{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"kinnso_search_places","arguments":{"q":"a","\\u0071":"b"}}}', 400, -32600],
    ['{"jsonrpc":"2.0",', 400, -32700],
  ];
  for (const [body, status, code] of malformed) {
    const response = await POST(post(body, { headers: { cookie: 'session=fixture', authorization: 'Bearer fixture' } }));
    assert.equal(response.status, status, JSON.stringify(body).slice(0, 180));
    assert.equal((await response.json()).error.code, code);
    assert.equal(response.headers.get('set-cookie'), null);
  }
  const bytes = 'x'.repeat(70_000);
  const oversized = await POST(post(bytes, { headers: { 'content-length': String(bytes.length) } }));
  assert.equal(oversized.status, 413);
  const streamed = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(bytes)); controller.close(); },
  });
  assert.equal((await POST(post(streamed, { body: streamed, duplex: 'half' }))).status, 413);
  assert.equal((await POST(post(rpc('ping'), { headers: { 'content-type': 'text/plain' } }))).status, 415);
  assert.equal((await POST(post(rpc('ping'), { headers: { accept: 'text/event-stream' } }))).status, 406);
  assert.equal((await POST(post(rpc('ping'), { headers: { 'mcp-protocol-version': 'unknown' } }))).status, 400);
  assert.equal((await POST(post(rpc('ping'), { path: '/mcp?token=fixture' }))).status, 400);
});

test('public JSON and MCP use configured exact Origin and fail closed for invalid configuration', async t => {
  const [mcp, api] = await Promise.all([load('app/mcp/route.ts'), load('app/api/agent-catalog/route.ts')]);
  for (const [configured, origin, expected] of [
    [undefined, undefined, 200],
    [undefined, site, 200],
    [undefined, 'https://client.example.test', 403],
    [undefined, 'null', 403],
    [undefined, site + '/', 403],
    [undefined, site + ', ' + site, 403],
    ['https://client.example.test', 'https://client.example.test', 200],
    ['https://client.example.test', site, 403],
    ['https://broken.example.test/path', site, 403],
  ]) {
    await t.test(String(configured) + ' / ' + String(origin), async sub => {
      environment(sub, configured);
      const headers = { host: 'client.example.test', 'x-forwarded-host': 'client.example.test' };
      if (origin !== undefined) headers.origin = origin;
      assert.equal((await mcp.POST(post(rpc('ping'), { headers }))).status, expected);
      assert.equal((await api.GET(new Request(site + '/api/agent-catalog?kind=places', { headers }))).status, expected);
    });
  }
});

test('JSON and MCP share public search defaults, validation and safe source status', async () => {
  const [mcp, api] = await Promise.all([load('app/mcp/route.ts'), load('app/api/agent-catalog/route.ts')]);
  const get = (query, headers) => api.GET(new Request(site + '/api/agent-catalog' + query, { headers }));
  for (const query of [
    '', '?kind=trips', '?kind=places&kind=places', '?kind=places&q=a&%71=b',
    '?kind=places&token=fixture', '?kind=places&limit=01', '?kind=places&limit=11',
    '?kind=places&limit=1.0', '?kind=places&locale=fr', '?kind=places&q=%ff',
    '?kind=places&q=' + 'a'.repeat(121),
  ]) {
    const response = await get(query);
    assert.equal(response.status, 400, query.slice(0, 180));
    assert.equal((await response.json()).error.code, 'invalid_query');
  }
  assert.equal((await get('?kind=places&q=' + 'a'.repeat(4000))).status, 414);
  const headers = { cookie: 'session=fixture', authorization: 'Bearer fixture' };
  const defaults = await get('?kind=places', headers);
  assert.equal(defaults.status, 200);
  assert.equal(defaults.headers.get('cache-control'), 'no-store');
  assert.equal(defaults.headers.get('set-cookie'), null);
  const ready = await defaults.json();
  assert.equal(ready.locale, 'zh-HK');
  assert.equal(ready.siteUrl, site);
  assert.deepEqual((await (await mcp.POST(post(call(undefined), { headers }))).json()).result.structuredContent, ready);

  for (const term of ['partial', 'unavailable', 'failure']) {
    const response = await get('?kind=places&locale=en&limit=10&q=' + term);
    assert.equal(response.status, term === 'partial' ? 200 : 503);
    const body = await response.json();
    assert.equal(body.status, term === 'partial' ? 'partial' : 'unavailable');
    assert.equal(body.error?.code, term === 'partial' ? undefined : 'source_unavailable');
    assert.ok(!JSON.stringify(body).includes('upstream fixture detail'));
    const { result } = await (await mcp.POST(post(call({ locale: 'en', limit: 10, q: term })))).json();
    assert.deepEqual(result.structuredContent, body);
    assert.deepEqual(JSON.parse(result.content[0].text), body);
    assert.equal(result.isError, term === 'partial' ? undefined : true);
  }
});

test('the protocol harness uses only the receiving endpoint’s registered tools', async () => {
  const { createMcpHandler } = await load('lib/agent-connect/protocol.ts');
  const handler = createMcpHandler({
    env: {},
    serverInfo: { name: 'fixture-inbox', version: '1', websiteUrl: site },
    tools: [{
      definition: { name: 'fixture_submit', description: 'Fixture only', inputSchema: { type: 'object' } },
      invoke(args) {
        return { content: [{ type: 'text', text: JSON.stringify(args) }] };
      },
    }],
  });
  const { result: { tools } } = await (await handler(post(rpc('tools/list')))).json();
  assert.deepEqual(tools.map(tool => tool.name), ['fixture_submit']);
  const found = await handler(post(call({ id: 'fixture' }, 'fixture_submit')));
  assert.equal((await found.json()).result.content[0].text, '{"id":"fixture"}');
  assert.equal((await (await handler(post(call({})))).json()).error.code, -32602);
});

test('proxy bypasses cookie refresh only on exact external endpoints', async () => {
  const response = () => ({ headers: new Headers(), cookies: { getAll: () => [] } });
  const { proxy } = await load('proxy.ts', {
    '@supabase/ssr': 'export function createServerClient() { return { auth: { getUser: globalThis.__agentProxyRefresh } }; }',
    './lib/contracts/capabilities': 'export function backendTarget() { return { origin: "https://backend.example.test", key: "fixture" }; }',
    'next/server': 'export function after() { throw new Error("unexpected measurement in fixture"); } export const NextResponse = { next(options) { return globalThis.__agentProxyFixture(options); } };',
  });
  let refreshes = 0;
  globalThis.__agentProxyFixture = options => ({ ...response(), options });
  globalThis.__agentProxyRefresh = async () => { refreshes++; };
  try {
    const request = path => ({ nextUrl: new URL(site + path), headers: new Headers(), method: 'POST' });
    for (const path of ['/mcp', '/mcp/inbox', '/api/agent-catalog', '/mcp/?x=1']) {
      const result = await proxy(request(path));
      assert.equal(result.options, undefined, path);
    }
    const measure=request('/api/telemetry/discovery');
    measure.headers.set('cookie','session=private; __Host-kinnso-discovery=v1:denied; kinnso-analytics-consent=v1:denied');
    measure.headers.set('authorization','fixture');
    const forwarded=(await proxy(measure)).options.request.headers;
    assert.equal(forwarded.has('authorization'),false);
    assert.equal(forwarded.get('cookie'),'__Host-kinnso-discovery=v1:denied; kinnso-analytics-consent=v1:denied');
    assert.equal(refreshes, 0);
    for (const path of ['/api/mcp', '/api/agent-catalogue', '/mcp/inboxes', '/en/mcp']) {
      const result = await proxy(request(path));
      assert.ok(result.options?.request.headers.has('x-kinnso-locale'), path);
      assert.equal(result.headers.get('cache-control'), 'private, no-store');
    }
    assert.equal(refreshes, 4);
  } finally {
    delete globalThis.__agentProxyFixture;
    delete globalThis.__agentProxyRefresh;
  }
});

test('portable skill examples validate against the shared draft contract', async () => {
  const { assertAgentDraftPreviewLength, parseAgentDraft, draftSchema } = await load('lib/agent-connect/draft.ts');
  const { referencesFor } = await load('lib/agent-connect/references.ts');
  const sourceUrls = referencesFor('en').articles.map(article => article.sourceUrl);
  for (const kind of ['trip', 'guide']) {
    const text = await readFile(new URL('public/skills/kinnso-' + kind + '/SKILL.md', root), 'utf8');
    assert.match(text, new RegExp('^---\\nname: kinnso-' + kind + '\\ndescription: [^\\n]+\\n'));
    const example = JSON.parse(text.match(/^\x60{3}json\n([\s\S]*?)^\x60{3}/m)[1]);
    assert.deepEqual(parseAgentDraft(example), example);
    assert.equal(example.kind, kind);
    assert.match(text, /[?&]q=Taipei&/);
    assert.ok(text.includes('kinnso_search_starters'));
    assert.ok(text.includes('/api/agent-catalog?kind=starters&locale=ja&q=KLCC&limit=5'));
    assert.ok(text.includes('sourceUrl') && text.includes('Kinnso') && text.includes('Studio'));
    const guidance = text.replaceAll('`', '');
    assert.doesNotMatch(guidance, /Offer the returned url as a link to Studio/);
    assert.match(guidance, /Offer planUrl as Plan my trip when the person wants to consider or customize the route personally/);
    assert.match(guidance, /Offer studioUrl as Create a private guide when the (?:creator|person) wants to write a (?:creator )?guide/);
    const firstOffer = guidance.match(/Offer (planUrl|studioUrl)\b/)[1];
    assert.equal(firstOffer, kind === 'trip' ? 'planUrl' : 'studioUrl', kind);
    assert.match(guidance, /studioUrl equals the legacy url/);
    assert.match(guidance, /Opening either link .*saves nothing/);
    assert.ok(example.stops.every(stop => sourceUrls.includes(stop.sourceUrl)));
  }
  assert.doesNotThrow(() => assertAgentDraftPreviewLength('a'.repeat(8000)));
  assert.throws(() => assertAgentDraftPreviewLength('a'.repeat(8001)), /agent_draft_preview_too_long/);
  assert.equal(draftSchema.additionalProperties, false);
  assert.deepEqual(draftSchema.properties.kind.enum, ['trip', 'guide']);
  assert.equal(draftSchema.properties.stops.maxItems, 10);
  const draft = { version: 1, kind: 'trip', title: ' A walk ', city: 'Kyoto', summary: 'Review this',
    stops: [{ name: 'Park', note: 'Check hours' }] };
  assert.equal(parseAgentDraft(draft).title, 'A walk');
  for (const change of [
    { version: '1' }, { kind: 'booking' }, { title: '' }, { title: '   ' }, { title: '\u202Ewalk' },
    { title: '\tWalk' }, { title: 'Walk\n' }, { title: 'a'.repeat(121) }, { city: 'a'.repeat(81) },
    { summary: 'a'.repeat(1001) }, { extra: true }, { stops: [] }, { stops: Array(11).fill(draft.stops[0]) },
    { stops: [{ name: 'a'.repeat(121), note: 'ok' }] }, { stops: [{ name: 'Park', note: 'a'.repeat(361) }] },
    { stops: [{ ...draft.stops[0], extra: true }] }, { stops: [{ ...draft.stops[0], sourceUrl: undefined }] },
  ]) assert.throws(() => parseAgentDraft({ ...draft, ...change }), /invalid_agent_draft/);
});

test('draft link schema and parser reject malformed or unsafe source URLs', async () => {
  const { parseAgentDraft, draftSchema } = await load('lib/agent-connect/draft.ts');
  const schema = draftSchema.properties.stops.items.properties.sourceUrl;
  const pattern = new RegExp(schema.pattern, 'u');
  const withSource = sourceUrl => ({
    version: 1, kind: 'trip', title: 'A walk', city: 'Kyoto', summary: 'Review this',
    stops: [{ name: 'Park', note: 'Check hours', sourceUrl }],
  });

  for (const url of [
    'http://www.kinnso.ai/en/g/walk', 'https://www.kinnso.ai:443/en/g/walk', 'https://www.kinnso.ai./en/g/walk',
    'https://www.kinnso.ai.evil.test/en/g/walk', 'https://user@www.kinnso.ai/en/g/walk',
    'https://www.kinnso.ai/en/g/walk?', 'https://www.kinnso.ai/en/g/walk#',
    'https://www.kinnso.ai/en/g/%2e%2e/destinations/walk', 'https://www.kinnso.ai/en/g/%2Fwalk',
    'https://www.kinnso.ai/en/g/%252Fwalk', 'https://www.kinnso.ai/en/g/%77alk',
    'https://www.kinnso.ai/en/g/%FF', 'https://www.kinnso.ai/en/g/%E2%80%AEwalk',
    'https://www.kinnso.ai/en/g/\u202Ewalk', 'https://www.kinnso.ai/en/g/%D8%9Cwalk',
    'https://www.kinnso.ai/en/g/%E2%81%A9walk', 'https://www.kinnso.ai/en/g/%C2%80walk',
    'https://www.kinnso.ai/en/g/%E4%BA', 'https://www.kinnso.ai/en/g/%E0%80%AFwalk',
    'https://www.kinnso.ai/en/g/%ED%A0%80walk', 'https://www.kinnso.ai/en/g/%F4%90%80%80walk',
    'https://www.kinnso.ai/en/g/%e4%ba%ac',
    'https://www.kinnso.ai/en/g/walk\\extra', 'https://www.kinnso.ai/en/g/walk\n',
    'https://www.kinnso.ai/en/workroom/walk', 'https://www.kinnso.ai/fr/g/walk',
    'https://www.kinnso.ai/en/g/' + 'a'.repeat(180),
  ]) {
    assert.throws(() => parseAgentDraft(withSource(url)), /invalid_agent_draft/, url);
    assert.equal([...url].length <= schema.maxLength && pattern.test(url), false, url);
  }
  for (const url of [
    'https://www.kinnso.ai/zh-hk/articles/destinations/kyoto',
    ' https://kinnso-os.vercel.app/zh-HK/g/field-notes ',
    'https://kinnso-os.vercel.app/en/destinations/\u4EAC\u90FD',
    'https://www.kinnso.ai/en/attractions/\u{20BB7}\u91CE',
    'https://www.kinnso.ai/en/g/caf%C3%A9',
    'https://www.kinnso.ai/en/g/%F0%A0%AE%B7%E9%87%8E',
  ]) {
    assert.equal([...url].length <= schema.maxLength && pattern.test(url), true, url);
    assert.equal(parseAgentDraft(withSource(url)).stops[0].sourceUrl, url.trim());
  }
  const symbolSlug = 'https://www.kinnso.ai/en/g/%F0%9F%93%8D';
  assert.ok(pattern.test(symbolSlug));
  assert.throws(() => parseAgentDraft(withSource(symbolSlug)), /invalid_agent_draft/);
  assert.equal(schema.format, undefined);
});

test('a catalogue article URL can be copied directly into a draft', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-12T12:00:00Z') });
  const { parseAgentDraft, draftSchema } = await load('lib/agent-connect/draft.ts');
  const slug = '\u4EAC\u90FD';
  const sourceUrl = 'https://www.kinnso.ai/ja/articles/destinations/%E4%BA%AC%E9%83%BD';
  const result = await searchCatalog('articles', { locale: 'ja', q: slug, limit: 1 }, {
    KINNSO_SUPABASE_URL: 'https://approved.supabase.co',
    KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://approved.supabase.co',
    KINNSO_LEGACY_AUTH_ORIGIN: 'https://approved.supabase.co',
    KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
    KINNSO_AGENT_REFERENCE_MODE: 'mirror',
    KINNSO_AGENT_VERIFIED_ARTICLE_SOURCES: JSON.stringify({
      expiresAt: '2026-12-20T00:00:00Z', sources: [{ id: 701, locale: 'ja', url: sourceUrl }],
    }),
  }, async input => {
    const url = new URL(input);
    assert.equal(url.pathname, '/rest/v1/articles');
    assert.ok(url.searchParams.get('legacy_post_id').slice(4, -1).split(',').includes('701'));
    return Response.json([{
      id: '4d9605d3-15cd-4f01-8bd8-d7f40e680701',
      legacy_post_id: 701, category: 'destination', url: slug, is_coupon: false,
      published_at: '2024-01-01T00:00:00Z', deleted_at: null, end_at: null,
      article_translations: [{ locale: 'ja', title: slug, summary: 'Public article' }],
    }]);
  });
  assert.equal(result.status, 'ready');
  const [article] = result.items;
  assert.equal(article.url, 'https://kinnso-os.vercel.app/ja/articles/destinations/%E4%BA%AC%E9%83%BD');
  assert.equal(article.sourceUrl, sourceUrl);
  assert.equal(Object.hasOwn(article, 'planUrl'), false);
  assert.equal(Object.hasOwn(article, 'studioUrl'), false);
  const sourceSchema = draftSchema.properties.stops.items.properties.sourceUrl;
  const pattern = new RegExp(sourceSchema.pattern, 'u');
  for (const copiedUrl of [article.url, article.sourceUrl]) {
    const draft = {
      version: 1, kind: 'trip', title: 'A walk', city: 'Kyoto', summary: 'Review this',
      stops: [{ name: 'Park', note: 'Check hours', sourceUrl: copiedUrl }],
    };
    assert.deepEqual(parseAgentDraft(draft), draft);
    assert.ok(pattern.test(copiedUrl));
  }
});

test('published query and draft patterns compile and validate in Python re', async () => {
  const { POST } = await load('app/mcp/route.ts');
  const { draftSchema } = await load('lib/agent-connect/draft.ts');
  const { result: { tools: [tool] } } = await (await POST(post(rpc('tools/list')))).json();
  const { title, stops } = draftSchema.properties;
  const fixtures = [
    ['query', tool.inputSchema.properties.q.pattern, [
      ['', true], ['Taipei', true], ['\u53F0\u5317', true], ['\u{1F4CD} Taipei', true],
      ['Taipei\n', false], ['Taipei\u0085', false], ['Taipei\u202E', false], ['Taipei\uD800', false],
    ]],
    ['title', title.pattern, [[' A walk ', true], [' ', false], ['Walk\n', false], ['\u202Ewalk', false]]],
    ['sourceUrl', stops.items.properties.sourceUrl.pattern, [
      ['https://www.kinnso.ai/en/g/walk', true],
      ['https://www.kinnso.ai/ja/articles/destinations/%E4%BA%AC%E9%83%BD', true],
      ['https://www.kinnso.ai/ja/articles/destinations/\u4EAC\u90FD', true],
      ['https://www.kinnso.ai/en/g/%FF', false],
      ['https://www.kinnso.ai/en/g/%E2%80%AEwalk', false],
      ['https://www.kinnso.ai/en/g/%C2%80walk', false],
      ['https://www.kinnso.ai/en/g/walk\n', false],
    ]],
  ];
  const python = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', `
import json
import re
import sys

for name, pattern, cases in json.load(sys.stdin.buffer):
    compiled = re.compile(pattern)
    for value, expected in cases:
        assert bool(compiled.search(value)) == expected, (name, ascii(value), expected)
`], { input: JSON.stringify(fixtures), encoding: 'utf8' });
  assert.ifError(python.error);
  assert.equal(python.status, 0, python.stderr);
});

test('portable skills declare an instruction version as a metadata string', async () => {
  for (const kind of ['trip', 'guide']) {
    const text = await readFile(new URL('public/skills/kinnso-' + kind + '/SKILL.md', root), 'utf8');
    const frontmatter = text.match(/^---\n([\s\S]+?)\n---/)[1];
    assert.match(frontmatter, /^  version: "1\.3\.0"$/m);
    assert.match(frontmatter, /^metadata:\n {2}version: ["']\d+\.\d+\.\d+["']$/m, kind);
  }
});
