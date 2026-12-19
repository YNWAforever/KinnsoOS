import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { cloneElement, createElement, Fragment, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import recipes from '../lib/editorial/starters.json' with { type: 'json' };
import world from '../lib/places/world-data.json' with { type: 'json' };
import { workspaceHarness, tick } from './helpers/workspace-harness.mjs';
import { entry, load } from './creator-signin-redirect.test.mjs';

const actor = { id: '11111111-1111-4111-8111-111111111111', roles: ['creator'], merchantMemberships: [] };
const origin = 'https://fixture.supabase.co';
const env = {
  KINNSO_SUPABASE_URL: origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
  KINNSO_LEGACY_AUTH_ORIGIN: origin,
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  KINNSO_ENABLED_CAPABILITIES: 'creator',
};
const editions = ['ja', 'en', 'zh-tw', 'zh-HK'];
const labels = { ja: '日本語', en: 'English', 'zh-tw': '繁體中文（台灣）', 'zh-HK': '繁體中文（香港）' };
const languages = { ja: 'ja', en: 'en', 'zh-tw': 'zh-Hant-TW', 'zh-HK': 'zh-Hant-HK' };
const englishHeading = 'Reviewed starter routes';
const chineseHeading = '已核對的起步路線';

const sentinelPlaceId = '11111111-eeee-4eee-8eee-eeeeeeeeeeee';

const guideId = '33333333-3333-4333-8333-333333333333';
const guide = { id: guideId, title: 'Published temple route', creatorHandle: 'public-author' };
const uncovered = { status: 'uncovered', matchedStopCount: 0, totalStopCount: 2 };
const covered = { status: 'covered', matchedStopCount: 2, totalStopCount: 2, guide };
const partial = { status: 'partial', matchedStopCount: 1, totalStopCount: 2, guide };
const unchecked = { status: 'unavailable' };
// In recipe order: Tokyo, Ueno, Osaka, Ueno, Siam, Tokyo, West Kowloon, Nara, KL.
const coverageByRecipe = [covered, uncovered, unchecked, uncovered, partial, covered, partial, covered,
  { status: 'uncovered', matchedStopCount: 0, totalStopCount: 3 }];
const recipeOrder = [7, 8, 4, 0, 1, 2, 3, 5, 6];
const supplyOrder = [8, 7, 4, 1, 3, 6, 0, 5, 2];
const supplyText = {
  en: {
    note: 'Published coverage reflects current eligible public guides and does not measure demand.',
    outage: 'Published guide coverage is temporarily unavailable. You can still start a private guide from any reviewed route.',
    uncovered: 'No eligible published guide yet',
    partial: 'Best eligible guide covers 1 of 2 reviewed stops',
    covered: 'Eligible published guide covers all 2 reviewed stops',
    unavailable: 'Published guide coverage could not be checked',
    label: 'View published guide: Published temple route',
    link: 'View published guide',
  },
  'zh-HK': {
    note: '已發布涵蓋情況反映目前符合資格的公開攻略，並不代表需求。',
    outage: '已發布攻略涵蓋情況暫時未能核對。你仍可從任何已核對路線建立私人攻略。',
    uncovered: '暫未有符合資格的已發布攻略',
    partial: '最符合的已發布攻略涵蓋 2 個已核對站點中的 1 個',
    covered: '已發布攻略涵蓋全部 2 個已核對站點',
    unavailable: '暫時未能核對已發布攻略涵蓋情況',
    label: '查看已發布攻略：Published temple route',
    link: '查看已發布攻略',
  },
};

function placeSet(recipe, sentinel) {
  const ids = [...recipe.placeIds];
  if (sentinel && recipe === recipes[7]) ids[0] = sentinel;
  return ids.sort().join(',');
}

function cardsIn(html) {
  return [...html.matchAll(/<article\b[^>]*>(.*?)<\/article>/gs)].map(match => match[0]);
}

function starterHrefs(cards) {
  return cards.map(card => card.match(/href="([^"]+\?starter=[^"]+)"/)?.[1].replace('&amp;', '&'));
}


function starterFixture(recipe) {
  const { key, locale, id, title, placeIds } = recipe;
  return {
    ...recipe,
    article: { title, url: 'https://www.kinnso.ai/' + (locale === 'zh-HK' ? 'zh-hk' : locale) + '/articles/' + id },
    href: '/' + (locale === 'zh-HK' ? 'zh-HK' : 'en') + '/studio/guides/new?starter=' + key + '&lang=' + locale,
    stops: placeIds.map(id => {
      const place = world.places.find(item => item.id === id);
      return { id, title: place.names[locale], city: world.cities[place.cityId].names[locale] };
    }),
  };
}

async function server({ session = actor, settings = env, unavailable, omitted = [], userId, sentinelPlaceId, allUnavailable = false } = {}) {
  const calls = [], pending = [], lookupCalls = [];
  const lookup = async ids => {
    lookupCalls.push([...ids].join(','));
    if (allUnavailable) throw Error('Public guide reader unavailable');
    const index = recipes.findIndex(recipe => placeSet(recipe, sentinelPlaceId) === ids.join(','));
    return coverageByRecipe[index];
  };
  let holdInventories = false, css;
  const { renderStarterShelf, readStarterCoverageRoutes } = await load('./app/[locale]/[[...route]]/StarterShelf.tsx', null, null, {
    onCss: stylesheet => { css = stylesheet; },
    readStarterInventory(locale) {
      calls.push(locale);
      const items = recipes.filter(recipe => recipe.locale === locale && !omitted.includes(recipe.key)).map(starterFixture);
      if (sentinelPlaceId && locale === 'ja' && items.length) items[0].stops[0].id = sentinelPlaceId;
      const result = locale === unavailable ? { status: 'unavailable', items: [] } : { status: 'ready', items };
      if (!holdInventories) return Promise.resolve(result);
      return new Promise(resolve => pending.push(() => resolve(result)));
    },
  });
  const { default: page } = await load(entry, session, null, { env: settings, shelf: {
    renderStarterShelf: locale => renderStarterShelf(locale, lookup),
    readStarterCoverageRoutes: () => readStarterCoverageRoutes(lookup),
  }, userId });
  const request = (locale, path) => page({ params: Promise.resolve({ locale, route: path.split('/') }) });
  async function open(locale, path) {
    holdInventories = true;
    const response = request(locale, path);
    await tick();
    assert.deepEqual(calls, editions, 'each inventory starts before any inventory resolves');
    assert.deepEqual(lookupCalls, [], 'supply waits for validated inventories');
    pending.forEach(resolve => resolve());
    return (await response).props.children.props;
  }
  return { calls, lookupCalls, request, open, css, readCoverage: () => readStarterCoverageRoutes(lookup) };
}

test('ready creators see nine editions sorted by supply within their language groups', async () => {
  for (const [locale, path, heading, note, action] of [
    ['en', 'studio', englishHeading, 'Choose a reviewed route to open a private Studio draft. Route titles and stop names stay in their original language. Studio currently opens in English and Hong Kong Chinese.', 'Use this route'],
    ['zh-HK', 'studio/guides', chineseHeading, '選擇已核對的路線以開啟私人 Studio 草稿。路線及景點名稱保留原文。Studio 目前以英文及香港中文提供。', '使用這條路線'],
  ]) {
    const fixture = await server();
    const { starterShelf, starterCoverage } = await fixture.open(locale, path);
    assert.deepEqual(fixture.lookupCalls.sort(), [...new Set(recipes.map(recipe => placeSet(recipe)))].sort());
    assert.equal(starterCoverage, undefined);
    assert.ok(starterShelf, 'page passes a rendered shelf');
    const html = renderToStaticMarkup(starterShelf);
    const headingId = html.match(/<section[^>]+aria-labelledby="([^"]+)"/)?.[1];
    assert.ok(headingId && html.includes('id="' + headingId + '"'));
    assert.ok(html.includes(heading));
    assert.ok(html.includes(note));
    assert.ok(html.includes(supplyText[locale].note));
    assert.ok(!html.includes(supplyText[locale].outage));

    const cards = cardsIn(html);
    const hrefs = starterHrefs(cards);
    assert.equal(new Set(hrefs).size, 9);
    const expected = supplyOrder.map(index => starterFixture(recipes[index]));
    assert.deepEqual(hrefs, expected.map(recipe => recipe.href));
    assert.deepEqual([...html.matchAll(/<ul\b[^>]*>(.*?)<\/ul>/gs)].map(match => cardsIn(match[1]).length), [2, 1, 6]);
    const actionNames = [];
    cards.forEach((card, index) => {
      const recipe = expected[index];
      assert.ok(card.includes('lang="' + languages[recipe.locale] + '"'));
      assert.ok(card.includes('>' + labels[recipe.locale] + '<'));
      assert.ok(card.includes('>' + recipe.route + '<'));
      assert.ok(card.includes('href="' + recipe.article.url + '"'));
      assert.ok(card.includes('>' + recipe.article.title + '<'));
      const { status } = coverageByRecipe[supplyOrder[index]];
      const text = supplyText[locale];
      assert.ok(card.includes(text[status]), status + ' status is rendered');
      if (status === 'covered' || status === 'partial') {
        assert.ok(card.includes('<p lang="">' + guide.title + '</p>'));
        assert.ok(card.includes('<p lang="">@' + guide.creatorHandle + '</p>'));
        assert.ok(card.includes('lang="' + languages[locale] + '">' + text[status] + '</p>'));
        assert.ok(card.includes('lang="' + languages[locale] + '" aria-label="' + text.label + '"'));
        assert.ok(card.includes('href="/' + locale + '/g/' + guideId + '"'));
        assert.ok(card.includes('aria-label="' + text.label + '"'));
        assert.ok(card.includes('>' + text.link + '<'));
      } else {
        assert.doesNotMatch(card, /href="[^"]+\/g\//);
      }
      const actionIds = card.match(/aria-labelledby="([^"]+)"/)?.[1].split(' ');
      const name = actionIds?.map(id => card.match(new RegExp('id="' + id + '"[^>]*>([^<]+)<'))?.[1]);
      assert.deepEqual(name, [action, recipe.route, labels[recipe.locale]]);
      actionNames.push(name.join(' '));
      const stops = card.match(/<ol\b[^>]*>(.*?)<\/ol>/s)?.[1];
      assert.ok(stops);
      assert.deepEqual([...stops.matchAll(/<li\b[^>]*>(.*?)<\/li>/gs)].map(match => match[1]),
        recipe.stops.map(stop => stop.title));
    });
    assert.equal(new Set(actionNames).size, expected.length);
  }
});

