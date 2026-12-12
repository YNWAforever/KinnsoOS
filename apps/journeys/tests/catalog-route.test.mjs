import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const bundled = await build({
  entryPoints: [fileURLToPath(new URL('../app/api/catalog/route.ts', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { GET } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const approved = {
  KINNSO_ENVIRONMENT: 'production',
  KINNSO_SUPABASE_URL: 'https://example.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://example.supabase.co',
  KINNSO_LEGACY_AUTH_ORIGIN: 'https://example.supabase.co',
};

function setEnvironment(t, overrides = {}) {
  const values = { ...approved, ...overrides };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

test('catalog HTTP route retains the approved shared identity configuration', async t => {
  setEnvironment(t);
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://example.supabase.co');
    assert.equal(url.pathname, '/rest/v1/guides');
    assert.equal(url.searchParams.get('status'), 'eq.published');
    assert.equal(options.headers.apikey, 'sb_publishable_test');
    return Response.json([]);
  });
  const response = await GET(new Request('https://journeys.example/api/catalog'));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).items, []);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('catalog HTTP route fails closed for mismatched or missing identity approval', async t => {
  for (const overrides of [
    { KINNSO_APPROVED_SUPABASE_ORIGIN: undefined },
    { KINNSO_LEGACY_AUTH_ORIGIN: 'https://different.supabase.co' },
    { KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test' },
  ]) {
    await t.test(JSON.stringify(Object.keys(overrides)), async sub => {
      setEnvironment(sub, overrides);
      sub.mock.method(globalThis, 'fetch', async () => { throw new Error('Unapproved backend must not be contacted'); });
      const response = await GET(new Request('https://journeys.example/api/catalog'));
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { status: 'unconfigured', code: 'catalog_not_configured' });
    });
  }
});

const original = {
  id: '10000000-0000-4000-8000-000000000001',
  slug: 'considerate-higashiyama-walk',
  title: 'A Considerate Higashiyama Walk: Kiyomizu-dera to Yasaka Shrine',
  city: 'Kyoto',
  summary: 'A walk through the historic streets.',
  cover_url: 'https://cdn.kinnso.ai/higashiyama.jpg',
  creator_handle: 'field-notes',
  creator_name: 'Field Notes Studio',
  published_at: '2026-11-13T00:00:00Z',
};
const chineseTitle = '從清水寺步行至八坂神社，做個體諒街坊的東山訪客';
const partialTitle = '體諒街坊';
const card = {
  id: original.id, slug: original.slug, title: chineseTitle, city: '京都', summary: original.summary,
  cover: original.cover_url, creator: original.creator_name, creatorHandle: original.creator_handle,
  publishedAt: original.published_at,
};

function anyClause(row, expression) {
  const clauses = expression.matchAll(/(title|summary|city|creator_name)\.(eq|ilike)\.("(?:\\.|[^"\\])*"|[^,()]+)/g);
  return [...clauses].some(([, column, operator, literal]) => {
    const value = literal.startsWith('"') ? JSON.parse(literal) : literal;
    return operator === 'eq' ? row[column] === value
      : row[column].toLowerCase().includes(value.slice(1, -1).toLowerCase());
  });
}

// Model the anonymous PostgREST projection, filters, ordering and range. Returning
// only selected columns makes the route exercise its real native card mapping.
function catalogBackend(t, rows, ranked = []) {
  setEnvironment(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    const params = url.searchParams;
    const headers = new Headers(options.headers);
    calls.push(url);
    assert.equal(url.origin, approved.KINNSO_APPROVED_SUPABASE_ORIGIN);
    assert.equal(headers.get('apikey'), approved.KINNSO_SUPABASE_PUBLISHABLE_KEY);
    assert.equal(options.cache, 'no-store');
    if (url.pathname === '/rest/v1/rpc/search_kinnso_catalog') {
      assert.equal(options.method, 'POST');
      const { p_offset, p_limit } = JSON.parse(options.body);
      return Response.json(ranked.slice(p_offset, p_offset + p_limit));
    }
    assert.equal(url.pathname, '/rest/v1/guides');
    assert.equal(headers.get('authorization'), null);
    assert.equal(params.get('status'), 'eq.published');
    const select = params.get('select').split(',');
    const active = select.some(field => field.includes('creators!inner('));
    if (active) {
      assert.equal(params.get('creators.status'), 'eq.active');
      assert.equal(params.get('creators.public_profile'), 'not.is.null');
    }
    const limit = Number(params.get('limit'));
    assert.ok(limit >= 1 && limit <= 13);
    if (limit > 1) assert.equal(params.get('order'), 'published_at.desc.nullslast,id.asc');
    const city = params.get('city');
    const cities = city?.startsWith('in.(') ? city.slice(4, -1).split(',').map(v => v.replace(/^"|"$/g, '')) : [];
    const visible = rows.filter(row => {
      if (row.roleVisible === false || row.status === 'draft') return false;
      if (active && (row.active === false || row.publicProfile === false)) return false;
      if (city && !(cities.length ? cities.includes(row.city) : row.city === city.slice(3).replace(/^"|"$/g, ''))) return false;
      return ['or', 'and'].every(key => !params.has(key) || anyClause(row, params.get(key)));
    }).sort((a, b) => b.published_at.localeCompare(a.published_at) || a.id.localeCompare(b.id));
    const offset = Number(params.get('offset') ?? 0);
    return Response.json(visible.slice(offset, offset + limit).map(row =>
      Object.fromEntries(select.filter(field => Object.hasOwn(row, field)).map(field => [field, row[field]]))));
  });
  return calls;
}

async function search(params = {}, language = 'zh-HK') {
  const response = await GET(new Request('https://journeys.example/api/catalog?' + new URLSearchParams(params), {
    headers: { 'x-kinnso-catalog-language': language },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

test('native catalog finds the displayed Hong Kong Chinese title, substring and exact city', async t => {
  const calls = catalogBackend(t, [original]);
  const displayed = await search();
  assert.deepEqual(displayed, { status: 'ready', items: [card], hasMore: false,
    query: { page: 1, pageSize: 12, q: '', city: '' } });
  for (const params of [
    { q: displayed.items[0].title }, { q: partialTitle }, { city: displayed.items[0].city },
    { q: partialTitle, city: '京都' }, { q: partialTitle, city: 'Kyoto' }, { q: 'historic', city: '京都' },
  ]) {
    const before = calls.length;
    const result = await search(params);
    assert.deepEqual(result.items, [card], JSON.stringify(params));
    assert.equal(result.hasMore, false);
    assert.equal(result.query.city, params.city ?? '');
    assert.ok(calls.length - before <= 2);
  }
  assert.deepEqual((await search({ q: partialTitle, city: 'Osaka' })).items, []);
  assert.deepEqual((await search({ q: 'Osaka', city: '京都' })).items, []);
});

test('combined original and translated matches paginate after public visibility checks', async t => {
  const visible = Array.from({ length: 15 }, (_, i) => ({
    ...original, id: 'visible-' + String(i).padStart(2, '0'), slug: 'walk-' + i,
    title: i % 2 ? original.title : partialTitle + ' ' + i, city: i % 3 ? 'Kyoto' : '京都',
  }));
  const hidden = [{ status: 'draft' }, { active: false }, { publicProfile: false }, { roleVisible: false },
    { city: 'Osaka' }, { title: 'A revised unrelated title' }];
  catalogBackend(t, [...hidden.map((row, i) => ({ ...original, ...row, id: 'hidden-' + i })), ...visible]);
  const params = { q: partialTitle, city: '京都' };
  const first = await search(params);
  const second = await search({ ...params, page: '2' });
  assert.deepEqual(first.items.map(item => item.id), visible.slice(0, 12).map(row => row.id));
  assert.equal(first.hasMore, true);
  assert.deepEqual(second.items.map(item => item.id), visible.slice(12).map(row => row.id));
  assert.equal(second.hasMore, false);
  assert.deepEqual(second.query, { ...params, pageSize: 12, page: 2 });
});

test('native original searches keep RPC ranking and original-only records stay readable', async t => {
  const second = { ...original, id: 'second', slug: 'second-walk', title: 'Higashiyama temple walk' };
  const calls = catalogBackend(t, [original, second], [second, original]);
  const ranked = await search({ q: original.title });
  assert.deepEqual(ranked.items.map(item => item.id), [second.id, original.id]);
  assert.equal(ranked.items[1].title, chineseTitle);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, '/rest/v1/rpc/search_kinnso_catalog');
  assert.deepEqual((await search({ q: 'Higashiyama', city: 'Kyoto' })).items.map(item => item.id), [original.id, second.id]);
  assert.equal((await search({ city: 'Kyoto' }, 'en')).items[0].title, original.title);
});

test('native English title and city readings match their published Chinese source fields', async t => {
  const row = { ...original, title: '中環街市半山散步路線', city: '中環至半山（合成示範）（合成示範）' };
  catalogBackend(t, [row]);
  const [display] = (await search({}, 'en')).items;
  assert.equal(display.title, 'A Walk from Central Market towards Mid-Levels');
  assert.equal(display.city, 'Central to Mid-Levels (Synthetic Demo) (Synthetic Demo)');
  assert.deepEqual((await search({ q: 'Central Market', city: display.city }, 'en')).items, [display]);
});

test('a translated dictionary hit without an eligible source keeps the original ranked results', async t => {
  const first = { ...original, id: 'ranked-first', title: 'Riverside temples' };
  const second = { ...original, id: 'ranked-second', title: 'Riverside walks' };
  const calls = catalogBackend(t, [second, first, { ...original, status: 'draft' }], [first, second]);
  const result = await search({ q: partialTitle + ' riverside' });
  assert.deepEqual(result.items.map(item => item.id), [first.id, second.id]);
  assert.deepEqual(calls.map(url => url.pathname), ['/rest/v1/guides', '/rest/v1/rpc/search_kinnso_catalog']);
  assert.equal(calls[0].searchParams.get('limit'), '1');
});
