import {expect, test, type Page} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {journeyConsentWithdrawalKey, journeyTrackingKeys} from '../../lib/journey-flow/consent';

const origin = 'http://127.0.0.1:3496';
const tripId = '11111111-1111-4111-8111-111111111111';
const destinationId = '22222222-2222-4222-8222-222222222222';
const deviceTripId = '66666666-6666-4666-8666-666666666666';
const unmeasuredTripId = '77777777-7777-4777-8777-777777777777';
const guideId = '33333333-3333-4333-8333-333333333333';
const actorId = '44444444-4444-4444-8444-444444444444';
const guide = {id: guideId, title: '淺草散步'.repeat(24), city: 'Tokyo', summary: 'An original route through Asakusa.',
  coverUrl: null, creatorHandle: 'asakusa-walks', savesCount: 0};
let script: string;
let css: string;

test.beforeAll(async () => {
  const bundle = await build({
    stdin: {resolveDir: fileURLToPath(new URL('../../', import.meta.url)), loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {TripIntentGuides} from './app/travel/TripIntentGuides';
      import {TripWorkspace} from './app/travel/TripWorkspace';
      import {AppContext} from './app/travel/ui';
      import {BookingRequestPanel} from './app/travel/BookingRequestPanel';
      import {UnsavedDraftNavigationProvider} from './app/travel/UnsavedDraftGuard';
      import {startJourneyFlow, recordPlannerOpened, recordDeviceTripSaved, bindTripFlow, flowIdForWithdrawal, readTripFlow} from './lib/journey-flow/client';
      import {analyticsConsentDecisionKey, analyticsConsentVersionKey} from './lib/telemetry/events';

      const [, locale, type] = location.pathname.split('/');
      const deviceOnly = type === 'device';
      const unmeasured = location.search === '?unmeasured';
      const selectedTrip = deviceOnly ? (unmeasured ? '${unmeasuredTripId}' : '${deviceTripId}') : '${tripId}';
      const context = {planSource: 'city', cityId: 'Q1490', destinationId: '${destinationId}', locale};
      if (type !== 'g' && !unmeasured && !readTripFlow(selectedTrip)) {
        if (!localStorage.getItem(analyticsConsentVersionKey)) {
          localStorage.setItem(analyticsConsentDecisionKey, 'accepted');
          localStorage.setItem(analyticsConsentVersionKey, 'v2:' + (Date.now() + 86400000));
        }
        await startJourneyFlow(context, 'unknown');
        await recordPlannerOpened(context);
        if (deviceOnly) await recordDeviceTripSaved(context, selectedTrip);
        else bindTripFlow(selectedTrip, flowIdForWithdrawal());
      }
      const app={locale, ready:true, tripGuideMatchingEnabled:true, t:(en,zh)=>locale==='en'?en:zh,
        href:path=>'/'+locale+'/'+path};
      createRoot(document.getElementById('root')).render(
        <AppContext.Provider value={app}><UnsavedDraftNavigationProvider>{type === 'g'
          ? <BookingRequestPanel guideId="${guideId}" locale={locale} matchingHandoff/>
          : deviceOnly ? <TripIntentGuides tripId={selectedTrip} cityId="Q1490" destinationId="${destinationId}" locale={locale} deviceOnly/>
          : <TripWorkspace id="${tripId}" actorId="${actorId}"/>}</UnsavedDraftNavigationProvider></AppContext.Provider>);
    `},
    bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic', outdir: 'trip-intent-fixture',
    define: {'process.env.NODE_ENV': '"production"', 'process.env': '{}'},
    plugins: [{name: 'fixture-router', setup(builder) {
      builder.onResolve({filter: /^next\/(navigation|link|image)$/}, args => ({path: args.path, namespace: 'fixture'}));
      builder.onLoad({filter: /./, namespace: 'fixture'}, ({path}) => ({contents: path === 'next/navigation'
        ? `const router = {push: href => location.assign(href), replace: href => location.replace(href), refresh(){}};
           export const useRouter = () => router;
           export const usePathname = () => location.pathname;
           export const useSearchParams = () => new URLSearchParams(location.search);`
        : path === 'next/link' ? `export default 'a'` : `export default 'img'`}));
    }}],
  });
  script = bundle.outputFiles.find(file => file.path.endsWith('.js'))!.text;
  css = bundle.outputFiles.find(file => file.path.endsWith('.css'))!.text;
});

for (const [width, locale, deviceOnly] of [[320, 'en', true], [390, 'zh-HK', true], [768, 'zh-HK', false], [1280, 'en', false]] as const) {
  test('keyboard guide and booking handoff at ' + width + ' px', async ({page, context}) => {
    await page.setViewportSize({width, height: 800});
    const errors: string[] = [];
    const requests: string[] = [];
    const opened: {guideId: string; flowId: string}[] = [];
    const sent: {guideId: string; flowId?: string}[] = [];
    let confirmFirstEdit!: () => void;
    const firstEdit = new Promise<void>(resolve => {confirmFirstEdit = resolve;});
    const commands: {expectedRevision: number; command: {type: string; patch: Record<string,string>}}[] = [];
    const accountTrip = {id: tripId, title: 'Saved account trip', destinationId, startDate: null, timezone: 'UTC',
      revision: 1, status: 'planning', days: [{id: 'day-1', title: 'First day', offset: 0, stops: []}], media: [], overrides: []};
    const trackErrors = (tab: typeof page) => tab.on('pageerror', error => errors.push(error.message));
    trackErrors(page);
    context.on('page', trackErrors);
    await context.route(origin + '/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.isNavigationRequest()) return route.fulfill({contentType: 'text/html', body:
        '<!doctype html><html lang="' + locale + '"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' + css +
        '</style><main id="root"></main><script type="module" src="/fixture.js"></script></html>'});
      if (url.pathname === '/fixture.js') return route.fulfill({contentType: 'text/javascript', body: script});
      if (url.pathname === '/api/journey-flow') {
        const event = request.postDataJSON();
        if (event.stage === 'matched_guide_opened') opened.push({guideId: event.guideId, flowId: event.flowId});
        return route.fulfill({json: {ok: true}});
      }
      if (url.pathname.endsWith('/matched-guides') || url.pathname === '/api/public-guides/matched') {
        requests.push(url.pathname + url.search);
        return route.fulfill({json: {ok: true, data: {status: 'ready', items: [guide]}}});
      }
      if (url.pathname === '/api/trips/' + tripId) return route.fulfill({json: {ok: true, data: accountTrip}});
      if (url.pathname === '/api/trips/' + tripId + '/commands') {
        const body = request.postDataJSON();
        commands.push({expectedRevision: body.expectedRevision, command: body.command});
        expect(body.expectedRevision).toBe(accountTrip.revision);
        if (width === 1280 && accountTrip.revision === 2) await firstEdit;
        if (body.command.type === 'patchTrip') Object.assign(accountTrip, body.command.patch);
        if (body.command.type === 'updateDay') Object.assign(accountTrip.days[0], body.command.patch);
        accountTrip.revision++;
        return route.fulfill({json: {ok: true, data: accountTrip}});
      }
      if (url.pathname === '/api/trips/district-day' || url.pathname.startsWith('/api/trips/' + tripId + '/')) {
        return route.fulfill({status: 503, json: {ok: false}});
      }
      if (url.pathname === '/api/booking-requests') {
        if (request.method() === 'POST') {
          sent.push({guideId: request.postDataJSON().guideId, flowId: request.headers()['x-kinnso-journey-flow']});
          return route.fulfill({status: 201, json: {ok: true, data: {id: '55555555-5555-4555-8555-555555555555'}}});
        }
        if (width === 390) return route.fulfill({status: 503, json: {ok: false}});
        if (width === 320) return route.fulfill({status: 401, json: {ok: false}});
        return route.fulfill({json: {ok: true, data: {actorId, items: []}}});
      }
      if (url.pathname.endsWith('/unavailable')) return route.fulfill({json: {ok: true, data: {ranges: []}}});
      throw Error('Unexpected request ' + url.pathname);
    });

    const shelfUrl = origin + '/' + locale + (deviceOnly ? '/device' : '/trips/' + tripId);
    const guidePath = '/' + locale + '/g/' + guideId;
    const name = locale === 'en' ? 'Open matching guide' : '開啟相符攻略';
    const guideLink = page.getByRole('link', {name, exact: true});
    const noOverflow = () => expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    async function focusGuide() {
      for (let i = 0; i < 12 && !(await guideLink.evaluate(link => link === document.activeElement)); i++) {
        await page.keyboard.press('Tab');
      }
      await expect(guideLink).toBeFocused();
    }
    await page.goto(shelfUrl);
    if (width === 1280) {
      const title = page.getByRole('textbox', {name: 'Trip title', exact: true});
      await expect(title).toHaveValue('Saved account trip');
      await page.evaluate(() => {
        const get = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (key) {
          const request = get.call(this, key);
          if (this.name === 'drafts' && this.transaction.mode === 'readonly') {
            IDBObjectStore.prototype.get = get;
            Object.defineProperty(request, 'onsuccess', {
              set(callback: NonNullable<IDBRequest['onsuccess']>) {
                request.addEventListener('success', event => {
                  (window as Window & {releaseDraftRead?: () => void}).releaseDraftRead = () => callback.call(request, event);
                }, {once: true});
              },
            });
          }
          return request;
        };
      });
      await title.fill('Title submitted before the draft read');
      await page.getByRole('button', {name: 'Save trip details', exact: true}).click();
      await expect.poll(() => page.evaluate(() =>
        Boolean((window as Window & {releaseDraftRead?: () => void}).releaseDraftRead))).toBe(true);
      expect(commands).toEqual([]);
      await title.fill('Unsaved account title');
      await page.evaluate(() => (window as Window & {releaseDraftRead?: () => void}).releaseDraftRead!());
      await expect(page.getByTestId('trip-save-state')).toHaveText('Earlier edits saved; other changes are not yet saved.');
      expect(accountTrip.title).toBe('Title submitted before the draft read');
      await guideLink.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(opened).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page).toHaveURL(shelfUrl);
      await expect(title).toHaveValue('Unsaved account title');
      expect(opened).toEqual([]);
      await page.getByRole('textbox', {name: 'Day title', exact: true}).fill('Edited day');
      await guideLink.focus();
      await page.keyboard.press('Enter');
      await page.getByRole('button', {name: 'Save and leave', exact: true}).click();
      await expect.poll(() => commands.length).toBe(2);
      await expect(page.getByRole('button', {name: 'Discard unsaved edits', exact: true})).toBeDisabled();
      await expect(page).toHaveURL(shelfUrl);
      expect(opened).toEqual([]);
      confirmFirstEdit();
      await expect(page).toHaveURL(url => url.pathname === guidePath);
      expect(commands.map(({expectedRevision, command}) => [expectedRevision, command.type])).toEqual([[1, 'patchTrip'], [2, 'patchTrip'], [3, 'updateDay']]);
      expect(accountTrip.title).toBe('Unsaved account title');
      expect(accountTrip.days[0].title).toBe('Edited day');
      await page.goto(shelfUrl);
    }
    expect(errors).toEqual([]);

    await expect(guideLink).toHaveAttribute('href', guidePath);
    expect(new Set(requests)).toEqual(new Set([deviceOnly
      ? '/api/public-guides/matched?destinationId=' + destinationId + '&cityId=Q1490' : '/api/trips/' + tripId + '/matched-guides']));
    await noOverflow();
    await focusGuide();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(url => url.origin === origin && url.pathname === guidePath && /^#guide-match-/.test(url.hash));
    const handoff = page.getByRole('link', {name: locale === 'en' ? 'Check dates and request this trip' : '查看日期並申請此行程'});
    if (width === 390) {
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(handoff).toHaveCount(0);
    } else {
      await expect(handoff).toBeVisible();
    }
    await noOverflow();
    await expect.poll(() => opened.map(event => event.guideId)).toEqual([guideId]);
    expect(sent).toEqual([]);
    if (width === 768) {
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(handoff).toBeFocused();
      await page.keyboard.press('Enter');
      const actionId = (await handoff.getAttribute('href'))!.slice(1);
      await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe(actionId);
      const submit = page.getByTestId('booking-request-submit');
      await expect(submit).toBeEnabled();
      const submitFocused = () => submit.evaluate(button => button === document.activeElement);
      for (let i = 0; i < 12 && !(await submitFocused()); i++) await page.keyboard.press('Tab');
      await expect(submit).toBeFocused();
      const deviceTab = await context.newPage();
      await deviceTab.goto(origin + '/' + locale + '/device');
      await deviceTab.getByRole('link', {name, exact:true}).press('Enter');
      await expect(deviceTab).toHaveURL(url => url.pathname === guidePath && /^#guide-match-/.test(url.hash));
      await expect.poll(() => opened.length).toBe(2);
      expect(opened[1].flowId).not.toBe(opened[0].flowId);

      const unmeasuredTab = await context.newPage();
      await unmeasuredTab.goto(origin + '/' + locale + '/device?unmeasured');
      await unmeasuredTab.getByRole('link', {name, exact:true}).press('Enter');
      await expect(unmeasuredTab).toHaveURL(origin + guidePath);

      await page.bringToFront();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('booking-request-message')).toBeVisible();
      for (const tab of [deviceTab, unmeasuredTab]) {
        await tab.getByTestId('booking-request-submit').click();
        await expect(tab.getByTestId('booking-request-message')).toBeVisible();
      }
      expect(sent).toEqual([{guideId, flowId: opened[0].flowId}, {guideId, flowId: opened[1].flowId}, {guideId, flowId: undefined}]);
      await deviceTab.close();
      await unmeasuredTab.close();
    }

    await page.goto(shelfUrl);
    await expect(guideLink).toBeVisible();
    await focusGuide();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(url => url.origin === origin && url.pathname === guidePath && /^#guide-match-/.test(url.hash));
    await expect(page.getByTestId('booking-request-panel')).toBeVisible();
    expect(opened.map(event => event.guideId)).toEqual(width === 768 ? [guideId, guideId] : [guideId]);
    expect(errors).toEqual([]);
  });
}

type ReleaseWrite = {path: string; actor?: string; flow?: string; body: Record<string, unknown>};
type ReleaseStage = {stage: string; flowId?: string; context?: unknown; subjectId?: string; guideId?: string};
const releaseIds = {
  account: '1adc833b-35dd-4e65-bbe7-76c93180ee70',
  otherAccount: 'f9f02f52-6a69-45e9-85c6-24b3b9984709',
  trip: 'c79b25a5-b460-4da5-b77c-021d691949c7',
  destination: 'f4a59c35-58a5-4521-83aa-53ceedba1baf',
  guide: 'de08e788-14c1-4f01-8168-820e7615e47a',
  booking: '307c9e19-5560-4d3b-915b-6be1d3617e6d',
};
const releaseClock = new Date('2026-07-01T00:00:00.000Z');
const releaseGuide = {kind: 'summary', id: releaseIds.guide, title: 'Owned fixture walking guide',
  destinationId: releaseIds.destination, summary: 'An original route from our fixture creator.'};
const releasePath = '/en/trips/' + releaseIds.trip;
const flowHeader = 'x-kinnso-journey-flow';

test.describe('whole-flow local release fixture', () => {
  let releaseScript: string;
  let releaseCss: string;
  test.beforeAll(async () => {
    const {outputFiles} = await build({
      stdin: {resolveDir: fileURLToPath(new URL('./', import.meta.url)), contents:
        "import {mountReleaseFixture} from './helpers/trip-intent-release'; mountReleaseFixture(" + JSON.stringify(releaseIds) + ");"},
      bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic', outdir: 'release-fixture',
      define: {'process.env.NODE_ENV': '"production"', 'process.env': '{}'},
      plugins: [{name: 'release-router', setup(builder) {
        builder.onResolve({filter: /^next\/(navigation|link|image|web-vitals)$/}, args =>
          ({path: args.path, namespace: 'release'}));
        builder.onLoad({filter: /./, namespace: 'release'}, ({path}) => ({contents: {
          'next/navigation': `
            const change = (method, href) => {history[method](null, '', href); dispatchEvent(new PopStateEvent('popstate'));};
            const router = {push: href => change('pushState', href), replace: href => change('replaceState', href), refresh(){}};
            export const useRouter = () => router;
            export const usePathname = () => location.pathname;
            export const useSearchParams = () => new URLSearchParams(location.search);`,
          'next/link': "export default 'a'",
          'next/image': "export default 'img'",
          'next/web-vitals': 'export function useReportWebVitals() {}',
        }[path]}));
      }}],
    });
    releaseScript = outputFiles.find(file => file.path.endsWith('.js'))!.text;
    releaseCss = outputFiles.find(file => file.path.endsWith('.css'))!.text;
  });

  async function fixture(page: Page, {signedIn = true, loseAcknowledgements = false, failMeasurement = false} = {}) {
    await page.clock.setFixedTime(releaseClock);
    if (signedIn) {
      await page.addInitScript(actor => {
        if (!sessionStorage.getItem('fixture-account')) sessionStorage.setItem('fixture-account', actor);
      }, releaseIds.account);
    }
    let actor: string | undefined = signedIn ? releaseIds.account : undefined;
    const accountTrip = {id: releaseIds.trip, title: 'Owned fixture itinerary', destinationId: releaseIds.destination,
      createdAt: releaseClock.toISOString(), startDate: null, timezone: 'Asia/Tokyo', revision: 1,
      status: 'planning', days: [], media: [], overrides: [], pendingPhotos: []};
    const stages: ReleaseStage[] = [];
    const writes: ReleaseWrite[] = [];
    const withdrawn: unknown[] = [];
    const reads: string[] = [];
    const ledger = new Map<string, ReleaseStage>();
    const imports = new Map<string, ReleaseWrite>();
    const bookings = new Map<string, ReleaseWrite>();
    const bookmarks = new Map<string, ReleaseWrite>();
    const disconnect = new Set(loseAcknowledgements ? ['/api/trips/import', '/api/bookmarks', '/api/booking-requests'] : []);
    const browserErrors: Error[] = [];
    page.on('pageerror', error => browserErrors.push(error));

    function record(stage: ReleaseStage) {
      if (!stage.flowId) return;
      ledger.set([stage.flowId, stage.stage, stage.subjectId ?? stage.guideId ?? ''].join(':'), stage);
    }

    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) {
        browserErrors.push(Error('Unexpected off-origin request: ' + url.origin));
        return route.abort();
      }
      const path = url.pathname;
      if (request.isNavigationRequest()) {
        const lang = path.split('/')[1];
        return route.fulfill({contentType: 'text/html', body:
          '<!doctype html><html lang="' + lang + '"><meta name="viewport" content="width=device-width, initial-scale=1">' +
          '<style>' + releaseCss + '</style><main id="root"></main><script type="module" src="/release.js"></script></html>'});
      }
      if (path === '/release.js') return route.fulfill({contentType: 'text/javascript', body: releaseScript});
      const ok = (data: unknown) => route.fulfill({json: {ok: true, data}});
      const reject = (status: 400 | 401 | 404) => route.fulfill({status, json: {
        ok: false, code: {400: 'INVALID', 401: 'AUTH_REQUIRED', 404: 'NOT_FOUND'}[status],
      }});
      const isWrite = request.method() === 'POST';
      const headers = request.headers();
      const flow = headers[flowHeader];

      if (path === '/api/telemetry/consent' && isWrite) {
        const body = request.postDataJSON();
        if (!body.accepted) {
          withdrawn.push(body);
          for (const [key, stage] of ledger) if (stage.flowId === body.flowId) ledger.delete(key);
        }
        return ok({});
      }
      if (path === '/api/journey-flow' && isWrite) {
        const stage = request.postDataJSON() as ReleaseStage;
        stages.push(stage);
        record(stage);
        return ok({});
      }
      if (path === '/api/session') return ok(actor ? {id: actor} : null);
      if (path === '/api/guides/' + releaseIds.guide) return ok(releaseGuide);
      if (path === '/api/guides/' + releaseIds.guide + '/honesty') return reject(404);
      if (path.endsWith('/unavailable')) return ok({ranges: []});
      if (path === '/api/trips/district-day' || path.endsWith('/progress') || path === '/api/trips/' + releaseIds.trip + '/facts' ||
          path === '/api/discovery/attribution') return reject(404);
      if (path === '/api/public-guides/matched' || path === '/api/trips/' + releaseIds.trip + '/matched-guides') {
        reads.push(path + url.search);
        if (path.startsWith('/api/trips/') && (actor !== releaseIds.account || !imports.size)) return reject(404);
        const matches = path.startsWith('/api/trips/') || url.searchParams.get('destinationId') === releaseIds.destination;
        return ok({status: matches ? 'ready' : 'empty', items: matches ? [{...releaseGuide, city: 'Fixture city',
          coverUrl: null, creatorHandle: 'fixture-walks', savesCount: 0}] : []});
      }
      if (path === '/api/trips/' + releaseIds.trip) {
        reads.push(path);
        if (!actor || headers['x-kinnso-intent-actor'] !== actor) return reject(401);
        return actor === releaseIds.account && imports.size ? ok(accountTrip) : reject(404);
      }
      if (path === '/api/trips' && !isWrite) return ok({items: actor === releaseIds.account && imports.size ? [accountTrip] : [], nextCursor: null});
      if (path === '/api/bookmarks' && !isWrite) {
        return actor ? ok([...bookmarks.values()].filter(write => write.actor === actor)
          .map(write => ({guide_id: write.body.guideId, guides: {...releaseGuide, slug: 'fixture-guide'}}))) : reject(401);
      }
      if (path === '/api/booking-requests' && !isWrite) {
        return actor ? ok({actorId: actor, items: [...bookings.values()].filter(write => write.actor === actor)
          .map(write => ({id: releaseIds.booking, guideId: write.body.guideId, guideTitle: releaseGuide.title,
            startsOn: write.body.startsOn, endsOn: write.body.endsOn, partySize: write.body.partySize, status: 'requested'}))}) : reject(401);
      }
      if (!isWrite || !['/api/trips/import', '/api/bookmarks', '/api/booking-requests', '/api/return-visit'].includes(path)) {
        browserErrors.push(Error('Unexpected fixture request: ' + request.method() + ' ' + path));
        return reject(404);
      }
      if (!actor || actor !== headers['x-kinnso-intent-actor']) return reject(401);
      const body = request.postDataJSON() as Record<string, unknown>;
      if ((path === '/api/bookmarks' || path === '/api/booking-requests') && body.guideId !== releaseIds.guide) {
        browserErrors.push(Error('Wrong guide ID in ' + path + ': ' + String(body.guideId)));
        return reject(400);
      }
      if (path === '/api/bookmarks' && body.desiredState !== true) {
        browserErrors.push(Error('Expected a save operation in the bookmark request'));
        return reject(400);
      }
      const write = {path, actor, flow, body};
      writes.push(write);
      const key = actor + ':' + body.requestId;
      if (path === '/api/trips/import') {
        imports.set(key, write);
        record({stage: 'account_trip_saved', flowId: flow, subjectId: releaseIds.trip});
        return disconnect.delete(path) ? route.abort() : ok(accountTrip);
      }
      if (path === '/api/bookmarks') {
        bookmarks.set(key, write);
        record({stage: 'matched_guide_bookmarked', flowId: flow, guideId: String(body.guideId)});
        return disconnect.delete(path) ? route.abort() : ok({saved: true});
      }
      if (path === '/api/return-visit') {
        record({stage: 'trip_returned', flowId: flow, subjectId: String(body.tripId)});
        return ok({accepted: true});
      }
      bookings.set(key, write);
      if (!failMeasurement) record({stage: 'booking_interest', subjectId: releaseIds.booking, flowId: flow, guideId: String(body.guideId)});
      return disconnect.delete(path) ? route.abort() : route.fulfill({status: 201, json: {
        ok: true, data: {id: releaseIds.booking}, ...(failMeasurement ? {measurementUnavailable: true} : {}),
      }});
    });
    return {stages, writes, reads, ledger, imports, bookmarks, bookings, withdrawn, browserErrors,
      switchActor() { actor = releaseIds.otherAccount; }};
  }

  async function draft(page: Page, locale: 'en' | 'zh-HK') {
    const text = (en: string, zh: string) => locale === 'en' ? en : zh;
    const button = (name: string) => page.getByRole('button', {name, exact: true});
    await page.getByRole('link', {name: text('Plan with Studio', '用 Studio 規劃行程'), exact: true}).click();
    const handoff = locale === 'en'
      ? {planSource: 'answer', cityId: 'Q334', topic: 'gardens-by-the-bay-visit'}
      : {planSource: 'place', cityId: 'Q1490', placeId: 'Q615183'};
    await expect(page).toHaveURL(url => url.pathname === '/' + locale + '/workroom/plan');
    const handedOff = new URL(page.url()).searchParams;
    expect([...handedOff.entries()].sort()).toEqual(Object.entries({...handoff, destinationId: releaseIds.destination}).sort());
    const question = page.locator('#studio-question');
    await expect(question).toBeEmpty();
    if (locale==='en') await expect(page.getByRole('heading',{name:/Which MRT exit should I use for Gardens by the Bay/})).toBeVisible();
    await button(text('Start with this question', '以這個地點開始')).click();
    await expect(question).toHaveValue(locale === 'en' ? /Which MRT exit should I use for Gardens by the Bay/ : /淺草寺/);
    await button(text('Start a conversation', '開始聊聊')).click();
    await button(text('Review brief', '檢視 brief')).click();
    await button(text('Prepare a trip draft', '整理成行程草稿')).click();
    await page.getByLabel(text('Trip title', '行程標題'), {exact: true}).fill('Owned fixture itinerary');
    await page.getByLabel(text('Stops, one per line', '站點，每行一個'), {exact: true}).fill('Fixture walking stop');
    await page.getByRole('textbox', {name: text('Trip note (optional)', '行程筆記（可選）'), exact: true}).fill('PRIVATE_FIXTURE_NOTE');
    await button(text('Review itinerary', '檢視行程')).click();
    await page.getByRole('checkbox', {name: text('I want to save this itinerary and its notes on this device.',
      '我確認將此行程及筆記保存於這部裝置。'), exact: true}).check();
    await button(text('Save itinerary on this device', '保存行程至此裝置')).click();
    await expect(page.getByRole('link',{name:text('Open matching guide','開啟相符攻略')})).toBeVisible();
    await expect(page.getByText(locale === 'en' ? /Device draft saved/ : /裝置草稿已保存/).first()).toBeVisible();
  }

  async function importDeviceTrip(page: Page, retry = false) {
    await page.getByRole('link', {name: 'Review import to your account', exact: true}).click();
    await page.getByRole('button', {name: 'Show saved trips', exact: true}).click();
    await page.getByRole('button', {name: 'Review for account import · Owned fixture itinerary', exact: true}).click();
    const confirm = page.getByRole('button', {name: 'Confirm import to this account', exact: true});
    if (retry) {
      await confirm.evaluate(button => { if (button instanceof HTMLButtonElement) {button.click(); button.click();} });
      await expect(page.getByRole('status', {name: 'Local import status'})).toContainText('Retry the same import');
    }
    await confirm.click();
    await expect(page.getByRole('status', {name: 'Local import status'})).toHaveText('Trip imported to your account.');
    await page.getByRole('link',{name:'Open saved trip',exact:true}).click();
    await expect(page).toHaveURL(origin+releasePath);
    await expect(page.getByRole('heading', {name: 'Owned fixture itinerary', exact: true})).toBeVisible();
  }

  for (const retry of [false, true]) {
    test(retry ? 'lost trip, bookmark and booking acknowledgements replay the same commands' :
      'answer through confirmed account trip, bookmark, 24-hour return and booking', async ({page}) => {
      const state = await fixture(page, {loseAcknowledgements: retry, failMeasurement: retry});
      await page.goto(origin + '/en/readings');
      await page.getByRole('button', {name: 'Allow measurement', exact: true}).click();
      await expect(page.getByRole('button', {name: 'Withdraw permission', exact: true})).toBeVisible();
      await draft(page, 'en');
      expect(state.imports.size).toBe(0);
      await importDeviceTrip(page, retry);

      const matchingGuide = page.getByRole('link', {name: 'Open matching guide', exact: true});
      await expect(matchingGuide).toHaveAttribute('href', '/en/g/' + releaseIds.guide);
      await matchingGuide.press('Enter');
      await expect(page).toHaveURL(url => url.pathname === '/en/g/' + releaseIds.guide && /^#guide-match-/.test(url.hash));
      const bookmark = page.getByRole('button', {name: 'Bookmark guide', exact: true});
      if (retry) {
        await bookmark.evaluate(button => { if (button instanceof HTMLButtonElement) {button.click(); button.click();} });
        await page.getByRole('button', {name: 'Retry bookmark change', exact: true}).click();
      } else {
        await bookmark.click();
      }
      await expect(page.getByRole('button', {name: 'Remove bookmark', exact: true})).toBeVisible();

      const booking = page.getByTestId('booking-request-submit');
      await expect(booking).toBeEnabled();
      if (retry) {
        await booking.evaluate(button => { if (button instanceof HTMLButtonElement) {button.click(); button.click();} });
        await expect(page.getByTestId('booking-request-error')).toBeVisible();
        await page.getByRole('button', {name: /Retry/}).click();
      } else {
        await booking.click();
      }
      await expect(page.getByTestId('booking-request-message')).toBeVisible();
      await expect(page.getByTestId('booking-request-row')).toHaveAttribute('data-status', 'requested');
      await page.goto(origin + '/en/saved');
      await expect(page.getByRole('link', {name: releaseGuide.title})).toBeVisible();

      const returns = () => state.writes.filter(write => write.path === '/api/return-visit');
      const visit = async (ms: number) => {
        await page.clock.setFixedTime(new Date(releaseClock.getTime() + ms));
        await page.goto(origin + releasePath);
        await expect(page.getByRole('heading', {name: 'Owned fixture itinerary', exact: true})).toBeVisible();
        await expect(page.getByRole('link', {name: 'Open matching guide', exact: true})).toBeVisible();
        // A locked no-op queues behind any return claim started by the rendered workspace.
        await page.evaluate(key => navigator.locks.request(key, () => {}), journeyConsentWithdrawalKey);
      };
      await visit(86_399_999);
      expect(returns()).toEqual([]);
      await visit(86_400_000);
      await expect.poll(() => returns().length).toBe(1);
      await visit(86_400_001);
      expect(returns()).toHaveLength(1);

      await expect.poll(() => state.stages.map(stage => stage.stage)).toEqual([
        'plan_started', 'planner_opened', 'device_trip_saved', 'shelf_observed', 'shelf_observed', 'matched_guide_opened',
      ]);
      const flowId = state.stages[0].flowId;
      expect(flowId).toMatch(/^[a-f0-9-]{36}$/);
      expect(state.stages.every(stage => stage.flowId === flowId)).toBe(true);
      expect(JSON.stringify(state.stages)).not.toContain('PRIVATE_FIXTURE_NOTE');
      expect(JSON.stringify(state.stages)).not.toContain(releaseIds.account);
      expect(state.writes.every(write => write.actor === releaseIds.account && write.flow === flowId)).toBe(true);
      expect(returns()[0].body).toEqual({tripId: releaseIds.trip});
      expect([...state.ledger.values()].map(stage => stage.stage).sort()).toEqual([
        'account_trip_saved', ...(retry ? [] : ['booking_interest']), 'device_trip_saved', 'matched_guide_bookmarked',
        'matched_guide_opened', 'plan_started', 'planner_opened', 'shelf_observed', 'shelf_observed', 'trip_returned',
      ]);
      expect(state.imports.size).toBe(1);
      const [imported] = state.imports.values();
      expect(imported.body).toMatchObject({payload: {
        title: 'Owned fixture itinerary',
        tripIntent: {planSource: 'answer', cityId: 'Q334', topic: 'gardens-by-the-bay-visit',
          destinationId: releaseIds.destination, locale: 'en'},
        days: [{stops: [{title: 'Fixture walking stop', travellerNote: 'PRIVATE_FIXTURE_NOTE'}]}],
      }});
      expect(state.bookmarks.size).toBe(1);
      expect(state.bookings.size).toBe(1);
      for (const path of ['/api/trips/import', '/api/bookmarks', '/api/booking-requests']) {
        const attempts = state.writes.filter(write => write.path === path);
        expect(attempts).toHaveLength(retry ? 2 : 1);
        for (const attempt of attempts) {
          expect(attempt.body.requestId).toMatch(/^[a-f0-9-]{36}$/);
          if (path === '/api/bookmarks') expect(attempt.body).toMatchObject({guideId: releaseIds.guide, desiredState: true});
          if (path === '/api/booking-requests') expect(attempt.body).toMatchObject({guideId: releaseIds.guide});
        }
        if (retry) expect(attempts[1]).toEqual(attempts[0]);
      }
      expect(state.browserErrors).toEqual([]);
    });
  }

  for (const consent of ['accepted', 'denied', 'expired'] as const) {
    test('Hong Kong Chinese place to device-only shelf with ' + consent + ' consent', async ({page}) => {
      const state = await fixture(page, {signedIn: false});
      await page.setViewportSize({width: 320, height: 800});
      const placePath = origin + '/zh-HK/places/q615183';
      let previousStages: ReleaseStage[] = [];
      await page.goto(placePath);
      if (consent === 'denied') {
        await page.getByRole('button', {name: '拒絕量測', exact: true}).click();
        await expect(page.getByRole('button', {name: '拒絕量測', exact: true})).toHaveCount(0);
      } else {
        await page.getByRole('button', {name: '允許量測', exact: true}).click();
        await expect(page.getByRole('button', {name: '撤回同意', exact: true})).toBeVisible();
        if (consent === 'expired') {
          await page.getByRole('link', {name: '用 Studio 規劃行程', exact: true}).click();
          await expect.poll(() => state.stages.map(stage => stage.stage)).toEqual(['plan_started', 'planner_opened']);
          previousStages = state.stages.slice();
          expect(await page.evaluate(key => localStorage.getItem(key), journeyTrackingKeys[0])).not.toBeNull();
          await page.clock.setFixedTime(new Date(releaseClock.getTime() + 7 * 86_400_000));
          await page.goto(placePath);
          await expect(page.getByRole('button', {name: '允許量測', exact: true})).toBeVisible();
        }
      }
      await draft(page, 'zh-HK');
      const link = page.getByRole('link', {name: '開啟相符攻略', exact: true});
      await expect(link).toHaveAttribute('href', '/zh-HK/g/' + releaseIds.guide);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      expect(state.reads).toEqual(['/api/public-guides/matched?destinationId=' + releaseIds.destination + '&cityId=Q1490']);
      expect(state.writes).toEqual([]);
      await link.press('Enter');
      await expect(page.getByRole('link', {name: '查看日期並申請此行程', exact: true})).toBeVisible();
      if (consent === 'accepted') {
        await expect(page).toHaveURL(url => /^#guide-match-/.test(url.hash));
        await expect.poll(() => state.stages.map(stage => stage.stage)).toEqual([
          'plan_started', 'planner_opened', 'device_trip_saved', 'shelf_observed', 'matched_guide_opened',
        ]);
        expect(new Set(state.stages.map(stage => stage.flowId)).size).toBe(1);
      } else {
        await expect(page).toHaveURL(origin + '/zh-HK/g/' + releaseIds.guide);
        expect(state.stages).toEqual(previousStages);
        expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), journeyTrackingKeys)).toEqual([null, null, null]);
      }
      expect(state.browserErrors).toEqual([]);
    });
  }

  test('consent withdrawal and an account switch clear attribution while booking stays available', async ({page}) => {
    const state = await fixture(page);
    await page.goto(origin + '/en/readings');
    await page.getByRole('button', {name: 'Allow measurement', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Withdraw permission', exact: true})).toBeVisible();
    await draft(page, 'en');
    await importDeviceTrip(page);
    await page.getByRole('link', {name: 'Open matching guide', exact: true}).click();
    await expect(page).toHaveURL(url => url.pathname === '/en/g/' + releaseIds.guide && /^#guide-match-/.test(url.hash));
    const withdrawnGuideUrl = page.url();
    await expect(page.getByRole('button', {name: 'Bookmark guide', exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'Withdraw permission', exact: true}).click();
    await expect.poll(() => state.withdrawn).toEqual([{accepted: false, version: 'v2', flowId: state.stages[0].flowId}]);
    await expect(page.getByRole('button', {name: 'Allow measurement', exact: true})).toBeVisible();
    expect(state.ledger.size).toBe(0);
    expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), journeyTrackingKeys)).toEqual([null, null, null]);

    // Prove the new device shelf fragment attributes a real booking for A before switching.
    await page.goto(origin + '/en/readings');
    await page.getByRole('button', {name: 'Allow measurement', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Withdraw permission', exact: true})).toBeVisible();
    await draft(page, 'en');
    await page.getByRole('link', {name: 'Open matching guide', exact: true}).click();
    await expect(page).toHaveURL(url => url.pathname === '/en/g/' + releaseIds.guide && /^#guide-match-/.test(url.hash));
    const activeGuideUrl = page.url();
    expect(activeGuideUrl).not.toBe(withdrawnGuideUrl);
    const guideOpens = () => state.stages.filter(stage => stage.stage === 'matched_guide_opened');
    await expect.poll(() => guideOpens().length).toBe(2);
    const activeFlow = guideOpens()[1].flowId;
    expect(activeFlow).toMatch(/^[a-f0-9-]{36}$/);
    expect(activeFlow).not.toBe(guideOpens()[0].flowId);
    await page.getByTestId('booking-request-submit').click();
    await expect(page.getByTestId('booking-request-message')).toBeVisible();
    expect([...state.bookings.values()]).toMatchObject([
      {actor: releaseIds.account, flow: activeFlow, body: {guideId: releaseIds.guide}},
    ]);
    await expect(page).toHaveURL(activeGuideUrl);

    state.switchActor();
    await page.getByRole('button', {name: 'Switch fixture account', exact: true}).click();
    expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), journeyTrackingKeys)).toEqual([null, null, null]);

    const [deniedTrip] = await Promise.all([
      page.waitForResponse(response => response.url() === origin + '/api/trips/' + releaseIds.trip &&
        response.request().headers()['x-kinnso-intent-actor'] === releaseIds.otherAccount),
      page.goto(origin + releasePath),
    ]);
    expect(deniedTrip.status()).toBe(404);
    await expect(page.getByTestId('trip-save-state')).toHaveText('Trip not found.');
    await expect(page.getByRole('heading', {name: 'Owned fixture itinerary', exact: true})).toHaveCount(0);
    await expect(page.getByRole('link', {name: 'Open matching guide', exact: true})).toHaveCount(0);
    await page.goto(activeGuideUrl);
    await expect(page.getByRole('button', {name: 'Withdraw permission', exact: true})).toBeVisible();
    await page.getByTestId('booking-request-submit').click();
    await expect(page.getByTestId('booking-request-message')).toBeVisible();
    expect([...state.bookings.values()]).toMatchObject([
      {actor: releaseIds.account, flow: activeFlow, body: {guideId: releaseIds.guide}},
      {actor: releaseIds.otherAccount, flow: undefined, body: {guideId: releaseIds.guide}},
    ]);
    expect([...state.ledger.values()].map(stage => stage.stage).sort()).toEqual([
      'booking_interest', 'device_trip_saved', 'matched_guide_opened', 'plan_started', 'planner_opened', 'shelf_observed',
    ]);
    expect(state.browserErrors).toEqual([]);
  });
});