test('a global public guide outage preserves recipe order and every draft action', async () => {
  for (const [locale, action] of [['en', 'Use this route'], ['zh-HK', '使用這條路線']]) {
    const fixture = await server({ allUnavailable: true });
    const { starterShelf } = await fixture.open(locale, 'studio');
    const html = renderToStaticMarkup(starterShelf);
    const cards = cardsIn(html);
    const text = supplyText[locale];
    assert.equal(html.split(text.outage).length - 1, 1);
    assert.ok(html.includes(text.note));
    assert.ok(!html.includes(text.unavailable));
    assert.deepEqual(starterHrefs(cards), recipeOrder.map(index => starterFixture(recipes[index]).href));
    assert.equal(cards.filter(card => card.includes('>' + action + '<')).length, 9);
    assert.doesNotMatch(html, /href="[^"]+\/g\//);
    assert.equal(fixture.lookupCalls.length, 7);
  }
});

test('the serialized starter slot keeps Place UUIDs out of element props and keys', async () => {
  const { starterShelf } = await (await server({ sentinelPlaceId })).open('en', 'studio/guides');
  // Next Link has circular component metadata outside the serialized element props.
  const serialized = JSON.stringify(starterShelf, function (key, value) {
    return key === 'type' && isValidElement(this) && typeof value !== 'string' ? '[component]' : value;
  });
  assert.ok(serialized.includes('nara-kofukuji-yakushiji-rail'));
  assert.ok(!serialized.includes(sentinelPlaceId), 'a display-only stop must not expose its Place UUID');
  for (const { placeIds } of recipes) {
    for (const id of placeIds) assert.ok(!serialized.includes(id), 'the slot carries only rendered content');
  }
});

