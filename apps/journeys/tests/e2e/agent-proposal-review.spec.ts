import {expect, test, type Page, type Route} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const appRoot = fileURLToPath(new URL('../../', import.meta.url));
const baseOrigin = 'http://127.0.0.1:3491';
const localeValues = ['en', 'zh-HK'] as const;
type Locale = (typeof localeValues)[number];

const creatorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const otherCreatorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const firstPlaceId = '005bf5f4-35a4-5a6a-b206-039042ceec2c';
const secondPlaceId = 'edade34e-75b1-5aba-a31b-da600c8789c4';
const thirdPlaceId = '3726b19e-ffe3-55d4-a237-8144bdbe2406';
const matchGuideId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const matchDestinationId = '22222222-2222-4222-8222-222222222222';
const proposalSourceUrl = 'https://www.kinnso.ai/en/places/tokyo-tower';

type Owner = {id: string; name: string; creator: boolean};
type FixtureConfig = {locale: Locale; owner: Owner | null};
type Place = {
  id: string;
  title: string;
  city: string;
  country: string;
  cityId: string;
  timezone: string;
  destinationId: string;
  sourceUrl: string;
  names: string[];
};

let bundle = '';
let styles = '';

test.beforeAll(async () => {
  const result = await build({
    stdin: {
      resolveDir: appRoot,
      loader: 'tsx',
      contents: String.raw`
        import React, {useEffect, useMemo, useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import {usePathname} from 'next/navigation';
        import {AppContext} from './app/travel/ui';
        import {UnsavedDraftNavigationProvider} from './app/travel/UnsavedDraftGuard';
        import {ConnectAI} from './app/[locale]/connect-ai/ConnectAI';
        import {TripDraftHandoff} from './app/workroom/TripDraftHandoff';
        import {ImportPreview} from './app/travel/ImportPreview';
        import {StudioCreatorEditor} from './app/travel/CreatorWorkspace';
        import {enterProposalPlanRoute} from './lib/agent-connect/proposal-handoff';
        import {guestTripFromProposal} from './lib/agent-connect/proposal-review';
        import {plannerTimezone} from './lib/studio/planner-timezone';
        import {readGuestTrips, restorableDeviceDrafts} from './lib/trips/guest-drafts';
        import {tripGuideMatchPlaceIds} from './lib/trips/match-place-ids';
        import './app/globals.css';
        import './app/travel/workbench.css';
        import './app/travel/picks.css';
        import './app/[locale]/connect-ai/connect.module.css';
        import './app/workroom/workroom.css';

        function ProposalPlan({locale, owner}) {
          const [entry] = useState(() => enterProposalPlanRoute({
            path: 'workroom/plan', actorId: owner?.id ?? null,
          }));
          const [draft] = useState(() => entry.kind !== 'review' ? null : guestTripFromProposal(
            entry.review.draft,
            entry.review.associations,
            {id: crypto.randomUUID(), ownerId: 'guest-' + crypto.randomUUID()},
            locale,
            plannerTimezone('', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
          ));
          if (!draft) return <>
            <TripDraftHandoff actorId={owner?.id ?? null} initialNote="" proposalMissing/>
            <div data-testid="studio-fallback">Studio planner</div>
          </>;
          return <TripDraftHandoff actorId={owner?.id ?? null} initialNote="" proposalDraft={draft}/>;
        }

        function Routed({locale, owner}) {
          const pathname = usePathname();
          const localPath = pathname.replace(new RegExp('^/' + locale + '/?'), '');
          if (localPath === 'connect-ai') {
            return <ConnectAI locale={locale} owner={owner} origin="https://kinnso.test"/>;
          }
          if (localPath === 'trips') return <ImportPreview actorId={owner?.id ?? null}/>;
          if (localPath === 'workroom/plan') return <ProposalPlan locale={locale} owner={owner}/>;
          if (/^studio\/guides\/[^/]+\/edit$/.test(localPath)) {
            return <StudioCreatorEditor key={(owner?.id ?? 'guest') + ':' + localPath} path={localPath}
              actorId={owner?.id ?? null} profilePublished/>;
          }
          return <div data-testid="fixture-route">{localPath}</div>;
        }

        function App() {
          const config = window.__fixture;
          const [owner, setOwner] = useState(config.owner ?? null);
          const context = useMemo(() => ({
            locale: config.locale,
            t: (en, zh) => config.locale === 'en' ? en : zh,
            href: path => '/' + config.locale + (path ? '/' + String(path).replace(/^\//, '') : ''),
            store: {}, ready: true, tripGuideMatchingEnabled: true, tripIntentMode: 'public',
            journeyFlowEnabled: false, open() {}, close() {}, notify() {}, refresh() {},
            run: fn => fn(), auth() {},
          }), [config.locale]);
          useEffect(() => {
            window.__setHarnessOwner = next => setOwner(next);
            window.__readGuestTrips = readGuestTrips;
            window.__restorableDeviceDrafts = restorableDeviceDrafts;
            window.__tripGuideMatchPlaceIds = tripGuideMatchPlaceIds;
            return () => {
              delete window.__setHarnessOwner;
            };
          }, []);
          return <AppContext.Provider value={context}><UnsavedDraftNavigationProvider><div className="k-app">
            <Routed locale={config.locale} owner={owner}/>
          </div></UnsavedDraftNavigationProvider></AppContext.Provider>;
        }

        createRoot(document.getElementById('root')).render(<App/>);
      `,
    },
    bundle: true,
    write: false,
    outdir: 'memory',
    format: 'iife',
    jsx: 'automatic',
    plugins: [{
      name: 'browser-boundaries',
      setup(builder) {
        builder.onResolve({filter: /^next\/(navigation|link|image)$/}, args => ({path: args.path, namespace: 'next-fixture'}));
        builder.onLoad({filter: /.*/, namespace: 'next-fixture'}, args => {
          if (args.path === 'next/navigation') {
            return {
              loader: 'js',
              resolveDir: appRoot,
              contents: `
                import {useSyncExternalStore} from 'react';
                const listeners = new Set();
                const emit = () => { for (const listener of [...listeners]) listener(); };
                window.addEventListener('popstate', emit);
                export const router = {
                  push(path) { history.pushState(null, '', path); emit(); },
                  replace(path) { history.replaceState(null, '', path); emit(); },
                  refresh() { emit(); },
                };
                const subscribe = listener => {
                  listeners.add(listener);
                  return () => listeners.delete(listener);
                };
                export const usePathname = () => useSyncExternalStore(subscribe, () => location.pathname);
                export const useSearchParams = () => new URLSearchParams(location.search);
                export const useRouter = () => router;
              `,
            };
          }
          if (args.path === 'next/link') {
            return {
              loader: 'jsx',
              resolveDir: appRoot,
              contents: `
                import React from 'react';
                import {useRouter} from 'next/navigation';
                export default function Link({href, children, onClick, prefetch, replace, scroll, shallow, passHref, ...props}) {
                  const router = useRouter();
                  return <a href={href} {...props} onClick={event => {
                    onClick?.(event);
                    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || props.target) return;
                    event.preventDefault();
                    router[replace ? 'replace' : 'push'](String(href));
                  }}>{children}</a>;
                }
              `,
            };
          }
          return {
            loader: 'jsx',
            resolveDir: appRoot,
            contents: `
              import React from 'react';
              export const getImageProps = props => ({props});
              export default function Image(props) { return <img {...props}/>; }
            `,
          };
        });
      },
    }],
  });
  bundle = result.outputFiles.find(file => file.path.endsWith('.js'))!.text;
  styles = result.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
});

