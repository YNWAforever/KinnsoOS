import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {starterTripHref} from '../lib/studio/starter-trip.ts';
import {publicAccountLanguage, publicLanguages} from '../lib/seo/public-language.ts';
import {readArchive} from '../lib/editorial/archive.ts';
import recipes from '../lib/editorial/starters.json' with {type:'json'};
import inventory from '../lib/places/world-data.json' with {type:'json'};
import {searchWorldPlaces} from '../lib/places/world.ts';

function assertStarterCards(html, locale, expected) {
  const section = html.match(/<section[^>]*aria-labelledby="route-heading"[^>]*>.*?<\/section>/s)[0];
  const cards = [...section.matchAll(/<article\b[^>]*>.*?<\/article>/gs)];
  assert.equal(cards.length, expected.length);
  const [trip, guide] = {
    en: ['Plan my trip', 'Start a private guide'],
    'zh-HK': ['規劃我的行程', '建立私人指南'],
    'zh-tw': ['規劃我的行程', '建立私人指南'],
    ja: ['旅のプランを作る', '非公開ガイドを作成'],
  }[locale];
  for (const {key, route} of expected) {
    const card = cards.find(([markup]) => markup.includes('id="' + key + '"'));
    assert.ok(card, key);
    const links = [...card[0].matchAll(/(<a\b[^>]*>)(.*?)<\/a>/gs)];
    const [plan, creator] = links.slice(-2);
    assert.match(plan[1], /data-starter-action="plan"/);
    assert.match(creator[1], /data-starter-action="creator"/);
    assert.equal(plan[2].replace(/<[^>]+>/g, ''), trip);
    assert.equal(creator[2].replace(/<[^>]+>/g, ''), guide);
    assert.ok(plan[1].includes('href="' + starterTripHref(key, locale).replaceAll('&', '&amp;') + '"'));
    assert.ok(creator[1].includes('href="/' + publicAccountLanguage(locale) +
      '/studio/guides/new?starter=' + key + '&amp;lang=' + locale + '"'));
    assert.ok(creator[1].includes('aria-label="' + guide + ' · ' + route + '"'));
  }
  const note = section.indexOf('id="route-trip-note"');
  assert.ok(note >= 0 && note < cards[0].index);
  assert.ok(section.indexOf('id="route-creator-note"') > section.lastIndexOf('</article>'));
}

const require = createRequire(import.meta.url);
const place = {
  id: '12345678-1111-4222-8333-444444444444', slug: 'q243', title: 'Eiffel Tower',
  originalName: 'Tour Eiffel', city: 'Paris', cityId: 'Q90', country: 'France', countryCode: 'FR',
  region: 'europe', category: 'landmark', lat: 48.8583, lng: 2.2945,
  timezone: 'Europe/Paris', language: 'en', sourceUrl: 'https://www.wikidata.org/wiki/Q243',
  url: '/en/places/q243',
};
const ready = {status: 'ready', items: [place], total: 1, page: 1, hasMore: false};