const editors = ['studio/guides/new', 'studio/guides/22222222-2222-4222-8222-222222222222/edit'];

test('guide editors receive the validated supply projection in original recipe order', async () => {
  const expected = recipeOrder.map(index => {
    const { key, locale, route, stops } = starterFixture(recipes[index]);
    return {
      key, locale, route, city: stops[0].city, stops: stops.map(({ id, title }) => ({ placeId: id, title })),
      publishedCoverage: coverageByRecipe[index],
    };
  });
  expected[0].stops[0].placeId = sentinelPlaceId;
  for (const locale of ['en', 'zh-HK']) for (const path of editors) {
    const fixture = await server({ sentinelPlaceId });
    const props = await fixture.open(locale, path);
    assert.deepEqual(fixture.lookupCalls.sort(), [...new Set(recipes.map(recipe => placeSet(recipe, sentinelPlaceId)))].sort());
    assert.equal(props.starterShelf, undefined);
    assert.deepEqual(structuredClone(props.starterCoverage), expected);
  }
});

test('any unavailable inventory suppresses editor coverage', async () => {
  for (const unavailable of editions) {
    const fixture = await server({ unavailable });
    const props = await fixture.open('en', editors[0]);
    assert.equal(props.starterCoverage, undefined);
    assert.deepEqual(fixture.lookupCalls, []);
  }
});

