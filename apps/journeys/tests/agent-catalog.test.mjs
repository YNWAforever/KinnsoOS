import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { searchCatalog } from '../lib/agent-connect/catalog.ts';

beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-12T12:00:00Z') }));

const env = {
  KINNSO_SUPABASE_URL: 'https://approved.supabase.co',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://approved.supabase.co',
  KINNSO_LEGACY_AUTH_ORIGIN: 'https://approved.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
};
const query = (locale, q = '', limit = 20) => ({ q, locale, limit });
const westKowloon = 'https://www.kinnso.ai/zh-hk/articles/destinations/kj-tips-must-go-hong-kong-west-kowloon-cultural-district';
const gondola = 'https://www.kinnso.ai/zh-tw/articles/destinations/kj-tips-info-taiwan-taipei-maokong-gondola';
const unavailable = async () => Response.json([], { status: 503 });
const noNetwork = async () => assert.fail('unexpected fetch');
const editorial = { KINNSO_AGENT_REFERENCE_MODE: 'editorial' };
const mirror = { ...env, KINNSO_AGENT_REFERENCE_MODE: 'mirror' };

test('reviewed article references preserve original URL, attribution and authored locale', async () => {
  const hk = await searchCatalog('articles', query('zh-HK', 'M+'), editorial, noNetwork);
  assert.equal(hk.status, 'ready');
  assert.deepEqual(hk.items.map(({ id, language, url, sourceUrl, attribution }) => ({
    id, language, url, sourceUrl, attribution,
  })), [{
    id: 'article:1429', language: 'zh-hk', url: westKowloon, sourceUrl: westKowloon, attribution: 'Kinnso',
  }]);
  const english = await searchCatalog('articles', query('en', 'M+'), editorial, noNetwork);
  assert.deepEqual(english.items.map(item => [item.id, item.language, item.sourceUrl]),
    [['article:1429', 'en', westKowloon.replace('/zh-hk/', '/en/')]]);
  const tw = await searchCatalog('articles', query('zh-tw', '貓空纜車'), editorial, noNetwork);
  assert.ok(tw.items.some(item => item.id === 'article:584' && item.sourceUrl === gondola));
  assert.ok(tw.items.every(item => item.language === 'zh-tw'));
});

test('places have stable references and supporting articles with no invented translation', async () => {
  const result = await searchCatalog('places', query('zh-tw', '貓空', 1), editorial, noNetwork);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(({ id, language, url, sourceUrl }) => ({ id, language, url, sourceUrl })),
    [{ id: 'place:maokong-gondola', language: 'zh-tw', url: gondola, sourceUrl: gondola }]);
  assert.deepEqual(await searchCatalog('places', query('en', 'Taipei 101'), editorial, noNetwork),
    { kind: 'places', locale: 'en', items: [], status: 'ready' });
});

const creator = '4d9605d3-15cd-4f01-8bd8-d7f40e686100';
const guideRow = {
  id: '4d9605d3-15cd-4f01-8bd8-d7f40e686191', creator_id: creator, creator_name: 'Public Byline',
  title: 'Kowloon harbour', city: 'Hong Kong', summary: 'A waterfront <b>walk</b>.', status: 'published',
  synthetic: false, published_at: '2024-01-01T00:00:00Z', cover_url: null, creator_handle: null, saves_count: 0,
  private: 'PRIVATE_PAYLOAD',
};

