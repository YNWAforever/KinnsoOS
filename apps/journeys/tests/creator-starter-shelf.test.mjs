import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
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

function starterFixture(recipe) {
  const { key, locale, id, title, placeIds } = recipe;
  return {
    ...recipe,
    article: { title, url: 'https://www.kinnso.ai/' + (locale === 'zh-HK' ? 'zh-hk' : locale) + '/articles/' + id },
    href: '/' + (locale === 'zh-HK' ? 'zh-HK' : 'en') + '/studio/guides/new?starter=' + key + '&lang=' + locale,
    stops: placeIds.map(placeId => ({ id: placeId, title: world.places.find(place => place.id === placeId).names[locale] })),
  };
}

async function server({ session = actor, settings = env, unavailable, omitted = [], userId } = {}) {
  const calls = [], pending = [];
  let holdInventories = false;
  const shelf = await load('./app/[locale]/[[...route]]/StarterShelf.tsx', null, null, {
    readStarterInventory(locale) {
      calls.push(locale);
      const items = recipes.filter(recipe => recipe.locale === locale && !omitted.includes(recipe.key)).map(starterFixture);
      const result = locale === unavailable ? { status: 'unavailable', items: [] } : { status: 'ready', items };
      if (!holdInventories) return Promise.resolve(result);
      return new Promise(resolve => pending.push(() => resolve(result)));
    },
  });
  const { default: page } = await load(entry, session, null, { env: settings, shelf, userId });
  const request = (locale, path) => page({ params: Promise.resolve({ locale, route: path.split('/') }) });
  async function open(locale, path) {
    holdInventories = true;
    const response = request(locale, path);
    await tick();
    assert.deepEqual(calls, editions, 'each inventory starts before any inventory resolves');
    pending.forEach(resolve => resolve());
    return (await response).props.children.props;
  }
  return { calls, request, open };
}