test('ineligible accounts and unrelated routes never read starter inventory', async () => {
  let unauthorizedInventoryReads = 0;
  for (const [options, routes] of [
    [{ session: null }, ['studio', 'studio/guides', ...editors, 'demo/studio', 'workspace']],
    [{ userId: 'another-account' }, ['studio', 'studio/guides', ...editors]],
    [{ session: { ...actor, roles: ['traveller'] } }, ['studio', 'studio/guides', ...editors]],
    [{ settings: { ...env, KINNSO_ENABLED_CAPABILITIES: '' } }, ['studio', 'studio/guides', ...editors]],
    [{}, ['demo/studio', 'demo/studio/guides', 'studio/adventures', 'studio/adventures/new',
      ...editors.map(path => 'demo/' + path), 'studio/guides/' + '-'.repeat(36) + '/edit']],
  ]) {
    const { calls, lookupCalls, request } = await server(options);
    for (const path of routes) {
      if ((options.session === null || options.userId) && path.startsWith('studio')) {
        await assert.rejects(request('en', path), error => error.destination?.startsWith('/en/sign-in?'));
      } else {
        const rendered = await request('en', path);
        assert.equal(rendered.props.children.props.starterShelf, undefined, path);
        assert.equal(rendered.props.children.props.starterCoverage, undefined, path);
      }
    }
    unauthorizedInventoryReads += calls.length;
    assert.deepEqual(lookupCalls, []);
  }
  assert.equal(unauthorizedInventoryReads, 0);
});

test('the initial suspense fallback exposes the shelf without JavaScript only to eligible creators', async () => {
 for (const [locale, path, heading] of [['en', 'studio', englishHeading], ['zh-HK', 'studio/guides', chineseHeading]]) {
  const rendered = await (await server()).request(locale, path);
  const fallback = renderToStaticMarkup(rendered.props.fallback);
  assert.ok(fallback.startsWith('<main class="k-page">'), 'the existing no-JavaScript search fallback remains visible');
  assert.ok(fallback.includes('<noscript><section'), 'the shelf is present in the initial visible shell');
  assert.ok(fallback.includes(heading));
  assert.ok(fallback.includes('starter=nara-kofukuji-yakushiji-rail&amp;lang=ja'));
 }
 const anonymous = await server({ session: null });
 await assert.rejects(anonymous.request('en', 'studio'), error => error.destination?.startsWith('/en/sign-in?'));
 const traveller = await server({ session: { ...actor, roles: ['traveller'] } });
 const noRole = renderToStaticMarkup((await traveller.request('en', 'studio')).props.fallback);
 assert.doesNotMatch(noRole, /<noscript><section|Reviewed starter routes|starter=nara/);
 const unavailable = await server({ unavailable: 'ja' });
 const noInventory = renderToStaticMarkup((await unavailable.request('en', 'studio')).props.fallback);
 assert.doesNotMatch(noInventory, /<noscript><section|Reviewed starter routes|starter=nara/);
});
test('one unavailable inventory hides the shelf and successful empty inventories omit their groups', async () => {
  const unavailable = await server({ unavailable: 'zh-tw' });
  assert.equal((await unavailable.open('en', 'studio')).starterShelf, undefined);
  assert.deepEqual(unavailable.lookupCalls, []);
  const partial = await server({ omitted: ['siam-beauty', 'tokyo-daiso'] });
  const html = renderToStaticMarkup((await partial.open('en', 'studio')).starterShelf);
  assert.equal((html.match(/<article\b/g) ?? []).length, 6);
  assert.doesNotMatch(html, /tokyo-daiso|>English</);
  assert.deepEqual(partial.lookupCalls.sort(), [...new Set(recipes.filter(recipe => !['siam-beauty', 'tokyo-daiso'].includes(recipe.key)).map(recipe => placeSet(recipe)))].sort());
  const empty = await server({ omitted: recipes.map(recipe => recipe.key) });
  assert.equal((await empty.open('en', 'studio')).starterShelf, undefined);
  assert.deepEqual(empty.lookupCalls, []);
  const emptyEditor = await server({ omitted: recipes.map(recipe => recipe.key) });
  assert.deepEqual(structuredClone(await emptyEditor.readCoverage()), []);
  assert.deepEqual(emptyEditor.lookupCalls, []);
});

