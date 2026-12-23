import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium, expect} from '@playwright/test';
import {build} from 'esbuild';
import {readCompletion, readDraftAttestation, readProposalImport, saveCompletion} from '../lib/guide-completion/client.ts';

const actorId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const guideId = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const first = '11111111-aaaa-4111-8111-111111111111';
const second = '22222222-bbbb-4222-8222-222222222222';
const hint = '33333333-cccc-4333-8333-333333333333';
const base = `/api/creator/guides/${guideId}`;
const empty = {guideId, revision: 0, items: [], dismissedImportStops: []};
const sourceUrl = 'https://www.kinnso.ai/en/places/tokyo-tower';
const imported = {
  origin: 'assistant-proposal', associations: [], stopIds: [first, second],
  proposal: {version: 1, kind: 'guide', title: 'Tokyo', city: 'Tokyo', summary: 'Original proposal',
    stops: [{name: 'Tower', note: 'Original suggestion', sourceUrl}, {name: 'East', note: 'Words only'}]},
};
const note = {id: crypto.randomUUID(), basis: 'own', title: 'Field note', note: 'West side', stopIds: [first]};
const stored = {...empty, revision: 1, items: [note]};
const write = {expectedRevision: 0, requestId: crypto.randomUUID(), items: [note], dismissedImportStops: []};
const stop = (walkStopId, title) => ({
  walkStopId, title, description: 'View from ' + title, placeId: null, startMinuteOfDay: null, durationMinutes: null,
});
const stops = [stop(first, 'West'), stop(second, 'East'), stop(hint, 'Unsaved')];
const payload = {title: 'Route', city: 'Tokyo', summary: 'Walk', content: {days: [{title: '', offset: 0, stops}]}};
const props = {actorId, guideId, savedStopIds: [first, second], revision: 2, payload, dirty: true, guideStatus: 'draft'};

test('only owner reads and canonical, matching revision and content confirm a save', async context => {
  const calls = [];
  let data = empty;
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({url, ...init});
    return Response.json({ok: true, data});
  });
  assert.deepEqual(await readCompletion(guideId, actorId), {
    kind: 'ready', data: {revision: 0, items: [], dismissedImportStops: []},
  });
  data = imported;
  assert.deepEqual(await readProposalImport(guideId, actorId), {kind: 'ready', data: imported});
  for (data of [null, {...stored, guideId: actorId}, {...stored, extra: true}, {...stored, revision: 0},
    {...stored, items: [{...note, url: 'https://user@example.test'}]}]) {
    assert.equal((await readCompletion(guideId, actorId)).kind, 'unavailable');
  }
  for (data of [{...imported, stopIds: [first]}, {...imported, stopIds: [first, first]},
    {...imported, associations: [{stopIndex: 0}]},
    {...imported, proposal: {...imported.proposal, stops: [{name: 'Link', note: 'x', sourceUrl: 'javascript:x'}]}}]) {
    assert.equal((await readProposalImport(guideId, actorId)).kind, 'unavailable');
  }
  for (data of [{...stored, guideId: actorId}, {...stored, revision: 2}, {...stored, items: []},
    {...stored, items: [{...note, note: 'other'}]}, {...stored, dismissedImportStops: [1]}]) {
    assert.equal((await saveCompletion(guideId, actorId, write)).kind, 'unavailable');
  }
  data = stored;
  assert.equal((await saveCompletion(guideId, actorId, write)).kind, 'ready');
  for (const call of calls) {
    assert.ok([base + '/completion', base + '/proposal-import'].includes(call.url));
    assert.equal(call.cache, 'no-store');
    assert.equal(call.mode, 'same-origin');
    assert.equal(call.redirect, 'error');
    const headers = new Headers(call.headers);
    assert.equal(headers.get('x-kinnso-intent-actor'), actorId);
    assert.equal(headers.has('x-kinnso-analytics-consent'), false);
    if (call.body) {
      assert.equal(call.method, 'PUT');
      assert.equal(headers.get('content-type'), 'application/json');
      assert.deepEqual(JSON.parse(call.body), write);
    }
  }
});