function exactText(locale: Locale, en: string, zh: string) {
  return locale === 'en' ? en : zh;
}

function placesFor(locale: Locale): Place[] {
  return [
    {
      id: firstPlaceId,
      title: exactText(locale, 'Tokyo Tower', '東京鐵塔'),
      city: exactText(locale, 'Tokyo', '東京'),
      country: exactText(locale, 'Japan', '日本'),
      cityId: 'Q1490',
      timezone: 'Asia/Tokyo',
      destinationId: matchDestinationId,
      sourceUrl: 'https://www.wikidata.org/wiki/Q183536',
      names: ['tokyo tower', '東京鐵塔', 'tokyo'],
    },
    {
      id: secondPlaceId,
      title: exactText(locale, 'Sensō-ji Temple', '淺草寺'),
      city: exactText(locale, 'Tokyo', '東京'),
      country: exactText(locale, 'Japan', '日本'),
      cityId: 'Q1490',
      timezone: 'Asia/Tokyo',
      destinationId: matchDestinationId,
      sourceUrl: 'https://www.wikidata.org/wiki/Q615183',
      names: ['sensō-ji temple', 'senso-ji temple', '淺草寺', 'sensoji'],
    },
    {
      id: thirdPlaceId,
      title: exactText(locale, 'Meiji Jingu', '明治神宮'),
      city: exactText(locale, 'Tokyo', '東京'),
      country: exactText(locale, 'Japan', '日本'),
      cityId: 'Q1490',
      timezone: 'Asia/Tokyo',
      destinationId: matchDestinationId,
      sourceUrl: 'https://www.wikidata.org/wiki/Q42865',
      names: ['meiji jingu', 'meiji shrine', '明治神宮', 'meiji'],
    },
  ];
}

function placeResponse(place: Place) {
  return {
    id: place.id,
    slug: place.id === firstPlaceId ? 'q183536' : place.id === secondPlaceId ? 'q615183' : 'q42865',
    title: place.title,
    originalName: place.id === firstPlaceId ? 'Tokyo Tower' : place.id === secondPlaceId ? 'Senso-ji' : 'Meiji Jingu',
    language: 'en',
    cityId: place.cityId,
    city: place.city,
    countryCode: 'JP',
    country: place.country,
    region: 'asia',
    category: 'landmark',
    timezone: place.timezone,
    destinationId: place.destinationId,
    lat: 35.65,
    lng: 139.75,
    url: '/places/q',
    sourceUrl: place.sourceUrl,
  };
}

function tripProposal() {
  return {
    version: 1,
    kind: 'trip',
    title: 'Tokyo <em>night</em> walk',
    city: 'Tokyo',
    summary: '旅程 **Not a heading** <img src=x onerror="window.__xss=1">',
    stops: [
      {
        name: 'Tokyo Tower',
        note: '[not a link](https://evil.test) <script>window.__xss=2</script>',
        sourceUrl: proposalSourceUrl,
      },
      {name: 'Sensō-ji Temple', note: 'Check the lantern gate hours.'},
    ],
  };
}

function guideProposal() {
  return {
    version: 1,
    kind: 'guide',
    title: 'Tokyo <b>studio</b> route',
    city: 'Tokyo',
    summary: 'Private **summary** <img src=x onerror="window.__guideXss=1">',
    stops: [
      {
        name: 'Tokyo Tower',
        note: 'Start at the observatory entrance.',
        sourceUrl: proposalSourceUrl,
      },
      {name: 'Sensō-ji Temple', note: 'Finish near the lantern gate.'},
    ],
  };
}