const ready = {
  step: 'done', profileReady: true, profilePublished: false, displayName: 'Test Author', handle: 'test-author',
  profile: { bio: '', niches: [], content_pillars: [], tone: [], languages: [] }, handles: [], jobStatus: null,
};
const ok = data => ({ ok: true, data });
const unavailable = { ok: false, code: 'UNAVAILABLE', retryable: true };
function workspace(starterShelf, { profile = async () => ok(ready), guides = ok({ items: [], nextCursor: null }), collaboration = async () => ok({ items: [] }), ...props } = {}) {
  return workspaceHarness('CreatorWorkspace', {
    request: async url => {
      if (url === '/api/creator/profile') return profile();
      if (url === '/api/creator/guides') return guides;
      return ok({ items: [], nextCursor: null });
    },
    creatorMissions: { list: collaboration },
  }, { path: 'studio/guides', actorId: actor.id, starterShelf, ...props });
}

test('the new guide editor displays coverage until the session is invalidated', async () => {
  const { starterCoverage } = await (await server()).open('en', editors[0]);
  const h = await workspace(undefined, { path: editors[0], starterCoverage });
  assert.match(h.text(), /Reviewed starter coverage/);
  h.invalidate();
  assert.doesNotMatch(h.text(), /Reviewed starter coverage/);
});

test('invalidating the session removes the shelf', async () => {
  const { starterShelf } = await (await server()).open('en', 'studio/guides');
  let reply;
  const h = await workspace(starterShelf, { profile: () => new Promise(resolve => { reply = resolve; }) });
  assert.ok(h.text().includes(englishHeading), 'server shelf is visible while the profile read is pending');
  h.invalidate();
  assert.equal(h.text().includes(englishHeading), false);
  reply(ok(ready));
  await tick();
  h.render();
  const afterInvalidation = h.text();
  assert.equal(afterInvalidation.includes('Reviewed starter routes'), false);
  assert.match(afterInvalidation, /Sign in to continue/);

  h.props.actorId = 'actor-B';
  h.props.starterShelf = undefined;
  h.render();
  reply(ok(ready));
  await tick();
  h.render();
  assert.equal(h.text().includes(englishHeading), false);
  assert.ok(h.find('a', 'Create guide'), 'the second account can still use its Guides list');
});

test('ready unpublished profiles see the shelf alongside guide creation until opening profile confirmation', async () => {
  for (const [locale, path, heading, create, review, back] of [
    ['en', 'studio', englishHeading, 'Create guide', 'Review and publish creator profile', 'Back to guides'],
    ['zh-HK', 'studio/guides', chineseHeading, '建立攻略', '核對並發布創作者檔案', '返回攻略'],
  ]) {
    const { starterShelf } = await (await server()).open(locale, path);
    const h = await workspace(starterShelf, { locale, path });
    assert.ok(h.text().includes(heading));
    assert.equal(h.find('a', create)?.props.href, '/' + locale + '/studio/guides/new');
    h.find('button', review).props.onClick();
    h.render();
    assert.equal(h.text().includes(heading), false);
    h.find('button', back).props.onClick();
    h.render();
    assert.ok(h.text().includes(heading));
  }
});