test('rights guidance ignores published badges and rejects stale or malformed owner projections', async context => {
  const attestation = {draftRevision: 2, rightsBasis: 'original', attestedAt: '2026-12-18T12:00:00Z'};
  const owner = {id: guideId, status: 'verified', draftRevision: 2, draftAttestation: null};
  let data = owner;
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, base + '/honesty');
    assert.equal(init.cache, 'no-store');
    assert.equal(new Headers(init.headers).get('x-kinnso-intent-actor'), actorId);
    return Response.json({ok: true, data});
  });
  const read = () => readDraftAttestation(guideId, actorId, 2);
  assert.deepEqual(await read(), {kind: 'ready', data: false});
  for (data of [{...owner, id: actorId}, {...owner, draftRevision: 3}, {...owner, draftAttestation: {}},
    {...owner, draftAttestation: {...attestation, draftRevision: 3}},
    {...owner, draftAttestation: {...attestation, attestedAt: 'invalid'}}]) {
    assert.equal((await read()).kind, 'unavailable');
  }
  data = {...owner, status: 'unverified', draftAttestation: attestation};
  assert.deepEqual(await read(), {kind: 'ready', data: true});
});

const channel = existsSync(chromium.executablePath()) ? 'chromium'
  : existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : null;
const browserTest = (name, run) => test(name, {skip: channel ? false : 'Requires Playwright Chromium or Chrome'}, run);
let browser, bundle;
after(async () => browser?.close());