async function installFixture(page: Page, config: FixtureConfig) {
  const expectedPlaceIds = [firstPlaceId, secondPlaceId].sort();
  const state = {
    locale: config.locale,
    creatorActive: true,
    failNextPlaceSearch: false,
    placesRequests: [] as Array<Record<string, string>>,
    guideCreateRequests: [] as Array<{body: any; headers: Record<string, string>}>,
    guideReadRequests: [] as Array<{actor: string | undefined; path: string}>,
    proposalImportRequests: [] as string[],
    guideWrites: [] as any[],
    guidePublishRequests: [] as any[],
    matchRequests: [] as any[],
    inboxConnections: [] as any[],
    inboxDrafts: [] as any[],
    loseNextGuideCreateResponse: false,
    createdGuideIds: [] as string[],
    guideOwnerId: null as string | null,
    guideDraft: null as any,
    importRecord: null as any,
    unexpected: [] as string[],
  };
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  const json = (route: Route, value: unknown, status = 200) =>
    route.fulfill({status, contentType: 'application/json', body: JSON.stringify(value)});
  const ok = (route: Route, data: unknown) => json(route, {ok: true, data});
  const fail = (route: Route, status = 404, code = 'NOT_FOUND') => json(route, {ok: false, code}, status);
  const html = `<!doctype html><html lang="${config.locale}"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Agent proposal review fixture</title><link rel="stylesheet" href="/fixture.css"></head>
    <body><div id="root"></div><script>window.__fixture = ${JSON.stringify({
      locale: config.locale,
      owner: config.owner,
    })};</script><script src="/fixture.js"></script></body></html>`;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseOrigin) {
      state.unexpected.push(request.url());
      return route.abort();
    }
    if (request.isNavigationRequest()) {
      return route.fulfill({status: 200, contentType: 'text/html', body: html});
    }
    if (url.pathname === '/fixture.js') return route.fulfill({status: 200, contentType: 'text/javascript', body: bundle});
    if (url.pathname === '/fixture.css') return route.fulfill({status: 200, contentType: 'text/css', body: styles});
    if (url.pathname === '/kinnso-logo.svg') {
      return route.fulfill({status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>'});
    }
    if (url.pathname === '/favicon.ico') return route.fulfill({status: 204});

    const method = request.method();
    const actor = request.headers()['x-kinnso-intent-actor'];
    const basePlaces = placesFor(config.locale);

    if (url.pathname === '/api/places') {
      const params = Object.fromEntries(url.searchParams.entries());
      state.placesRequests.push(params);
      const exactId = params.id?.toLowerCase();
      if (exactId) {
        const place = basePlaces.find(candidate => candidate.id === exactId);
        return json(route, {status: 'ready', items: place ? [placeResponse(place)] : [], page: 1, total: place ? 1 : 0, hasMore: false});
      }
      if (params.ids) {
        const ids = new Set(params.ids.split(',').map(value => value.toLowerCase()));
        const items = basePlaces.filter(place => ids.has(place.id)).map(placeResponse);
        return json(route, {status: 'ready', items, page: 1, total: items.length, hasMore: false});
      }
      if (state.failNextPlaceSearch && params.q) {
        state.failNextPlaceSearch = false;
        return json(route, {status: 'unavailable'}, 503);
      }
      const query = params.q?.toLowerCase() ?? '';
      const items = basePlaces.filter(place => !query || place.names.some(name => name.includes(query))).map(placeResponse);
      return json(route, {status: 'ready', items, page: 1, total: items.length, hasMore: false});
    }

    if (url.pathname === '/api/agent-connections') {
      if (!actor || ![creatorId, otherCreatorId, config.owner?.id].includes(actor)) return fail(route, 401, 'AUTH_REQUIRED');
      if (method === 'GET') return ok(route, {
        actorId: actor, enabled: false, connections: state.inboxConnections, drafts: state.inboxDrafts,
      });
      return fail(route, 400, 'INVALID');
    }

    if (url.pathname.endsWith('/connect-ai/session')) {
      if (!actor) return fail(route, 401, 'AUTH_REQUIRED');
      return ok(route, {id: actor, roles: state.creatorActive && actor === creatorId ? ['creator'] : []});
    }

    if (url.pathname === '/api/creator/guide-proposals' && method === 'POST') {
      const body = request.postDataJSON();
      state.guideCreateRequests.push({body, headers: request.headers()});
      if (!actor || !state.creatorActive || actor !== creatorId) {
        return fail(route, 403, 'FORBIDDEN');
      }
      const associations = (body.associations ?? []).map((association: {stopIndex: number; placeId: string}) => {
        const place = basePlaces.find(candidate => candidate.id === association.placeId.toLowerCase());
        return {
          stopIndex: association.stopIndex,
          placeId: association.placeId.toLowerCase(),
          title: place?.title ?? 'Unknown',
          city: place?.city ?? 'Unknown',
          country: place?.country ?? 'Unknown',
          cityId: place?.cityId ?? 'Q0',
        };
      });
      const payload = {
        title: body.draft.title,
        city: body.draft.city,
        summary: body.draft.summary,
        content: {
          days: [{
            offset: 0,
            title: '',
            stops: body.draft.stops.map((stop: {name: string; note: string}, index: number) => ({
              title: stop.name,
              description: stop.note,
              placeId: associations.find((choice: {stopIndex: number}) => choice.stopIndex === index)?.placeId ?? null,
              startMinuteOfDay: null,
              durationMinutes: null,
            })),
          }],
        },
      };
      state.guideOwnerId = actor;
      state.guideDraft = {
        id: body.guideId,
        revision: 1,
        walkSupport: 'available',
        canDiscard: true,
        publishedVersion: 0,
        sourceChanged: false,
        status: 'draft',
        payload,
        title: payload.title,
        city: payload.city,
        summary: payload.summary,
      };
      state.importRecord = {origin: 'assistant-proposal', proposal: body.draft, associations, stopIds: []};
      if (!state.createdGuideIds.includes(body.guideId)) state.createdGuideIds.push(body.guideId);
      if (state.loseNextGuideCreateResponse) {
        state.loseNextGuideCreateResponse = false;
        return fail(route, 503, 'UNAVAILABLE');
      }
      return ok(route, {id: body.guideId});
    }

    const completion = /^\/api\/creator\/guides\/([^/]+)\/completion$/.exec(url.pathname);
    if (completion && method === 'GET') {
      if (!actor || actor !== state.guideOwnerId || completion[1] !== state.guideDraft?.id) {
        return fail(route, 403, 'FORBIDDEN');
      }
      return ok(route, {guideId: completion[1], revision: 0, items: [], dismissedImportStops: []});
    }

    const proposalImport = /^\/api\/creator\/guides\/([^/]+)\/proposal-import$/.exec(url.pathname);
    if (proposalImport && method === 'GET') {
      state.proposalImportRequests.push(actor ?? '');
      if (!actor || actor !== state.guideOwnerId || proposalImport[1] !== state.guideDraft?.id) {
        return fail(route, 403, 'FORBIDDEN');
      }
      return ok(route, state.importRecord);
    }

    const guideRoute = /^\/api\/creator\/guides\/([^/]+)$/.exec(url.pathname);
    if (guideRoute && method === 'GET') {
      state.guideReadRequests.push({actor, path: url.pathname});
      if (!actor || actor !== state.guideOwnerId || guideRoute[1] !== state.guideDraft?.id) {
        return fail(route, 403, 'FORBIDDEN');
      }
      return ok(route, state.guideDraft);
    }
    if (guideRoute && method === 'PUT') {
      const body = request.postDataJSON();
      state.guideWrites.push(body);
      if (!actor || actor !== state.guideOwnerId || !state.guideDraft) return fail(route, 403, 'FORBIDDEN');
      state.guideDraft = {
        ...state.guideDraft,
        revision: state.guideDraft.revision + 1,
        payload: body.payload,
        title: body.payload.title,
        city: body.payload.city,
        summary: body.payload.summary,
      };
      return ok(route, state.guideDraft);
    }

    if (/^\/api\/creator\/guides\/[^/]+\/publish$/.test(url.pathname) && method === 'POST') {
      state.guidePublishRequests.push(request.postDataJSON());
      return fail(route, 400, 'INVALID');
    }

    if (url.pathname === '/api/creator/guides' && url.searchParams.get('capabilities') === 'walk') {
      return ok(route, {walkSupport: 'available'});
    }
    if (url.pathname === '/api/creator/destinations') return ok(route, {destinations: []});
    if (/^\/api\/creator\/guides\/[^/]+\/(?:honesty|unavailable|price|attest|draft-attest|sources)$/.test(url.pathname)) {
      return fail(route, 404, 'NOT_FOUND');
    }

    if (url.pathname === '/api/public-guides/matched' && method === 'POST') {
      const body = request.postDataJSON();
      state.matchRequests.push(body);
      return ok(route, {
        status: 'ready',
        items: [{
          id: matchGuideId,
          title: exactText(config.locale, 'Exact saved-place guide', '已儲存地點的精確攻略'),
          summary: 'Matched only from reviewed saved Places.',
          creatorHandle: 'exact-guide',
          match: {kind: 'saved_places', matchedPlaceIds: body.placeIds},
        }],
      });
    }

    state.unexpected.push(`${method} ${url.pathname}${url.search}`);
    return fail(route, 404, 'NOT_FOUND');
  });
  return {state, pageErrors, expectedPlaceIds};
}