test('guide search reuses public creator visibility and excludes draft, future and demo rows', async () => {
  const result = await searchCatalog('guides', query('ja', 'Kowloon'), env, async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, env.KINNSO_SUPABASE_URL);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers.Cookie, undefined);
    if (url.pathname.endsWith('/creators')) {
      assert.equal(url.searchParams.get('status'), 'eq.active');
      return Response.json([{ id: creator }]);
    }
    assert.equal(url.pathname, '/rest/v1/guides');
    assert.equal(url.searchParams.get('status'), 'eq.published');
    assert.equal(url.searchParams.get('synthetic'), 'eq.false');
    return Response.json([
      { ...guideRow, status: 'draft', id: guideRow.id.replace(/1$/, '2') },
      { ...guideRow, published_at: '2099-01-01T00:00:00Z', id: guideRow.id.replace(/1$/, '3') },
      { ...guideRow, synthetic: true, id: guideRow.id.replace(/1$/, '4') },
      { ...guideRow, summary: 'Synthetic pilot route.', id: guideRow.id.replace(/1$/, '5') },
      { ...guideRow, id: guideRow.id.replace(/1$/, '6'), creator_id: creator.replace(/0$/, '1') },
      guideRow,
    ]);
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.items.length, 1);
  for (const item of result.items) {
    assert.equal(Object.hasOwn(item, 'planUrl'), false, item.id);
    assert.equal(Object.hasOwn(item, 'studioUrl'), false, item.id);
  }
  assert.deepEqual(result.items[0], {
    id: guideRow.id, title: guideRow.title, city: '香港', language: 'und',
    url: 'https://kinnso-os.vercel.app/ja/g/' + guideRow.id,
    sourceUrl: 'https://kinnso-os.vercel.app/en/g/' + guideRow.id,
    summary: 'A waterfront walk.', attribution: 'Public Byline',
  });
});

const articleRow = (id, slug, extra = {}) => ({
  id: '4d9605d3-15cd-4f01-8bd8-d7f40e68' + String(id).padStart(4, '0'),
  legacy_post_id: id, url: slug, category: 'destination', published_at: '2024-01-01T00:00:00Z',
  end_at: null, deleted_at: null, is_coupon: false,
  article_translations: [{ locale: 'zh-tw', title: '台北旅遊', summary: '台北短篇。' }],
  ...extra,
});

