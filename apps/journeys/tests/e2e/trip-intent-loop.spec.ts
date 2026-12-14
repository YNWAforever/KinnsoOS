import {expect, test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const origin = 'http://127.0.0.1:3496';
const tripId = '11111111-1111-4111-8111-111111111111';
const destinationId = '22222222-2222-4222-8222-222222222222';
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
      import {BookingRequestPanel} from './app/travel/BookingRequestPanel';
      import {UnsavedDraftNavigationProvider, useUnsavedDraftGuard} from './app/travel/UnsavedDraftGuard';
      import {startJourneyFlow, recordPlannerOpened, recordDeviceTripSaved, bindTripFlow, flowIdForWithdrawal} from './lib/journey-flow/client';
      import {analyticsConsentDecisionKey, analyticsConsentVersionKey} from './lib/telemetry/events';

      const [, locale, type] = location.pathname.split('/');
      const deviceOnly = type === 'device';
      const context = {planSource: 'city', cityId: 'Q1490', destinationId: '${destinationId}', locale};
      if (type !== 'g' && !flowIdForWithdrawal()) {
        localStorage.setItem(analyticsConsentDecisionKey, 'accepted');
        localStorage.setItem(analyticsConsentVersionKey, 'v2:' + (Date.now() + 86400000));
        await startJourneyFlow(context, 'unknown');
        await recordPlannerOpened(context);
        if (deviceOnly) await recordDeviceTripSaved(context, '${tripId}');
        else bindTripFlow('${tripId}', flowIdForWithdrawal());
      }
      function Shelf() {
        useUnsavedDraftGuard({dirty: location.search === '?dirty', busy: false, scopeKey: 'trip', saveLatest: async () => true});
        return <TripIntentGuides tripId="${tripId}" destinationId="${destinationId}" locale={locale} deviceOnly={deviceOnly}/>;
      }
      createRoot(document.getElementById('root')).render(
        <UnsavedDraftNavigationProvider>{type === 'g'
          ? <BookingRequestPanel guideId="${guideId}" locale={locale} matchingHandoff/>
          : <Shelf/>}</UnsavedDraftNavigationProvider>);
    `},
    bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic', outdir: 'trip-intent-fixture',
    define: {'process.env.NODE_ENV': '"production"', 'process.env': '{}'},
    plugins: [{name: 'fixture-router', setup(builder) {
      builder.onResolve({filter: /^next\/navigation$/}, args => ({path: args.path, namespace: 'fixture'}));
      builder.onLoad({filter: /./, namespace: 'fixture'}, () => ({contents:
        `const router = {push: href => location.assign(href)};
         export const useRouter = () => router;
         export const usePathname = () => location.pathname;`}));
    }}],
  });
  script = bundle.outputFiles.find(file => file.path.endsWith('.js'))!.text;
  css = bundle.outputFiles.find(file => file.path.endsWith('.css'))!.text;
});

for (const [width, locale, deviceOnly] of [[320, 'en', true], [390, 'zh-HK', true], [768, 'zh-HK', false], [1280, 'en', false]] as const) {
  test('keyboard guide and booking handoff at ' + width + ' px', async ({page}) => {
    await page.setViewportSize({width, height: 800});
    const errors: string[] = [];
    const requests: string[] = [];
    const opened: {guideId: string; flowId: string}[] = [];
    const sent: {guideId: string; flowId?: string}[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(origin + '/**', async route => {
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

    if (width === 320) {
      await page.goto(shelfUrl + '?dirty');
      expect(errors).toEqual([]);
      await expect(guideLink).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(guideLink).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(opened).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(opened).toEqual([]);
    }
    await page.goto(shelfUrl);
    expect(errors).toEqual([]);

    await expect(guideLink).toHaveAttribute('href', guidePath);
    expect(new Set(requests)).toEqual(new Set([deviceOnly
      ? '/api/public-guides/matched?destinationId=' + destinationId : '/api/trips/' + tripId + '/matched-guides']));
    await noOverflow();
    await page.keyboard.press('Tab');
    await expect(guideLink).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(origin + guidePath);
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
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('booking-request-message')).toBeVisible();
      expect(sent).toEqual([{guideId, flowId: opened[0].flowId}]);
    }

    await page.goto(shelfUrl);
    await expect(guideLink).toBeVisible();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(origin + guidePath);
    await expect(page.getByTestId('booking-request-panel')).toBeVisible();
    expect(opened.map(event => event.guideId)).toEqual([guideId]);
    expect(errors).toEqual([]);
  });
}