async function expectNarrowFocus(page: Page, locator: ReturnType<Page['locator']>) {
  await page.keyboard.press('Tab');
  await locator.focus();
  await expect(locator).toBeFocused();
  const details = await locator.evaluate(element => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth),
      left: rect.left,
      right: rect.right,
      viewport: window.innerWidth,
    };
  });
  expect(details.outlineStyle).not.toBe('none');
  expect(details.outlineWidth).toBeGreaterThan(0);
  expect(details.left).toBeGreaterThanOrEqual(-0.5);
  expect(details.right).toBeLessThanOrEqual(details.viewport + 0.5);
}

async function openReview(page: Page, locale: Locale, proposal: object) {
  await page.setViewportSize({width: 375, height: 812});
  await page.goto('/' + locale + '/connect-ai');
  await expect(page.locator('h1')).toBeVisible();
  await page.getByTestId('agent-json').fill(JSON.stringify(proposal));
  await page.getByTestId('agent-import').click();
}

for (const locale of localeValues) {
  test(`trip proposal keeps structured review, consent-gated device save, restored Places and exact matching (${locale})`, async ({page}) => {
    const {state, pageErrors, expectedPlaceIds} = await installFixture(page, {locale, owner: null});
    const proposal = tripProposal();
    const [firstPlace, secondPlace] = placesFor(locale);
    await openReview(page, locale, proposal);

    const preview = page.getByTestId('agent-preview');
    await expect(preview).toBeVisible();
    expect(state.placesRequests).toEqual([]);
    await expect(preview.locator('pre')).toHaveCount(0);
    await expect(preview.getByRole('heading', {name: proposal.title, exact: true})).toBeVisible();
    await expect(preview.getByText(proposal.summary, {exact: true})).toBeVisible();
    const stopCards = preview.getByTestId('proposal-stop');
    await expect(stopCards).toHaveCount(2);
    await expect(stopCards.nth(0)).toContainText(proposal.stops[0].name);
    await expect(stopCards.nth(0)).toContainText(proposal.stops[0].note);
    await expect(stopCards.nth(1)).toContainText(proposal.stops[1].name);
    await expect(stopCards.nth(1)).toContainText(proposal.stops[1].note);
    await expect(preview.locator('img')).toHaveCount(0);
    await expect(preview.locator('script')).toHaveCount(0);
    await expect(preview.locator('strong', {hasText: 'Not a heading'})).toHaveCount(0);
    await expect(preview.locator('a[href="https://evil.test"]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    const reference = preview.getByRole('link', {
      name: exactText(locale, 'Unverified assistant reference', '未經核實的助手參考'),
    });
    await expect(reference).toHaveAttribute('href', proposalSourceUrl);
    await expect(reference).toHaveAttribute('target', '_blank');
    await expect(reference).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(preview).not.toContainText('Unverified suggestions');

    await expect(page.getByRole('heading', {name: exactText(locale, 'Review your draft', '審閱草稿'), exact: true})).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(reference).toBeFocused();
    await expectNarrowFocus(page, reference);
    await page.keyboard.press('Tab');
    const firstSearch = page.getByTestId('place-search-0');
    await expect(firstSearch).toBeFocused();
    await expectNarrowFocus(page, firstSearch);
    await page.keyboard.type('Tower');
    state.failNextPlaceSearch = true;
    await page.keyboard.press('Enter');

    const unavailable = page.getByTestId('place-choice-0').getByRole('alert');
    await expect(unavailable).toContainText(exactText(
      locale,
      'Places unavailable. Retry or continue with this stop unlinked.',
      '暫無法載入地點。你可重試，或讓此站保持未連結。',
    ));
    await expect(firstSearch).toHaveAttribute('aria-describedby', /.+/);
    const retry = page.getByTestId('place-retry-0');
    await expect(retry).toHaveText(exactText(locale, 'Retry', '重試'));
    await expectNarrowFocus(page, retry);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('place-choice-0').getByRole('status')).toHaveText(exactText(
      locale,
      'Choose a returned Place to confirm it.',
      '請選擇搜尋結果中的地點以確認。',
    ));
    const firstCandidate = page.getByTestId('place-candidate-' + firstPlaceId);
    await expect(firstCandidate).toContainText(firstPlace.title);
    await expect(firstCandidate).toContainText(firstPlace.city);
    await expect(firstCandidate).toContainText(firstPlace.country);
    await expectNarrowFocus(page, firstCandidate);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('place-linked-0')).toContainText(firstPlace.title);
    await expect(page.getByTestId('place-linked-0')).toContainText(firstPlace.city);
    await expect(page.getByTestId('place-linked-0')).toContainText(firstPlace.country);

    const useStopName = page.getByTestId('place-use-stop-1');
    await expectNarrowFocus(page, useStopName);
    await page.keyboard.press('Enter');
    const secondCandidate = page.getByTestId('place-candidate-' + secondPlaceId);
    await expect(secondCandidate).toBeVisible();
    await expectNarrowFocus(page, secondCandidate);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('place-linked-1')).toContainText(secondPlace.title);

    await expect(page.getByTestId('agent-handoff')).toHaveAttribute('aria-disabled', 'true');
    const confirmation = page.getByTestId('agent-confirm');
    await expectNarrowFocus(page, confirmation);
    await page.keyboard.press('Space');
    await expect(confirmation).toBeChecked();
    await expect(page.getByTestId('agent-handoff')).not.toHaveAttribute('aria-disabled', 'true');
    expect(state.placesRequests.every(params =>
      (params.id ? Object.keys(params).sort().join(',') === 'id,locale' : Object.keys(params).sort().join(',') === 'limit,locale,page,q'))).toBe(true);
    expect(JSON.stringify(state.placesRequests)).not.toContain('Not a heading');
    expect(JSON.stringify(state.placesRequests)).not.toContain('lantern gate');
    expect(await page.evaluate(() => (window as any).__readGuestTrips())).toEqual([]);
    expect(await page.evaluate(() => ({local: localStorage.length, session: sessionStorage.length}))).toEqual({local: 0, session: 0});

    const continueLink = page.getByTestId('agent-handoff');
    await expectNarrowFocus(page, continueLink);
    const historyBeforeContinue = await page.evaluate(() => history.length);
    await page.keyboard.press('Enter');
    await page.waitForURL(url => url.pathname === '/' + locale + '/workroom/plan' && url.search === '');
    expect(new URL(page.url()).search).toBe('');
    expect(await page.evaluate(() => history.length)).toBe(historyBeforeContinue);
    expect(decodeURIComponent(page.url())).not.toMatch(/Tokyo|lantern|005bf5f4/i);
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toMatch(/Tokyo|lantern|005bf5f4/i);
    expect(await page.evaluate(() => (window as any).__readGuestTrips())).toEqual([]);
    expect(state.guideCreateRequests).toEqual([]);

    await expect(page.getByRole('heading', {name: exactText(locale, 'Plan my trip', '規劃我的行程'), exact: true})).toBeVisible();
    await expect(page.getByRole('region', {name: exactText(locale, 'Imported proposal', '已匯入的提案')})).toContainText(proposal.summary);
    await expect(page.getByText(exactText(locale, 'This itinerary is not saved.', '此行程尚未保存。'), {exact: true})).toBeVisible();
    await expect(page.getByLabel(exactText(locale, 'Stop title', '站點名稱'), {exact: true})).toHaveCount(2);
    await expect(page.getByLabel(exactText(locale, 'Stop title', '站點名稱'), {exact: true}).nth(0)).toHaveValue(proposal.stops[0].name);
    await expect(page.getByRole('textbox', {name: exactText(locale, 'Private note', '私人筆記'), exact: true}).nth(0)).toHaveValue(proposal.stops[0].note);
    await expect(page.getByRole('textbox', {name: exactText(locale, 'Private note', '私人筆記'), exact: true}).nth(1)).toHaveValue(proposal.stops[1].note);
    await expect(page.getByLabel(exactText(locale, 'Time zone', '時區'), {exact: true})).toHaveValue('Asia/Tokyo');
    await expect(page.getByRole('link', {name: exactText(locale, 'Unverified assistant reference', '未經核實的助手參考')})).toHaveAttribute('href', proposalSourceUrl);
    await expect(page.getByText(exactText(
      locale,
      'Anyone using this browser can open device drafts. Account import is a separate confirmation.',
      '此瀏覽器的使用者均可開啟裝置草稿。匯入帳戶需要另行確認。',
    ), {exact: true})).toBeVisible();
    const consent = page.getByRole('checkbox', {
      name: exactText(
        locale,
        'I want to save this itinerary and its notes on this device.',
        '我確認將此行程及筆記保存於這部裝置。',
      ),
    });
    const save = page.getByRole('button', {name: exactText(locale, 'Save itinerary on this device', '保存行程至此裝置'), exact: true});
    await expect(consent).not.toBeChecked();
    await expect(save).toBeDisabled();
    await expectNarrowFocus(page, consent);
    await page.keyboard.press('Space');
    await expect(consent).toBeChecked();
    await expect(save).toBeEnabled();
    await expectNarrowFocus(page, save);
    await page.keyboard.press('Enter');

    await expect(page.getByRole('heading', {name: exactText(locale, 'Device-only draft', '只在此裝置的草稿'), exact: true})).toBeVisible();
    await expect(page.getByTestId('guest-save-state')).toContainText(exactText(
      locale,
      'Device draft saved. It is not synced to an account.',
      '裝置草稿已保存，尚未同步至帳戶。',
    ));
    await expect(page.getByText(exactText(
      locale,
      'This trip came from an imported assistant proposal.',
      '此行程來自已匯入的助手提案。',
    ), {exact: true})).toBeVisible();
    await expect(page.getByText(proposal.summary, {exact: true})).toBeVisible();
    await expect(page.getByRole('textbox', {name: exactText(locale, 'Draft private note', '草稿私人筆記'), exact: true}).nth(0)).toHaveValue(proposal.stops[0].note);
    await expect(page.getByRole('textbox', {name: exactText(locale, 'Draft private note', '草稿私人筆記'), exact: true}).nth(1)).toHaveValue(proposal.stops[1].note);
    await expect(page.getByText(exactText(locale, 'Linked Place', '已連結地點') + ': ' + firstPlaceId, {exact: true})).toBeVisible();
    await expect(page.getByText(exactText(locale, 'Linked Place', '已連結地點') + ': ' + secondPlaceId, {exact: true})).toBeVisible();
    expect(state.guideCreateRequests).toEqual([]);
    expect(state.guideWrites).toEqual([]);
    const savedRows = await page.evaluate(async () => (await (window as any).__readGuestTrips()).length);
    expect(savedRows).toBe(1);
    const savedTrip = await page.evaluate(async () => (await (window as any).__readGuestTrips())[0]);
    expect(savedTrip.timezone).toBe('Asia/Tokyo');
    expect(savedTrip.proposal).toEqual({origin: 'assistant-proposal', summary: proposal.summary, city: proposal.city});
    expect(savedTrip.days[0].stops.map((stop: any) => stop.title)).toEqual(proposal.stops.map(stop => stop.name));
    expect(savedTrip.days[0].stops.map((stop: any) => stop.travellerNote)).toEqual(proposal.stops.map(stop => stop.note));
    expect(savedTrip.days[0].stops.map((stop: any) => stop.placeId)).toEqual([firstPlaceId, secondPlaceId]);
    expect(savedTrip.days[0].stops[0].proposalSourceUrl).toBe(proposal.stops[0].sourceUrl);
    expect(savedTrip.guideContext).toEqual({cityId: 'Q1490', destinationId: matchDestinationId});
    expect(await page.evaluate((trip: any) => (window as any).__tripGuideMatchPlaceIds(trip), savedTrip)).toEqual(expectedPlaceIds);
    expect(await page.evaluate(() => ({local: localStorage.length, session: sessionStorage.length}))).toEqual({local: 0, session: 0});
    await expect(page.getByRole('heading', {
      name: exactText(locale, 'Guides for this device trip', '此裝置行程的攻略'), exact: true,
    })).toBeVisible();
    await expect.poll(() => state.matchRequests.length).toBe(1);
    expect(state.matchRequests[0]).toEqual({
      destinationId: matchDestinationId,
      cityId: 'Q1490',
      placeIds: expectedPlaceIds,
    });

    await page.getByRole('link', {name: exactText(locale, 'View saved device trips', '查看已保存的裝置行程'), exact: true}).click();
    await expect(page.getByRole('heading', {name: exactText(locale, 'Saved on this device', '已儲存在此裝置'), exact: true})).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', {name: exactText(locale, 'Saved on this device', '已儲存在此裝置'), exact: true})).toBeVisible();
    await expect(page.getByText(proposal.title, {exact: true})).toHaveCount(0);
    await page.getByRole('button', {name: exactText(locale, 'Show saved trips', '顯示已儲存的行程'), exact: true}).click();
    await expect(page.getByText(proposal.title, {exact: true})).toBeVisible();
    const restoredRecord = await page.evaluate(async () => (await (window as any).__readGuestTrips())[0]);
    expect(restoredRecord).toEqual(savedTrip);
    await page.getByRole('button', {
      name: exactText(locale, 'Continue editing', '繼續編輯') + ' · ' + proposal.title,
      exact: true,
    }).click();
    await expect(page.getByRole('heading', {name: exactText(locale, 'Device-only draft', '只在此裝置的草稿'), exact: true})).toBeVisible();
    await expect(page.getByRole('textbox', {name: exactText(locale, 'Draft private note', '草稿私人筆記'), exact: true}).nth(0)).toHaveValue(proposal.stops[0].note);
    await expect(page.getByRole('textbox', {name: exactText(locale, 'Draft private note', '草稿私人筆記'), exact: true}).nth(1)).toHaveValue(proposal.stops[1].note);
    await expect(page.getByText(exactText(locale, 'Linked Place', '已連結地點') + ': ' + firstPlaceId, {exact: true})).toBeVisible();
    await expect(page.getByText(exactText(locale, 'Linked Place', '已連結地點') + ': ' + secondPlaceId, {exact: true})).toBeVisible();
    await expect(page.getByText(proposal.summary, {exact: true})).toBeVisible();
    await expect(page.getByRole('heading', {name: exactText(locale, 'Guides for this device trip', '此裝置行程的攻略'), exact: true})).toBeVisible();
    await expect.poll(() => state.matchRequests.length).toBe(2);
    expect(state.matchRequests[1]).toEqual({
      destinationId: matchDestinationId,
      cityId: 'Q1490',
      placeIds: expectedPlaceIds,
    });
    await expect(page.getByText(exactText(locale, 'Covers 2 of your 2 saved places', '涵蓋你已儲存的 2 個地點中的 2 個'), {exact: true})).toBeVisible();
    await expect(page.getByRole('link', {
      name: exactText(locale, 'Open matching guide', '開啟相符攻略'),
      exact: true,
    })).toHaveAttribute('href', '/' + locale + '/g/' + matchGuideId);
    await expect(page.getByText(exactText(locale, 'By @exact-guide', '作者 @exact-guide'), {exact: true})).toBeVisible();

    const placeSearch = page.getByLabel(exactText(locale, 'Search a public Place', '搜尋公開地點'), {exact: true});
    const searchPlaces = page.getByRole('button', {name: exactText(locale, 'Search Places', '搜尋地點'), exact: true});
    await placeSearch.nth(0).fill('Meiji');
    await searchPlaces.nth(0).click();
    const replacementCandidate = page.getByTestId('saved-place-candidate-' + thirdPlaceId);
    await expect(replacementCandidate).toContainText(placesFor(locale)[2].title);
    await replacementCandidate.click();
    await expect.poll(() => state.matchRequests.at(-1)?.placeIds).toEqual([thirdPlaceId, secondPlaceId].sort());
    await page.getByRole('button', {name: exactText(locale, 'Save device draft', '保存裝置草稿'), exact: true}).click();
    await expect(page.getByRole('button', {
      name: exactText(locale, 'Continue editing', '繼續編輯') + ' · ' + proposal.title,
      exact: true,
    })).toBeVisible();
    const replacedTrip = await page.evaluate(async () => (await (window as any).__readGuestTrips())[0]);
    expect(replacedTrip.id).toBe(savedTrip.id);
    expect(replacedTrip.days[0].stops[0].placeId).toBe(thirdPlaceId);
    expect(replacedTrip.days[0].stops[1].placeId).toBe(secondPlaceId);
    expect(replacedTrip.guideContext).toEqual(savedTrip.guideContext);

    await page.getByRole('button', {
      name: exactText(locale, 'Continue editing', '繼續編輯') + ' · ' + proposal.title,
      exact: true,
    }).click();
    await expect(page.getByRole('heading', {
      name: exactText(locale, 'Guides for this device trip', '此裝置行程的攻略'), exact: true,
    })).toBeVisible();
    await expect.poll(() => state.matchRequests.at(-1)?.placeIds).toEqual([thirdPlaceId, secondPlaceId].sort());
    const removePlaces = page.getByRole('button', {name: exactText(locale, 'Remove Place', '移除地點'), exact: true});
    await expect(removePlaces).toHaveCount(2);
    await removePlaces.nth(1).click();
    await expect.poll(() => state.matchRequests.at(-1)?.placeIds).toEqual([thirdPlaceId]);
    await expect(page.getByText(exactText(locale, 'Covers your saved place', '涵蓋你已儲存的地點'), {exact: true})).toBeVisible();
    const beforeRemovalSave = await page.evaluate(async () => (await (window as any).__readGuestTrips())[0]);
    expect(beforeRemovalSave.days[0].stops[1].placeId).toBe(secondPlaceId);
    await page.getByRole('button', {name: exactText(locale, 'Save device draft', '保存裝置草稿'), exact: true}).click();
    await expect(page.getByRole('button', {
      name: exactText(locale, 'Continue editing', '繼續編輯') + ' · ' + proposal.title,
      exact: true,
    })).toBeVisible();
    const afterRemoval = await page.evaluate(async () => (await (window as any).__readGuestTrips())[0]);
    expect(Object.hasOwn(afterRemoval.days[0].stops[1], 'placeId')).toBe(false);
    expect(afterRemoval.days[0].stops[0].placeId).toBe(thirdPlaceId);
    expect(afterRemoval.guideContext).toEqual(savedTrip.guideContext);

    await page.getByRole('button', {
      name: exactText(locale, 'Continue editing', '繼續編輯') + ' · ' + proposal.title,
      exact: true,
    }).click();
    await expect(page.getByRole('heading', {
      name: exactText(locale, 'Guides for this device trip', '此裝置行程的攻略'), exact: true,
    })).toBeVisible();
    await page.getByRole('button', {name: exactText(locale, 'Remove Place', '移除地點'), exact: true}).click();
    await expect(page.getByRole('heading', {
      name: exactText(locale, 'Guides for this device trip', '此裝置行程的攻略'), exact: true,
    })).toHaveCount(0);
    const matchesAfterLastRemoval = state.matchRequests.length;
    await page.waitForTimeout(50);
    expect(state.matchRequests.length).toBe(matchesAfterLastRemoval);
    await page.getByRole('button', {name: exactText(locale, 'Save device draft', '保存裝置草稿'), exact: true}).click();
    await expect(page.getByRole('button', {
      name: exactText(locale, 'Continue editing', '繼續編輯') + ' · ' + proposal.title,
      exact: true,
    })).toBeVisible();
    const clearedTrip = await page.evaluate(async () => (await (window as any).__readGuestTrips())[0]);
    expect(Object.hasOwn(clearedTrip.days[0].stops[0], 'placeId')).toBe(false);
    expect(Object.hasOwn(clearedTrip, 'guideContext')).toBe(false);
    expect(state.unexpected).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test(`guide proposal requires a live creator, creates one private draft and reads back owner-only references (${locale})`, async ({page}) => {
    const {state, pageErrors} = await installFixture(page, {locale, owner: null});
    const proposal = guideProposal();
    const [firstPlace] = placesFor(locale);
    const activeCreator: Owner = {id: creatorId, name: 'Mina', creator: true};
    await page.setViewportSize({width: 375, height: 812});
    await page.goto('/' + locale + '/connect-ai');
    await page.getByTestId('agent-json').fill(JSON.stringify(proposal));
    await page.getByTestId('agent-import').click();
    await expect(page.getByRole('alert').filter({hasText: exactText(
      locale,
      'Guide drafts require an active creator account.',
      '只有有效的創作者帳戶才可匯入攻略草稿。',
    )})).toBeVisible();
    await expect(page.getByTestId('agent-preview')).toHaveCount(0);

    await page.evaluate(owner => (window as any).__setHarnessOwner(owner), activeCreator);
    state.creatorActive = false;
    await page.getByTestId('agent-json').fill(JSON.stringify(proposal));
    await page.getByTestId('agent-import').click();
    await expect(page.getByRole('alert').filter({hasText: exactText(
      locale,
      'Guide drafts require an active creator account.',
      '只有有效的創作者帳戶才可匯入攻略草稿。',
    )})).toBeVisible();
    await expect(page.getByTestId('agent-preview')).toHaveCount(0);

    state.creatorActive = true;
    await page.getByTestId('agent-json').fill(JSON.stringify(proposal));
    await page.getByTestId('agent-import').click();
    const preview = page.getByTestId('agent-preview');
    await expect(preview).toBeVisible();
    expect(state.placesRequests).toEqual([]);
    await expect(preview.locator('pre')).toHaveCount(0);
    await expect(preview.getByText(proposal.summary, {exact: true})).toBeVisible();
    await expect(preview.getByTestId('proposal-stop')).toHaveCount(2);
    await expect(preview.locator('img')).toHaveCount(0);
    await expect(preview.locator('script')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__guideXss)).toBeUndefined();
    await expect(preview.getByRole('link', {name: exactText(locale, 'Unverified assistant reference', '未經核實的助手參考')}))
      .toHaveAttribute('href', proposalSourceUrl);

    await expect(page.getByRole('button', {name: exactText(locale, 'Create private guide draft', '建立私人攻略草稿'), exact: true})).toBeDisabled();
    const useStopName = page.getByTestId('place-use-stop-0');
    await expectNarrowFocus(page, useStopName);
    await page.keyboard.press('Enter');
    const candidate = page.getByTestId('place-candidate-' + firstPlaceId);
    await expect(candidate).toBeVisible();
    await expectNarrowFocus(page, candidate);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('place-linked-0')).toContainText(firstPlace.title);

    const confirmation = page.getByTestId('agent-confirm');
    await expectNarrowFocus(page, confirmation);
    await page.keyboard.press('Space');
    await expect(confirmation).toBeChecked();
    const create = page.getByRole('button', {name: exactText(locale, 'Create private guide draft', '建立私人攻略草稿'), exact: true});
    await expect(create).toBeEnabled();
    await expectNarrowFocus(page, create);
    await page.keyboard.press('Enter');
    await expect.poll(() => state.guideCreateRequests.length).toBe(1);
    await page.waitForURL(new RegExp('/' + locale + '/studio/guides/[0-9a-f-]+/edit$'));
    const created = state.guideCreateRequests[0];
    expect(created.headers['x-kinnso-intent-actor']).toBe(activeCreator.id);
    expect(created.headers['accept-language']).toBe(locale);
    expect(Object.keys(created.body).sort()).toEqual(['associations', 'draft', 'guideId', 'requestId']);
    expect(created.body.draft).toEqual(proposal);
    expect(created.body.associations).toEqual([{stopIndex: 0, placeId: firstPlaceId}]);
    expect(state.guideOwnerId).toBe(activeCreator.id);
    expect(state.guideCreateRequests).toHaveLength(1);

    await expect(page.getByTestId('creator-editor')).toBeVisible();
    await expect(page.getByTestId('editor-stop')).toHaveCount(2);
    const stopTitles = page.getByLabel(exactText(locale, 'Stop title', '站點名稱'), {exact: true});
    const descriptions = page.getByRole('textbox', {name: exactText(locale, 'Public description', '公開描述'), exact: true});
    await expect(stopTitles.nth(0)).toHaveValue(proposal.stops[0].name);
    await expect(stopTitles.nth(1)).toHaveValue(proposal.stops[1].name);
    await expect(descriptions.nth(0)).toHaveValue(proposal.stops[0].note);
    await expect(descriptions.nth(1)).toHaveValue(proposal.stops[1].note);
    await expect(page.getByLabel(exactText(locale, 'Start time (HH:mm, optional)', '開始時間（HH:mm，可選）'), {exact: true}).nth(0)).toHaveValue('');
    await expect(page.getByLabel(exactText(locale, 'Duration in minutes (optional)', '停留分鐘（可選）'), {exact: true}).nth(0)).toHaveValue('');
    await expect(page.getByTestId('editor-stop').nth(0).getByTestId('world-stop-linked')).toContainText(firstPlace.title);
    await expect(page.getByTestId('editor-stop').nth(1)).toContainText(exactText(locale, 'Add from Places', '從地點庫加入'));
    expect(state.guideReadRequests[0]).toEqual({actor: activeCreator.id, path: '/api/creator/guides/' + created.body.guideId});
    expect(state.proposalImportRequests).toEqual([activeCreator.id]);
    expect(state.guideWrites).toEqual([]);

    const disclosure = page.getByTestId('guide-proposal-import');
    await expect(disclosure).toBeVisible();
    await disclosure.locator('summary').click();
    await expect(disclosure).toContainText(exactText(locale, 'Imported proposal references', '匯入提案的參考資料'));
    await expect(disclosure).toContainText(proposal.summary);
    await expect(disclosure.locator('li').nth(0)).toContainText(proposal.stops[0].name);
    await expect(disclosure.locator('li').nth(0)).toContainText(firstPlace.title);
    await expect(disclosure.locator('li').nth(1)).toContainText(proposal.stops[1].name);
    await expect(disclosure.locator('li').nth(1)).toContainText(exactText(locale, 'Not linked', '未連結'));
    const privateReference = disclosure.getByRole('link', {name: exactText(locale, 'Unverified assistant reference', '未經核實的助手參考')});
    await expect(privateReference).toHaveAttribute('href', proposalSourceUrl);
    await expect(privateReference).toHaveAttribute('rel', 'noopener noreferrer');

    await expect(page.getByRole('button', {name: exactText(locale, 'Save draft', '保存草稿'), exact: true})).toBeVisible();
    const publish = page.getByRole('button', {name: exactText(locale, 'Publish structured version', '發布結構化版本'), exact: true});
    await expect(publish).toBeEnabled();
    await expect(page.getByRole('button', {name: exactText(locale, 'Discard draft', '刪除草稿'), exact: true})).toBeVisible();
    await expectNarrowFocus(page, publish);
    await page.keyboard.press('Enter');
    const publicationConfirmation = page.getByRole('region', {
      name: exactText(locale, 'Confirm complete content', '確認完整內容'),
      exact: true,
    });
    await expect(publicationConfirmation).toBeVisible();
    await expect(publicationConfirmation.getByRole('heading', {
      name: exactText(locale, 'Confirm public publication', '確認公開發布'),
      exact: true,
    })).toBeVisible();
    const confirmPublication = publicationConfirmation.getByRole('button', {
      name: exactText(locale, 'Confirm publication now', '確認現在發布'),
      exact: true,
    });
    await expect(confirmPublication).toBeDisabled();
    await expect(state.guidePublishRequests).toEqual([]);
    await expect(state.guideWrites).toEqual([]);
    await publicationConfirmation.getByRole('button', {name: exactText(locale, 'Cancel', '取消'), exact: true}).click();
    await expect(publicationConfirmation).toHaveCount(0);

    const otherCreator: Owner = {id: otherCreatorId, name: 'Other creator', creator: true};
    await page.evaluate(owner => (window as any).__setHarnessOwner(owner), otherCreator);
    await expect.poll(() => state.guideReadRequests.some(request => request.actor === otherCreatorId)).toBe(true);
    await expect(page.getByTestId('guide-proposal-import')).toHaveCount(0);
    await expect(page.getByText(proposal.summary, {exact: true})).toHaveCount(0);
    expect(state.unexpected).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
}

