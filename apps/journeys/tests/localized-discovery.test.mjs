import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { renderToStaticMarkup } from 'react-dom/server';
import { DiscoveryLimit, discoveryHref, discoveryQuery, readDiscoveryMerchants } from '../lib/seo/localized-discovery.ts';
import { discoveryLabels } from '../lib/seo/localized-discovery-labels.ts';
import { readingOf, readingsFor } from '../lib/seo/catalogue-readings/server.ts';
import sources from '../lib/seo/catalogue-readings/source.json' with { type: 'json' };
import { readPublicCreator } from '../lib/seo/public-creator.ts';
import { readPublicGuidePage } from '../lib/seo/guide-publication.ts';
import { readPublicMerchant } from '../lib/seo/public-merchants.ts';
import { contentLanguage } from '../lib/seo/public-language.ts';

const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../lib/seo/LocalizedDiscovery.tsx', import.meta.url))],
  bundle: true, platform: 'node', packages: 'external', format: 'cjs', jsx: 'automatic', write: false,
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, compiled, compiled.exports);
const { LocalizedDiscovery, localizedDiscoveryTitle, localizedDiscoveryDescription } = compiled.exports;

const env = {
  KINNSO_SUPABASE_URL: 'https://approved.supabase.co',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://approved.supabase.co',
  KINNSO_LEGACY_AUTH_ORIGIN: 'https://approved.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
};
const id = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const timestamp = '2026-01-01T00:00:00Z';
const author = {
  id: id(80), handle: 'current-author', display_name: '野帳 Studio', bio: 'A field notebook from the author.',
  status: 'active', public_profile: {}, is_listed: false, created_at: timestamp, avatar_path: null,
};
const guide = {
  id: id(41), title: sources['guide.higashiyama.title'], summary: sources['guide.higashiyama.summary'],
  creator_id: author.id, creator_handle: 'former-handle', creator_name: author.display_name, city: 'Kyoto',
  cover_url: null, published_at: timestamp, status: 'published', saves_count: 3,
};
const merchant = {
  id: id(90), slug: 'stable-merchant', company_name: sources['merchant.pilot-demo-shop.title'],
  tagline: sources['merchant.pilot-demo-shop.text1'], city: 'Kyoto', created_at: timestamp, logo_url: null, website_url: null,
};
const destination = {
  slug: 'kyoto', name: 'Kyoto', match_terms: ['Kyoto'], guide_count: 1, experience_count: 0,
  description: null, hero_image_url: null, latest_published_at: timestamp,
};