// Exercise the server pages with no network or database access.
async function load(path) {
  const {outputFiles} = await build({
    entryPoints: [fileURLToPath(new URL('../app/[locale]/places/' + path, import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    packages: 'external',
    plugins: [{
      name: 'places-fixtures',
      setup(builder) {
        builder.onResolve({filter: /lib\/editorial\/archive$/}, () => ({path: 'archive', external: true}));
        builder.onResolve({filter: /lib\/seo\/discovery-index$/}, () => ({path: 'discovery', external: true}));
        builder.onResolve({filter: /lib\/places\/world$/}, () => ({path: 'world', external: true}));
        builder.onResolve({filter: /\.module\.css$/}, () => ({path: 'styles', external: true}));
        builder.onResolve({filter: /integration\/LocalizedEntryPage$/}, () => ({path: 'frame', external: true}));
        builder.onResolve({filter: /supabase\/server(?:\.ts)?$/}, () => ({path: 'session', namespace: 'session'}));
        builder.onLoad({filter: /.*/, namespace: 'session'}, () => ({
          loader: 'js',
          contents: 'export async function serverClient(){return typeof __worldOpenSession === "function" ? __worldOpenSession() : null}',
        }));
      },
    }],
  });
  return (world = {}) => {
    const module = {exports: {}};
    new Function('require', 'module', 'exports', 'process', 'fetch', '__worldOpenSession', outputFiles[0].text)(name => {
      const rows = world.readings ?? readings();
      if (name === 'world') return world;
      if (name === 'archive') return {
        readArchive: async locale => ({search: query => rows.filter(row => row.locale === locale && row.title.includes(query))}),
      };
      if (name === 'discovery') return {
        discoveryMetadata: async options => ({...options, robots: {index: options.eligible, follow: options.eligible}}),
        readingCities: articles => new Set(articles.flatMap(row => row.cityIds)),
        cityEligible: (id, locale, places, related) => places.length >= 5 && places.every(p => p.cityId === id) && related.has(id),
      };
      if (name === 'styles') return {};
      if (name === 'frame') return {PublicEntryFrame: ({children}) => children};
      if (name === 'next/navigation') return {notFound() {throw Error('404');}, redirect(path) {throw Error(path);}};
      return require(name);
    }, module, module.exports, world.env ? {env: {...process.env, ...world.env}} : process, world.fetch ?? fetch, world.serverClient ?? null);
    return module.exports;
  };
}

const directory = await load('page.tsx');
const detail = await load('[slug]/page.tsx');
function props(locale = 'en', query = {}, slug) {
  return {params: Promise.resolve({locale, slug: slug ?? 'q243', city: slug ?? 'q90'}), searchParams: Promise.resolve(query)};
}
async function html(page, ...args) {
  return renderToStaticMarkup(await page.default(props(...args)));
}

test('all public locales render localized search, canonical detail links, private guide handoff and noindex', async () => {
  const titles = new Set();
  for (const locale of publicLanguages) {
    const list = directory({activeWorldDirectory: async language => {
      assert.equal(language, locale);
      return [place];
    }});
    const item = detail({readWorldPlace: async (slug, language) => {
      assert.equal(slug, 'q243');
      assert.equal(language, locale);
      return place;
    }});
    const listing = await html(list, locale);
    titles.add(listing.match(/<h1[^>]*>(.*?)<\/h1>/)[1]);
    assert.ok(listing.includes('href="/' + locale + '/places/q243"'));
    assert.match(listing, /<form[^>]*role="search"[^>]*method="get"/);
    assert.ok(listing.includes('action="/' + locale + '/places"'));
    assert.match(listing, /<input[^>]*name="q"/);
    for (const name of ['region', 'category']) assert.match(listing, new RegExp('<select[^>]*name="' + name + '"'));
    assert.equal(listing.match(/<option /g).length, 14);
    const page = await html(item, locale);
    const account = locale === 'zh-HK' ? locale : 'en';
    assert.ok(page.includes('href="/' + account + '/studio/guides/new?place=' + place.id + '"'));
    assert.match(page, /aria-describedby="guide-account"/);
    if (locale !== account) assert.match(page, /英文|英语|英語|영어|ภาษาอังกฤษ/);
    for (const route of [list, item]) {
      const metadata = await route.generateMetadata(props(locale));
      assert.deepEqual(metadata.robots, {index: false, follow: false});
    }
  }
  assert.ok(titles.size >= 5);
});

test('search and pagination keep only active public filters through detail, back and language links', async () => {
  const query = {q: ' A&B ', region: 'europe', category: 'landmark', page: '2', ignored: 'private'};
  const list = directory({searchWorldPlaces: async value => {
    assert.deepEqual(value, {locale: 'zh-HK', q: 'A&B', region: 'europe', category: 'landmark', page: 2, limit: 12});
    return {...ready, total: 29, page: 2, hasMore: true};
  }});
  const listing = await html(list, 'zh-hk', query);
  const suffix = '?q=A%26B&amp;region=europe&amp;category=landmark';
  assert.ok(listing.includes('/zh-HK/places/q243' + suffix + '&amp;page=2'));
  assert.ok(listing.includes('/zh-HK/places' + suffix + '&amp;page=3'));
  assert.ok(listing.includes('/zh-HK/places' + suffix + '"'));
  assert.match(listing, /value="A&amp;B"/);
  assert.match(listing, /value="europe" selected/);
  assert.doesNotMatch(listing, /private|name="page"/);
  const page = await html(detail({readWorldPlace: async () => place}), 'zh-HK', query);
  assert.ok(page.includes('/zh-HK/places' + suffix + '&amp;page=2'));
  assert.ok(page.includes('/ja/places/q243' + suffix + '&amp;page=2'));
});

test('place names are escaped and external links use only trusted destinations', async () => {
  const page = await html(detail({readWorldPlace: async () => place}));
  for (const text of [place.title, place.originalName, place.timezone, place.sourceUrl, 'CC0']) assert.ok(page.includes(text));
  assert.match(page, /href="https:\/\/www.google.com\/maps\/search\/\?api=1&amp;query=48.8583%2C2.2945"/);
  const hostile = {...place, title: '<img onerror=bad>', sourceUrl: 'javascript:bad', url: 'https://bad.example'};
  for (const markup of [
    await html(directory({activeWorldDirectory: async () => [hostile]})),
    await html(detail({readWorldPlace: async () => hostile})),
  ]) {
    assert.match(markup, /&lt;img onerror=bad&gt;/);
    assert.doesNotMatch(markup, /<img onerror|javascript:|bad\.example/);
  }
});

test('empty, invalid and unavailable views allow recovery and keep failed searches retryable', async () => {
  for (const result of [{...ready, items: [], total: 0}, {status: 'invalid'}, {status: 'unavailable'}]) {
    const page = await html(directory({searchWorldPlaces: async () => result}), 'en', {q: 'X'});
    assert.match(page, /href="\/en\/places"[^>]*>Clear/);
    if (result.status === 'unavailable') assert.match(page, /href="\/en\/places\?q=X"[^>]*>Try again/);
    else assert.match(page, result.status === 'invalid' ? /Check your search/ : /No places found/);
  }
  const retry = await html(detail({readWorldPlace: async () => {throw Error('internal error');}}), 'en', {page:'3'});
  assert.match(retry, /href="\/en\/places\/q243\?page=3"[^>]*>Try again/);
  assert.doesNotMatch(retry, /internal error|studio\/guides/);
});

test('unsupported locales and missing places return 404, malformed filters never reach search', async () => {
  await assert.rejects(html(directory(), 'fr'), /404/);
  await assert.rejects(html(detail({readWorldPlace: async () => null})), /404/);
  for (const query of [{region: 'unknown'}, {category: ['nature', 'museum']}, {page: '-1'}, {page: '1e5'}]) {
    const page = await html(directory(), 'en', query);
    assert.match(page, /Check your search/);
  }
});

test('plain GET submissions remove inactive parameters and omit unrelated query fields', async () => {
  await assert.rejects(html(directory(), 'ja', {q: ' 東京 ', region: '', category: '', extra: 'drop'}),
    {message: '/ja/places?q=%E6%9D%B1%E4%BA%AC'});
  await assert.rejects(html(directory(), 'en', {q: '', region: '', category: ''}), {message: '/en/places'});
  const listing = await html(directory({searchWorldPlaces: async query => {
    assert.deepEqual(query, {locale: 'en', page: 1, limit: 12, category: 'nature'});
    return ready;
  }}), 'en', {category: 'nature', limit: '99', ids: place.id});
  assert.match(listing, /href="\/en\/places\/q243\?category=nature"/);
  assert.doesNotMatch(listing, /rel="next"|rel="prev"/);
});

const paris = [
  place,
  {...place, id: '2', slug: 'q2', title: 'Garden', category: 'nature', lat: 48.8683},
  {...place, id: '3', slug: 'q3', title: 'Museum', category: 'museum', lat: 48.8633},
  {...place, id: '4', slug: 'q4', title: 'Garden', lat: 48.8783},
  {...place, id: '5', slug: 'q5', title: 'Square', lat: 48.9583},
];
const active = [...paris, ...Array.from({length: 7}, (_, i) => ({
  ...place, cityId: 'Q84', city: 'London', country: 'UK', title: 'Other ' + i, id: 'uk' + i, slug: 'q' + (100 + i),
}))];
function readings(locale = 'en') {
  return Array.from({length: 14}, (_, i) => ({
    id: 'dining/post-' + i, title: 'Paris & food #' + i, category: 'dining', date: i ? '' : '2025-03-19',
    locale, cityIds: i === 13 ? ['Q84'] : ['Q90'],
    url: 'https://www.kinnso.ai/' + locale.toLowerCase() + '/articles/dining/post-' + i,
  }));
}
const routes = {activeWorldDirectory: async () => active, readWorldPlace: async () => place};
const schema = markup => JSON.parse(markup.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);

test('clean places directory exposes eligible cities anywhere in active inventory and gates metadata on 12 places', async () => {
  const page = directory({...routes, activeWorldDirectory: async () => [...active.slice(5), ...active.slice(5).map(p =>
    ({...p, id: p.id + 'b', slug: p.slug + '2'})), ...paris]});
  const markup = await html(page);
  assert.match(markup, /href="\/en\/places\/cities\/q90"/);
  assert.match(markup, /href="\/en\/readings"/);
  assert.equal((markup.match(/data-testid="place-link"/g) ?? []).length, 12);
  assert.equal(schema(markup).mainEntity.itemListElement.length, 12);
  assert.equal((await directory(routes).generateMetadata(props())).eligible, true);
  assert.equal((await page.generateMetadata(props('en', {unused:'1'}))).eligible, false);
  const outage = directory({activeWorldDirectory: async () => {throw Error('offline');}});
  assert.equal((await outage.generateMetadata(props())).eligible, false);
  assert.doesNotMatch(await html(outage), /offline|places\/cities|application\/ld/);
});

test('Japanese routes respect exact Place membership and filtered first-page results', async () => {
  const archive = await load('../readings/page.tsx');
  const city = await load('cities/[city]/page.tsx');
  const publicHome = await load('../../../lib/seo/LocalizedDiscovery.tsx');
  const ja = 'ja';
  const [naraRecipe, klRecipe] = recipes.filter(row => row.locale === ja);
  const source = (await readArchive(ja, {})).search('');
  const naraRow = source.find(row => row.id === naraRecipe.id);
  const klRow = source.find(row => row.id === klRecipe.id);
  const recipeIds = [...naraRecipe.placeIds, ...klRecipe.placeIds];
  const nonMember = inventory.places.find(p => p.cityId === naraRow.cityIds[0] &&
    p.names.ja && !recipeIds.includes(p.id));
  const origin = 'https://example.supabase.co';
  const env = {KINNSO_SUPABASE_URL: origin, KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
    KINNSO_LEGACY_AUTH_ORIGIN: origin, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'};
  const fetch = async url => {
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, '/rest/v1/places');
    const ids = url.searchParams.get('id');
    return Response.json(inventory.places.filter(p => ids.includes(p.id))
      .map(p => ({id: p.id, status: 'active', provider_place_id: 'wikidata:' + p.qid})));
  };
  const projected = await searchWorldPlaces({locale: ja, ids: [...recipeIds, nonMember.id]}, env, fetch);
  assert.equal(projected.status, 'ready');
  const data = {
    env, fetch, searchWorldPlaces,
    readings: [naraRow, klRow],
    activeWorldDirectory: async (_locale, _env, _fetch, cityId) => projected.items.filter(p => !cityId || p.cityId === cityId),
    readWorldPlace: async slug => projected.items.find(p => p.slug === slug),
  };
  const page = archive(data);
  const placePage = detail(data);
  const naraCity = nonMember.cityId.toLowerCase();
  const nara = await html(page, ja, {q: '奈良'});
  const kualaLumpur = await html(page, ja, {city: klRow.cityIds[0].toLowerCase()});
  assert.match(nara, /記事から旅のルートを組み立てる/);
  const naraPlanHref = '/en/workroom/plan?starter=nara-kofukuji-yakushiji-rail&amp;lang=ja';
  const naraGuideHref = '/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&amp;lang=ja';
  assert.ok(nara.includes(naraPlanHref), 'Nara guest plan URL');
  assert.ok(nara.includes(naraGuideHref));
  assertStarterCards(nara, ja, [naraRecipe]);
  assertStarterCards(kualaLumpur, ja, [klRecipe]);
  const naraCard = nara.match(/<article[^>]*id="nara-kofukuji-yakushiji-rail"[^>]*>[\s\S]*?<\/article>/)[0];
  const stopLinks = naraCard.match(/<ol>[\s\S]*?<\/ol>/)[0];
  assert.doesNotMatch(stopLinks, /近鉄奈良駅|大和西大寺駅|西ノ京駅/);
  assert.ok(kualaLumpur.includes('starter=kuala-lumpur-klcc-merdeka-route&amp;lang=ja'));
  assert.equal((nara.match(/id="route-heading"/g) ?? []).length, 1);
  assert.doesNotMatch(nara, /starter=kuala-lumpur-klcc-merdeka-route/);
  assert.doesNotMatch(kualaLumpur, /starter=nara-kofukuji-yakushiji-rail/);
  assert.ok((await html(page, ja, {q: '奈良', city: naraCity})).includes('starter=' + naraRecipe.key + '&amp;lang=ja'));

  for (const [recipe, other] of [[naraRecipe, klRecipe], [klRecipe, naraRecipe]]) {
    for (const id of recipe.placeIds) {
      const {slug} = projected.items.find(p => p.id === id);
      const detailHtml = await html(placePage, ja, {}, slug);
      assert.ok(detailHtml.includes('/en/studio/guides/new?starter=' + recipe.key + '&amp;lang=ja'), slug);
      assert.ok(!detailHtml.includes('starter=' + other.key), slug);
    }
  }

  const sameCityPlace = await html(placePage, ja, {}, nonMember.qid.toLowerCase());
  assert.ok(sameCityPlace.includes(naraRow.url));
  const filler = Array.from({length: 12}, (_, i) => ({
    ...naraRow, id: 'destinations/filler-' + i, title: '奈良の旅 ' + i, newsroom: undefined,
    url: 'https://www.kinnso.ai/ja/articles/destinations/filler-' + i,
  }));
  const paged = archive({...data, readings: [...filler, naraRow]});
  const first = await html(paged, ja, {q: '奈良'});
  const second = await html(paged, ja, {q: '奈良', page: '2'});
  assert.ok(!first.includes(naraRow.url));
  assert.ok(second.includes(naraRow.url));

  const heldArchive = await readArchive(ja, {KINNSO_ARCHIVE_WITHDRAWALS: JSON.stringify([naraRow.id, klRow.id])});
  const withdrawn = {...data, readings: heldArchive.search('')};
  const naraStop = projected.items.find(p => p.id === naraRecipe.placeIds[0]);
  const withdrawnArchive = await html(archive(withdrawn), ja, {q: '奈良', city: naraCity});
  const withdrawnDetail = await html(detail(withdrawn), ja, {}, naraStop.slug);
  for (const markup of [withdrawnArchive, withdrawnDetail]) {
    assert.ok(!markup.includes(naraPlanHref));
    assert.ok(!markup.includes(naraGuideHref));
  }
  const cityHtml = await html(city(data), ja, {}, naraCity);
  assert.ok(cityHtml.includes(naraRow.url));
  const homeHtml = renderToStaticMarkup(await publicHome({env, fetch}).LocalizedDiscovery({
    locale: ja, path: '', searchParams: {},
  }));
  assert.match(homeHtml, /picks-home/);
  const excludedPages = [
    await html(page, ja), await html(page, ja, {page: '1'}),
    await html(page, ja, {q: '奈良', city: 'invalid'}),
    await html(page, ja, {q: '無関係'}),
    await html(page, ja, {q: '奈良', city: klRow.cityIds[0].toLowerCase()}),
    first, second, sameCityPlace, cityHtml, homeHtml,
    withdrawnArchive, withdrawnDetail,
    ...await Promise.all(['ko', 'th', 'zh-cn'].map(locale => html(page, locale, {q: '奈良'}))),
  ];
  for (const html of excludedPages) assert.doesNotMatch(html, /id="route-heading"|[?&]starter=/);

  for (const locale of ['en', 'zh-HK', 'zh-tw']) {
    const localeRows = (await readArchive(locale, {})).search('');
    const localRecipes = recipes.filter(row => row.locale === locale);
    const legacy = archive({...data, readings: localeRows.filter(row => localRecipes.some(recipe => recipe.id === row.id))});
    const legacyHtml = await html(legacy, locale);
    assertStarterCards(legacyHtml, locale, localRecipes);
  }
});

test('city collections and detail links use active city, language, source, distinct summary and straight-line distances', async () => {
  const city = await load('cities/[city]/page.tsx');
  const headings = new Set();
  for (const locale of publicLanguages) {
    const data = {...routes, readings: [...readings(locale), ...readings(locale === 'en' ? 'ja' : 'en')]};
    const page = city(data);
    const markup = await html(page, locale);
    const metadata = await page.generateMetadata(props(locale));
    headings.add(metadata.title);
    assert.equal(metadata.eligible, true);
    assert.equal(metadata.path, '/places/cities/q90');
    assert.match(metadata.description, /5/);
    assert.match(metadata.description, /Eiffel Tower/);
    assert.match(metadata.description, /Garden/);
    assert.equal(metadata.description.match(/Garden/g).length, 1);
    assert.doesNotMatch(markup, /Other |London|post-13"/);
    assert.ok(markup.includes('href="/' + locale + '/places/q243"'));
    assert.ok(markup.includes('href="/' + locale + '/readings?city=q90"'));
    const collection = schema(markup);
    assert.equal(collection.about.name, 'Paris');
    assert.equal(collection.about.sameAs, 'https://www.wikidata.org/wiki/Q90');
    assert.equal(collection.about.containedInPlace.name, 'France');
    assert.equal(collection.mainEntity.itemListElement[0].item.sameAs, place.sourceUrl);
    assert.equal(collection.mainEntity.itemListElement[0].item.geo.latitude, place.lat);
    assert.equal(collection.mainEntity.itemListElement[1].item.sameAs, undefined);
    assert.ok(markup.includes('Europe/Paris'));
    assert.ok(markup.includes('https://www.wikidata.org/wiki/Q90'));
    assert.equal(schema(markup).mainEntity.itemListElement.length, 5);
    assert.equal(schema(markup).breadcrumb.itemListElement.length, 2);
    const item = await html(detail(data), locale);
    assert.ok(item.includes('href="/' + locale + '/places/cities/q90"'));
    for (const content of [markup, item]) {
      assert.ok(content.includes('href="' + readings(locale)[0].url + '"'));
      assert.match(content, /<time dateTime="2025-03-19"/);
      assert.match(content, /Paris &amp; food #0/);
      assert.doesNotMatch(content, /<time dateTime=""/);
    }
    if (locale === 'en') {
      assert.match(markup, /straight-line[\s\S]*Museum[\s\S]*556 m[\s\S]*Garden[\s\S]*1\.1 km/i);
      assert.doesNotMatch(markup, /11\.1 km|2\.2 km/);
    }
  }
  assert.ok(headings.size >= 6);
});

test('city pages fail closed, reject unknown IDs and skip indexing thin, unrelated and query views', async () => {
  const city = await load('cities/[city]/page.tsx');
  for (const id of ['Q90', 'q01', 'q777', '../q90']) {
    await assert.rejects(html(city(routes), 'en', {}, id), /404/);
  }
  const outage = city({activeWorldDirectory: async () => {throw Error('offline');}});
  assert.match(await html(outage), /Try again/);
  assert.equal((await outage.generateMetadata(props())).eligible, false);
  assert.equal((await city(routes).generateMetadata(props('en',{x:'1'}))).eligible, false);
  assert.equal((await city({...routes, activeWorldDirectory: async () => paris.slice(0,4)}).generateMetadata(props())).eligible, false);
  const empty = city({...routes, readings: []});
  assert.equal((await empty.generateMetadata(props())).eligible, false);
  assert.doesNotMatch(await html(empty), /www\.kinnso\.ai|readings\?city/);
});

test('archive GET, page links, city filter and language switches stay localized and discard unrelated parameters', async () => {
  const archive = await load('../readings/page.tsx');
  const headings = new Set();
  for (const locale of publicLanguages) {
    const page = archive({...routes, readings: readings(locale)});
    const markup = await html(page, locale);
    const metadata = await page.generateMetadata(props(locale));
    headings.add(metadata.title);
    assert.equal(metadata.eligible, true);
    assert.equal(metadata.path, '/readings');
    assert.ok(markup.includes('action="/' + locale + '/readings"'));
    assert.match(markup, /method="get"/);
    assert.ok(markup.includes('href="/' + locale + '/places"'));
    assert.ok(markup.includes('href="/' + locale + '/places/cities/q90"'));
    assert.ok(markup.includes('href="/' + locale + '/places/cities/q84"'));
    assert.equal(schema(markup).mainEntity.itemListElement.length, 12);
    assert.ok(markup.includes('href="/' + locale + '/readings?page=2"'));
    const query = {city:'q90', q:'Paris & food', page:'2', other:'drop-me'};
    const second = await html(page, locale, query);
    assert.match(second, /Paris &amp; food #12/);
    assert.doesNotMatch(second, /#13|#11|drop-me/);
    assert.ok(second.includes('href="/' + locale + '/places/cities/q90"'));
    assert.match(second, /name="city" value="q90"/);
    assert.match(second, /rel="prev" href="[^"]*q=Paris\+%26\+food/);
    assert.match(second, /\/ja\/readings\?[^"]*city=q90/);
    assert.equal((await page.generateMetadata(props(locale, query))).eligible, false);
  }
  assert.ok(headings.size >= 6);
});

test('archive escapes titles in links and structured data and rejects invalid filters and unsafe destinations', async () => {
  const archive = await load('../readings/page.tsx');
  const [row] = readings();
  const title = '</script><img onerror=bad>';
  const page = archive({...routes, readings: [{...row,title}, {...row,id:'b',url:'javascript:bad'},
    {...row,id:'c',url:'https://www.kinnso.ai.evil.example/en/articles/bad'},
    {...row,id:'d',url:'https://www.kinnso.ai/en/unrelated'}]});
  const markup = await html(page);
  assert.match(markup, /&lt;\/script&gt;/);
  assert.doesNotMatch(markup, /<img onerror|javascript:|evil\.example|unrelated/);
  assert.equal(schema(markup).mainEntity.itemListElement[0].name, title);
  assert.equal((await page.generateMetadata(props())).eligible, false);
  for (const query of [{page:'0'},{city:'bad'},{q:['a','b']},{q:'x'.repeat(121)}]) {
    assert.match(await html(page,'en',query), /Check your search/);
  }
  assert.match(await html(page,'en',{q:'no such article'}), /No articles found/);
  await assert.rejects(html(page, 'en', {q:'', city:'q90', extra:'ignore'}), {message:'/en/readings?city=q90'});
  const fallback = archive({...routes, activeWorldDirectory: async () => {throw Error('offline');}});
  const withoutCities = await html(fallback);
  assert.match(withoutCities, /Paris &amp; food #0/);
  assert.doesNotMatch(withoutCities, /places\/cities|offline/);
  const unavailable = archive({readings: [], activeWorldDirectory: async () => {throw Error('offline');}});
  assert.equal((await unavailable.generateMetadata(props())).eligible, false);
  assert.doesNotMatch(await html(unavailable, 'en', {city:'q90'}), /application\/ld|places\/cities|offline/);
  await assert.rejects(html(page,'fr'), /404/);
});

test('out-of-range archive pages redirect to the last matching page without losing search or city', async () => {
  const archive = await load('../readings/page.tsx');
  const page = archive(routes);
  const query = {q:' Paris & food ', city:'q90', page:'999', ignored:'drop'};
  await assert.rejects(html(page, 'en', query), {message:'/en/readings?q=Paris+%26+food&city=q90&page=2'});
  await assert.rejects(html(page, 'en', {...query, city:'q84'}), {message:'/en/readings?q=Paris+%26+food&city=q84'});
  await assert.rejects(html(page, 'en', {q:'', page:'999'}), {message:'/en/readings?page=2'});
  const empty = await html(page, 'en', {...query, q:'no matches'});
  assert.match(empty, /No articles found/);
  assert.doesNotMatch(empty, /rel="prev"/);
});

test('archive language links restart on page one with the active filters when the other locale has fewer articles', async () => {
  const archive = await load('../readings/page.tsx');
  const page = archive({...routes, readings:[...readings(), ...readings('ja').slice(0, 1)]});
  const query = {q:'Paris & food', city:'q90', page:'2'};
  const english = await html(page, 'en', query);
  const href = english.match(/href="(\/ja\/readings[^"]*)"/)[1].replaceAll('&amp;', '&');
  assert.equal(href, '/ja/readings?q=Paris+%26+food&city=q90');
  const japanese = await html(page, 'ja', Object.fromEntries(new URL(href, 'https://example.org').searchParams));
  assert.ok(japanese.includes(readings('ja')[0].url));
  await assert.rejects(html(page, 'ja', query), {message:href});
});

test('a missing city label leaves an explicit localized filter and a way to remove only the city', async () => {
  const archive = await load('../readings/page.tsx');
  const indicators = new Set();
  for (const locale of publicLanguages) {
    const page = archive({readings: readings(locale), activeWorldDirectory: async () => {throw Error('offline');}});
    const markup = await html(page, locale, {q:'Paris & food', city:'q90', page:'2'});
    assert.match(markup, /Paris &amp; food #12/);
    assert.doesNotMatch(markup, /places\/cities|offline/);
    const indicator = markup.match(/<span>([^<]+)<\/span><a [^>]*href="\/[^/]+\/readings\?q=Paris\+%26\+food">([^<]+)<\/a>/);
    assert.ok(indicator, locale);
    indicators.add(indicator[1]);
    if (locale === 'en') {
      assert.match(indicator[1], /city filter/i);
      assert.match(indicator[2], /remove city filter/i);
    }
  }
  assert.ok(indicators.size >= 6);
});

test('nearby suggestions keep the closest distinct titles without rescanning all names for every candidate', async () => {
  const city = await load('cities/[city]/page.tsx');
  let titleReads = 0;
  const dense = Array.from({length: 128}, (_, i) => ({
    ...place, id: 'id' + i, slug: 'q' + (1000 + i), lat: place.lat + i * .0001,
    get title() { titleReads++; return i === 2 ? 'Stop 1' : 'Stop ' + i; },
  }));
  const markup = await html(city({activeWorldDirectory: async () => dense}));
  const nearby = markup.match(/<section[^>]*aria-labelledby="nearby-title"[^>]*>(.*?)<\/section>/s)[1];
  assert.deepEqual([...nearby.matchAll(/href="\/en\/places\/(q\d+)"/g)].map(match => match[1]), ['q1001','q1003','q1004']);
  // Allow multiple render passes, but catch a per-candidate linear lookup in this dense group.
  assert.ok(titleReads < dense.length * 20, 'unexpected title accesses: ' + titleReads);
});

test('large directories retain every eligible city link in bounded native groups on both entry pages', async () => {
  const cities = Array.from({length: 1000}, (_, i) => 'Q' + (1000 + i));
  const entries = cities.flatMap(cityId => Array.from({length: 20}, (_, n) => ({
    ...place, id: cityId + '-' + n, cityId, city: 'City ' + cityId,
  })));
  const data = {activeWorldDirectory: async () => entries, readings: [{...readings()[0], cityIds: cities}]};
  const archive = await load('../readings/page.tsx');
  for (const page of [directory(data), archive(data)]) {
    const markup = await html(page);
    const groups = [...markup.matchAll(/<details[^>]*name="city-directory"[^>]*><summary>.*?<\/summary>(.*?)<\/details>/gs)];
    assert.equal(groups.length, 32);
    const ids = groups.flatMap(([, group]) => {
      const links = [...group.matchAll(/href="\/en\/places\/cities\/(q\d+)"/g)].map(match => match[1].toUpperCase());
      assert.ok(links.length > 0 && links.length <= 32);
      return links;
    });
    assert.deepEqual(ids, cities);
    assert.doesNotMatch(markup, /"cityIds"|"originalName"/);
  }
});

test('Taiwan planning answers require a visible released edition and stay out of filtered archive results', async () => {
  const archive = await load('../readings/page.tsx');
  const city = await load('cities/[city]/page.tsx');
  const original = process.env.KINNSO_EDITORIAL_RELEASES_ENABLED;
  process.env.KINNSO_EDITORIAL_RELEASES_ENABLED = 'true';
  try {
    const id = 'destinations/taipei-city-mall-guide';
    const route = '/zh-tw/articles/' + id;
    const story = {locale:'zh-tw', id, category:'destinations', title:'北車路線', date:'2026-01-01',
      cityIds:['Q1867'], newsroom:'imported', url:'https://www.kinnso.ai' + route};
    const data = {
      activeWorldDirectory: async () => paris.map(p => ({...p, cityId:'Q1867', city:'臺北市'})),
      readings: [story, ...readings('zh-tw').map(r => ({...r,cityIds:['Q1867']}))],
    };
    for (const page of [await html(archive(data),'zh-tw'),await html(city(data),'zh-tw',{},'q1867')]) {
      assert.match(page,/台北車站轉車/);
      assert.ok(page.includes('href="' + route + '"'));
      assert.equal(schema(page).citation.length,1);
      assert.ok(schema(page).citation[0].url.startsWith('https://www.metro.taipei/'));
      assert.deepEqual(schema(page).relatedLink,['https://kinnso-os.vercel.app'+route]);
    }
    assert.doesNotMatch(await html(archive(data),'zh-tw',{q:'北車'}), /planning-notes/);
    for (const row of [null, {...story, newsroom:undefined}, {...story,locale:'zh-HK'}, {...story,url:'https://other.example/'}]) {
      const options = {...data, readings:[...(row ? [row] : []), ...data.readings.slice(1)]};
      assert.doesNotMatch(await html(city(options),'zh-tw',{},'q1867'), /planning-notes|metro\.taipei/);
    }
  } finally {
    if (original === undefined) delete process.env.KINNSO_EDITORIAL_RELEASES_ENABLED;
    else process.env.KINNSO_EDITORIAL_RELEASES_ENABLED = original;
  }
});

test('original travel answers appear in the matching eligible city and archive with matching citations', async () => {
  const city = await load('cities/[city]/page.tsx');
  const archive = await load('../readings/page.tsx');
  const examples = [
    ['ja', 'Q1490', '浅草駅から雷門', ['https://www.gotokyo.org/jp/destinations/eastern-tokyo/asakusa/index.html']],
    ['ja', 'Q35765', '大阪城の天守閣へ行くなら', ['https://osaka-info.jp/experience/ja/osaka/spot/200']],
    ['ja', 'Q34600', '京都駅から伏見稲荷大社', ['https://ja.kyoto.travel/feature/traffic/access.php?id=8']],
    ['ja', 'Q169134', '近鉄奈良駅から奈良公園', [
      'https://www.japan.travel/en/destinations/kansai/nara/nara-park-and-around/',
      'https://www.visitnara.jp/venues/S01487/',
    ]],
    ['zh-HK', 'Q8646', '中環去尖沙咀搭天星小輪', ['https://www.td.gov.hk/tc/transport_in_hong_kong/public_transport/ferries/service_details/index_t.html']],
    ['zh-HK', 'Q14773', '由議事亭前地行去大三巴', [
      'https://www.macaotourism.gov.mo/zh-hant/macao-full-of-fun/world-heritage-tour-in-central-district',
      'https://www.macaotourism.gov.mo/zh-hant/macao-full-of-fun/world-heritage-tour-in-central-district/ruins-of-st-pauls',
    ]],
    ['en', 'Q334', 'Which MRT exit', [
      'https://www.gardensbythebay.com.sg/en/plan-your-visit/getting-here.html',
      'https://www.gardensbythebay.com.sg/en/things-to-do/attractions.html',
    ]],
    ['en', 'Q1858', 'How can I combine Hoan Kiem Lake', ['https://vietnam.travel/things-to-do/perfect-weekend-ha-noi/']],
    ['en', 'Q1865', 'How do I reach Batu Caves', [
      'https://www.malaysia.travel/explore/batu-caves',
    ]],
    ['th', 'Q1861', 'เที่ยววัดโพธิ์กับวัดอรุณฯ', ['https://visit.bangkok.go.th/th/plan-your-visit/route/134']],
    ['th', 'Q52028', 'จากตัวเมืองเชียงใหม่ จะขึ้นไปวัดพระธาตุดอยสุเทพ', ['https://www.tourismthailand.org/Attraction/wat-phra-that-doi-suthep']],
  ];
  for (const [locale, id, question, sources] of examples) {
    const expectedAnswerCount = (locale === 'ja' && id === 'Q169134') || (locale === 'zh-HK' && id === 'Q8646') ? 2 : 1;
    const cityId = id.toLowerCase();
    const rows = readings(locale).map(row => ({...row, cityIds: [id]}));
    const places = paris.map(p => ({...p, cityId: id}));
    const options = {activeWorldDirectory: async () => places, readings: [...rows, ...readings('ko').map(row => ({...row, cityIds: [id]}))]};
    for (const page of [city(options), archive(options)]) {
      const markup = await html(page, locale, {}, cityId);
      const section = markup.match(/<section[^>]*data-testid="planning-notes"[^>]*>[\s\S]*?<\/section>/)?.[0];
      const answers = section?.match(/<article id="answer-[a-z0-9_-]+">[\s\S]*?<\/article>/g) ?? [];
      assert.equal(answers.length, expectedAnswerCount, locale + '/' + cityId);
      const [original] = answers;
      assert.ok(original?.includes(question), cityId);
      assert.deepEqual(
        [...section.matchAll(/<a href="([^"]+)" rel="external noreferrer">([^<]+)<\/a>/g)]
          .map(([, url, name]) => ({'@type': 'WebPage', name, url})),
        schema(markup).citation,
      );
      assert.deepEqual([...original.matchAll(/<a href="([^"]+)" rel="external noreferrer">/g)].map(([, url]) => url), sources);
      assert.equal(schema(markup).relatedLink, undefined);
      const filtered = await html(page, locale, {extra: '1'}, cityId);
      assert.doesNotMatch(filtered, /planning-notes/);
      assert.equal(schema(filtered).citation, undefined);
      assert.doesNotMatch(await html(page, 'ko', {}, cityId), /planning-notes/);
    }
    const thin = {...options, activeWorldDirectory: async () => places.slice(0, 4)};
    assert.doesNotMatch(await html(city(thin), locale, {}, cityId), /planning-notes/);
    assert.doesNotMatch(await html(archive(thin), locale), /planning-notes/);
    const shortArchive = {...options, readings: rows.slice(0, 1)};
    assert.doesNotMatch(await html(archive(shortArchive), locale), /planning-notes/);
    assert.doesNotMatch(await html(city({...options, readings: []}), locale, {}, cityId), /planning-notes/);
  }
});

test('approved discovery wave answers render with approved locale, eligibility and citations', async () => {
  const city = await load('cities/[city]/page.tsx');
  const archive = await load('../readings/page.tsx');
  const wave = [
    {
      key: 'west-kowloon-two-museums', locale: 'zh-HK', cityId: 'Q8646',
      targetRoute: '/zh-HK/places/cities/q8646',
      slug: 'west-kowloon-two-museums-planning',
      question: '想一日參觀西九文化區嘅 M+ 同香港故宮文化博物館，預約前要分開確認咩？',
      answer: '兩間博物館都喺西九文化區，但門票同開放安排要分開處理。M+ 嘅部分公共空間免費開放；想參觀展廳，先喺官網核對適用嘅門票同入場安排。香港故宮文化博物館就要求持有效門票入場。兩館嘅休館日同特別開放安排唔同，計劃同日行程前，先分別喺官方網站核對當日開放時間、最後入場同門票，再預留喺區內步行往返兩館嘅時間。',
      sources: [
        {label: 'M+ 參觀指南', url: 'https://www.mplus.org.hk/en/plan-your-visit/'},
        {label: '香港故宮文化博物館 參觀指南', url: 'https://www.hkpm.org.hk/en/visit/plan-your-visit'},
      ],
      placeIds: ['9de4a093-653a-5cf6-be54-fa1740af4453', 'b66f17ec-0b4b-5c43-abeb-56820f8ba766'],
    },
    {
      key: 'nara-kofukuji-yakushiji', locale: 'ja', cityId: 'Q169134',
      targetRoute: '/ja/places/cities/q169134',
      slug: 'nara-kofukuji-yakushiji',
      question: '興福寺と薬師寺を同じ日に回るなら、どう移動する？',
      answer: '興福寺へは、近鉄奈良駅の東改札2番出口から徒歩約5分です。参拝後は近鉄奈良駅に戻り、大和西大寺駅で橿原線に乗り換えて西ノ京駅へ。薬師寺は西ノ京駅から徒歩約1分です。興福寺の五重塔は保存修理工事中で、境内の通路が変わることがあるため、当日は現地の案内に従ってください。',
      sources: [
        {label: '奈良市観光協会：興福寺', url: 'https://narashikanko.or.jp/spot/detail_10029.html'},
        {label: '近鉄：駅・路線図（京都線・橿原線）', url: 'https://www.kintetsu.co.jp/station/index.html?route=o'},
        {label: '奈良薬師寺 公式サイト：所在地・交通', url: 'https://www.yakushiji.or.jp/access.html'},
        {label: '興福寺：五重塔修理工事のお知らせ', url: 'https://www.kohfukuji.com/news/2065/'},
      ],
      placeIds: ['7e24b7e1-9c92-5fb2-a6f5-1b4f13073d19', 'bfcdc1aa-cc47-57db-84e4-c09672300509'],
    },
    {
      key: 'kuala-lumpur-klcc-merdeka', locale: 'ja', cityId: 'Q1865',
      targetRoute: '/ja/places/cities/q1865',
      slug: 'kuala-lumpur-klcc-merdeka',
      question: 'KLCCからムルデカ広場へは、どのLRTに乗ってどこで降りる？',
      answer: 'KLCC駅からLRTクラナ・ジャヤ線に乗り、マスジッド・ジャメック駅で降ります。駅の正面出口からムルデカ広場（ダタラン・ムルデカ）まで徒歩約5分です。周辺のスルタン・アブドゥル・サマド・ビルやマスジッド・ジャメも同じ駅を起点に歩いて回れます。当日は駅の出口表示と現地の案内に従ってください。',
      sources: [
        {label: 'ペトロナスツインタワー 公式アクセス案内', url: 'https://www.petronastwintowers.com.my/plan-your-visit/getting-here/'},
        {label: 'プラサラナ（Rapid KL）：クアラルンプール歴史散策', url: 'https://www.prasarana.com.my/mobiliti/menjejak-sejarah-kuala-lumpur/'},
      ],
      placeIds: ['c83642ad-fd72-5094-9957-3bebd2bbf911', '8ed4b8e5-fad8-5734-8d0b-24de9cbb5ffd', '809277e4-bbbf-5f40-8e37-51f7722c2786'],
    },
  ];
  for (const {key, locale, cityId, targetRoute, slug, question, answer, sources, placeIds} of wave) {
    const citySlug = cityId.toLowerCase();
    const localeRows = readings(locale).map(row => ({...row, cityIds: [cityId]}));
    const koreanRows = readings('ko').map(row => ({...row, cityIds: [cityId]}));
    const places = paris.map((p, i) => ({...p, id: placeIds[i] ?? p.id, cityId}));
    const options = {activeWorldDirectory: async () => places, readings: [...localeRows, ...koreanRows]};
    const ineligible = {...options, activeWorldDirectory: async () => places.slice(0, 4)};
    assert.equal(targetRoute, '/' + locale + '/places/cities/' + citySlug, key);

    for (const [makePage, route] of [[city, targetRoute], [archive, '/' + locale + '/readings']]) {
      const page = makePage(options);
      const markup = await html(page, locale, {}, citySlug);
      const section = markup.match(/<section[^>]*data-testid="planning-notes"[^>]*>[\s\S]*?<\/section>/)?.[0];
      assert.ok(section?.includes('<h3>' + question + '</h3>'), key + ' missing approved question on ' + route);
      const article = section.split('<article id="answer-' + slug + '">')[1]?.split('</article>')[0];
      assert.ok(article?.includes('<h3>' + question + '</h3>') && article.includes('<p>' + answer + '</p>'), key);
      const anchors = htmlFragment => [...htmlFragment.matchAll(/<a href="([^"]+)" rel="external noreferrer">([^<]+)<\/a>/g)]
        .map(([, url, name]) => ({'@type': 'WebPage', name, url}));
      assert.deepEqual(anchors(section), schema(markup).citation);
      assert.deepEqual(anchors(article), sources.map(({label, url}) => ({'@type': 'WebPage', name: label, url})));
      assert.equal(schema(markup).relatedLink, undefined);

      for (const hidden of [
        await html(page, locale, {extra: '1'}, citySlug),
        await html(page, 'ko', {}, citySlug),
        await html(makePage(ineligible), locale, {}, citySlug),
      ]) {
        assert.doesNotMatch(hidden, /planning-notes/);
        assert.equal(schema(hidden).citation, undefined);
      }
    }
  }
});

const tripIntentEnv = {
  KINNSO_TRIP_INTENT_LOOP_ENABLED: 'true',
  KINNSO_TRIP_INTENT_PUBLIC_ENABLED: 'true',
  KINNSO_TRAVELLER_PILOT_RUN_ID: '',
  KINNSO_TRAVELLER_PILOT_CITY_IDS: '',
  KINNSO_JOURNEY_FLOW_ENABLED: 'false',
  KINNSO_SUPABASE_URL: 'https://approved.supabase.co',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://approved.supabase.co',
  KINNSO_LEGACY_AUTH_ORIGIN: 'https://approved.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
};
const tripDestination = '11111111-1111-4111-8111-111111111111';

test('blank pilot settings keep contextual actions closed on public place and city pages', async () => {
  const city = await load('cities/[city]/page.tsx');
  const places = paris.map(candidate => ({...candidate, cityId: 'Q334', city: 'Singapore', country: 'Singapore'}));
  const env = {...tripIntentEnv, KINNSO_TRIP_INTENT_PUBLIC_ENABLED: undefined};
  const calls = [];
  const fetch = async url => { calls.push(url); return Response.json([]); };
  const placePage = await html(detail({...routes, env, fetch}));
  const cityPage = await html(city({
    env, fetch, activeWorldDirectory: async () => places,
    readings: readings().map(row => ({...row, cityIds: ['Q334']})),
  }), 'en', {}, 'q334');
  assert.doesNotMatch(placePage, /workroom\/plan/);
  assert.match(placePage, /data-testid="place-guide"/);
  assert.doesNotMatch(cityPage, /workroom\/plan/);
  assert.match(cityPage, /Which MRT exit should I use for Gardens by the Bay/);
  assert.deepEqual(calls, []);
});

test('place names and trip actions use the Wikidata IDs and retain the creator action', async () => {
  const calls = [];
  const options = {
    ...routes, env: tripIntentEnv,
    fetch: async url => {
      const request = new URL(url);
      assert.equal(request.pathname, '/rest/v1/kinnso_trip_destination_approvals');
      calls.push(request.searchParams.get('city_qid'));
      return Response.json([{destination_id: tripDestination}]);
    },
  };
  const markup = await html(detail(options));
  assert.ok(markup.includes('href="/en/workroom/plan?planSource=place&amp;cityId=Q90&amp;destinationId=11111111-1111-4111-8111-111111111111&amp;placeId=Q243"'));
  assert.match(markup, /Plan this trip/);
  assert.match(markup, /data-testid="place-guide"/);
  assert.deepEqual(calls, ['eq.Q90']);

  const before = calls.length;
  const filtered = await html(detail(options), 'en', {page: '2'});
  assert.doesNotMatch(filtered, /Plan this trip|Plan around this question|workroom\/plan/);
  assert.doesNotMatch(await html(detail({...options, readWorldPlace: async () => {throw Error('offline');}})), /workroom\/plan/);
  await assert.rejects(html(detail(options), 'fr'), /404/);
  assert.doesNotMatch(await html(detail({...options, env: {...tripIntentEnv, KINNSO_TRIP_INTENT_LOOP_ENABLED: 'false'}})), /workroom\/plan/);
  assert.equal(calls.length, before);
  assert.match(await html(detail({...options, fetch: async () => Response.json([])})),
    /href="\/en\/workroom\/plan\?planSource=place&amp;cityId=Q90&amp;placeId=Q243"/);
  assert.match(await html(detail(options), 'zh-HK'), /href="\/zh-HK\/workroom\/plan\?/);
  for (const locale of publicLanguages.filter(value => value !== 'zh-HK')) {
    assert.match(await html(detail(options), locale), /href="\/en\/workroom\/plan\?/);
  }
});

test('city pages and planning answers share a city resolution and keep filtered or thin views free of actions', async () => {
  const city = await load('cities/[city]/page.tsx');
  const archive = await load('../readings/page.tsx');
  const places = paris.map(candidate => ({...candidate, cityId: 'Q334', city: 'Singapore', country: 'Singapore'}));
  const calls = [];
  const options = {
    env: tripIntentEnv,
    activeWorldDirectory: async () => places,
    readings: readings().map(row => ({...row, cityIds: ['Q334']})),
    fetch: async url => {
      const request = new URL(url);
      assert.equal(request.pathname, '/rest/v1/kinnso_trip_destination_approvals');
      calls.push(request.searchParams.get('city_qid'));
      return Response.json([{destination_id: tripDestination}]);
    },
  };
  const action = /href="\/en\/workroom\/plan\?planSource=answer&amp;cityId=Q334&amp;destinationId=11111111-1111-4111-8111-111111111111&amp;topic=gardens-by-the-bay-visit"/;
  const cityPage = await html(city(options), 'en', {}, 'q334');
  assert.match(cityPage, /Plan a trip to Singapore/);
  assert.match(cityPage, /href="\/en\/workroom\/plan\?planSource=city&amp;cityId=Q334&amp;destinationId=11111111-1111-4111-8111-111111111111"/);
  assert.match(cityPage, action);
  assert.match(cityPage, /Plan around this question/);
  const archivePage = await html(archive(options));
  assert.match(archivePage, action);
  assert.match(archivePage, /Plan around this question/);
  assert.deepEqual(calls, ['eq.Q334', 'eq.Q334']);

  const thin = {...options, activeWorldDirectory: async () => places.slice(0, 4)};
  for (const filtered of [await html(city(options), 'en', {extra: '1'}, 'q334'),
    await html(archive(options), 'en', {q: 'Paris'}), await html(city(thin), 'en', {}, 'q334'),
    await html(city({...options, activeWorldDirectory: async () => {throw Error('offline');}}), 'en', {}, 'q334')]) {
    assert.doesNotMatch(filtered, /Plan this trip|Plan around this question/);
    assert.doesNotMatch(filtered, /workroom\/plan/);
  }
  await assert.rejects(html(city(options), 'fr', {}, 'q334'), /404/);
  assert.equal(calls.length, 2);
});

const pilotRun = '33333333-3333-4333-8333-333333333333';
const pilotDestination = '22222222-2222-4222-8222-222222222222';
const macauDestination = '44444444-4444-4444-8444-444444444444';
const pilotBaseEnv = {
  ...tripIntentEnv,
  KINNSO_TRAVELLER_PILOT_RUN_ID: pilotRun,
};

function pilotClient({ member = true, reviewed = true } = {}) {
  const state = { member, reviewed };
  const calls = [];
  return {
    state, calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'can_use_kinnso_traveller_pilot') {
        return { data: state.member && args?.p_run_id === pilotRun, error: null };
      }
      if (name === 'is_kinnso_traveller_pilot_place') {
        return { data: state.member && state.reviewed && args?.p_run_id === pilotRun, error: null };
      }
      throw Error('unexpected rpc ' + name);
    },
  };
}

function pilotFetch(approvals = [{ destination_id: pilotDestination }], requests = []) {
  return async url => {
    const request = new URL(url);
    assert.equal(request.pathname, '/rest/v1/kinnso_trip_destination_approvals');
    const city = request.searchParams.get('city_qid');
    requests.push(city);
    return Response.json(typeof approvals === 'function' ? approvals(city) : approvals);
  };
}

function answerPlanHref(markup, slug) {
  const article = markup.match(new RegExp('<article id="answer-' + slug + '">([\\s\\S]*?)</article>'))?.[1] ?? '';
  const href = article.match(/href="([^"]*\/workroom\/plan[^"]*)"/)?.[1];
  return href?.replaceAll('&amp;', '&') ?? null;
}

test('pilot place entry is hidden without current review and exact-run membership while the public page remains usable', async () => {
  const signedOut = await html(detail({
    ...routes, env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q90' },
    serverClient: async () => null, fetch: pilotFetch(),
  }));
  assert.doesNotMatch(signedOut, /workroom\/plan|Plan this trip/);
  assert.match(signedOut, /data-testid="place-guide"/);

  const requests = [];
  const nonparticipantClient = pilotClient({ member: false });
  const nonparticipant = await html(detail({
    ...routes, env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q90' },
    serverClient: async () => nonparticipantClient, fetch: pilotFetch([{ destination_id: pilotDestination }], requests),
  }));
  assert.doesNotMatch(nonparticipant, /workroom\/plan|Plan this trip/);
  assert.equal(requests.length, 0);

  const unreviewedClient = pilotClient({ reviewed: false });
  const unreviewed = await html(detail({
    ...routes, env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q90' },
    serverClient: async () => unreviewedClient, fetch: pilotFetch(),
  }));
  assert.doesNotMatch(unreviewed, /workroom\/plan|Plan this trip/);
  assert.deepEqual(unreviewedClient.calls.map(call => call.name),
    ['can_use_kinnso_traveller_pilot', 'is_kinnso_traveller_pilot_place']);

  const activeClient = pilotClient();
  const active = await html(detail({
    ...routes, env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q90' },
    serverClient: async () => activeClient, fetch: pilotFetch(),
  }));
  assert.ok(active.includes('href="/en/workroom/plan?planSource=place&amp;cityId=Q90&amp;destinationId='
    + pilotDestination + '&amp;placeId=Q243"'));
  assert.match(active, /Plan this trip/);
  assert.deepEqual(activeClient.calls.map(call => call.name),
    ['can_use_kinnso_traveller_pilot', 'is_kinnso_traveller_pilot_place']);

  const outOfScope = await html(detail({
    ...routes, env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q84' },
    serverClient: async () => pilotClient(), fetch: pilotFetch(),
  }));
  assert.doesNotMatch(outOfScope, /workroom\/plan|Plan this trip/);

  for (const query of [{ destinationId: '55555555-5555-4555-8555-555555555555' }, { page: '2' }]) {
    const filtered = await html(detail({
      ...routes, env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q90' },
      serverClient: async () => pilotClient(), fetch: pilotFetch(),
    }), 'en', query);
    assert.doesNotMatch(filtered, /workroom\/plan|Plan this trip/);
  }
});

test('pilot city and answer actions require current membership and a qualified city mapping', async () => {
  const city = await load('cities/[city]/page.tsx');
  const places = paris.map(candidate => ({ ...candidate, cityId: 'Q334', city: 'Singapore', country: 'Singapore' }));
  const rows = readings().map(row => ({ ...row, cityIds: ['Q334'] }));
  const base = {
    env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q334' },
    activeWorldDirectory: async () => places,
    readings: rows,
  };
  const cityHref = '/en/workroom/plan?planSource=city&cityId=Q334&destinationId=' + pilotDestination;
  const answerHref = '/en/workroom/plan?planSource=answer&cityId=Q334&destinationId='
    + pilotDestination + '&topic=gardens-by-the-bay-visit';

  for (const serverClient of [async () => null, async () => pilotClient({ member: false })]) {
    const markup = await html(city({ ...base, serverClient, fetch: pilotFetch() }), 'en', {}, 'q334');
    assert.ok(markup.includes('Eiffel Tower'));
    assert.ok(markup.includes('Which MRT exit should I use for Gardens by the Bay'));
    assert.doesNotMatch(markup, /workroom\/plan/);
  }

  const activeClient = pilotClient();
  const active = await html(city({
    ...base, serverClient: async () => activeClient, fetch: pilotFetch(),
  }), 'en', {}, 'q334');
  assert.ok(active.includes('href="' + cityHref.replaceAll('&', '&amp;') + '"'));
  assert.ok(active.includes('Plan a trip to Singapore</a>'));
  assert.equal(answerPlanHref(active, 'gardens-by-the-bay-visit'), answerHref);
  assert.deepEqual(activeClient.calls.map(call => call.name), ['can_use_kinnso_traveller_pilot']);

  const outOfScope = await html(city({
    ...base, env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q90' },
    serverClient: async () => pilotClient(), fetch: pilotFetch(),
  }), 'en', {}, 'q334');
  assert.doesNotMatch(outOfScope, /workroom\/plan/);
  assert.ok(outOfScope.includes('Eiffel Tower'));
});

test('pilot readings actions use each verified answer city and topic, hide denied cards and stop after revocation', async () => {
  const archive = await load('../readings/page.tsx');
  const hongKongPlaces = paris.map((candidate, index) => ({
    ...candidate, id: 'hk-' + index, slug: 'q' + (200 + index), cityId: 'Q8646', city: '香港',
  }));
  const macauPlaces = paris.map((candidate, index) => ({
    ...candidate, id: 'mo-' + index, slug: 'q' + (300 + index), cityId: 'Q14773', city: '澳門',
  }));
  const rows = readings('zh-HK').map((row, index) => ({
    ...row, cityIds: [index % 2 ? 'Q14773' : 'Q8646'],
  }));
  const cityDestination = city => ({ 'eq.Q8646': pilotDestination, 'eq.Q14773': macauDestination })[city] ?? null;
  const approvals = cities => {
    const destination_id = cityDestination(cities);
    return destination_id ? [{ destination_id }] : [];
  };
  const base = {
    env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646,Q14773' },
    activeWorldDirectory: async () => [...hongKongPlaces, ...macauPlaces],
    readings: rows,
  };

  const signedOut = await html(archive({
    ...base, serverClient: async () => null, fetch: pilotFetch(approvals),
  }), 'zh-HK');
  assert.match(signedOut, /中環去尖沙咀搭天星小輪/);
  assert.match(signedOut, /由議事亭前地行去大三巴/);
  assert.doesNotMatch(signedOut, /workroom\/plan/);

  const activeClient = pilotClient();
  const active = await html(archive({
    ...base, serverClient: async () => activeClient, fetch: pilotFetch(approvals),
  }), 'zh-HK');
  assert.equal(answerPlanHref(active, 'star-ferry-piers'),
    '/zh-HK/workroom/plan?planSource=answer&cityId=Q8646&destinationId=' + pilotDestination + '&topic=star-ferry-piers');
  assert.equal(answerPlanHref(active, 'macau-senado-st-pauls-walk'),
    '/zh-HK/workroom/plan?planSource=answer&cityId=Q14773&destinationId=' + macauDestination
    + '&topic=macau-senado-st-pauls-walk');
  assert.deepEqual([...new Set(activeClient.calls.map(call => call.name))], ['can_use_kinnso_traveller_pilot']);

  const singleCity = await html(archive({
    ...base, env: { ...pilotBaseEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646' },
    serverClient: async () => pilotClient(), fetch: pilotFetch(approvals),
  }), 'zh-HK');
  assert.ok(singleCity.includes('destinationId=' + pilotDestination + '&amp;topic=star-ferry-piers'));
  assert.match(singleCity, /由議事亭前地行去大三巴/);
  assert.equal(answerPlanHref(singleCity, 'macau-senado-st-pauls-walk'), null);

  const statefulClient = pilotClient();
  const options = {
    ...base, serverClient: async () => statefulClient, fetch: pilotFetch(approvals),
  };
  assert.match(await html(archive(options), 'zh-HK'), /workroom\/plan/);
  statefulClient.state.member = false;
  assert.doesNotMatch(await html(archive(options), 'zh-HK'), /workroom\/plan/);
});
