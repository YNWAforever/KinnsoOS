import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import {renderToReadableStream} from 'react-dom/server';
import {articleBlocks} from '../lib/seo/public-article.ts';
import * as language from '../lib/seo/public-language.ts';
import * as presentation from '../lib/seo/article-presentation.ts';
import * as categories from '../lib/seo/article-labels.ts';
import {readArchive} from '../lib/editorial/archive.ts';
import {publicStarters} from '../lib/editorial/starters.ts';
import {starterTripHref} from '../lib/studio/starter-trip.ts';
import {travellerTripIntentMode} from '../lib/pilot/traveller-request.ts';
import recipes from '../lib/editorial/starters.json' with {type:'json'};
import inventory from '../lib/places/world-data.json' with {type:'json'};
import {discoveryCopy} from '../app/[locale]/places/discovery-copy.ts';
import {labels} from '../app/[locale]/places/labels.ts';

// Exercise the real server components with isolated request, archive and visibility boundaries.
function load(path, mocks = {}) {
  const source = readFileSync(new URL('../app/[locale]/' + path + '.tsx', import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  }});
  const dependencies = {
    react, 'react/jsx-runtime': jsx, '../../../lib/seo/public-language': language,
    '../../../lib/seo/article-presentation': presentation, '../../../lib/seo/article-labels': categories,
    '../places/discovery-copy': {discoveryCopy}, '../places/labels': {labels}, ...mocks,
  };
  const exports = {};
  new Function('require', 'exports', outputText)(name => dependencies[name] ?? {default: {}}, exports);
  return exports;
}

const icons = load('places/presentation');
function reader(discovery, starters = {publicStarters: () => []}) {
  const routes = load('places/ArticleRoutes', {'./presentation': icons, '../../../lib/editorial/starters': starters,
    '../../../lib/studio/starter-trip': {starterTripHref}});
  const suggestions = load('[[...route]]/ArticleSuggestions', {
    '../places/ArticleRoutes': routes, '../places/discovery': discovery, '../places/presentation': icons,
  });
  return load('[[...route]]/NativeArticle', {'./ArticleSuggestions': suggestions, '../places/presentation': icons});
}

function fixture(locale) {
  const authored = language.authoredLanguage(locale);
  return {
    id: 'copy', slug: 'walk', category: 'destinations', locale: authored,
    originalUrl: 'https://www.kinnso.ai/' + authored + '/articles/destinations/walk',
    title: '河畔 · ' + authored, metadataTitle: 'Old SEO title', author: 'Mei',
    publishedAt: '2024-02-29', updatedAt: null, coverImage: null, shareImage: null,
    summary: 'A single lead', description: 'A single lead',
    blocks: articleBlocks([
      {type: 'text', id: 'lead', content: '<p>A single lead</p><script>unsafe()</script>'},
      {type: 'number-box', id: 'one', title: 'First stop', content: '<p>Walk <strong>east</strong>.</p>'},
      {type: 'detail-box', id: 'visit', title: 'Visit', time: '9 am', website: {label: 'Hours', link: 'https://example.org/'}},
      {type: 'info-box', id: 'credit', title: 'Credits', content: '<p>Map by Mei</p>'},
    ]),
    faqs: [{question: 'When?', answer: 'Morning'}],
  };
}

async function markup(node) {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return new Response(stream).text();
}