async function mount(context, {sheet = empty, record = imported, locale = 'en', editor = false, holdRead = null, ...overrides} = {}) {
  browser ??= await chromium.launch({channel, headless: true});
  const page = await browser.newPage({viewport: {width: 375, height: 820}, serviceWorkers: 'block'});
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  context.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  const resolveDir = fileURLToPath(new URL('../', import.meta.url));
  bundle ??= await build({
    bundle: true, write: false, jsx: 'automatic', outdir: 'memory',
    define: {'process.env.NODE_ENV': '"production"'},
    stdin: {resolveDir, loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {AppContext} from './app/travel/ui';
      import {GuideCompletion} from './app/travel/GuideCompletion';
      import {StudioCreatorEditor} from './app/travel/CreatorWorkspace';
      import {publicationReadiness} from './lib/creators/editor-operations';
      const root = createRoot(document.getElementById('root'));
      window.render = changes => {
        const props = Object.assign(window.fixture, changes);
        const {locale, actorId, guideId, editor} = props;
        const app = {locale, href: path => '/' + locale + '/' + path, t: (en, zh) => locale === 'en' ? en : zh};
        root.render(<AppContext.Provider value={app}>
          {editor ? <StudioCreatorEditor path={'studio/guides/' + (guideId ? guideId + '/edit' : 'new')} actorId={actorId}/>
            : <GuideCompletion {...props} fieldPrefix="guide" readiness={publicationReadiness(props.payload)}
                verification={<p>Server verification facts</p>}/>}
        </AppContext.Provider>);
      };
      window.unmount = () => root.unmount();
      window.render({});
    `},
    plugins: [{name: 'router', setup(builder) {
      builder.onResolve({filter: /^next\/(link|navigation)$/}, args => ({path: args.path, namespace: 'router'}));
      builder.onLoad({filter: /.*/, namespace: 'router'}, () => ({
        contents: `export default 'a'; export const useRouter = () => ({}), usePathname = () => location.pathname;`,
      }));
    }}],
  });
  const calls = [], writes = [], responses = [];
  const draft = structuredClone(payload);
  delete draft.content.days[0].stops[2].walkStopId;
  const state = {sheet, record, draft, readError: 0, holdRead};
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.isNavigationRequest() && url.href === 'https://fixture.invalid/') {
      return route.fulfill({contentType: 'text/html', body: '<!doctype html><div class="k-app" id="root"></div>'});
    }
    const path = url.pathname;
    calls.push(`${request.method()} ${path}`);
    const ok = data => route.fulfill({json: {ok: true, data}});
    if (url.origin !== 'https://fixture.invalid') {
      errors.push('external request');
      return route.abort();
    }
    if (path.endsWith('/completion') || path.endsWith('/proposal-import')) {
      if (!request.headers()['x-kinnso-intent-actor']) errors.push('missing actor');
      if (path.endsWith('/proposal-import')) return ok(state.record);
      if (request.method() === 'GET') {
        if (state.holdRead) await state.holdRead;
        return state.readError
          ? route.fulfill({status: state.readError, json: {ok: false, code: state.readError === 404 ? 'NOT_FOUND' : 'UNAVAILABLE'}})
          : ok(state.sheet);
      }
      const body = request.postDataJSON();
      writes.push(body);
      const result = await responses.shift()?.();
      if (result === 'lost') return route.abort();
      if (typeof result === 'number') return route.fulfill({status: result, json: {ok: false, code: 'FAILED'}});
      if (result) return ok(result);
      state.sheet = {guideId, revision: body.expectedRevision + 1, items: body.items, dismissedImportStops: body.dismissedImportStops};
      return ok(state.sheet);
    }
    if (editor && path === base) {
      const saved = request.method() === 'PUT';
      if (saved) state.draft = request.postDataJSON().payload;
      return ok({id: guideId, revision: saved ? 3 : 2, payload: state.draft, status: 'draft', walkSupport: 'available',
        walkStopIds: {'0:2': hint}, publishedVersion: 0, sourceChanged: false});
    }
    if (path.endsWith('/honesty')) return ok({id: guideId, draftRevision: 2, draftAttestation: null, status: 'unverified', published: false, sources: [], sourceCount: 0});
    if (editor && path.endsWith('/destinations')) return ok({destinations: []});
    return route.fulfill({status: 404, json: {ok: false, code: 'NOT_FOUND'}});
  });
  await page.goto('https://fixture.invalid/');
  await page.addStyleTag({content: await readFile(new URL('../app/travel/workbench.css', import.meta.url), 'utf8')});
  await page.evaluate(value => { window.fixture = value; }, {...props, locale, editor, ...overrides});
  await page.addScriptTag({content: bundle.outputFiles.find(file => file.path.endsWith('.js')).text});
  const panel = page.locator('#guide-completion');
  const button = name => panel.getByRole('button', {name, exact: true});
  const field = name => panel.getByLabel(name, {exact: true});
  const form = panel.locator('form[aria-label="Private evidence"]');
  const render = changes => page.evaluate(value => window.render(value), changes);
  const revision = number => expect(panel).toContainText(`Evidence revision ${number}`);
  const fill = async (title, text, basis = 'own') => {
    await field('Evidence title').fill(title);
    await field('Private note').fill(text);
    await field('Basis').selectOption(basis);
  };
  return {page, panel, button, field, form, fill, render, revision, calls, writes, responses, state};
}

browserTest('opening stops, imported links and forms is read-only, keyboard reachable and owner scoped', async context => {
  const {page, panel, button, field, render, calls, revision} = await mount(context, {revision: 0});
  await expect(panel).toHaveCount(0);
  await render({revision: 1, actorId: null});
  await expect(panel).toHaveCount(0);
  await render({actorId});
  await revision(0);
  await expect(panel).toContainText('Server verification facts');
  await expect(panel).toContainText('Unsaved guide edits');
  const summary = panel.locator('summary').filter({hasText: 'West'});
  await summary.press('Enter');
  await expect(panel.getByText('View from West')).toBeVisible();
  await panel.getByTestId('guide-proposal-import').locator('summary').press('Space');
  const link = panel.getByTestId('guide-proposal-import').getByRole('link', {name: /Unverified assistant reference/});
  await expect(link).toHaveAttribute('href', sourceUrl);
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(button('Create private evidence')).toHaveCount(1);
  await button('Add evidence').press('Enter');
  await expect(field('Evidence title')).toBeFocused();
  await expect(panel.getByRole('checkbox')).toHaveCount(2);
  await expect(panel).toContainText('Save the draft first');
  assert.deepEqual(calls.sort(), [`GET ${base}/completion`, `GET ${base}/honesty`, `GET ${base}/proposal-import`]);
  await field('Private note').fill('Private edits');
  page.once('dialog', dialog => dialog.dismiss());
  await button('Cancel').click();
  await expect(field('Private note')).toHaveValue('Private edits');
  page.once('dialog', dialog => dialog.accept());
  await button('Cancel').click();
  await expect(button('Add evidence')).toBeFocused();
  assert.equal(calls.length, 3);
});

browserTest('loading completion does not add a second status role beside the editor save status', async context => {
  const release = Promise.withResolvers();
  const {panel} = await mount(context, {holdRead: release.promise});
  const loading = panel.getByText('Checking private evidence and references…', {exact: true});
  await expect(loading).toHaveAttribute('aria-live', 'polite');
  await expect(panel.getByRole('status')).toHaveCount(0);
  release.resolve();
  await expect(panel).toContainText('Evidence revision 0');
});

browserTest('malformed owner data stays unknown until an explicit retry, with localized errors', async context => {
  const {panel, button, state, calls} = await mount(context, {sheet: {guideId}, record: {}, locale: 'zh-HK'});
  await expect(panel.getByRole('alert').first()).toContainText('未能核對');
  await expect(panel).not.toContainText('私人資料版本 0');
  state.sheet = empty;
  state.record = null;
  await button('重試').click();
  await expect(panel).toContainText('私人資料版本 0');
  await button('新增私人資料').click();
  await expect(panel.getByLabel('私人筆記', {exact: true})).toBeVisible();
  assert.ok(calls.every(call => call.startsWith('GET ')));
});

browserTest('canonical own, licensed and reference notes stay private and safe on a narrow screen', async context => {
  const {page, panel, button, field, fill, form, writes, revision, calls} = await mount(context);
  await button('Add evidence').click();
  const title = '<script>東京</script>' + '🗼'.repeat(175);
  const text = '<img src=x onerror=alert(1)>香港' + 'long'.repeat(950);
  await fill(` ${title} `, text);
  await form.getByRole('checkbox', {name: /East/}).check();
  await form.getByRole('checkbox', {name: /West/}).check();
  await field('HTTPS URL (optional)').fill('https://user@example.org');
  await button('Save evidence').click();
  await expect(form.getByRole('alert')).toBeVisible();
  assert.equal(writes.length, 0);
  const path = 'a'.repeat(449);
  await field('HTTPS URL (optional)').fill(`HTTPS://Example.ORG:443/${path}`);
  await button('Save evidence').click();
  await revision(1);
  const {id} = writes[0].items[0];
  assert.match(id, /^[\da-f-]{36}$/);
  assert.match(writes[0].requestId, /^[\da-f-]{36}$/);
  assert.deepEqual(writes[0], {expectedRevision: 0, requestId: writes[0].requestId, dismissedImportStops: [],
    items: [{id, basis: 'own', title, note: text, stopIds: [first, second], url: `https://example.org/${path}`}]});
  await expect(panel.locator('script,img')).toHaveCount(0);
  await expect(panel.getByRole('heading', {name: title, exact: true})).toBeVisible();
  await expect(panel.locator(`a[href="https://example.org/${path}"]`).first()).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(panel.locator(`a[href="https://example.org/${path}"]`).first()).toHaveAttribute('target', '_blank');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await button('Add evidence').click();
  await fill('Licence', 'Map', 'licensed');
  await button('Save evidence').click();
  await expect(form.getByRole('alert')).toContainText(/rights note/i);
  assert.equal(writes.length, 1);
  await field('Rights note').fill('Permission <b>in writing</b>');
  await button('Save evidence').click();
  await revision(2);
  assert.deepEqual(writes[1].items[1], {id: writes[1].items[1].id, title: 'Licence', basis: 'licensed', note: 'Map',
    rightsNote: 'Permission <b>in writing</b>', stopIds: []});
  await button('Add evidence').click();
  await fill('Consult', 'Background', 'reference');
  await button('Save evidence').click();
  await revision(3);
  assert.equal(writes[2].items[2].basis, 'reference');
  await expect(panel).toContainText(/Reference only.*reuse/i);
  assert.equal(calls.length, 6);
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
});

browserTest('a lost write and mismatched readback retain one pending request until confirmed', async context => {
  const {panel, button, field, fill, writes, responses, revision} = await mount(context);
  const pending = Promise.withResolvers();
  responses.push(() => pending.promise, () => stored, () => 503);
  await button('Add evidence').click();
  await fill('Local title', 'Local input');
  await button('Save evidence').click();
  await expect(panel.getByRole('status')).toContainText(/Saving/);
  await expect(field('Private note')).toBeDisabled();
  pending.resolve('lost');
  for (let attempt = 1; attempt <= 3; attempt++) {
    await expect(panel.getByRole('alert')).toContainText(/unconfirmed/i);
    await expect(field('Private note')).toHaveValue('Local input');
    await revision(0);
    assert.equal(writes.length, attempt);
    await button('Retry save').click();
  }
  await revision(1);
  assert.deepEqual(writes, Array(4).fill(writes[0]));
  await expect(field('Private note')).toHaveCount(0);
  await expect(panel).toContainText('Local title');
});

browserTest('a conflict preserves the form, and reloading never submits or overwrites another tab', async context => {
  const {panel, button, field, fill, writes, responses, revision, state, calls} = await mount(context);
  responses.push(() => 409);
  await button('Add evidence').click();
  await fill('Keep me', 'Unsubmitted work');
  await button('Save evidence').click();
  await expect(panel.getByRole('alert')).toContainText(/conflict/i);
  await expect(field('Private note')).toHaveValue('Unsubmitted work');
  assert.equal(calls.length, 4);
  state.sheet = stored;
  await button('Reload evidence').click();
  await revision(1);
  await expect(field('Private note')).toHaveValue('Unsubmitted work');
  await expect(panel).toContainText(note.title);
  assert.equal(writes.length, 1);
  await button('Save evidence').click();
  await revision(2);
  assert.notEqual(writes[0].requestId, writes[1].requestId);
  assert.equal(writes[1].expectedRevision, 1);
  assert.deepEqual(writes[1].items, [note, writes[0].items[0]]);
});

for (const failure of ['missing on save', 'missing on reload', 'outage']) {
  browserTest(`${failure} keeps dirty text selectable and cancellation safe`, async context => {
    const {page, panel, button, field, fill, writes, responses, state, form} = await mount(context);
    responses.push(() => failure === 'missing on save' ? 404 : failure === 'outage' ? 503 : 409);
    await button('Add evidence').click();
    await fill('Local title', 'Copy this note', 'licensed');
    await field('Rights note').fill('Local permission');
    await field('HTTPS URL (optional)').fill('https://example.invalid/');
    await button('Save evidence').click();
    if (failure !== 'missing on save') {
      state.readError = failure === 'outage' ? 503 : 404;
      await button('Reload evidence').click();
    }
    await expect(panel.getByRole('alert')).toContainText(failure === 'outage' ? /unknown/i : /draft was not found/i);
    for (const name of ['Evidence title', 'Private note', 'Rights note', 'HTTPS URL (optional)']) {
      const input = field(name);
      await expect(input).toBeEnabled();
      await expect(input).not.toBeEditable();
      await input.press('Control+a');
      assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), await input.inputValue());
    }
    await expect(button('Save evidence')).toBeDisabled();
    if (failure === 'outage') {
      responses.push(() => 503);
      await button('Retry save').click();
      await expect(panel.getByRole('alert')).toContainText(/unconfirmed/i);
      assert.deepEqual(writes, [writes[0], writes[0]]);
    } else {
      await expect(button('Retry save')).toHaveCount(0);
      assert.equal(writes.length, 1);
    }
    page.once('dialog', dialog => dialog.dismiss());
    await button('Cancel').press('Enter');
    await expect(field('Private note')).toHaveValue('Copy this note');
    page.once('dialog', dialog => dialog.accept());
    await button('Cancel').press('Enter');
    await expect(form).toHaveCount(0);
    await expect(button('Retry save')).toHaveCount(0);
    await expect(button('Add evidence')).toBeDisabled();
    assert.equal(await page.evaluate(() => dispatchEvent(new Event('beforeunload', {cancelable: true}))), true);
  });
}

