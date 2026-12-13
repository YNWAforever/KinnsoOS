import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {renderToStaticMarkup} from 'react-dom/server';
import {createElement} from 'react';

const require = createRequire(import.meta.url);
const root = new URL('../app/[locale]/ops/editorial/', import.meta.url);
const key = {locale: 'en', category: 'dining', slug: 'test-article'};
const draft = {title: 'Draft title', description: 'Example summary', body: '## Test\n\n<script>data</script>\n\n### Heading',
  author: 'Fixture', photoId: null, alt: ''};
const edition = {...key, revision: 4, live: true, imported: true, state: 'draft', draft, updatedAt: null};
const detail = {edition, languages: ['ja'], history: [], photo: null};

async function load(file, mocks = {}, globals = {}) {
  const out = await build({
    entryPoints: [fileURLToPath(new URL(file, root))], platform: 'node', format: 'cjs',
    jsx: 'automatic', bundle: true, write: false, loader: {'.module.css': 'empty'},
    external: ['react', 'react/jsx-runtime', ...Object.keys(mocks)],
  });
  const mod = {exports: {}};
  new Function('require', 'module', 'exports', ...Object.keys(globals), out.outputFiles[0].text)(
    id => mocks[id] ?? require(id), mod, mod.exports, ...Object.values(globals));
  return mod.exports;
}
const model = await load('model.ts');
const doc = model.article(detail);
const t = model.translator('en');

test('editorial server entry denies invalid UI locales, disabled ops and missing roles before exposing the editor', async () => {
  let actor = null, connected = true;
  const env = {KINNSO_NEWSROOM_ENABLED: 'true', KINNSO_NEWSROOM_AI_ENABLED: 'true'};
  const page = await load('page.tsx', {
    'next/navigation': {notFound() {throw Error('not found');}},
    '../../../../lib/auth/actor': {currentActor: async () => actor},
    '../../../../lib/contracts/capabilities': {capabilities: () => ({ops: {mode: connected ? 'connected' : 'unavailable'}})},
    '../../../travel/PicksHero': {PicksWordmark: () => 'Picks'},
    './Newsroom': {Newsroom: ({actorId, aiEnabled, initial}) => [actorId, aiEnabled, initial.slug].join('/')},
  }, {process: {env}});
  const props = {params: Promise.resolve({locale: 'zh-HK'}), searchParams: Promise.resolve({...key, title: 'private-input'})};
  const render = async () => renderToStaticMarkup(await page.default(props));
  assert.equal(page.dynamic, 'force-dynamic');
  assert.deepEqual((await page.generateMetadata(props)).robots, {index: false, follow: false});
  await assert.rejects(page.default({...props, params: Promise.resolve({locale: 'ja'})}), /not found/);
  assert.match(await render(), /sign-in/);
  assert.doesNotMatch(await render(), /private-input/);
  actor = {id: 'test-actor', roles: ['creator']};
  assert.doesNotMatch(await render(), /test-actor/);
  actor.roles = ['ops'];
  connected = false;
  assert.doesNotMatch(await render(), /test-actor/);
  connected = true;
  env.KINNSO_NEWSROOM_ENABLED = 'false';
  assert.doesNotMatch(await render(), /test-actor/);
  env.KINNSO_NEWSROOM_ENABLED = 'true';
  assert.match(await render(), /test-actor\/true\/test-article/);
  delete env.KINNSO_NEWSROOM_AI_ENABLED;
  assert.match(await render(), /test-actor\/false\/test-article/);
});

test('only safe article identity is linkable in all seven content languages', () => {
  for (const locale of ['en', 'zh-HK', 'zh-tw', 'zh-cn', 'ja', 'ko', 'th']) {
    assert.deepEqual(model.deepLink({...edition, locale}), {...key, locale});
  }
  for (const slug of ['-abc', '', '../bad', '#387', 'tips-travel-taiwan-taipei-101-info', 'a'.repeat(117)]) {
    assert.equal(model.deepLink({...key, slug}), null);
  }
  assert.equal(model.deepLink({...key, locale: 'toString'}), null);
  assert.equal(model.deepLink({...key, category: 'bad'}), null);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(model.keyQuery(edition))), key);
});

