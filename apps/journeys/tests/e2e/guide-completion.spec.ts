import {expect, test as base, type Page, type Route} from '@playwright/test';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import type {AgentDraft} from '../../lib/agent-connect/draft';
import {guideDraftFromProposal, proposalStopIds} from '../../lib/agent-connect/proposal-review';
import type {GuideDraft} from '../../lib/creators/contracts';
import type {CompletionWrite} from '../../lib/guide-completion/client';
import type {GuideCompletionSheet, GuideEvidenceBasis} from '../../lib/guide-completion/contracts';
import {actor, guideId} from '../helpers/journey-api.mjs';
import {assertReflow} from './helpers/accessibility';

const root = fileURLToPath(new URL('../../', import.meta.url));
const origin = 'http://127.0.0.1:3491';
const ownerPath = `/api/creator/guides/${guideId}`;
const publicPath = `/api/guides/${guideId}`;
const sourceUrl = 'https://www.kinnso.ai/en/places/tokyo-tower';
const proposal: AgentDraft = {
  version: 1, kind: 'guide', title: 'Tokyo walk', city: 'Tokyo', summary: 'From the tower to the park',
  stops: [
    {name: 'Gate', note: 'Original assistant suggestion', sourceUrl},
    {name: 'Gate', note: 'Words without a reference'},
  ],
};
const stopIds = proposalStopIds(guideId, proposal.stops.length);
const binding = {
  artifactId: '33333333-3333-4333-8333-333333333333', artifactRevision: 4,
  threadId: '44444444-4444-4444-8444-444444444444', sourceCount: 1, restricted: false,
};
const blockId = '55555555-5555-4555-8555-555555555555';
const honesty = {
  id: guideId, status: 'unverified', synthetic: false, sourceCount: 0, rightsBasis: 'unknown',
  placeVerifiedAt: null, attestedAt: null, latestAttestedVersion: null,
};
const publishedAt = '2026-12-18T12:00:00Z';
const privateMarker = 'private-fixture';

type Handler = (request: Request, context: {params: Promise<{id: string}>}) => Promise<Response>;
type Routes = Record<string, Handler>;
let loadHandlers: (dependency: (name: string) => unknown, module: {exports: Routes}, runtime: object,
  transport: (url: URL) => Response, logger: object) => void;
let script: string;
let styles: string;