test('article search verifies current source ID, language and visibility and holds Taipei 101', async () => {
  const good = articleRow(701, 'current-taipei');
  const rows = [
    good,
    articleRow(702, 'expired-taipei', { end_at: '2025-01-01T00:00:00Z' }),
    articleRow(703, 'withdrawn-taipei', { deleted_at: '2025-01-01T00:00:00Z' }),
    articleRow(704, 'wrong-language', { article_translations: [{ locale: 'en', title: 'Taipei', summary: '' }] }),
    articleRow(387, 'tips-travel-taiwan-taipei-101-info'),
    articleRow(705, 'offers-taipei', { is_coupon: true }),
    articleRow(706, 'no-original'),
    articleRow(707, 'mirror-only-slug'),
  ];
  const verified = { ...mirror, KINNSO_AGENT_VERIFIED_ARTICLE_SOURCES: JSON.stringify({
    expiresAt: '2026-12-20T00:00:00Z',
    sources: [
      ...rows.filter(row => row.legacy_post_id !== 706 && row.legacy_post_id !== 707).map(row => ({
        id: row.legacy_post_id, locale: 'zh-tw', url: 'https://www.kinnso.ai/zh-tw/articles/destinations/' + row.url,
      })),
      { id: 707, locale: 'zh-tw', url: 'https://www.kinnso.ai/zh-tw/articles/destinations/different-original' },
    ],
  }) };
  const result = await searchCatalog('articles', query('zh-tw', '台北旅遊'), verified, async input => {
    const url = new URL(input);
    assert.equal(url.origin, env.KINNSO_SUPABASE_URL);
    const ids = requestedArticleIds(url);
    assert.equal(url.searchParams.get('article_translations.locale'), 'eq.zh-tw');
    assert.equal(url.searchParams.get('is_coupon'), 'eq.false');
    assert.ok(!ids.includes(387) && !ids.includes(706));
    return Response.json(rows.filter(row => ids.includes(row.legacy_post_id)));
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items, [{
    id: 'article:701', title: '台北旅遊', city: '', language: 'zh-tw', summary: '台北短篇。',
    url: 'https://kinnso-os.vercel.app/zh-tw/articles/destinations/current-taipei',
    sourceUrl: 'https://www.kinnso.ai/zh-tw/articles/destinations/current-taipei', attribution: 'Kinnso',
  }]);
});

test('successful empty sources differ from missing config and failing upstream', async () => {
  const empty = async () => Response.json([]);
  assert.equal((await searchCatalog('guides', query('en'), env, empty)).status, 'ready');
  assert.equal((await searchCatalog('guides', query('en'), {}, noNetwork)).status, 'unavailable');
  assert.equal((await searchCatalog('guides', query('en'), env, unavailable)).status, 'unavailable');
  assert.equal((await searchCatalog('articles', query('en'), mirror, unavailable)).status, 'unavailable');
  assert.equal((await searchCatalog('articles', query('zh-HK'), mirror, unavailable)).status, 'unavailable');
  const mixed = async input => new URL(input).searchParams.get('category') === 'eq.dining'
    ? unavailable() : Response.json([]);
  const withDining = { ...mirror, KINNSO_AGENT_VERIFIED_ARTICLE_SOURCES: JSON.stringify({
    expiresAt: '2026-12-20T00:00:00Z',
    sources: [{ id: 701, locale: 'en', url: 'https://www.kinnso.ai/en/articles/dining/current-dining' }],
  }) };
  assert.equal((await searchCatalog('articles', query('en'), withDining, mixed)).status, 'partial');
  assert.equal((await searchCatalog('articles', query('en'), mirror, empty)).status, 'ready');
});

test('all seven localized sources preserve source identity and replace no content with another language', async () => {
  for (const locale of ['en', 'zh-HK', 'zh-tw', 'zh-cn', 'ja', 'ko', 'th']) {
    const language = locale === 'zh-HK' ? 'zh-hk' : locale;
    const articles = await searchCatalog('articles', query(locale), editorial, noNetwork);
    const places = await searchCatalog('places', query(locale), editorial, noNetwork);
    assert.deepEqual(articles.items.map(item => item.id), ['article:1429', 'article:2585', 'article:584', 'article:1571']);
    assert.equal(places.items.length, 9);
    for (const item of [...articles.items, ...places.items]) {
      assert.equal(Object.hasOwn(item, 'planUrl'), false, item.id);
      assert.equal(Object.hasOwn(item, 'studioUrl'), false, item.id);
      assert.equal(item.language, language);
      assert.ok(item.url.startsWith('https://www.kinnso.ai/' + language + '/articles/destinations/'));
      assert.equal(item.sourceUrl, item.url);
      assert.ok(item.title.trim() && item.summary.trim());
      assert.ok(!item.url.includes('taipei-101'));
    }
  }

  for (const [locale, taipei, west] of [['en', 'Taipei', 'West Kowloon'], ['zh-HK', '台北', '西九'], ['zh-tw', '台北', '西九']]) {
    assert.equal((await searchCatalog('articles', query(locale, taipei), editorial, noNetwork)).items.length, 3);
    assert.equal((await searchCatalog('places', query(locale, taipei), editorial, noNetwork)).items.length, 6);
    assert.equal((await searchCatalog('articles', query(locale, west), editorial, noNetwork)).items.length, 1);
    assert.equal((await searchCatalog('places', query(locale, west), editorial, noNetwork)).items.length, 3);
  }
});

test('withdrawn and mismatched mirror sources cannot fall back to the editorial article or its places', async () => {
  const slug = new URL(westKowloon).pathname.split('/').at(-1);
  const row = articleRow(1429, slug, { article_translations: [{ locale: 'zh-hk', title: '西九', summary: '' }] });
  let current = [row];
  const configured = mirror;
  const transport = async input => {
    const url = new URL(input);
    assert.equal(url.pathname, '/rest/v1/articles');
    assert.equal(url.searchParams.get('article_translations.locale'), 'eq.zh-hk');
    assert.ok(requestedArticleIds(url).includes(row.legacy_post_id));
    return Response.json(current);
  };
  for (const kind of ['articles', 'places']) {
    const visible = await searchCatalog(kind, query('zh-HK', '西九'), configured, transport);
    assert.ok(visible.items.length >= 1);
    for (const item of visible.items) {
      assert.equal(Object.hasOwn(item, 'planUrl'), false, item.id);
      assert.equal(Object.hasOwn(item, 'studioUrl'), false, item.id);
    }
    assert.ok(visible.items.every(item => item.sourceUrl === westKowloon));
  }

  for (const invalid of [[], [{ ...row, legacy_post_id: 100 }], [{ ...row, deleted_at: '2026-01-01' }]]) {
    current = invalid;
    for (const kind of ['articles', 'places']) {
      const missing = await searchCatalog(kind, query('zh-HK', '西九'), configured, transport);
      assert.deepEqual(missing, { kind, locale: 'zh-HK', status: 'ready', items: [] });
      assert.deepEqual(await searchCatalog(kind, query('zh-HK', '西九'), configured, unavailable),
        { kind, locale: 'zh-HK', status: 'unavailable', items: [] });
    }
  }
  const partialConfig = { KINNSO_AGENT_REFERENCE_MODE: 'mirror', KINNSO_SUPABASE_URL: env.KINNSO_SUPABASE_URL };
  assert.equal((await searchCatalog('places', query('zh-HK', '西九'), partialConfig, noNetwork)).status, 'unavailable');
});

test('expired manual review withdraws both the article and dependent places', async t => {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-12T00:00:00Z') });
  for (const kind of ['articles', 'places']) {
    assert.deepEqual(await searchCatalog(kind, query('en', 'Taipei'), editorial, noNetwork),
      { kind, locale: 'en', status: 'unavailable', items: [] });
  }
});

test('the default serves reviewed references with a valid backend and an empty article mirror', async () => {
  let requests = 0;
  const emptyMirror = async () => {
    requests++;
    return Response.json([]);
  };
  for (const [locale, q] of [['en', 'Taipei'], ['zh-HK', '台北'], ['zh-tw', '台北'], ['zh-cn', '台北'],
    ['ja', '台北'], ['ko', '타이베이'], ['th', 'ไทเป']]) {
    const articles = await searchCatalog('articles', query(locale, q), env, emptyMirror);
    const places = await searchCatalog('places', query(locale, q), env, emptyMirror);
    assert.equal(articles.status, 'ready');
    assert.equal(places.status, 'ready');
    assert.deepEqual(articles.items.map(item => item.id), ['article:2585', 'article:584', 'article:1571']);
    assert.equal(places.items.length, 6);
  }
  assert.equal(requests, 0);
  assert.equal((await searchCatalog('guides', query('en'), env, emptyMirror)).status, 'ready');
  assert.equal(requests, 1);
  for (const kind of ['articles', 'places']) {
    const invalid = { ...env, KINNSO_AGENT_REFERENCE_MODE: 'typo' };
    assert.deepEqual(await searchCatalog(kind, query('en', 'Taipei'), invalid, noNetwork),
      { kind, locale: 'en', status: 'unavailable', items: [] });
  }
});

test('editorial withdrawal control applies immediately across an empty mirror and leaves other locales visible', async () => {
  const held = { ...env, KINNSO_AGENT_WITHDRAWALS: '["1429:zh-hk","584","maokong-gondola:en"]' };
  for (const kind of ['articles', 'places']) {
    const hk = await searchCatalog(kind, query('zh-HK', '西九'), held, noNetwork);
    assert.deepEqual(hk, { kind, locale: 'zh-HK', status: 'ready', items: [] });
    assert.ok((await searchCatalog(kind, query('en', 'West Kowloon'), held, noNetwork)).items.length > 0);
    const taipei = await searchCatalog(kind, query('en', 'Taipei'), held, noNetwork);
    assert.ok(taipei.items.length > 0);
    assert.ok(taipei.items.every(item => !item.sourceUrl.includes('kj-tips-info-taiwan-taipei-maokong-gondola')));
    assert.deepEqual(await searchCatalog(kind, query('en'), { ...env, KINNSO_AGENT_WITHDRAWALS: '["1429:xx"]' }, noNetwork),
      { kind, locale: 'en', status: 'unavailable', items: [] });
  }
  const placeOnly = { ...env, KINNSO_AGENT_WITHDRAWALS: '["maokong-gondola:en"]' };
  const items = (await searchCatalog('places', query('en'), placeOnly, noNetwork)).items;
  assert.equal(items.length, 8);
  assert.ok(items.every(item => item.id !== 'place:maokong-gondola'));
});

test('stable pilot IDs and registered handles exclude reworded published guides', async () => {
  const pilotIds = [
    '9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a', 'b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
    '7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e', '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f',
    '4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f80',
  ];
  const handles = ['pilot-zhhk', 'pilot-zhtw', 'pilot-dadaocheng', 'pilot-marinabay', 'pilot-centralmidlevels'];
  const rows = [guideRow, ...pilotIds.map(id => ({ ...guideRow, id, summary: 'A route along the waterfront.' })),
    ...handles.map((creator_handle, index) => ({
      ...guideRow, id: guideRow.id.slice(0, -2) + 'a' + index, creator_handle,
    }))];
  const result = await searchCatalog('guides', query('en'), env, async input =>
    new URL(input).pathname.endsWith('/creators') ? Response.json([{ id: creator }]) : Response.json(rows));
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), [guideRow.id]);
});