test('the client workspace suppresses the slot for a guest, onboarding, a failed read and other routes', async () => {
  const { starterShelf } = await (await server()).open('en', 'studio');
  for (const props of [
    { actorId: null }, { enabled: false }, { profile: async () => ok({ ...ready, step: 'review' }) },
    { profile: async () => unavailable }, { guides: unavailable },
    { path: 'studio/adventures' }, { path: 'studio/guides/new' },
  ]) {
    const h = await workspace(starterShelf, props);
    assert.equal(h.text().includes(englishHeading), false);
  }
});

// The unit harness runs the real read, retry and invalidation handlers. Chromium
// checks their rendered visibility with the shelf's compiled CSS.
function asMarkup(node, key) {
  if (isValidElement(node)) return key === undefined ? node : cloneElement(node, { key });
  if (Array.isArray(node)) return node.map((child, index) => asMarkup(child, index));
  if (node === null || typeof node !== 'object') return node;
  const { children, ...props } = node.props;
  return createElement(node.type ?? Fragment, { ...props, key }, asMarkup(children));
}

test('Studio hides the shelf on collaboration failure until a successful retry', {
  skip: !process.env.KINNSO_STARTER_SHELF_BROWSER && 'Set KINNSO_STARTER_SHELF_BROWSER to a Chromium channel',
}, async t => {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ channel: process.env.KINNSO_STARTER_SHELF_BROWSER });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const fixture = await server();
  const { starterShelf } = await fixture.open('en', 'studio');
  const reads = [];
  let reply;
  const collaboration = scope => {
    reads.push(scope);
    return new Promise(resolve => { reply = resolve; });
  };
  const overview = await workspace(starterShelf, { path: 'studio', collaboration });
  const shelf = page.getByRole('region', { name: englishHeading });
  const update = async workspace => {
    await tick();
    const body = renderToStaticMarkup(asMarkup(workspace.render()));
    await page.setContent('<!doctype html><style>' + fixture.css + '</style>' + body);
  };

  reply(unavailable);
  await update(overview);
  assert.match(await page.getByRole('alert').textContent(), /This service is temporarily unavailable/);
  assert.equal(await shelf.isVisible(), false, 'a failed overview read hides the shelf');
  assert.ok(await page.getByRole('link', { name: 'Create guide' }).isVisible());
  const retry = overview.find('button', 'Retry loading');
  assert.ok(retry);
  retry.props.onClick();
  await update(overview);
  assert.equal(await shelf.isVisible(), false, 'the shelf stays hidden while retry is pending');
  reply(ok({ items: [] }));
  await update(overview);
  assert.ok(await shelf.isVisible(), 'a successful retry restores the shelf for the same actor');
  assert.equal(await page.getByRole('alert').count(), 0);

  overview.invalidate();
  await update(overview);
  assert.equal(await shelf.count(), 0);
  assert.ok(await page.getByRole('link', { name: 'Sign in to continue' }).isVisible());

  const guides = await workspace(starterShelf, { collaboration });
  await update(guides);
  assert.ok(await shelf.isVisible(), 'Guides remains independent of the overview collaboration read');
  assert.deepEqual(reads, ['mine', 'mine']);

  const invalidatedOverview = await workspace(starterShelf, { path: 'studio', collaboration });
  reply(unavailable);
  await update(invalidatedOverview);
  invalidatedOverview.find('button', 'Retry loading').props.onClick();
  invalidatedOverview.invalidate();
  reply(ok({ items: [] }));
  await update(invalidatedOverview);
  assert.equal(await shelf.count(), 0, 'a late successful retry cannot restore the invalidated shelf');
});