browserTest('rejected input keeps its request until corrected and expired access clears private content', async context => {
  const {panel, button, field, fill, responses, writes, revision} = await mount(context, {sheet: stored});
  await revision(1);
  responses.push(() => 400, () => 400, () => 403);
  await button('Add evidence').click();
  await fill('Local title', 'Local input');
  for (let attempt = 0; attempt < 2; attempt++) {
    await button('Save evidence').click();
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(field('Private note')).toHaveValue('Local input');
  }
  assert.deepEqual(writes[1], writes[0]);
  await field('Private note').fill('Changed input');
  await button('Save evidence').click();
  await expect(panel).toHaveCount(0);
  assert.notEqual(writes[2].requestId, writes[0].requestId);
});

browserTest('ambiguous draft identities cannot assign evidence and day labels follow the editor’s offsets', async context => {
  const duplicate = {title: '', offset: 3, stops: [stop(first, 'West'), stop(first, 'West'), stop(second, 'East')]};
  const {panel, form, button, revision} = await mount(context, {sheet: stored, payload: {...payload, content: {days: [duplicate]}}});
  await revision(1);
  await expect(panel).toContainText(/Unattached.*Field note/i);
  await button('Add evidence').click();
  await expect(form.getByRole('checkbox')).toHaveCount(1);
  await expect(form.getByRole('checkbox', {name: /Day 4, stop 3.*East/})).toBeVisible();
});