test('a copied English title round-trips with its colon and comma through the published reader', async () => {
  const title = 'Three Ways to Read Hollywood Road: Temple, Design and Civic Heritage';
  const row = { ...guideRow, title, id: '91675a00-7666-482a-9576-18a5f518b3fc', summary: '' };
  let filter;
  const transport = async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/creators')) return Response.json([{ id: creator }]);
    filter = url.searchParams.get('or');
    return Response.json([row]);
  };
  const listed = await searchCatalog('guides', query('en'), env, transport);
  assert.equal(listed.items[0].title, title);
  const found = await searchCatalog('guides', query('en', listed.items[0].title), env, transport);
  assert.ok(filter?.includes('title.eq."' + title + '"'), filter);
  assert.deepEqual(found, listed);
});

test('single characters and copied Japanese guide names match reviewed text through the active published reader', async () => {
  const title = 'Three Ways to Read Hollywood Road: Temple, Design and Civic Heritage';
  const id = '91675a00-7666-482a-9576-18a5f518b3fc';
  for (const search of ['寺', '「寺」', 'ホリウッド・ロード']) {
    let guideRequests = 0;
    const result = await searchCatalog('guides', query('ja', search), env, async input => {
      const url = new URL(input);
      if (url.pathname.endsWith('/creators')) return Response.json([{ id: creator }]);
      guideRequests++;
      assert.equal(url.pathname, '/rest/v1/guides');
      if (!/title\.eq\."Three Ways to Read Hollywood Road/.test(url.searchParams.get('or'))) return Response.json([]);
      return Response.json([{ ...guideRow, title, id, summary: '' }]);
    });
    assert.equal(guideRequests, 1);
    assert.equal(result.status, 'ready');
    assert.equal(result.items.length, 1);
    assert.match(result.items[0].title, /寺/);
    assert.equal(result.items[0].language, 'ja');
    assert.equal(result.items[0].url, 'https://kinnso-os.vercel.app/ja/g/' + id);
  }
});


test('a registered pilot is excluded before the upstream 24-guide limit', async () => {
  const pilotId = '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f';
  const eligible = Array.from({ length: 24 }, (_, i) => ({
    ...guideRow, id: guideRow.id.slice(0, -2) + i.toString(16).padStart(2, '0'),
  }));
  const ranked = [{ ...guideRow, id: pilotId, summary: 'A reworded waterfront walk.' }, ...eligible];
  const result = await searchCatalog('guides', query('en', '', 24), env, async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/creators')) return Response.json([{ id: creator }]);
    const id = url.searchParams.get('id');
    const excluded = id?.startsWith('not.in.(') ? id.slice(8, -1).split(',') : [];
    return Response.json(ranked.filter(row => !excluded.includes(row.id)).slice(0, Number(url.searchParams.get('limit'))));
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), eligible.map(row => row.id));
});

