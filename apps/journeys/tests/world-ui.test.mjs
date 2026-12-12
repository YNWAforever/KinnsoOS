import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {publicLanguages} from '../lib/seo/public-language.ts';

const require = createRequire(import.meta.url);
const place = {
  id: '12345678-1111-4222-8333-444444444444', slug: 'q243', title: 'Eiffel Tower',
  originalName: 'Tour Eiffel', city: 'Paris', country: 'France', countryCode: 'FR',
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
        builder.onResolve({filter: /lib\/places\/world$/}, () => ({path: 'world', external: true}));
        builder.onResolve({filter: /\.module\.css$/}, () => ({path: 'styles', external: true}));
        builder.onResolve({filter: /integration\/LocalizedEntryPage$/}, () => ({path: 'frame', external: true}));
      },
    }],
  });
  return (world = {}) => {
    const module = {exports: {}};
    new Function('require', 'module', 'exports', outputFiles[0].text)(name => {
      if (name === 'world') return world;
      if (name === 'styles') return {};
      if (name === 'frame') return {PublicEntryFrame: ({children}) => children};
      if (name === 'next/navigation') return {notFound() {throw Error('404');}, redirect(path) {throw Error(path);}};
      return require(name);
    }, module, module.exports);
    return module.exports;
  };
}

const directory = await load('page.tsx');
const detail = await load('[slug]/page.tsx');
function props(locale = 'en', query = {}, slug = 'q243') {
  return {params: Promise.resolve({locale, slug}), searchParams: Promise.resolve(query)};
}
async function html(page, ...args) {
  return renderToStaticMarkup(await page.default(props(...args)));
}

test('all public locales render localized search, canonical detail links, private guide handoff and noindex', async () => {
  const titles = new Set();
  for (const locale of publicLanguages) {
    const list = directory({searchWorldPlaces: async query => {
      assert.deepEqual(query, {locale, page: 1, limit: 12});
      return ready;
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
    await html(directory({searchWorldPlaces: async () => ({...ready, items: [hostile]})})),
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