test('proposal continuation replaces history without URL state and refresh opens usable Studio with a reopen hint', async ({page}) => {
  const {state, pageErrors} = await installFixture(page, {locale: 'en', owner: null});
  const proposal = tripProposal();
  await openReview(page, 'en', proposal);
  await page.getByTestId('agent-confirm').check();
  const historyBeforeContinue = await page.evaluate(() => history.length);
  await page.getByTestId('agent-handoff').click();
  await page.waitForURL(url => url.pathname === '/en/workroom/plan' && url.search === '');
  expect(new URL(page.url()).search).toBe('');
  expect(await page.evaluate(() => history.length)).toBe(historyBeforeContinue);
  expect(decodeURIComponent(page.url())).not.toMatch(/Tokyo|lantern|005bf5f4/i);
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toMatch(/Tokyo|lantern|005bf5f4/i);
  await expect(page.getByRole('region', {name: 'Imported proposal', exact: true})).toBeVisible();

  await page.reload();
  await expect(page.getByText('Reopen the proposal from Connect your AI or the private inbox.', {exact: true})).toBeVisible();
  await expect(page.getByTestId('studio-fallback')).toBeVisible();
  await expect(page.getByText(proposal.title, {exact: true})).toHaveCount(0);
  expect(await page.evaluate(() => ({local: localStorage.length, session: sessionStorage.length}))).toEqual({local: 0, session: 0});
  expect(await page.evaluate(async () => (await (window as any).__readGuestTrips()).length)).toBe(0);
  expect(state.unexpected).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('tab revalidation preserves an inbox guide review and retry identity after a lost response', async ({page}) => {
  const activeCreator: Owner = {id: creatorId, name: 'Mina', creator: true};
  const {state, pageErrors} = await installFixture(page, {locale: 'en', owner: activeCreator});
  const proposal = guideProposal();
  state.inboxConnections = [{
    id: 'inbox-connection', kind: 'guide', label: 'Planner', createdAt: '2026-12-20T00:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z', lastUsedAt: null, revokedAt: null,
  }];
  state.inboxDrafts = [{
    id: 'receipt-guide', connectionId: 'inbox-connection', createdAt: '2026-12-20T00:00:00Z', draft: proposal,
  }];
  await page.setViewportSize({width: 375, height: 812});
  await page.goto('/en/connect-ai');
  const receipt = page.getByTestId('agent-receipt');
  await expect(receipt).toBeVisible();
  await page.getByTestId('agent-review').click();
  const preview = page.getByTestId('agent-preview');
  await expect(preview).toBeVisible();
  await expect(preview.getByText(proposal.summary, {exact: true})).toBeVisible();

  await page.getByTestId('place-use-stop-0').click();
  await page.getByTestId('place-candidate-' + firstPlaceId).click();
  await expect(page.getByTestId('place-linked-0')).toContainText(placesFor('en')[0].title);
  await page.getByTestId('agent-confirm').check();
  state.loseNextGuideCreateResponse = true;
  await page.getByTestId('agent-create-guide').click();
  await expect(receipt.getByRole('alert')).toContainText('Could not confirm the save. Retry here to check the same draft.');
  await expect.poll(() => state.guideCreateRequests.length).toBe(1);

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {configurable: true, value: true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByText('Checking your account…', {exact: true})).toBeVisible();
  await expect(preview).toBeHidden();
  await expect(receipt).toBeHidden();

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {configurable: true, value: false});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(preview).toBeVisible();
  await expect(page.getByTestId('place-linked-0')).toContainText(placesFor('en')[0].title);
  await expect(page.getByTestId('agent-confirm')).toBeChecked();
  await expect(receipt.getByRole('alert')).toContainText('Could not confirm the save. Retry here to check the same draft.');
  await page.getByTestId('agent-create-guide').click();
  await page.waitForURL(/\/en\/studio\/guides\/[0-9a-f-]+\/edit$/);
  await expect(page.getByTestId('creator-editor')).toBeVisible();
  expect(state.guideCreateRequests).toHaveLength(2);
  const [firstAttempt, retry] = state.guideCreateRequests;
  expect(retry.body.guideId).toBe(firstAttempt.body.guideId);
  expect(retry.body.requestId).toBe(firstAttempt.body.requestId);
  expect(state.createdGuideIds).toEqual([firstAttempt.body.guideId]);
  expect(state.unexpected).toEqual([]);
  expect(pageErrors).toEqual([]);
});