browserTest('stop links follow confirmed IDs across days and orphaned links require explicit removal', async context => {
  const {panel, button, form, writes, revision, render} = await mount(context, {sheet: stored});
  await revision(1);
  const day = (offset, ...stops) => ({offset, title: '', stops});
  const move = (...days) => render({payload: {...payload, content: {days}}});
  await move(day(0, stop(second, 'West')), day(1, stop(first, 'Renamed')));
  const details = name => panel.locator('details').filter({has: panel.page().locator('summary', {hasText: name})});
  await expect(details('Renamed')).toContainText(note.note);
  await expect(details('West')).not.toContainText(note.note);
  await move(day(0, stop(second, 'Renamed')));
  await expect(panel).toContainText(/Unattached.*Field note/i);
  await expect(details('Renamed')).not.toContainText(note.note);
  await button('Edit evidence').click();
  await form.getByRole('checkbox', {name: /Renamed/}).check();
  await button('Save evidence').click();
  await revision(2);
  assert.deepEqual(writes[0].items[0].stopIds, [first, second]);
  await button('Edit evidence').click();
  await button('Detach missing stop').click();
  await form.getByRole('checkbox', {name: /Renamed/}).uncheck();
  await button('Save evidence').click();
  await revision(3);
  assert.deepEqual(writes[1].items, [{...note, stopIds: []}]);
});

