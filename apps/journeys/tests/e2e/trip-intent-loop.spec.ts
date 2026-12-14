import {expect, test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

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
          : deviceOnly ? <TripIntentGuides tripId={selectedTrip} destinationId="${destinationId}" locale={locale} deviceOnly/>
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
      ? '/api/public-guides/matched?destinationId=' + destinationId : '/api/trips/' + tripId + '/matched-guides']));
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
