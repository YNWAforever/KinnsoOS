import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from '@playwright/test';

// Opt in with KINNSO_NEWSROOM_UI_BROWSER=1 on a machine with Playwright Chromium.
// All requests are intercepted. This fixture has no server, accounts or credentials.
const skip = process.env.KINNSO_NEWSROOM_UI_BROWSER !== '1';
const key = {slug: 'fixture-kyoto', category: 'destinations', locale: 'en'};
const draft = {title: 'Spring in Kyoto', description: 'A short walk', author: 'Example writer',
  body: '## The river\n\nFirst paragraph.\n\n### A bridge\n\nLast paragraph.', photoId: null, alt: ''};
const original = {...key, revision: 0, imported: true, live: true, state: 'published', updatedAt: null, draft};
const photo = {id: 'fixture-photo', filename: 'river.jpg', credit: 'Test', license: 'Fixture only',
  source: 'Test collection', width: 120, height: 90, retired: false};
const root = fileURLToPath(new URL('../app/[locale]/ops/editorial/', import.meta.url));

async function fixture(t) {
  const bundle = await build({
    write: false, outdir: 'memory', bundle: true, jsx: 'automatic',
    define: {'process.env.NODE_ENV': '"production"'},
    stdin: {loader: 'tsx', resolveDir: root, contents: `
      import {createRoot} from 'react-dom/client';
      import {Newsroom} from './Newsroom';
      import {UnsavedDraftNavigationProvider} from '../../../travel/UnsavedDraftGuard';
      import s from './editorial.module.css';
      createRoot(document.getElementById('app')).render(
        <UnsavedDraftNavigationProvider>
          <div className={s.page}><header className={s.mast}>Kinnso Picks · Editorial desk</header>
          <main className={s.main}><Newsroom actorId="fixture-actor" aiEnabled={true} locale="en" initial={${JSON.stringify(key)}}/></main></div>
        </UnsavedDraftNavigationProvider>);
    `},
    plugins: [{name: 'router', setup(b) {
      b.onResolve({filter: /^next\/navigation$/}, () => ({path: 'navigation', namespace: 'fixture'}));
      b.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({
        contents: 'export const usePathname=()=>location.pathname, useRouter=()=>({push(){}});',
      }));
    }}],
  });
  const browser = await chromium.launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1360, height: 840}, serviceWorkers: 'block'});
  page.setDefaultTimeout(4000);
  const requests = [], writes = [], ai = [], uploads = [], errors = [];
  const editions = {en: original, ja: {...original, locale: 'ja', revision: 3, draft: {...draft, title: '京都の春'}}};
  const flags = {conflict: false, denied: false, inUse: false};
  let currentPhoto = photo;
  const changes = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== 'https://fixture.invalid') return route.abort();
    if (url.pathname === '/en/ops/editorial') return route.fulfill({contentType: 'text/html',
      body: '<!doctype html><style>body{margin:0}*{box-sizing:border-box}</style><div id="app"></div>'});
    if (!url.pathname.startsWith('/api/ops/editorial')) return route.abort();
    if (url.pathname.endsWith('/photos/fixture-photo')) return route.fulfill({contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><rect width="120" height="90" fill="orange"/></svg>'});
    requests.push({url, actor: req.headers()['x-kinnso-intent-actor']});
    const ok = data => route.fulfill({json: {ok: true, data}});
    const fail = (status, code) => route.fulfill({status, json: {ok: false, code}});
    if (flags.denied) return fail(403, 'FORBIDDEN');
    if (url.pathname.endsWith('/photos')) {
      if (req.method() === 'GET') return ok([currentPhoto, {...photo, filename: 'retired.jpg', retired: true}]);
      if (req.method() === 'PATCH' || req.method() === 'DELETE') {
        const body = req.method() === 'PATCH' ? req.postDataJSON() : req.postData();
        changes.push({method: req.method(), id: url.searchParams.get('id'), body});
        if (flags.inUse) return fail(409, 'CONFLICT');
        currentPhoto = {...currentPhoto, ...body, retired: req.method() === 'DELETE'};
        return ok(currentPhoto);
      }
      uploads.push(req.postDataBuffer().toString());
      return ok(photo);
    }
    if (url.pathname.endsWith('/assist')) {
      ai.push(req.postDataJSON());
      return ok({suggestion: 'Suggested by a fixture'});
    }
    const detail = edition => ({edition, history: edition.revision ? [edition.revision, 1].map(revision => ({
      revision, title: 'Previous title', action: 'save', updatedAt: '2025-01-01T00:00:00Z',
    })) : [], languages: ['en', 'ja'], photo: edition.draft.photoId ? photo : null});
    if (req.method() === 'GET') {
      const params = url.searchParams;
      if (params.get('action') === 'list') return ok({total: 1, items: [{...key, title: draft.title, state: 'imported', live: true, revision: 0}]});
      const target = editions[params.get('locale')];
      return target && target.slug === params.get('slug') ? ok(detail(target)) : fail(404, 'NOT_FOUND');
    }
    const data = req.postDataJSON();
    if(data.action==='list')requests.at(-1).search=data;
    if(data.action==='list')return ok({total:1,items:[{...key,title:draft.title,state:'imported',live:true,revision:0}]});
    writes.push(data);
    if (flags.conflict) return fail(409, 'CONFLICT');
    const current = editions[data.locale] ?? {...key, locale: data.locale, imported: false, live: false};
    const state = {review: 'review', publish: 'published', withdraw: 'withdrawn'}[data.action] ?? 'draft';
    const next = {...current, revision: data.revision + 1, state, draft: data.draft ?? current.draft,
      live: state === 'published' || (current.live && state !== 'withdrawn')};
    editions[data.locale] = next;
    return ok(detail(next));
  });
  await page.goto('https://fixture.invalid/en/ops/editorial?' + new URLSearchParams(key));
  await page.addStyleTag({content: bundle.outputFiles.find(f => f.path.endsWith('.css')).text});
  await page.addScriptTag({content: bundle.outputFiles.find(f => f.path.endsWith('.js')).text});
  const button = name => page.getByRole('button', {name, exact: true});
  const input = name => page.getByLabel(name, {exact: true});
  await input('Title').waitFor();
  t.after(() => {
    assert.deepEqual(errors, []);
    assert.ok(requests.every(r => r.actor === 'fixture-actor' && !r.url.href.includes('paragraph')));
  });
  return {page, input, button, writes, ai, uploads, flags, requests, changes};
}