function publicDb(t, overrides = {}) {
  for (const [name, value] of Object.entries(env)) {
    const before = process.env[name];
    process.env[name] = value;
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  const tables = {
    creators: [author], guides: [guide], destination_index: [destination], merchant_public_profiles: [merchant], ...overrides,
  };
  const calls = [];
  const transport = async (input, options) => {
    const url = new URL(input);
    const params = url.searchParams;
    assert.equal(url.origin, env.KINNSO_APPROVED_SUPABASE_ORIGIN);
    const headers = new Headers(options.headers);
    assert.equal(headers.get('apikey'), env.KINNSO_SUPABASE_PUBLISHABLE_KEY);
    assert.equal(headers.get('authorization'), null);
    assert.equal(options.cache, 'no-store');
    calls.push(url);
    if (url.pathname === '/rest/v1/rpc/kinnso_guide') {
      const item = tables.guides.find(row => row.id === JSON.parse(options.body).p_guide_id && row.status === 'published');
      return Response.json({ kind: 'summary', id: item.id, title: item.title, summary: item.summary, destinationId: null });
    }
    assert.equal(options.method, 'GET');
    const table = url.pathname.replace('/rest/v1/', '');
    assert.ok(Object.hasOwn(tables, table), table);
    if (tables[table] === null) return new Response(null, { status: 503 });
    if (table === 'guides') assert.equal(params.get('status'), 'eq.published');
    if (table === 'creators') {
      assert.equal(params.get('status'), 'eq.active');
      assert.equal(params.get('public_profile'), 'not.is.null');
      assert.ok(!params.get('select').includes('public_profile'));
    }
    let rows = tables[table].filter(row => [...params].every(([key, filter]) => {
      if (filter === 'not.is.null') return row[key] != null;
      if (filter.startsWith('eq.')) return row[key] === filter.slice(3);
      if (key === 'or') return filter.slice(1, -1).split(',').some(clause => {
        const pattern = /^city\.ilike\.\*([\p{L}\p{N}]+)\*$/u.exec(clause);
        return pattern && row.city.toLowerCase().includes(pattern[1].toLowerCase());
      });
      if (filter.startsWith('ilike.')) return row[key].toLowerCase().startsWith(filter.slice(6, -1).toLowerCase());
      if (filter.startsWith('in.(')) return filter.slice(4, -1).split(',').includes(row[key]);
      return true;
    }));
    if (params.get('order')?.startsWith('saves_count.desc')) rows = rows.toSorted((a, b) => b.saves_count - a.saves_count);
    const offset = Number(params.get('offset') ?? 0);
    const fields = params.get('select').split(',');
    const range = headers.get('prefer') === 'count=exact' ? { 'content-range': (rows.length ? '0-0/' : '*/') + rows.length } : {};
    return Response.json(rows.slice(offset, offset + Number(params.get('limit'))).map(row =>
      Object.fromEntries(fields.map(field => [field, row[field]]))), { headers: range });
  };
  t.mock.method(globalThis, 'fetch', transport);
  return { calls, transport };
}

const render = async (locale, path, searchParams = {}, embedded = false) =>
  renderToStaticMarkup(await LocalizedDiscovery({ locale, path, searchParams, embedded }));
// Image preloads also carry href. Only the page's navigable links have locale paths.
const links = html => [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&'));

test('each entry uses its reviewed heading and visible description; native directory embeds compose with an existing h1', async t => {
  publicDb(t);
  for (const locale of ['ja', 'ko', 'th', 'zh-cn', 'zh-tw', 'en', 'zh-HK']) {
    const native = locale === 'en' || locale === 'zh-HK';
    for (const path of native ? ['creators', 'merchants'] : ['', 'explore', 'creators', 'merchants']) {
      const html = await render(locale, path, {}, native);
      const copy = discoveryLabels[locale];
      const title = path ? copy[path].heading : copy.titles[''];
      assert.ok(html.includes(title));
      assert.ok(!html.includes('role="alert"'), locale + '/' + path);
      assert.equal((html.match(/<h1\b/g) || []).length, native ? 0 : 1);
      if (native) assert.match(html, /<h2 id="discovery-heading">/);
      assert.ok(html.includes('lang="' + contentLanguage(locale) + '"'));
      assert.equal(localizedDiscoveryTitle(locale, path), copy.titles[path]);
      const intro = localizedDiscoveryDescription(locale, path);
      assert.ok(html.includes(intro.replaceAll("'", '&#x27;').replaceAll('& ', '&amp; ')));
      assert.ok(links(html).every(href => href.startsWith('/' + locale + '/')));
      if (!path) assert.ok(html.includes('action="/' + locale + '/explore"'));
    }
  }
});

test('searches published titles, translated cities and creator handles and opens the canonical detail readers', async t => {
  const { transport } = publicDb(t);
  const readings = await readingsFor('ja', [guide, merchant]);
  const title = readingOf(guide.title, readings);
  const city = readingOf(guide.city, readings);
  assert.notEqual(title, guide.title);
  assert.notEqual(city, guide.city);
  for (const q of [title, guide.title, 'current-author', 'former-handle', city]) {
    const html = await render('ja', 'explore', { q, destination: 'kyoto', city });
    assert.ok(links(html).includes('/ja/g/' + guide.id), q);
    assert.ok(links(html).includes('/ja/c/current-author'));
    assert.ok(!links(html).includes('/ja/c/former-handle'));
    assert.ok(html.includes('value="kyoto"'));
    assert.ok(html.includes('<span lang="ja">' + city + '</span>'));
  }
  const profiles = await render('ja', 'creators', { q: '@current-author' });
  assert.ok(links(profiles).includes('/ja/c/current-author'));
  assert.ok(profiles.includes('<span lang="">野帳 Studio</span>'));
  const merchantName = readingOf(merchant.company_name, readings);
  const shops = await render('ja', 'merchants', { q: merchantName });
  assert.ok(links(shops).includes('/ja/m/stable-merchant'));
  assert.ok(shops.includes(merchantName));
  assert.equal((await readPublicGuidePage(guide.id, env, transport)).id, guide.id);
  assert.equal((await readPublicCreator('current-author', env, transport)).handle, author.handle);
  assert.equal((await readPublicMerchant('stable-merchant', env, transport)).id, merchant.id);
});

test('page boundaries follow visibility and search, preserve filters, and keep the most-saved order', async t => {
  const paused = { ...author, id: id(81), handle: 'paused', status: 'paused' };
  const visible = Array.from({ length: 14 }, (_, i) => ({
    ...guide, id: id(21 + i), title: '茶屋 ' + i, summary: '京都散策', saves_count: i,
  }));
  const hidden = Array.from({ length: 20 }, (_, i) => ({
    ...guide, id: id(i + 1), title: 'Hidden tea route', creator_id: paused.id, saves_count: 100,
  }));
  const draft = { ...guide, status: 'draft', title: 'Draft tea route', id: id(99) };
  publicDb(t, { creators: [author, paused], guides: [...hidden, ...visible, draft] });
  const filters = { q: '"茶屋" -夜', destination: 'kyoto', city: 'Kyoto', sort: 'most-saved' };
  const first = await render('ja', 'explore', filters);
  const guideLinks = html => links(html).filter(href => href.startsWith('/ja/g/'));
  assert.deepEqual(guideLinks(first), visible.toReversed().slice(0, 12).map(item => '/ja/g/' + item.id));
  const next = links(first).find(href => href.includes('page=2'));
  assert.deepEqual(Object.fromEntries(new URL(next, 'https://example.test').searchParams), { ...filters, page: '2' });
  const second = await render('ja', 'explore', { ...filters, page: '2' });
  assert.deepEqual(guideLinks(second), ['/ja/g/' + visible[1].id, '/ja/g/' + visible[0].id]);
  assert.ok(links(second).includes(discoveryHref('ja', 'explore', discoveryQuery('explore', filters))));
  await assert.rejects(render('ja', 'explore', { ...filters, page: '3' }), /404/);
});

test('the directory includes listed overrides and published authors only, and counts every published guide', async t => {
  const pinned = { ...author, id: id(82), handle: 'pinned', display_name: null, is_listed: true };
  const noGuides = { ...pinned, id: id(83), handle: 'unlisted', is_listed: false };
  const hidden = { ...pinned, id: id(84), handle: 'hidden-profile', public_profile: null };
  const many = Array.from({ length: 131 }, (_, i) => ({ ...guide, id: id(200 + i) }));
  const { calls } = publicDb(t, { creators: [pinned, noGuides, hidden, author], guides: [...many, { ...guide, creator_id: noGuides.id, status: 'draft' }] });
  const html = await render('en', 'creators', {}, true);
  assert.deepEqual(links(html), ['/en/c/pinned', '/en/c/current-author']);
  assert.ok(html.includes(discoveryLabels.en.creators.count.replace('{count}', '131')));
  assert.equal(calls.filter(url => url.pathname.endsWith('/guides') && url.searchParams.get('limit') === '1').length, 3);
});

test('filtered zero, read failure and malformed page parameters have distinct outcomes', async t => {
  const { calls } = publicDb(t, { merchant_public_profiles: null });
  const noMatch = await render('th', 'explore', { q: 'ไม่มีเส้นทางที่ตรงกัน' });
  assert.ok(noMatch.includes(discoveryLabels.th.explore.noMatch));
  assert.ok(!noMatch.includes('role="alert"'));
  const failed = await render('th', 'merchants', { q: 'ตลาด' });
  assert.ok(failed.includes('role="alert"'));
  assert.ok(!failed.includes(discoveryLabels.th.merchants.noMatch));
  assert.ok(links(failed).includes('/th/merchants?' + new URLSearchParams({ q: 'ตลาด' })));
  const before = calls.length;
  for (const invalid of [{ page: ['1', '2'] }, { q: ['a', 'b'] }, { sort: 'invalid' }, { destination: '../' }, { city: ['A', 'B'] }]) {
    await assert.rejects(render('th', 'explore', invalid), /404/);
  }
  assert.equal(calls.length, before);
});

test('an incomplete scan reports the refine state within one allowance shared by destinations, candidates and author checks', async t => {
  const destinations = Array.from({ length: 125 }, (_, i) => ({ ...destination, slug: 'district-' + i, name: 'District ' + i }));
  const guides = Array.from({ length: 400 }, (_, i) => ({ ...guide, id: id(200 + i), city: 'An unindexed city' }));
  const { calls } = publicDb(t, { guides, destination_index: destinations });
  const html = await render('en', 'explore', { q: 'missing place', page: '10000' });
  assert.ok(html.includes('role="alert"'));
  assert.ok(html.includes(discoveryLabels.en.refine));
  assert.ok(!html.includes(discoveryLabels.en.explore.noMatch));
  assert.ok(calls.some(url => url.pathname.endsWith('/creators')));
  assert.ok(calls.length <= 24);
  assert.ok(calls.reduce((total, url) => total + Number(url.searchParams.get('limit')), 0) <= 1024);
});

test('replayed source pages and malformed responses cannot manufacture directories or page totals', async t => {
  const first = Array.from({ length: 20 }, (_, i) => ({ ...guide, id: id(200 + i) }));
  const { calls } = publicDb(t, { guides: [...first, ...first] });
  const html = await render('en', 'explore', { q: 'not present' });
  assert.ok(html.includes('role="alert"'));
  assert.ok(html.includes(discoveryLabels.en.refine));
  assert.ok(calls.length < 6);
  await assert.rejects(readDiscoveryMerchants('en', discoveryQuery('merchants', {}), env,
    async () => Response.json(Array.from({ length: 14 }, () => merchant))), /discovery_schema/);
});

test('the unfiltered merchant view applies its offset in the database, and the deadline covers the last read', async t => {
  const { calls, transport } = publicDb(t);
  await assert.rejects(render('en', 'merchants', { page: '10000' }), /404/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].searchParams.get('offset'), '119988');
  const query = discoveryQuery('merchants', {});
  const now = Date.now();
  let elapsed = 0;
  t.mock.method(Date, 'now', () => now + elapsed);
  await assert.rejects(readDiscoveryMerchants('en', query, env, async (...args) => {
    const response = await transport(...args);
    elapsed = 8_001;
    return response;
  }), DiscoveryLimit);
});

test('a selected destination outside the first options is resolved by slug and narrows the published guide query', async t => {
  const destinations = Array.from({ length: 40 }, (_, i) => ({ ...destination, slug: 'region-' + i, name: 'Region ' + i, match_terms: [] }));
  destinations[34] = { ...destination, slug: 'region-34' };
  const { calls } = publicDb(t, { destination_index: destinations });
  const html = await render('ja', 'explore', { destination: 'region-34', q: 'current-author' });
  assert.ok(links(html).includes('/ja/g/' + guide.id));
  assert.ok(links(html).includes('/ja/destinations'));
  assert.ok(calls.some(url => url.searchParams.get('slug') === 'eq.region-34'));
  assert.ok(calls.some(url => url.searchParams.get('or') === '(city.ilike.*Kyoto*)'));
  assert.ok(calls.length <= 5);
});

test('high-volume per-author counts cannot reset the directory request budget', async t => {
  const creators = Array.from({ length: 40 }, (_, i) => ({ ...author, id: id(400 + i), handle: 'directory-' + i }));
  const guides = Array.from({ length: 260 }, (_, i) => ({
    ...guide, id: id(1000 + i), creator_id: creators[i < 130 ? 0 : 20].id,
  }));
  const { calls } = publicDb(t, { creators, guides });
  const html = await render('en', 'creators', { page: '2' });
  assert.ok(html.includes(discoveryLabels.en.refine));
  assert.ok(!html.includes(discoveryLabels.en.creators.empty));
  assert.ok(calls.some(url => url.searchParams.get('creator_id')?.startsWith('eq.')));
  assert.ok(calls.length <= 24);
});