test('a handle-only pilot never consumes a slot or drops guides with null handles', async () => {
  const eligible = Array.from({ length: 24 }, (_, i) => ({
    ...guideRow, id: guideRow.id.slice(0, -2) + i.toString(16).padStart(2, '0'), creator_handle: null,
  }));
  const ranked = [{ ...guideRow, creator_handle: 'pilot-zhhk', summary: 'A reworded waterfront walk.' }, ...eligible];
  const result = await searchCatalog('guides', query('en', '', 24), env, async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/creators')) return Response.json([{ id: creator }]);
    const filter = url.searchParams.get('and') ?? '';
    const handles = filter.match(/creator_handle\.not\.in\.\(([^)]+)\)/)?.[1].split(',');
    const visible = handles ? ranked.filter(row => row.creator_handle === null
      ? filter.includes('creator_handle.is.null')
      : !handles.includes(row.creator_handle)) : ranked;
    return Response.json(visible.slice(0, Number(url.searchParams.get('limit'))));
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), eligible.map(row => row.id));
});

function mirrorProof(rows) {
  return { ...mirror, KINNSO_AGENT_VERIFIED_ARTICLE_SOURCES: JSON.stringify({
    expiresAt: '2026-12-20T00:00:00Z',
    sources: rows.map(row => ({
      id: row.legacy_post_id, locale: 'zh-tw', url: 'https://www.kinnso.ai/zh-tw/articles/destinations/' + row.url,
    })),
  }) };
}