test('Studio client bundles exclude the editorial resolver and datasets', async () => {
  const client = await build({
    entryPoints: ['app/travel/Workbench.tsx', 'app/travel/CreatorWorkspace.tsx'],
    platform: 'browser', bundle: true, metafile: true, write: false, outdir: 'memory', packages: 'external',
  });
  assert.doesNotMatch(Object.keys(client.metafile.inputs).join(' '),
    /archive-data\.json|world-data\.json|editorial\/starters\.|StarterShelf/);
});

// Mount the real shell with the server-rendered section and its compiled CSS.
// Stub Next and HTTP boundaries. Keep the same root across server updates.
async function mountedWorkbench() {
  const next = {
    '../[locale]/sign-in/actions': 'export function signOut(){throw Error("Unexpected sign out")} export const authenticatePassword = signOut',
    'next/link': 'export default "a"',
    'next/image': 'export default "img"; export const getImageProps = props => ({ props })',
    'next/web-vitals': 'export function useReportWebVitals() {}',
    'next/navigation': `
      window.refreshes = 0;
      const router = { refresh() { window.refreshes++; } };
      export const useRouter = () => router, usePathname = () => location.pathname,
        useSearchParams = () => new URLSearchParams(location.search);`,
    'next/dynamic': 'import {lazy} from "react"; export default load => lazy(async () => ({default: await load()}))',
  };
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {Workbench} from './app/travel/Workbench';
      import {UnsavedDraftNavigationProvider} from './app/travel/UnsavedDraftGuard';
      const root = createRoot(document.getElementById('root'));
      window.authorize = ({actor, path, features, shelf}) => {
        const section = <section {...shelf.props} dangerouslySetInnerHTML={{__html:shelf.html}}/>;
        root.render(<UnsavedDraftNavigationProvider>
          <Workbench locale="en" path={path} mode="connected" features={features} actor={actor} starterShelf={section}/>
        </UnsavedDraftNavigationProvider>);
      };
    ` },
    bundle: true, write: false, platform: 'browser', loader: { '.css': 'empty', '.module.css': 'empty' }, minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'next', setup(b) {
      b.onResolve({ filter: /^(next\/|.*sign-in\/actions$)/ }, ({ path }) => path in next ? { path, namespace: 'next' } : null);
      b.onLoad({ filter: /.*/, namespace: 'next' }, ({ path }) => ({ contents: next[path], resolveDir: process.cwd() }));
    } }],
  });
  return bundle.outputFiles[0].text;
}

test('mounted Studio checks the session and keeps keyboard focus through profile loading', {
  skip: !process.env.KINNSO_STARTER_SHELF_BROWSER && 'Set KINNSO_STARTER_SHELF_BROWSER to a Chromium channel',
}, async t => {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ channel: process.env.KINNSO_STARTER_SHELF_BROWSER });
  t.after(() => browser.close());
  const script = await mountedWorkbench();
  const replacement = { ...actor, id: '22222222-2222-4222-8222-222222222222', displayName: 'Second Author' };
  const traveller = { ...actor, roles: ['traveller'] };

  for (const path of ['studio', 'studio/guides']) {
    const fixture = await server();
    const { features, starterShelf } = await fixture.open('en', path);
    const { children, ...props } = starterShelf.props;
    const shelf = { props, html: renderToStaticMarkup(createElement(Fragment, null, children)) };

    async function mount(test, { profile, missions, session = ok(actor) } = {}) {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      test.after(async () => { await page.close(); assert.deepEqual(errors, []); });
      page.setDefaultTimeout(5000);
      await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (request.method() !== 'GET') errors.push(request.method() + ' ' + url.pathname);
        if (url.pathname === '/en/' + path) return route.fulfill({
          contentType: 'text/html', body: '<!doctype html><style>' + fixture.css + '</style><div id="root"></div>',
        });
        if (url.pathname === '/api/session') {
          const json = await (typeof session === 'function' ? session() : session);
          return route.fulfill({ status: json.ok ? 200 : 503, json });
        }
        if (url.pathname === '/api/creator/profile') await profile;
        if (url.pathname === '/api/creator/missions') await missions;
        const data = {
          '/api/creator/profile': ready, '/api/creator/guides': { items: [], nextCursor: null },
          '/api/creator/missions': { items: [], nextCursor: null }, '/api/creator/walks': { walks: [] },
        }[url.pathname];
        return data ? route.fulfill({ json: ok(data) }) : route.fulfill({ status: 503, json: unavailable });
      });
      await page.goto('https://studio.test/en/' + path);
      await page.addScriptTag({ content: script });
      assert.deepEqual(errors, []);
      const authorize = actor => page.evaluate(input => window.authorize(input), { actor, path, features, shelf });
      await authorize(actor);
      const actions = page.locator('a[href*="?starter="]');
      const loaded = async () => {
        await page.getByText('Start with your first authored route.').waitFor();
        await actions.first().waitFor();
        assert.equal(await actions.count(), 9);
      };
      const check = async () => {
        const response = page.waitForResponse('**/api/session');
        await page.getByTestId('account-trigger').click();
        await response;
        await page.getByText('Checking session…').waitFor({ state: 'hidden' });
      };
      return { page, authorize, actions, loaded, check };
    }

    await t.test(path + ' keeps the focused edition when the held profile succeeds', async test => {
      const profile = Promise.withResolvers(), missions = Promise.withResolvers();
      const { page, actions, loaded } = await mount(test, { profile: profile.promise, missions: missions.promise });
      await page.getByText('Loading your studio…').waitFor();
      const first = await actions.first().elementHandle();
      await first.focus();
      profile.resolve();
      await page.getByText('Start with your first authored route.').waitFor();
      if (path === 'studio') await page.getByText('Loading your next actions…').waitFor();
      missions.resolve();
      await loaded();
      assert.ok(await first.evaluate(link => link === document.activeElement), 'the focused route stays mounted');
    });

    for (const [label, session] of [
      ['signed out', ok(null)], ['lost creator role', ok(traveller)],
      ['different traveller', ok({ ...traveller, id: replacement.id })], ['different creator', ok(replacement)],
    ]) await t.test(path + ' drops the old shelf on confirmed ' + label, async test => {
      const { page, authorize, actions, loaded, check } = await mount(test, { session });
      await loaded();
      await check();
      assert.equal(await actions.count(), 0);
      assert.equal(await page.evaluate(() => window.refreshes), 1);
      await page.keyboard.press('Escape');
      assert.equal(await actions.count(), 0);
      await authorize(session.data?.id === replacement.id ? replacement : actor);
      await loaded();
    });

    for (const [label, session] of [['same creator', ok(actor)], ['outage', unavailable]]) {
      await t.test(path + ' retains authorization on ' + label + ' until explicit invalidation', async test => {
        const { page, actions, loaded, check } = await mount(test, { session });
        await loaded();
        await check();
        await page.getByTestId('account-workspace').waitFor();
        assert.equal(await actions.count(), 9);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('kinnso:account-invalidated', { detail: { ownerId: null } })));
        await page.getByRole('link', { name: 'Sign in to continue' }).waitFor();
        assert.equal(await actions.count(), 0);
      });
    }

    await t.test(path + ' still invalidates after the menu closes during a check', async test => {
      const session = Promise.withResolvers();
      const { page, actions, loaded } = await mount(test, { session: session.promise });
      await loaded();
      await page.getByTestId('account-trigger').click();
      await page.getByText('Checking session…').waitFor();
      await page.keyboard.press('Escape');
      await page.getByTestId('account-menu').waitFor({ state: 'hidden' });
      session.resolve(ok(null));
      await page.getByRole('link', { name: 'Sign in to continue' }).waitFor();
      assert.equal(await actions.count(), 0);
    });

    await t.test(path + ' ignores a late anonymous reply for the previous creator', async test => {
      const session = Promise.withResolvers();
      let current = session.promise;
      const { page, authorize, actions, loaded, check } = await mount(test, { session: () => current });
      await loaded();
      const request = page.waitForRequest('**/api/session');
      await page.getByTestId('account-trigger').click();
      await page.getByText('Checking session…').waitFor();
      await request;
      await authorize(replacement);
      await page.getByTestId('account-trigger').filter({ hasText: 'Second Author' }).waitFor();
      await loaded();
      current = ok(replacement);
      session.resolve(ok(null));
      await check();
      await page.getByTestId('account-workspace').waitFor();
      assert.equal(await page.evaluate(() => window.refreshes), 0);
      assert.equal(await actions.count(), 9);
    });
  }
});