test('seven exact editions share the original canonical, inert Article data and a single visible lead', async () => {
  const {NativeArticle} = reader({archiveRows: async () => []});
  for (const locale of language.publicLanguages) {
    const article = fixture(locale);
    const meta = presentation.articlePageMetadata(article);
    assert.deepEqual(meta.title, {absolute: article.title});
    assert.deepEqual(meta.alternates, {canonical: article.originalUrl});
    assert.deepEqual(meta.robots, {index: false, follow: false});
    assert.equal(meta.openGraph.url, article.originalUrl);
    assert.equal(meta.openGraph.title, article.title);
    assert.equal(meta.twitter.title, article.title);
    const html = await markup(NativeArticle({locale, article}));
    const [script, payload] = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/);
    const data = JSON.parse(payload);
    assert.equal(data['@type'], 'Article');
    assert.equal(data.url, article.originalUrl);
    assert.equal(data.headline, article.title);
    assert.equal(data.inLanguage, article.locale);
    assert.equal(data.datePublished, article.publishedAt);
    assert.equal(data.creditText, article.author);
    const body = html.replace(script, '');
    assert.equal(body.split(article.description).length, 2);
    for (const expected of ['<h1>' + article.title + '</h1>', 'lang="' + language.contentLanguage(locale) + '"',
      'href="/' + locale + '/readings"', 'href="' + article.originalUrl + '"', discoveryCopy[locale].archive,
      discoveryCopy[locale].source, language.articleQuestions[locale], 'dateTime="2024-02-29"', 'Mei',
      '<strong>east</strong>', 'Map by Mei', '9 am', 'href="https://example.org/"']) assert.ok(body.includes(expected), expected);
    assert.doesNotMatch(body, /unsafe|Old SEO title|<img|studio\/|<form/);
  }
});