function requestedArticleIds(url) {
  assert.equal(url.pathname, '/rest/v1/articles');
  return url.searchParams.get('legacy_post_id').slice(4, -1).split(',').map(Number);
}

test('mirror search requests only eligible identities and finds the sole verified rank-37 match', async () => {
  const ranked = Array.from({ length: 37 }, (_, i) => articleRow(811 + i, 'taipei-' + (811 + i), {
    article_translations: [{ locale: 'zh-tw', title: '台北散策', summary: '' }],
  }));
  const verified = ranked.at(-1);
  const requested = [];
  let openSearches = 0;
  const result = await searchCatalog('articles', query('zh-tw', '散策', 1), mirrorProof([verified]), async (input, options) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/search_articles')) {
      openSearches++;
      const { p_category, p_limit, p_offset } = JSON.parse(options.body);
      return Response.json(p_category !== 'destination' ? [] : ranked.slice(p_offset, p_offset + p_limit).map(row => ({
        url: row.url, category: row.category, published_at: row.published_at,
        title: '散策', summary: '', thumbnails: [], total_count: ranked.length,
      })));
    }
    const ids = requestedArticleIds(url);
    requested.push(...ids);
    return Response.json(ranked.filter(row => ids.includes(row.legacy_post_id)));
  });
  assert.deepEqual(result.items.map(item => item.id), ['article:' + verified.legacy_post_id]);
  assert.equal(result.status, 'ready');
  assert.equal(openSearches, 0);
  assert.deepEqual(requested.filter(id => id >= 811 && id <= verified.legacy_post_id), [verified.legacy_post_id]);
});

test('a later failed mirror batch keeps the matching article already verified', async () => {
  const rows = Array.from({ length: 51 }, (_, i) => articleRow(911 + i, 'batch-' + (911 + i), {
    article_translations: [{ locale: 'zh-tw', title: i === 0 ? '已核實的散策' : '其他文章', summary: '' }],
  }));
  const requested = [];
  const result = await searchCatalog('articles', query('zh-tw', '散策', 2), mirrorProof(rows), async input => {
    const ids = requestedArticleIds(new URL(input));
    assert.ok(ids.length <= 50);
    requested.push(...ids);
    if (ids.includes(rows.at(-1).legacy_post_id)) return unavailable();
    return Response.json(rows.filter(row => ids.includes(row.legacy_post_id)));
  });
  assert.deepEqual(result.items.map(item => item.id), ['article:911']);
  assert.equal(result.status, 'partial');
  assert.ok(requested.includes(rows.at(-1).legacy_post_id));
});

test('starter search keeps public parsing defaults and distinguishes missing locale inventory from unavailable Places', async () => {
  const { parseCatalogArgs, parseCatalogUrl } = await import('../lib/agent-connect/public-catalog.ts');
  const defaults = { q: '', locale: 'zh-HK', limit: 5 };
  assert.deepEqual(parseCatalogArgs({}), defaults);
  assert.deepEqual(parseCatalogUrl(new URL('https://kinnso-os.vercel.app/api/agent-catalog?kind=starters')),
    { kind: 'starters', query: defaults });
  assert.deepEqual(await searchCatalog('starters', query('ko'), env, noNetwork),
    { kind: 'starters', locale: 'ko', items: [], status: 'ready' });
  assert.deepEqual(await searchCatalog('starters', query('ja'), {}, noNetwork),
    { kind: 'starters', locale: 'ja', items: [], status: 'unavailable' });
});