base.beforeAll(async () => {
  const editor = await build({
    bundle: true, write: false, outdir: 'memory', jsx: 'automatic',
    define: {'process.env.NODE_ENV': '"production"'},
    stdin: {resolveDir: root, loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {AppContext} from './app/travel/ui';
      import {CreatorWorkspace} from './app/travel/CreatorWorkspace';
      import {UnsavedDraftNavigationProvider} from './app/travel/UnsavedDraftGuard';
      import './app/globals.css';
      import './app/travel/workbench.css';
      const locale = document.documentElement.lang;
      const context = {locale, t: (en, zh) => locale === 'en' ? en : zh, href: path => '/' + locale + '/' + path};
      const path = location.pathname.slice(locale.length + 2);
      createRoot(document.getElementById('root')).render(
        <AppContext.Provider value={context}><UnsavedDraftNavigationProvider>
          <CreatorWorkspace enabled actorId="${actor}" path={path}/>
        </UnsavedDraftNavigationProvider></AppContext.Provider>
      );
    `},
    plugins: [{name: 'isolated-router', setup(builder) {
      builder.onResolve({filter: /^next\/(link|navigation)$/}, ({path}) => ({path, namespace: 'router'}));
      builder.onLoad({filter: /.*/, namespace: 'router'}, () => ({
        contents: `export default 'a'; export const useRouter = () => ({}), usePathname = () => location.pathname;`,
      }));
    }}],
  });
  script = editor.outputFiles.find(file => file.path.endsWith('.js'))!.text;
  styles = editor.outputFiles.find(file => file.path.endsWith('.css'))!.text;

  const server = await build({
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    external: ['*/supabase/server', '*/telemetry/server'],
    stdin: {resolveDir: root, contents: `
      export {GET as draft, PUT as saveDraft} from './app/api/creator/guides/[id]/route';
      export {GET as completion, PUT as saveCompletion} from './app/api/creator/guides/[id]/completion/route';
      export {GET as proposal} from './app/api/creator/guides/[id]/proposal-import/route';
      export {POST as attest} from './app/api/creator/guides/[id]/draft-attest/route';
      export {GET as ownerHonesty} from './app/api/creator/guides/[id]/honesty/route';
      export {GET as publicGuide} from './app/api/guides/[id]/route';
      export {GET as publicHonesty} from './app/api/guides/[id]/honesty/route';
    `},
  });
  loadHandlers = new Function('require', 'module', 'process', 'fetch', 'console',
    server.outputFiles[0].text) as typeof loadHandlers;
});

function createStore() {
  const payload = guideDraftFromProposal(proposal, [], guideId, stopIds);
  const [first, second] = payload.content.days[0].stops;
  first.description = 'Enter from the west';
  second.description = 'Leave by the lake';
  const draft: GuideDraft = {
    id: guideId, revision: 2, publishedVersion: 1, status: 'published', sourceChanged: false,
    title: payload.title, city: payload.city, summary: payload.summary, payload,
  };
  const snapshot = {
    kind: 'itinerary', id: guideId, version: 1, publishedAt, title: payload.title, destinationId: null,
    creator: {id: actor, name: 'Mina', handle: 'mina'},
    days: [{id: 'day', offset: 0, title: '', stops: [first, second].map((stop, position) => ({
      ...stop, id: `stop-${position}`, position, walkOriginVersion: 1, source: null,
    }))}],
  };
  const sheet: GuideCompletionSheet = {revision: 0, items: [], dismissedImportStops: []};
  return {
    draft, snapshot, sheet, writes: [] as CompletionWrite[], mutations: [] as string[],
    unexpected: [] as string[], commands: [] as unknown[], loseResponse: null as Promise<void> | null,
    malformedRead: false, revoked: false, honestyOffline: false, attestedRevision: null as number | null,
  };
}

type Store = ReturnType<typeof createStore>;
type RpcArgs = {
  p_request_id: string; p_expected_revision: number; p_payload: GuideDraft['payload'];
  p_items: GuideCompletionSheet['items']; p_dismissed_import_stops: number[];
};

function isolatedRoutes(store: Store, anonymous: boolean) {
  const receipts = new Map<string, {args: RpcArgs; sheet: GuideCompletionSheet}>();
  const client = {
    auth: {getUser: async () => ({data: {user: anonymous ? null : {id: actor}}})},
    from(table: string) {
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: () => ({data: table === 'guides' && !anonymous
          ? {id: guideId, status: store.draft.status, published_at: store.draft.publishedVersion ? publishedAt : null} : null}),
      };
      return query;
    },
    async rpc(name: string, args: RpcArgs) {
      if (name === 'kinnso_guide_honesty') return {data: honesty};
      if (anonymous) store.unexpected.push('anonymous private RPC');
      if (name === 'kinnso_actor') return {data: {id: actor, roles: store.revoked ? [] : ['creator']}};
      if (name === 'get_kinnso_guide_draft') return {data: store.draft};
      if (name === 'get_kinnso_walk_intent') return {data: {destinationSlug: null}};
      if (name === 'kinnso_creator_guide_honesty') {
        if (store.honestyOffline) return {error: {message: 'unavailable'}};
        return {data: {...honesty, published: store.draft.status === 'published', sources: [],
          draftRevision: store.draft.revision, draftAttestation: store.attestedRevision === null ? null : {
            draftRevision: store.attestedRevision, rightsBasis: 'original', attestedAt: publishedAt,
          }}};
      }
      if (name === 'attest_kinnso_guide_draft') {
        if (args.p_expected_revision !== store.draft.revision) return {error: {message: 'revision_conflict'}};
        store.attestedRevision = args.p_expected_revision;
        return {data: {draftRevision: store.attestedRevision, rightsBasis: 'original', attestedAt: publishedAt}};
      }
      if (name === 'get_kinnso_agent_guide_import') {
        return {data: store.draft.studio ? null : {
          guideId, ownerId: actor, origin: 'assistant-proposal', proposal, associations: [], stopIds,
        }};
      }
      if (name === 'save_kinnso_guide_draft') {
        if (store.draft.studio) store.unexpected.push('direct Studio save');
        if (args.p_expected_revision !== store.draft.revision) return {error: {message: 'revision_conflict'}};
        store.draft = {...store.draft, revision: store.draft.revision + 1, payload: args.p_payload};
        return {data: store.draft};
      }
      if (name === 'get_kinnso_guide_completion') {
        return {data: store.malformedRead ? {guideId} : {guideId, ...store.sheet}};
      }
      if (name === 'save_kinnso_guide_completion') {
        const receipt = receipts.get(args.p_request_id);
        if (receipt) {
          if (!isDeepStrictEqual(receipt.args, args)) return {error: {message: 'idempotency_conflict'}};
          return {data: {guideId, ...receipt.sheet}};
        }
        if (args.p_expected_revision !== store.sheet.revision) return {error: {message: 'revision_conflict'}};
        store.sheet = {
          revision: store.sheet.revision + 1, items: args.p_items, dismissedImportStops: args.p_dismissed_import_stops,
        };
        receipts.set(args.p_request_id, {args, sheet: store.sheet});
        return {data: {guideId, ...store.sheet}};
      }
      store.unexpected.push(name);
      throw Error('Unexpected RPC');
    },
  };
  const env = {
    KINNSO_ENVIRONMENT: 'local', KINNSO_SITE_URL: origin, KINNSO_ENABLED_CAPABILITIES: 'creator',
    KINNSO_SUPABASE_URL: origin, KINNSO_APPROVED_SUPABASE_ORIGIN: origin, KINNSO_LEGACY_AUTH_ORIGIN: origin,
    KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  };
  const require = createRequire(import.meta.url);
  const dependency = (name: string) => {
    if (name === 'server-only') return {};
    if (name.endsWith('/supabase/server')) return {serverClient: async () => client};
    if (name.endsWith('/telemetry/server')) return {observeRequest() {}, successEvent() {}};
    return require(name);
  };
  const transport = (url: URL) => {
    const extra = Object.assign({completion: store.sheet, ...store.sheet}, ...store.sheet.items);
    if (anonymous && url.origin === origin) {
      if (url.pathname === '/rest/v1/rpc/kinnso_guide') {
        const days = store.snapshot.days.map(day => ({...extra, ...day,
          stops: day.stops.map(stop => ({...extra, ...stop})),
        }));
        return Response.json({...extra, ...store.snapshot, days});
      }
      if (url.pathname === '/rest/v1/creators') return Response.json([{id: actor}]);
      if (url.pathname === '/rest/v1/guides') return Response.json([{
        ...extra, id: guideId, title: store.snapshot.title, creator_id: actor, creator_name: 'Mina',
        creator_handle: 'mina', published_at: publishedAt, cover_url: null,
      }]);
    }
    store.unexpected.push('unexpected server request');
    throw Error('Unexpected transport');
  };
  const module = {exports: {} as Routes};
  const log = () => store.unexpected.push('server log');
  loadHandlers(dependency, module, {env}, transport, {log, info: log, warn: log, error: log});
  return module.exports;
}

async function respond(route: Route, handler: Handler, store: Store) {
  const request = route.request();
  const headers = {...request.headers(), host: new URL(origin).host};
  const response = await handler(new Request(request.url(), {
    method: request.method(), headers, body: request.postData(),
  }), {params: Promise.resolve({id: guideId})});
  if (request.method() === 'PUT' && request.url().endsWith('/completion') && store.loseResponse) {
    const delay = store.loseResponse;
    store.loseResponse = null;
    await delay;
    return route.abort('failed');
  }
  await route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: await response.text()});
}

const test = base.extend<{store: Store}>({
  store: async ({context}, provide) => {
    const store = createStore();
    const owner = isolatedRoutes(store, false);
    const guest = isolatedRoutes(store, true);
    const handlers = new Map([
      [`GET ${ownerPath}`, owner.draft], [`PUT ${ownerPath}`, owner.saveDraft],
      [`POST ${ownerPath}/draft-attest`, owner.attest],
      [`GET ${ownerPath}/honesty`, owner.ownerHonesty], [`GET ${ownerPath}/proposal-import`, owner.proposal],
      [`GET ${ownerPath}/completion`, owner.completion], [`PUT ${ownerPath}/completion`, owner.saveCompletion],
      [`GET ${publicPath}`, guest.publicGuide], [`GET ${publicPath}/honesty`, guest.publicHonesty],
    ]);
    context.on('weberror', () => store.unexpected.push('page error'));
    context.on('console', message => {
      if (message.text().includes(privateMarker)) store.unexpected.push('private console output');
    });
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const key = `${request.method()} ${url.pathname}`;
      const reject = () => {
        store.unexpected.push(url.origin === origin ? key : 'external request');
        return route.abort();
      };
      if (url.origin !== origin || url.search) return reject();
      const locale = url.pathname.split('/')[1];
      if (request.isNavigationRequest() && ['en', 'zh-HK'].includes(locale) &&
          url.pathname === `/${locale}/studio/guides/${guideId}/edit`) {
        return route.fulfill({contentType: 'text/html', body: `<!doctype html><html lang="${locale}">
          <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
          <link rel="stylesheet" href="/fixture.css"><main id="root" class="k-app"></main>
          <script src="/fixture.js"></script></html>`});
      }
      if (key === 'GET /fixture.js') return route.fulfill({contentType: 'text/javascript', body: script});
      if (key === 'GET /fixture.css') return route.fulfill({contentType: 'text/css', body: styles});
      if (key === 'GET /favicon.ico') return route.fulfill({status: 204});
      const ok = (data: unknown) => route.fulfill({json: {ok: true, data}});
      if (key === 'GET /api/creator/profile') return ok({step: 'done', profileReady: true, profilePublished: true});
      if (key === 'GET /api/creator/destinations') return ok({destinations: []});
      if (key === `GET ${ownerPath}/unavailable`) return ok({ranges: []});
      if (key === `GET ${ownerPath}/price`) return route.fulfill({status: 404, json: {ok: false, code: 'NOT_FOUND'}});
      if (request.method() !== 'GET') store.mutations.push(key);
      if (url.pathname === ownerPath || url.pathname.endsWith('/completion') ||
          url.pathname.endsWith('/proposal-import') || url.pathname.startsWith('/api/studio/')) {
        if (request.headers()['x-kinnso-intent-actor'] !== actor) return reject();
      }
      if (key === `PUT ${ownerPath}/completion`) store.writes.push(request.postDataJSON());
      if (key === `GET /api/studio/guides/${guideId}`) return ok({...binding, selectedBlockIds: [blockId]});
      if (key === 'POST /api/studio/commands') {
        store.commands.push(request.postDataJSON());
        return route.fulfill({status: 403, json: {ok: false, code: 'RESTRICTED', retryable: false}});
      }
      const handler = handlers.get(key);
      if (!handler) return reject();
      return respond(route, handler, store);
    });
    await provide(store);
    expect(store.unexpected).toEqual([]);
  },
});

test.use({viewport: {width: 375, height: 812}, serviceWorkers: 'block'});

async function publicReads(page: Page) {
  return page.evaluate(async path => {
    const read = async (url: string) => {
      const response = await fetch(url, {credentials: 'omit'});
      if (!response.ok) throw Error(`Public read failed (${response.status})`);
      return response.json();
    };
    const [guide, honesty] = await Promise.all([read(path), read(`${path}/honesty`)]);
    return {guide, honesty};
  }, publicPath);
}

for (const locale of ['en', 'zh-HK']) {
  const text = (english: string, chinese: string) => locale === 'en' ? english : chinese;
  const editUrl = `${origin}/${locale}/studio/guides/${guideId}/edit`;
  const dayStop = (day: number, stop: number) => text(`Day ${day}, stop ${stop}`, `第 ${day} 日，第 ${stop} 站`);
  const evidenceTitle = text('Evidence title', '資料標題');
  const privateNote = text('Private note', '私人筆記');
  const saveEvidence = text('Save evidence', '儲存私人資料');
  const saveDraft = text('Save draft', '保存草稿');
  const publish = text('Publish structured version', '發布結構化版本');
  const unverified = text('Unverified assistant reference', '未經核實的助手參考');

  function editor(page: Page) {
    const panel = page.getByRole('region', {name: text('Guide completion', '攻略完成檢查'), exact: true});
    const notes = panel.getByRole('region', {name: text('Private preparation', '私人準備工作')});
    const form = notes.getByRole('form', {name: text('Private evidence', '私人資料')});
    const button = (name: string) => page.getByRole('button', {name, exact: true});
    const field = (name: string) => form.getByLabel(name, {exact: true});
    const add = button(text('Add evidence', '新增私人資料'));
    const revision = (number: number) =>
      expect(notes).toContainText(text(`Evidence revision ${number}`, `私人資料版本 ${number}`));
    const saved = async (number: number) => {
      await revision(number);
      await expect(notes.getByRole('status')).toHaveText(text('Private evidence saved.', '私人資料已儲存。'));
    };
    const stop = (day: number, position: number) => notes.locator('details').filter({
      has: page.locator('summary', {hasText: dayStop(day, position)}),
    });
    const fill = async (title: string, note: string, basis: GuideEvidenceBasis = 'own') => {
      await field(evidenceTitle).fill(title);
      await field(text('Basis', '資料依據')).selectOption(basis);
      await field(privateNote).fill(note);
    };
    const checkStatus = async () => {
      const status = panel.getByTestId('creator-content-status');
      await expect(status.getByTestId('creator-status-chip')).toHaveAttribute('data-status', 'unverified');
      await expect(status.getByText(text('0 sources', '0 個來源'), {exact: true})).toBeVisible();
      await expect(status.getByTestId('creator-place-verified')).toHaveAttribute('data-recorded', 'false');
      await expect(status.getByTestId('creator-sources')).toHaveAttribute('data-editable', 'true');
      await expect(status.getByTestId('creator-source-add')).toBeEnabled();
      await expect(status.getByTestId('creator-source-title-0')).toHaveCount(0);
      await expect(button(publish)).toBeEnabled();
    };
    return {panel, notes, form, button, field, add, revision, saved, stop, fill, checkStatus};
  }

  test(`private evidence survives reload without changing public reads or publication (${locale})`, async ({page, store}) => {
    test.setTimeout(60_000);
    const {panel, notes, form, button, field, add, revision, saved, stop, fill, checkStatus} = editor(page);
    await page.goto(editUrl);
    await revision(0);
    await checkStatus();
    await expect(panel).toContainText(text('Only you can see your private evidence', '私人資料只供你查看'));
    await expect(panel).toContainText(text('These are your own claims', '這些資料由你自行聲明'));
    const before = await publicReads(page);
    expect(before.guide).toMatchObject({ok: true, data: store.snapshot});
    expect(before.honesty).toEqual({ok: true, data: honesty});

    const title = '<script>東京</script>' + '港'.repeat(175);
    const note = `${privateMarker} <img src=x onerror=alert(1)> [map](#place) ` + '長文abc'.repeat(780);
    const rights = `${privateMarker} <b>使用許可</b>`;
    const url = `https://example.invalid/${privateMarker}/${'x'.repeat(450)}`;
    await notes.getByTestId('guide-proposal-import').locator('summary').press('Tab');
    await expect(add).toBeFocused();
    expect(await add.evaluate(element => {
      const style = getComputedStyle(element);
      return element.matches(':focus-visible') && (parseFloat(style.outlineWidth) > 0 || style.boxShadow !== 'none');
    })).toBe(true);
    await page.keyboard.press('Enter');
    await expect(field(evidenceTitle)).toBeFocused();
    await fill(title, note);
    const targets = form.getByRole('checkbox');
    await expect(targets).toHaveCount(2);
    await expect(targets.first()).toHaveAccessibleName(`${dayStop(1, 1)} · Gate`);
    await targets.first().press('Space');
    await targets.last().check();
    await assertReflow(page);
    expect(store.mutations).toEqual([]);
    await button(saveEvidence).press('Enter');
    await saved(1);
    await expect(add).toBeFocused();
    await add.click();
    await fill('Map', `${privateMarker} map excerpt`, 'licensed');
    await targets.last().check();
    await button(saveEvidence).click();
    await expect(form.getByRole('alert')).toContainText(text('rights note', '權利說明'));
    expect(store.writes).toHaveLength(1);
    await field(text('Rights note', '權利說明')).fill(rights);
    await button(saveEvidence).click();
    await saved(2);
    await expect(add).toBeFocused();
    await add.click();
    await fill('Reading', `${privateMarker} background`, 'reference');
    await field(text('HTTPS URL (optional)', 'HTTPS 網址（選填）')).fill(url);
    await button(saveEvidence).click();
    await saved(3);
    await expect(add).toBeFocused();

    await page.reload();
    await revision(3);
    const items = notes.getByRole('article');
    await expect(items).toHaveCount(3);
    await expect(items.nth(0).getByRole('heading')).toHaveText(title);
    await expect(items.nth(0)).toContainText(text('Own note · Stop links · 2', '個人筆記 · 站點連結 · 2'));
    await expect(items.nth(0)).toContainText(note);
    await expect(items.nth(0).getByRole('link')).toHaveCount(0);
    await expect(items.nth(1)).toContainText(text('Licensed or permitted material', '已獲授權或許可的材料'));
    await expect(items.nth(1)).toContainText(`${privateMarker} map excerpt`);
    await expect(items.nth(1)).toContainText(rights);
    await expect(items.nth(2)).toContainText(text('Reference only · Whole guide', '僅供參考 · 整份攻略'));
    await expect(items.nth(2)).toContainText(`${privateMarker} background`);
    const link = items.nth(2).getByRole('link', {name: url});
    await expect(link).toHaveAttribute('href', url);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    for (const position of [1, 2]) {
      const details = stop(1, position);
      await details.locator('summary').press('Enter');
      await expect(details.getByText(note, {exact: true})).toBeVisible();
      await expect(details).not.toContainText('background');
    }
    await expect(stop(1, 1)).not.toContainText('map excerpt');
    await expect(stop(1, 2)).toContainText('map excerpt');
    await expect(notes.locator('script, img, b')).toHaveCount(0);
    await assertReflow(page);
    await checkStatus();
    await button(publish).click();
    const confirmation = page.getByRole('region', {name: text('Confirm complete content', '確認完整內容')});
    await expect(confirmation.getByRole('heading', {name: text('Confirm public publication', '確認公開發布')})).toBeVisible();
    await expect(confirmation.getByRole('checkbox')).not.toBeChecked();
    await expect(button(text('Confirm publication now', '確認現在發布'))).toBeDisabled();
    await expect(confirmation.getByTestId('draft-attestation-rights')).toHaveValue('');
    await expect(confirmation.getByTestId('draft-attestation-statement')).toHaveValue('');
    await expect(confirmation.getByTestId('draft-attestation-recorded')).toHaveCount(0);
    const preview = page.getByRole('region', {name: text('Guide preview', '攻略預覽')});
    await expect(preview).toContainText('Enter from the west');
    await expect(preview).not.toContainText(privateMarker);
    await confirmation.getByRole('button', {name: text('Cancel', '取消')}).click();
    const after = await publicReads(page);
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toMatch(/private-fixture|completion|rightsNote|stopIds|importedStopIndex|dismissedImportStops/);
    expect(store.mutations).toEqual(Array(3).fill(`PUT ${ownerPath}/completion`));
    await items.first().getByRole('button', {name: text('Edit evidence', '編輯私人資料')}).click();
    await targets.last().uncheck();
    await button(saveEvidence).click();
    await saved(4);
    await expect(stop(1, 1)).toContainText(note);
    await expect(stop(1, 2)).not.toContainText(note);
    expect(store.sheet.items.map(item => item.stopIds)).toEqual([[stopIds[0]], [stopIds[1]], []]);
  });

  test(`duplicate titles keep distinct evidence across moves, saved day transfers and deletion (${locale})`, async ({page, store}) => {
    const {notes, panel, button, form, add, saved, stop, fill} = editor(page);
    await page.goto(editUrl);
    const note = `${privateMarker} west entrance only`;
    await add.click();
    await fill('West gate', note);
    await form.getByRole('checkbox', {name: `${dayStop(1, 1)} · Gate`}).check();
    await button(saveEvidence).click();
    await saved(1);
    const original = structuredClone(store.sheet);
    expect(original.items[0].stopIds).toEqual([stopIds[0]]);
    const checkAttachment = async (day: number, position: number, title: string) => {
      const attached = stop(day, position);
      await expect(attached.locator('summary')).toContainText(`${title} · ${text('1 attached', '已連結 1 項資料')}`);
      await expect(attached).toContainText(note);
      await expect(attached).toContainText(unverified);
      await expect(notes.locator('details').filter({hasText: note})).toHaveCount(1);
    };
    await checkAttachment(1, 1, 'Gate');
    const stops = page.getByTestId('editor-stop');
    await stops.first().getByRole('button', {name: text('Move stop down', '站點下移')}).click();
    await checkAttachment(1, 2, 'Gate');
    await expect(stop(1, 1)).not.toContainText(note);
    const moved = stop(1, 2);
    await moved.locator('summary').press('Enter');
    await moved.getByRole('link', {name: text('Edit stop', '編輯站點')}).press('Enter');
    const title = stops.nth(1).getByLabel(text('Stop title', '站點名稱'), {exact: true});
    await expect(title).toBeFocused();
    await title.fill('West entrance');
    await button(saveDraft).click();
    await expect(button(publish)).toBeEnabled();
    await page.reload();
    await checkAttachment(1, 2, 'West entrance');
    const [other, movedStop] = store.draft.payload.content.days[0].stops;
    expect([other.walkStopId, movedStop.walkStopId]).toEqual([stopIds[1], stopIds[0]]);
    expect(movedStop.description).toBe('Enter from the west');
    expect(JSON.stringify(store.draft)).not.toContain(privateMarker);

    await test.step('Reopen a saved revision with one stop transferred to a different day', async () => {
      store.draft.payload.content.days = [
        {offset: 0, title: 'First day', stops: [other]},
        {offset: 1, title: 'Second day', stops: [movedStop]},
      ];
      store.draft.revision++;
      await page.reload();
      await checkAttachment(2, 1, 'West entrance');
      await expect(stop(1, 1)).not.toContainText(note);
    });

    const revision = store.draft.revision;
    await stops.nth(1).getByRole('button', {name: text('Delete stop', '刪除站點')}).click();
    await button(saveDraft).click();
    await expect(panel).toContainText(text(`Saved draft revision ${revision + 1}`, `已儲存草稿第 ${revision + 1} 版`));
    await page.reload();
    await expect(notes.getByRole('heading', {name: text('Unattached links · 1', '已失效的站點連結 · 1')})).toBeVisible();
    await expect(notes.getByRole('link', {name: 'West gate'})).toBeVisible();
    await expect(notes.getByRole('article')).toContainText(note);
    await expect(stop(1, 1)).not.toContainText(note);
    await expect(notes.getByTestId('guide-proposal-import')).toContainText(text('No matching saved stop', '沒有相符的已儲存站點'));
    expect(store.sheet).toEqual(original);
    expect(store.writes).toHaveLength(1);
  });

  test(`only a URL-bearing suggestion can be reviewed, removed, dismissed and restored (${locale})`, async ({page, store}) => {
    const {notes, form, button, field, saved, fill, checkStatus} = editor(page);
    await page.goto(editUrl);
    const imported = notes.getByTestId('guide-proposal-import');
    const suggestion = imported.getByRole('listitem').first();
    const wordsOnly = imported.getByRole('listitem').last();
    const originalLink = suggestion.getByRole('link', {name: `${unverified} · ${sourceUrl}`});
    const unreviewed = text('Unreviewed', '尚未審閱');
    const checkOriginal = async (state: string) => {
      await expect(suggestion).toContainText(proposal.stops[0].note);
      await expect(suggestion.locator('p').last()).toContainText(state);
      await expect(originalLink).toHaveAttribute('href', sourceUrl);
      await expect(originalLink).toHaveAttribute('target', '_blank');
      await expect(originalLink).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(wordsOnly).toContainText(proposal.stops[1].note);
      await expect(wordsOnly.locator('a,button')).toHaveCount(0);
      await checkStatus();
    };
    await imported.locator('summary').press('Enter');
    await checkOriginal(unreviewed);
    await button(text('Create private evidence', '建立私人資料')).press('Enter');
    await expect(field(evidenceTitle)).toHaveValue('');
    await expect(field(privateNote)).toHaveValue('');
    await expect(form.getByRole('link')).toHaveAttribute('href', sourceUrl);
    await expect(form.getByRole('checkbox').first()).toBeChecked();
    await expect(form.getByRole('checkbox').last()).not.toBeChecked();
    const note = `${privateMarker} own observations`;
    await fill('Field visit', note);
    expect(store.mutations).toEqual([]);
    await button(saveEvidence).click();
    await saved(1);
    await page.reload();
    await imported.locator('summary').press('Space');
    await checkOriginal(text('Reviewed into evidence', '已審閱並建立私人資料'));
    expect(store.sheet.items).toEqual([{
      id: expect.any(String), basis: 'own', title: 'Field visit', note, importedStopIndex: 0, stopIds: [stopIds[0]],
    }]);
    const derived = notes.getByRole('article');
    await expect(derived).toContainText(unverified);
    await expect(derived.getByRole('link')).toHaveAttribute('href', sourceUrl);
    const published = await publicReads(page);
    expect(published.honesty).toEqual({ok: true, data: honesty});
    expect(JSON.stringify(published.guide)).not.toMatch(/private-fixture|completion|importedStopIndex|sourceUrl/);
    page.once('dialog', dialog => dialog.accept());
    await button(text('Remove evidence', '移除私人資料')).click();
    await saved(2);
    await expect(derived).toHaveCount(0);
    await checkOriginal(unreviewed);
    const dismiss = text('Not using', '不採用');
    page.once('dialog', dialog => dialog.dismiss());
    await button(dismiss).click();
    expect(store.writes).toHaveLength(2);
    page.once('dialog', dialog => dialog.accept());
    await button(dismiss).click();
    await saved(3);
    await checkOriginal(dismiss);
    expect(store.sheet.dismissedImportStops).toEqual([0]);
    await button(text('Undo', '復原')).click();
    await saved(4);
    await checkOriginal(unreviewed);
    expect(store.sheet).toEqual({revision: 4, items: [], dismissedImportStops: []});
    expect(store.mutations).toEqual(Array(4).fill(`PUT ${ownerPath}/completion`));
  });

  test(`a lost reply retries one committed write and two tabs keep their own edits (${locale})`, async ({page, store}) => {
    const {notes, field, button, add, fill, revision, saved} = editor(page);
    await page.goto(editUrl);
    await revision(0);
    const secondTab = await page.context().newPage();
    const other = editor(secondTab);
    await secondTab.goto(editUrl);
    await other.revision(0);
    const local = `${privateMarker} other tab`;
    await other.add.click();
    await other.fill('Local work', local);
    await add.click();
    const first = `${privateMarker} first tab`;
    await fill('First visit', first);
    const pending = Promise.withResolvers<void>();
    store.loseResponse = pending.promise;
    try {
      await button(saveEvidence).click();
      await expect.poll(() => store.sheet.revision).toBe(1);
      await expect(notes.getByRole('status')).toHaveText(text('Saving private evidence…', '正在儲存私人資料…'));
      await expect(field(privateNote)).toBeDisabled();
      await revision(0);
      await expect(notes.getByRole('article')).toHaveCount(0);
    } finally {
      pending.resolve();
    }
    const unconfirmed = text('Save unconfirmed', '儲存結果未確認');
    await expect(notes.getByRole('alert')).toContainText(unconfirmed);
    await expect(field(privateNote)).toHaveValue(first);
    await revision(0);
    store.malformedRead = true;
    const retry = button(text('Retry save', '重試儲存'));
    const failedRead = page.waitForResponse(response => response.url() === `${origin}${ownerPath}/completion` &&
      response.request().method() === 'PUT' && response.status() === 503);
    await retry.click();
    await failedRead;
    await expect(notes.getByRole('alert')).toContainText(unconfirmed);
    await revision(0);
    store.malformedRead = false;
    await retry.click();
    await saved(1);
    expect(store.writes).toEqual(Array(3).fill(store.writes[0]));
    expect(store.sheet.items).toHaveLength(1);
    await expect(notes.getByRole('article')).toContainText(first);

    await other.button(saveEvidence).click();
    await expect(other.notes.getByRole('alert')).toContainText(text('Save conflict', '儲存版本有衝突'));
    await other.revision(0);
    await expect(other.field(evidenceTitle)).toHaveValue('Local work');
    await expect(other.field(privateNote)).toHaveValue(local);
    await other.button(text('Reload evidence', '重新載入私人資料')).click();
    await other.revision(1);
    await expect(other.notes.getByRole('article')).toContainText(first);
    await expect(other.field(privateNote)).toHaveValue(local);
    expect(store.writes).toHaveLength(4);
    expect(store.writes[3].expectedRevision).toBe(0);
    await other.button(saveEvidence).click();
    await other.saved(2);
    expect(store.writes[4].expectedRevision).toBe(1);
    expect(store.writes[4].requestId).not.toBe(store.writes[3].requestId);
    await page.reload();
    await revision(2);
    await expect(notes.getByRole('article')).toHaveCount(2);
    await expect(notes.getByRole('article')).toContainText([first, local]);
    expect(store.mutations).toEqual(Array(5).fill(`PUT ${ownerPath}/completion`));
  });

  for (const deleted of [false, true]) {
    test(`reloading a ${deleted ? 'deleted' : 'changed'} item requires an explicit choice (${locale})`, async ({page, store}) => {
      const original = {id: crypto.randomUUID(), basis: 'licensed' as const, title: 'Original', note: privateMarker,
        rightsNote: 'First permission', stopIds: []};
      store.sheet = {revision: 1, items: [original], dismissedImportStops: []};
      const second = await page.context().newPage();
      const first = editor(page), other = editor(second);
      await Promise.all([page.goto(editUrl), second.goto(editUrl)]);
      await Promise.all([first.revision(1), other.revision(1)]);
      const edit = text('Edit evidence', '編輯私人資料');
      const rights = text('Rights note', '權利說明');
      await other.button(edit).click();
      await other.field(evidenceTitle).fill('Local title');
      if (deleted) {
        page.once('dialog', dialog => dialog.accept());
        await first.button(text('Remove evidence', '移除私人資料')).click();
      } else {
        await first.button(edit).click();
        await first.field(rights).fill('New permission');
        await first.button(saveEvidence).click();
      }
      await first.saved(2);
      await other.button(saveEvidence).click();
      await other.button(text('Reload evidence', '重新載入私人資料')).click();
      await other.revision(2);
      await expect(other.field(evidenceTitle)).toHaveValue('Local title');
      await expect(other.field(rights)).toHaveValue('First permission');
      await expect(other.form.getByRole('alert')).toContainText(deleted
        ? text('deleted elsewhere', '在別處刪除') : text('changed elsewhere', '在別處更改'));
      await expect(other.button(saveEvidence)).toBeDisabled();
      await other.form.evaluate(form => (form as HTMLFormElement).requestSubmit());
      expect(store.writes).toHaveLength(2);
      expect(store.sheet.items).toEqual(deleted ? [] : [{...original, rightsNote: 'New permission'}]);
      if (!deleted) {
        await expect(other.notes.getByRole('article')).toContainText('New permission');
        await other.button(text('Keep my version for editing', '保留我的版本繼續編輯')).click();
        await other.field(rights).fill('New permission');
        await other.button(saveEvidence).click();
        await other.saved(3);
        expect(store.sheet.items).toEqual([{...original, title: 'Local title', rightsNote: 'New permission'}]);
      } else {
        await expect(other.button(text('Restore for editing', '還原並繼續編輯'))).toBeVisible();
        second.once('dialog', dialog => dialog.accept());
        await other.button(text('Cancel', '取消')).click();
        await expect(other.form).toHaveCount(0);
        expect(store.sheet.items).toEqual([]);
        expect(store.writes).toHaveLength(2);
      }
    });
  }

  test(`saved revision rights refresh independently of publication (${locale})`, async ({page, store}) => {
    const {panel, button, checkStatus} = editor(page);
    const saved = text('Saved draft revision 2', '已儲存草稿第 2 版');
    const missing = text('Rights attestation missing', '尚未記錄權利聲明');
    const recorded = text('Rights attestation recorded', '已記錄權利聲明');
    store.honestyOffline = true;
    await page.goto(editUrl);
    await expect(panel.getByRole('heading', {name: text('Before publishing', '發布前檢查')})).toBeVisible();
    await expect(panel).toContainText(text('Rights attestation unknown', '權利聲明狀態未知'));
    await expect(button(publish)).toBeEnabled();
    store.honestyOffline = false;
    store.attestedRevision = 1;
    await button(text('Retry rights check', '重新核對權利聲明')).click();
    await expect(panel).toContainText(`${saved} · ${missing}`);
    store.attestedRevision = null;
    await page.reload();
    await expect(panel).toContainText(`${saved} · ${missing}`);
    await button(publish).click();
    await page.getByTestId('draft-attestation-rights').selectOption('original');
    await page.getByTestId('draft-attestation-statement').fill('I wrote the descriptions and itinerary for both stops in this guide.');
    await page.getByTestId('draft-attestation-submit').click();
    await expect(page.getByTestId('draft-attestation-recorded')).toBeVisible();
    await expect(panel).toContainText(`${saved} · ${recorded}`);
    await expect(button(text('Confirm publication now', '確認現在發布'))).toBeDisabled();
    expect(store.mutations).toEqual([`POST ${ownerPath}/draft-attest`]);
    await checkStatus();
    await button(text('Cancel', '取消')).click();
    await page.getByLabel(text('Guide title', '攻略名稱'), {exact: true}).fill('Revised itinerary');
    await expect(panel).toContainText(text('Unsaved guide edits are outside this attestation', '不在此聲明範圍內'));
    await expect(panel).toContainText(`${saved} · ${recorded}`);
    await button(saveDraft).click();
    await expect(panel).toContainText(text('Saved draft revision 3', '已儲存草稿第 3 版') + ' · ' + missing);
    await expect(panel).not.toContainText(text('Unsaved guide edits', '攻略有未儲存的修改'));
  });

  test(`discard warning covers saved and unsaved private evidence (${locale})`, async ({page, store}) => {
    store.draft = {...store.draft, status: 'draft', publishedVersion: 0};
    const {add, fill, button, field} = editor(page);
    await page.goto(editUrl);
    await add.click();
    await fill('Open note', privateMarker);
    await button(text('Discard draft', '刪除草稿')).click();
    const confirmation = page.getByRole('region', {name: text('Confirm discard', '確認刪除草稿')});
    await expect(confirmation).toContainText(text('private completion sheet', '私人攻略完成檢查表'));
    await expect(confirmation).toContainText(text('unsaved evidence edits will be lost', '未儲存的私人資料修改亦會遺失'));
    await confirmation.getByRole('button', {name: text('Cancel', '取消')}).click();
    await expect(field(privateNote)).toHaveValue(privateMarker);
    expect(store.mutations).toEqual([]);
  });

  test(`unknown evidence, unsaved form protection and revoked creator access (${locale})`, async ({page, store}) => {
    store.malformedRead = true;
    const {panel, notes, field, add, fill, button, revision} = editor(page);
    await page.goto(editUrl);
    await expect(notes.getByRole('alert')).toContainText(text('Review status is unknown', '審閱狀態未知'));
    await expect(notes).not.toContainText(text('Evidence revision', '私人資料版本'));
    await expect(add).toHaveCount(0);
    store.malformedRead = false;
    await button(text('Retry', '重試')).click();
    await revision(0);
    await add.click();
    await fill('Unsubmitted', privateMarker);
    page.once('dialog', dialog => dialog.dismiss());
    await button(text('Cancel', '取消')).click();
    await expect(field(privateNote)).toHaveValue(privateMarker);
    expect(await page.evaluate(() => dispatchEvent(new Event('beforeunload', {cancelable: true})))).toBe(false);
    expect(store.mutations).toEqual([]);
    store.revoked = true;
    await button(saveEvidence).click();
    await expect(page.getByRole('alert')).toContainText(text('Access changed', '存取權已更改'));
    await expect(panel).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(privateMarker);
    expect(store.sheet.revision).toBe(0);
  });

  test(`Studio checks the pinned sources for both save and publish despite private rights notes (${locale})`, async ({page, store}) => {
    store.draft = {...store.draft, studio: binding, status: 'draft', publishedVersion: 0};
    store.draft.payload.content.days[0].stops[0].studioBlockId = blockId;
    const {notes, form, button, field, add, saved, fill, revision, checkStatus} = editor(page);
    await page.goto(editUrl);
    await expect(page.getByRole('link', {name: text('Open source brief', '開啟來源 brief')}))
      .toHaveAttribute('href', `/${locale}/workroom/t/${binding.threadId}`);
    await add.click();
    await fill('Licence', `${privateMarker} local excerpt`, 'licensed');
    await field(text('Rights note', '權利說明')).fill(`${privateMarker} permission`);
    await button(saveEvidence).click();
    await saved(1);
    await checkStatus();
    await button(text('Add stop', '加入站點')).click();
    await add.click();
    await expect(form.getByRole('checkbox')).toHaveCount(2);
    await expect(form).toContainText(text('Save the draft first', '請先儲存草稿'));
    await button(text('Cancel', '取消')).click();
    await expect(button(publish)).toBeDisabled();
    await page.getByTestId('editor-stop').last().getByLabel(text('Stop title', '站點名稱'), {exact: true}).fill('Park');
    expect(store.mutations).toEqual([`PUT ${ownerPath}/completion`]);

    const confirmation = page.getByRole('region', {name: text('Confirm complete content', '確認完整內容')});
    const denied = text('Account or source access changed', '帳戶或來源權限已改變');
    await button(saveDraft).click();
    const save = button(text('Confirm save', '確認保存'));
    await expect(save).toBeDisabled();
    await confirmation.getByRole('checkbox').check();
    await save.click();
    await expect(page.getByRole('status')).toContainText(denied);
    expect(store.commands).toEqual([expect.objectContaining({
      payload: expect.objectContaining({kind: 'prepareGuideSave', data: expect.objectContaining({
        guideId, expectedGuideRevision: 2, artifactId: binding.artifactId, artifactRevision: binding.artifactRevision,
        selectedBlockIds: [blockId], confirmed: true,
      })}),
    })]);
    await page.reload();
    await revision(1);
    await expect(notes.getByRole('article')).toContainText(`${privateMarker} permission`);
    await button(publish).click();
    const confirm = button(text('Confirm publication now', '確認現在發布'));
    await expect(confirm).toBeDisabled();
    await expect(confirmation.getByTestId('draft-attestation-rights')).toHaveValue('');
    await confirmation.getByRole('checkbox').check();
    await confirm.click();
    await expect(page.getByRole('status')).toContainText(denied);
    expect(store.commands[1]).toMatchObject({
      payload: {kind: 'prepareGuidePublish', data: {guideId, expectedGuideRevision: 2, confirmed: true}},
    });
    expect(JSON.stringify(store.commands)).not.toContain(privateMarker);
    expect(store.mutations).toEqual([`PUT ${ownerPath}/completion`, 'POST /api/studio/commands', 'POST /api/studio/commands']);
    expect(store.draft.revision).toBe(2);
  });
}