browserTest('dismissal, undo and conversion affect only reviewed URL indexes after readback', async context => {
  const {page, panel, button, field, form, fill, writes, revision, responses} = await mount(context);
  const original = panel.getByTestId('guide-proposal-import');
  await original.locator('summary').click();
  await expect(original).toContainText('Unreviewed');
  await expect(original.locator('li').last()).toContainText('Words only');
  await expect(original.locator('li').last().getByRole('button')).toHaveCount(0);
  page.once('dialog', dialog => dialog.dismiss());
  await button('Not using').click();
  assert.equal(writes.length, 0);
  const pending = Promise.withResolvers();
  responses.push(() => pending.promise);
  page.once('dialog', dialog => dialog.accept());
  await button('Not using').click();
  await expect(original).toContainText('Unreviewed');
  pending.resolve();
  await revision(1);
  assert.deepEqual(writes[0].dismissedImportStops, [0]);
  await button('Undo').click();
  await revision(2);
  assert.deepEqual(writes[1].dismissedImportStops, []);
  page.once('dialog', dialog => dialog.accept());
  await button('Not using').click();
  await revision(3);
  await button('Create private evidence').click();
  await expect(form).toContainText(sourceUrl);
  await expect(field('Evidence title')).toHaveValue('');
  await expect(field('Private note')).toHaveValue('');
  await expect(form.getByRole('checkbox', {name: /West/})).toBeChecked();
  await fill('Checked hours', 'My own visit');
  await button('Save evidence').click();
  await revision(4);
  assert.deepEqual(writes[3].items, [{id: writes[3].items[0].id, basis: 'own', title: 'Checked hours',
    note: 'My own visit', importedStopIndex: 0, stopIds: [first]}]);
  assert.deepEqual(writes[3].dismissedImportStops, []);
  await expect(original).toContainText('Reviewed into evidence');
  await expect(original).toContainText('Unverified assistant reference');
  await expect(button('Not using')).toHaveCount(0);
  page.once('dialog', dialog => dialog.dismiss());
  await button('Remove evidence').click();
  assert.equal(writes.length, 4);
  page.once('dialog', dialog => dialog.accept());
  await button('Remove evidence').click();
  await revision(5);
  assert.deepEqual(writes[4].items, []);
  await expect(original).toContainText('Unreviewed');
  await expect(original).toContainText('Original suggestion');
});