test('ready creators see nine distinct editions in language order', async () => {
  for (const [locale, path, heading, note, action] of [
    ['en', 'studio', englishHeading, 'Choose a reviewed route to open a private Studio draft. Route titles and stop names stay in their original language. Studio currently opens in English and Hong Kong Chinese.', 'Use this route'],
    ['zh-HK', 'studio/guides', chineseHeading, '選擇已核對的路線以開啟私人 Studio 草稿。路線及景點名稱保留原文。Studio 目前以英文及香港中文提供。', '使用這條路線'],
  ]) {
    const { starterShelf } = await (await server()).open(locale, path);
    assert.ok(starterShelf, 'page passes a rendered shelf');
    const html = renderToStaticMarkup(starterShelf);
    const headingId = html.match(/<section[^>]+aria-labelledby="([^"]+)"/)?.[1];
    assert.ok(headingId && html.includes('id="' + headingId + '"'));
    assert.ok(html.includes(heading));
    assert.ok(html.includes(note));

    const cards = [...html.matchAll(/<article\b[^>]*>(.*?)<\/article>/gs)].map(match => match[0]);
    const hrefs = cards.map(card => card.match(/href="([^"]+\?starter=[^"]+)"/)?.[1].replace('&amp;', '&'));
    assert.equal(new Set(hrefs).size, 9);
    assert.deepEqual(hrefs.slice(0, 2), [
      '/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&lang=ja',
      '/en/studio/guides/new?starter=kuala-lumpur-klcc-merdeka-route&lang=ja',
    ]);
    assert.deepEqual(hrefs.map(href => new URL(href, origin).searchParams.get('lang')),
      ['ja', 'ja', 'en', 'zh-tw', 'zh-tw', 'zh-HK', 'zh-HK', 'zh-HK', 'zh-HK']);
    const expected = editions.flatMap(language => recipes.filter(recipe => recipe.locale === language)).map(starterFixture);
    assert.deepEqual(hrefs, expected.map(recipe => recipe.href));
    const actionNames = [];
    cards.forEach((card, index) => {
      const recipe = expected[index];
      assert.ok(card.includes('lang="' + languages[recipe.locale] + '"'));
      assert.ok(card.includes('>' + labels[recipe.locale] + '<'));
      assert.ok(card.includes('>' + recipe.route + '<'));
      assert.ok(card.includes('href="' + recipe.article.url + '"'));
      assert.ok(card.includes('>' + recipe.article.title + '<'));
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

test('only connected creators on the two exact Studio routes read the inventory', async () => {
  let unauthorizedInventoryReads = 0;
  for (const [options, routes] of [
    [{ session: null }, ['studio', 'studio/guides', 'demo/studio', 'workspace']],
    [{ userId: 'another-account' }, ['studio', 'studio/guides']],
    [{ session: { ...actor, roles: ['traveller'] } }, ['studio', 'studio/guides']],
    [{ settings: { ...env, KINNSO_ENABLED_CAPABILITIES: '' } }, ['studio', 'studio/guides']],
    [{}, ['demo/studio', 'demo/studio/guides', 'studio/adventures', 'studio/guides/new',
      'studio/guides/22222222-2222-4222-8222-222222222222/edit']],
  ]) {
    const { calls, request } = await server(options);
    for (const path of routes) {
      if ((options.session === null || options.userId) && path.startsWith('studio')) {
        await assert.rejects(request('en', path), error => error.destination?.startsWith('/en/sign-in?'));
      } else {
        const rendered = await request('en', path);
        assert.equal(rendered.props.children.props.starterShelf, undefined, path);
      }
    }
    unauthorizedInventoryReads += calls.length;
  }
  assert.equal(unauthorizedInventoryReads, 0);
});

test('one unavailable inventory hides the shelf and successful empty inventories omit their groups', async () => {
  const unavailable = await server({ unavailable: 'zh-tw' });
  assert.equal((await unavailable.open('en', 'studio')).starterShelf, undefined);
  const partial = await server({ omitted: ['siam-beauty', 'tokyo-daiso'] });
  const html = renderToStaticMarkup((await partial.open('en', 'studio')).starterShelf);
  assert.equal((html.match(/<article\b/g) ?? []).length, 6);
  assert.doesNotMatch(html, /tokyo-daiso|>English</);
  const empty = await server({ omitted: recipes.map(recipe => recipe.key) });
  assert.equal((await empty.open('en', 'studio')).starterShelf, undefined);
});

const ready = {
  step: 'done', profileReady: true, profilePublished: false, displayName: 'Test Author', handle: 'test-author',
  profile: { bio: '', niches: [], content_pillars: [], tone: [], languages: [] }, handles: [], jobStatus: null,
};
const ok = data => ({ ok: true, data });
const unavailable = { ok: false, code: 'UNAVAILABLE', retryable: true };
function workspace(starterShelf, { profile = async () => ok(ready), guides = ok({ items: [], nextCursor: null }), ...props } = {}) {
  return workspaceHarness('CreatorWorkspace', {
    request: async url => {
      if (url === '/api/creator/profile') return profile();
      if (url === '/api/creator/guides') return guides;
      return ok({ items: [], nextCursor: null });
    },
    creatorMissions: { list: async () => ok({ items: [], nextCursor: null }) },
  }, { path: 'studio/guides', actorId: actor.id, starterShelf, ...props });
}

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

test('Studio client bundles exclude the editorial resolver and datasets', async () => {
  const client = await build({
    entryPoints: ['app/travel/Workbench.tsx', 'app/travel/CreatorWorkspace.tsx'],
    platform: 'browser', bundle: true, metafile: true, write: false, outdir: 'memory', packages: 'external',
  });
  assert.doesNotMatch(Object.keys(client.metafile.inputs).join(' '),
    /archive-data\.json|world-data\.json|editorial\/starters\.|StarterShelf/);
});