test('publication day matches the source calendar and captions stay attached to supplied images', async () => {
  const article = fixture('en');
  article.publishedAt = '2024-02-28T18:00:00Z';
  article.updatedAt = '2024-03-01T10:00:00Z';
  article.author = null;
  article.blocks.push(...articleBlocks([{id: 'photos', type: 'multiple-image', title: 'At the river',
    images: [{original: 'https://cdn.kinnso.ai/river.jpg', desc: 'Photo by Yan'}]}]));
  const {NativeArticle} = reader({archiveRows: async () => [{locale: 'en', url: article.originalUrl, cityIds: ['Q2']}],
    directory: async () => null});
  const html = await markup(NativeArticle({article, locale: 'en'}));
  assert.ok(html.includes('<time dateTime="2024-02-28T18:00:00Z">February 29, 2024</time>'));
  assert.ok(html.includes('<figcaption>Photo by Yan</figcaption>'));
  assert.ok(html.includes('href="#article-block-3"'));
  assert.doesNotMatch(html, /article-places|<bdi>|studio\//);
  assert.equal(JSON.parse(presentation.articleStructuredData(article)).dateModified, article.updatedAt);
});

test('rejects mismatched source links and escapes authored markup in JSON-LD', () => {
  const article = fixture('ja');
  for (const originalUrl of [fixture('en').originalUrl, article.originalUrl + '?token=1', article.originalUrl + '-other']) {
    assert.throws(() => presentation.articlePageMetadata({...article, originalUrl}));
  }
  const title = '</script><script>bad()</script>';
  const json = presentation.articleStructuredData({...article, title});
  assert.ok(!json.includes('<'));
  assert.equal(JSON.parse(json).headline, title);
});

test('the detail branch shares one read with metadata, bypasses listings and keeps legacy walk lookups', async () => {
  for (const native of [true, false]) {
    const article = fixture('zh-HK');
    if (!native) delete article.originalUrl;
    const calls = [];
    const memo = fn => {
      const values = new Map();
      return (...args) => {
        const key = JSON.stringify(args);
        if (!values.has(key)) values.set(key, fn(...args));
        return values.get(key);
      };
    };
    const page = load('[[...route]]/page', {
      react: {...react, cache: memo}, '../../integration/LocalizedEntryPage': {PublicEntryFrame: ({children}) => children},
      '../../../lib/seo/public-routes': {readLiveArticles: () => assert.fail('listing check on detail')},
      '../../../lib/seo/public-article': {readPublicArticle: (...args) => { calls.push(args.slice(0, 3)); return article; }},
      '../../../lib/walks/plans': {articlePlan: () => ({})},
      '../../../lib/walks/DestinationWalk': {resolvedWalk: () => { calls.push('walk'); return null; }},
      '../../../lib/walks/district-day': {readDistrictDay: async () => { calls.push('district'); return null; }},
      '../../../lib/seo/PublicArticleContent': {PublicArticleContent: () => 'Legacy reader'},
      '../../../lib/pilot/traveller-request': {travellerTripIntentMode},
      './NativeArticle': reader({archiveRows: async () => []}),
    });
    const props = {params: Promise.resolve({locale: 'zh-HK', route: ['articles', 'destinations', 'walk']})};
    const [meta, element] = await Promise.all([page.generateMetadata(props), page.default(props)]);
    assert.deepEqual(calls, [['destinations', 'walk', 'zh-HK'], ...(native ? [] : ['walk', 'district'])]);
    assert.equal(meta.alternates.canonical, article.originalUrl ?? 'https://kinnso-os.vercel.app/zh-HK/articles/destinations/walk');
    assert.match(await markup(element), native ? /Kinnso Picks/ : /Legacy reader/);
  }
});

const starterOrigin = 'https://example.supabase.co';
const starterEnv = {KINNSO_SUPABASE_URL: starterOrigin, KINNSO_APPROVED_SUPABASE_ORIGIN: starterOrigin,
  KINNSO_LEGACY_AUTH_ORIGIN: starterOrigin, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'};

test('all nine curated editions render localized private starter cards on their native articles', async () => {
  assert.equal(recipes.length, 9);
  for (const recipe of recipes) {
    const {locale, key, id, placeIds} = recipe;
    const rows = (await readArchive(locale, {})).search('');
    const row = rows.find(item => item.id === id);
    let reads = 0;
    let starterCalls = 0;
    const active = async url => {
      reads++;
      const ids = url.searchParams.get('id');
      return Response.json(inventory.places.filter(place => ids.includes(place.id))
        .map(p => ({id: p.id, status: 'active', provider_place_id: 'wikidata:' + p.qid})));
    };
    const {NativeArticle} = reader({
      archiveRows: async () => rows,
      directory: async () => assert.fail('Curated article fell back to generic Places: ' + key),
    }, {
      publicStarters: (lang, items) => {
        starterCalls++;
        return publicStarters(lang, items, undefined, starterEnv, active);
      },
    });
    const article = {...fixture(locale), category: row.category, slug: id.split('/')[1], title: row.title, originalUrl: row.url};
    const html = await markup(NativeArticle({article, locale}));
    assert.equal(starterCalls, 1);
    assert.equal(reads, 1);
    assert.ok(html.includes(recipe.route));
    assert.equal(html.match(/studio\/guides\/new/g)?.length, 1);
    assert.ok(html.includes('/' + language.publicAccountLanguage(locale) + '/studio/guides/new?starter=' + key + '&amp;lang=' + locale));
    const routeSection = html.match(/<section aria-labelledby="route-heading".*?<\/section>/s)[0];
    const actions = [...routeSection.matchAll(/<a\b[^>]*data-starter-action="([^"]+)"[^>]*>/g)];
    assert.deepEqual(actions.map(match => match[1]), ['plan', 'creator']);
    const [plan, creator] = actions;
    const source = routeSection.indexOf('href="' + row.url + '"');
    assert.ok(source >= 0 && plan.index > source && plan.index > routeSection.lastIndexOf('</ol>'));
    assert.match(plan[0], /aria-describedby="route-trip-note"/);
    assert.match(creator[0], /aria-describedby="route-creator-note"/);
    const tripLabel = {
      en: 'Plan my trip', 'zh-HK': '規劃我的行程', 'zh-tw': '規劃我的行程', ja: '旅のプランを作る',
    }[locale];
    assert.ok(plan[0].includes('aria-label="' + tripLabel + ' · ' + recipe.route + '"'));
    const orderedStops = [...routeSection.matchAll(/<li><a href="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(orderedStops, placeIds.map(id => '/' + locale + '/places/' +
      inventory.places.find(p => p.id === id).qid.toLowerCase()));
    assert.ok(html.includes('href="' + row.url + '" rel="external noreferrer"'));
    if (locale === 'ja') {
      assert.match(html, /記事から旅のルートを組み立てる/);
      assert.match(html, /id="route-creator-note"[^>]*>Kinnso アカウントが必要です。編集画面は英語で開きます。スポット名とルートは日本語のまま引き継がれます。<\/p>/);
      assert.ok(creator[0].includes('aria-label="非公開ガイドを作成 · ' + recipe.route + '"'));
      assert.match(html, /非公開ガイドを作成<\/a>/);
    }
    assert.doesNotMatch(html, /<form|<button/);
  }
});

test('a Japanese article without a usable starter keeps directory suggestions, and a withdrawn source shows no starter', async () => {
  const locale = 'ja';
  const recipe = recipes.find(row => row.locale === locale);
  const row = (await readArchive(locale, {})).search('').find(item => item.id === recipe.id);
  const article = {...fixture(locale), category: row.category, slug: recipe.id.split('/')[1], title: row.title, originalUrl: row.url};
  const fallbackPlace = {id: 'directory-stop', category: 'museum', title: '近くの博物館', city: '近隣の街', language: locale};
  let reads = 0;
  const starters = {publicStarters: (lang, items) => publicStarters(lang, items, undefined, starterEnv, async () => {
    reads++;
    return Response.json([]);
  })};
  const discovery = {
    archiveRows: async () => [row],
    directory: async (lang, city) => {
      assert.deepEqual([lang, city], [locale, row.cityIds[0]]);
      return [fallbackPlace];
    },
    cityPath: city => '/places/cities/' + city.toLowerCase(),
    detailPath: () => '/ja/places/q3',
  };
  const {NativeArticle} = reader(discovery, starters);
  const html = await markup(NativeArticle({article, locale}));
  assert.equal(reads, 1);
  assert.doesNotMatch(html, /[?&]starter=|id="route-heading"/);
  assert.match(html, /href="\/ja\/places\/q3"[^>]*>/);
  assert.ok(html.includes(fallbackPlace.title));
  assert.match(html, /href="\/en\/studio\/guides\/new\?place=directory-stop"/);
  assert.doesNotMatch(html, /<form|<button/);

  const archive = await readArchive(locale, {KINNSO_ARCHIVE_WITHDRAWALS: JSON.stringify([recipe.id])});
  const withdrawn = reader({...discovery, archiveRows: async () => archive.search('')}, starters);
  assert.doesNotMatch(await markup(withdrawn.NativeArticle({article, locale})), /[?&]starter=|id="route-heading"/);
  assert.equal(reads, 1);
});

test('suggestions use the matching city and local place, with no write or unrelated edition', async () => {
  const locale = 'ko';
  const article = fixture(locale);
  const place = {id: 'stop', category: 'museum', title: '박물관', city: '서울', language: locale};
  const {NativeArticle} = reader({
    archiveRows: async () => [{url: article.originalUrl, locale: 'en', cityIds: ['Q1']},
      {url: article.originalUrl, locale, cityIds: ['Q2']}],
    directory: async (lang, city) => { assert.deepEqual([lang, city], [locale, 'Q2']); return [place, place]; },
    cityPath: () => '/places/cities/q2', detailPath: () => '/ko/places/q3',
  }, {publicStarters: () => assert.fail('Unsupported locale reached the starter resolver')});
  const html = await markup(NativeArticle({locale, article}));
  assert.match(html, /href="\/ko\/places\/q3"/);
  assert.match(html, /href="\/en\/studio\/guides\/new\?place=stop"/);
  assert.equal(html.match(/\?place=stop/g)?.length, 1);
  assert.ok(html.includes(labels.ko.account));
  assert.doesNotMatch(html, /<form|<button/);
});