browserTest('legacy imports never infer a link, and invalidation clears a delayed private write', async context => {
  const {page, panel, button, form, fill, responses, writes, state, render, revision} =
    await mount(context, {record: {...imported, stopIds: []}});
  await panel.getByTestId('guide-proposal-import').locator('summary').click();
  await button('Create private evidence').click();
  await expect(form.locator(':checked[type=checkbox]')).toHaveCount(0);
  await fill('Private draft', 'Must disappear');
  const pending = Promise.withResolvers();
  responses.push(() => pending.promise);
  await button('Save evidence').click();
  await expect.poll(() => writes.length).toBe(1);
  await page.evaluate(() => dispatchEvent(new CustomEvent('kinnso:account-invalidated', {detail: {ownerId: null}})));
  await expect(form).toHaveCount(0);
  await expect(panel.getByTestId('guide-proposal-import')).toHaveCount(0);
  const nextId = crypto.randomUUID();
  state.sheet = {...empty, guideId: nextId};
  state.record = null;
  await render({actorId: crypto.randomUUID(), guideId: nextId});
  await revision(0);
  pending.resolve({...stored, items: writes[0].items});
  await page.waitForLoadState('networkidle');
  await revision(0);
  await expect(panel).not.toContainText('Must disappear');
  await expect(button('Retry save')).toHaveCount(0);
  await button('Add evidence').click();
  await fill('Local', 'Leave warning');
  const leave = () => page.evaluate(() => dispatchEvent(new Event('beforeunload', {cancelable: true})));
  assert.equal(await leave(), false);
  await page.evaluate(() => window.unmount());
  assert.equal(await leave(), true);
});

browserTest('the actual editor persists hints on explicit save and never publishes or saves evidence implicitly', async context => {
  const {page, panel, button, field, form, fill, calls, writes, revision} = await mount(context, {editor: true});
  await revision(0);
  await expect(panel.getByTestId('creator-sources')).toBeVisible();
  await expect(panel.getByTestId('creator-status-chip')).toHaveAttribute('data-status', 'unverified');
  const publish = page.getByRole('button', {name: 'Publish structured version', exact: true});
  await expect(publish).toBeEnabled();
  await button('Add evidence').click();
  await fill('Keep during save', 'Local only');
  await expect(form.getByRole('checkbox')).toHaveCount(2);
  await page.getByRole('button', {name: 'Save draft', exact: true}).click();
  await expect(form.getByRole('checkbox')).toHaveCount(3);
  await expect(field('Evidence title')).toHaveValue('Keep during save');
  assert.equal(writes.length, 0);
  await form.getByRole('checkbox', {name: /Unsaved/}).check();
  await button('Save evidence').click();
  await revision(1);
  assert.deepEqual(writes[0].items[0].stopIds, [hint]);
  assert.deepEqual(calls.filter(call => call.startsWith('PUT')), [`PUT ${base}`, `PUT ${base}/completion`]);
  await expect(publish).toBeEnabled();
  await expect(panel.getByTestId('creator-status-chip')).toHaveAttribute('data-status', 'unverified');
  await expect(panel.getByTestId('creator-content-status')).toContainText('0 sources');
  await page.getByLabel('Guide title', {exact: true}).fill('');
  await panel.getByRole('link', {name: 'Add a guide title'}).press('Enter');
  await expect(page.getByLabel('Guide title', {exact: true})).toBeFocused();
  await expect(publish).toBeDisabled();
});

browserTest('a never-saved editor has no private reads or panel', async context => {
  const {page, panel, calls} = await mount(context, {editor: true, guideId: null});
  await expect(page.getByText(/save a draft first/i)).toBeVisible();
  await expect(panel).toHaveCount(0);
  assert.ok(calls.every(call => !/completion|proposal-import/.test(call)));
});