test('imported revision zero, review, preview, human publication and withdrawal, private restore', {skip}, async t => {
  const {page, input, button, writes} = await fixture(t);
  assert.equal(await button('Withdraw').count(), 0);
  await button('Save draft').click();
  await button('Submit for review').click();
  assert.deepEqual(writes[0], {...key, action: 'save', revision: 0, draft});
  await button('Preview').click();
  await page.getByRole('heading', {name: 'The river'}).waitFor();
  await page.keyboard.press('Escape');
  await button('Publish').click();
  await button('Cancel').click();
  assert.equal(writes.length, 2);
  await button('Publish').click();
  await button('Confirm publication').click();
  await page.getByText('v3', {exact: true}).waitFor();
  await button('Withdraw').click();
  await page.keyboard.press('Escape');
  assert.equal(writes.length, 3);
  await button('Withdraw').click();
  await button('Confirm withdrawal').click();
  await page.getByText('v4', {exact: true}).waitFor();
  assert.deepEqual(writes[2], {...key, revision: 2, action: 'publish', confirm: true});
  assert.deepEqual(writes[3], {...key, revision: 3, action: 'withdraw', confirm: true});
  await button('History').click();
  await button('Restore').click();
  await button('Restore draft').click();
  await page.getByText('v5', {exact: true}).waitFor();
  assert.deepEqual(writes[4], {...key, revision: 4, action: 'restore', fromRevision: 1});
  await input('Article body').fill('Changed');
  await page.getByText(/formatting and inline links/).waitFor();
  page.once('dialog', d => d.dismiss());
  await button('Save draft').click();
  assert.equal(writes.length, 5);
});

test('translation never overwrites another locale, protects edits on conflict and hides them on account change', {skip}, async t => {
  const {page, input, button, writes, flags} = await fixture(t);
  await input('Editing language').selectOption('ja');
  await page.getByText('v3', {exact: true}).waitFor();
  assert.equal(await input('Title').inputValue(), '京都の春');
  await input('Editing language').selectOption('ko');
  await page.getByText(/No translation yet/).waitFor();
  assert.equal(await input('Title').inputValue(), '');
  assert.equal(writes.length, 0);
  await input('Title').fill('Private test');
  page.once('dialog', d => d.dismiss());
  await input('Editing language').selectOption('en');
  assert.equal(await input('Editing language').inputValue(), 'ko');
  flags.conflict = true;
  await button('Save draft').click();
  await button('Load latest').waitFor();
  assert.equal(writes[0].locale, 'ko');
  assert.equal(writes[0].revision, 0);
  assert.equal(writes[0].slug, key.slug);
  assert.equal(await input('Title').inputValue(), 'Private test');
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
  flags.denied = true;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('kinnso:account-invalidated', {detail: {ownerId: 'other'}})));
  await button('Check access again').click();
  await page.waitForFunction(() => !document.querySelector('button:disabled'));
  assert.equal(await input('Title').count(), 0);
  flags.denied = false;
  await button('Check access again').click();
  assert.equal(await input('Title').inputValue(), 'Private test');
});