test('translation starts empty with immutable identity, does not inherit content or claim import status', () => {
  const translated = model.blank('ko', edition, ['ja']);
  assert.equal(translated.fresh, false);
  assert.deepEqual(model.identity(translated.detail.edition), {...key, locale: 'ko'});
  assert.equal(translated.detail.edition.revision, 0);
  assert.equal(translated.draft.body, '');
  assert.equal(translated.source, edition);
  assert.equal(model.edited(translated), false);
  assert.deepEqual(model.writePayload(translated, 'save'), {...key, locale: 'ko', action: 'save', revision: 0, draft: translated.draft});
});

test('metadata-only edits retain imported text and null cover, review requires saved complete copy', () => {
  const changed = {...doc, draft: {...draft, title: 'Other title'}};
  assert.equal(model.edited(changed), true);
  assert.equal(model.changedOriginal(changed), false);
  assert.equal(model.changedOriginal({...doc, draft: {...draft, body: 'Other'}}), true);
  assert.equal(model.canReview(changed), false);
  assert.equal(model.canReview(doc), true);
  assert.deepEqual(model.requiredFields({...draft, photoId: 'some-id', body: '  '}), ['body', 'alt']);
  assert.equal(model.tooLong({...draft, title: '🐈'.repeat(310)}), undefined);
  assert.equal(model.tooLong({...draft, title: '🐈'.repeat(311)}), 'title');
  assert.deepEqual(model.writePayload(changed, 'save'), {action: 'save', ...key, revision: 4, draft: changed.draft});
  for (const action of ['publish', 'withdraw']) {
    assert.deepEqual(model.writePayload(doc, action), {action, ...key, revision: 4, confirm: true});
  }
  assert.deepEqual(model.writePayload(doc, 'restore', 1), {action: 'restore', ...key, revision: 4, fromRevision: 1});
  assert.deepEqual(model.writePayload(doc, 'review'), {action: 'review', ...key, revision: 4});
});

test('preview escapes HTML and renders two heading levels without publishing media', async () => {
  const {Preview} = await load('Panels.tsx');
  const html = renderToStaticMarkup(createElement(Preview, {doc, t, close() {}}));
  assert.match(html, /<h3>Test<\/h3>/);
  assert.match(html, /<h4>Heading<\/h4>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|\/api\/editorial\/photos/);
  assert.match(html, /original cover/);
});

test('transport fences the actor, rejects wrong-language replies and stale revisions, and aborts late requests', async () => {
  const calls = [];
  let respond, denied = false;
  const {createDesk} = await load('client.ts', {}, {fetch: async (path, init) => {
    calls.push({path, init});
    return respond();
  }});
  const desk = createDesk('operator', () => {denied = true;});
  respond = () => Response.json({ok: true, data: {items: [], total: 0}});
  await desk.list('en', 'library', 'kyoto', 24);
  assert.equal(calls[0].path, '/api/ops/editorial');
  assert.deepEqual(JSON.parse(calls[0].init.body),
    {action: 'list', locale: 'en', scope: 'library', q: 'kyoto', offset: '24'});
  respond = () => Response.json({ok: true, data: detail});
  await assert.rejects(desk.get({...key, locale: 'ko'}), /UNAVAILABLE/);
  await assert.rejects(desk.write(model.writePayload(doc, 'save')), /UNAVAILABLE/);
  assert.equal(calls.at(-1).path, '/api/ops/editorial');
  assert.equal(JSON.parse(calls.at(-1).init.body).draft.body, draft.body);
  respond = () => Response.json({ok: false, code: 'FORBIDDEN'}, {status: 403});
  await assert.rejects(desk.photos(new AbortController().signal));
  assert.equal(denied, true);
  let finish;
  respond = () => new Promise(resolve => {finish = resolve;});
  const late = desk.get(key);
  desk.close();
  finish(Response.json({ok: true, data: detail}));
  await assert.rejects(late, {name: 'AbortError'});
  for (const {path, init} of calls) {
    assert.doesNotMatch(path, /Draft|summary|script/);
    assert.equal(init.headers['X-Kinnso-Intent-Actor'], 'operator');
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'same-origin');
  }
});