test('shared photo rights need consent and retirement needs confirmation, with in-use conflicts kept visible', {skip}, async t => {
  const {page, input, button, changes, flags, writes} = await fixture(t);
  await button('Choose photo').click();
  const manage = button('Manage rights · river.jpg');
  await manage.click();
  await input('Credit').fill('Revised credit');
  await button('Confirm rights update').click();
  assert.deepEqual(changes, []);
  await page.getByRole('checkbox').check();
  flags.inUse = true;
  await button('Confirm rights update').click();
  await page.getByRole('alert').filter({hasText: 'in use'}).waitFor();
  assert.equal(await input('Credit').inputValue(), 'Revised credit');
  flags.inUse = false;
  await button('Confirm rights update').click();
  await manage.click();
  assert.equal(await input('Credit').inputValue(), 'Revised credit');
  assert.deepEqual(changes[1], {method: 'PATCH', id: photo.id, body: {
    credit: 'Revised credit', license: photo.license, source: photo.source, confirmed: true,
  }});
  page.once('dialog', d => d.dismiss());
  await button('Retire photo').click();
  assert.equal(changes.length, 2);
  flags.inUse = true;
  page.once('dialog', d => d.accept());
  await button('Retire photo').click();
  await page.getByRole('alert').filter({hasText: 'in use'}).waitFor();
  assert.ok(await page.getByText('river.jpg', {exact: true}).isVisible());
  flags.inUse = false;
  page.once('dialog', d => d.accept());
  await button('Retire photo').click();
  await page.getByText('Photo retired', {exact: true}).waitFor();
  await page.getByText(/No matching photos/).waitFor();
  assert.deepEqual(changes[3], {method: 'DELETE', id: photo.id, body: null});
  assert.deepEqual(writes, []);
});

test('mobile library, consent-bound AI, manual application and private photo upload', {skip}, async t => {
  const {page, input, button, ai, uploads, writes, requests} = await fixture(t);
  await page.setViewportSize({width: 375, height: 760});
  await button('Articles').click();
  await button('Source library').click();
  await input('Search articles').fill('京都');
  await button('Search').click();
  await page.getByText('Spring in Kyoto', {exact: true}).first().waitFor();
  assert.ok(requests.some(r => r.search?.scope === 'library' && r.search.q === '京都'));
  assert.ok(requests.every(r => !r.url.searchParams.get('q')));
  await page.keyboard.press('Escape');
  await button('AI suggestions').click();
  assert.ok(await button('Request suggestion').isDisabled());
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('textbox').fill('A private excerpt');
  assert.ok(await button('Request suggestion').isDisabled());
  await dialog.getByRole('checkbox').check();
  await button('Request suggestion').click();
  await button('Apply suggestion').waitFor();
  assert.deepEqual(ai, [{task: 'headline', locale: 'en', text: 'A private excerpt', consent: true}]);
  assert.equal(await input('Title').inputValue(), draft.title);
  await button('Apply suggestion').click();
  assert.equal(await input('Title').inputValue(), 'Suggested by a fixture');
  await button('Choose photo').click();
  await dialog.getByText('river.jpg').waitFor();
  assert.equal(await dialog.getByText('retired.jpg').count(), 0);
  await button('Upload').click();
  await input('Photo file').setInputFiles({name: 'fixture.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('fixture')});
  await input('Credit').fill('Test');
  await input('Source or HTTPS link').fill('Test collection');
  await input('License').fill('Fixture only');
  await button('Upload and select').click();
  assert.equal(uploads.length, 0);
  await dialog.getByRole('checkbox').check();
  await button('Upload and select').click();
  await input('Alternative text').fill('The river');
  assert.match(uploads[0], /name="confirmed"\s+true/);
  assert.equal(writes.length, 0);
  await page.keyboard.press('Control+s');
  await button('Submit for review').waitFor();
  assert.equal(writes[0].draft.photoId, photo.id);
  assert.equal(writes[0].draft.alt, 'The river');
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
});
