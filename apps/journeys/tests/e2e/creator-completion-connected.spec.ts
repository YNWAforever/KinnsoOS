import {
  expect, test as base, type APIRequestContext, type Browser, type Locator, type Page, type Route,
} from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { AgentDraft } from '../../lib/agent-connect/draft';
import { proposalStopIds } from '../../lib/agent-connect/proposal-review';
import type { DraftPayload, GuideDraft } from '../../lib/creators/contracts';
import {
  completionUi, copyText, createCreatorHarness, creatorJourneyOrigin, editorUi, enterControl,
  expectNoOverflow, guardLocalContext, journeyOrigins, localeText, newLocalPage, signIn,
  waitForClientReady, type Account, type CreatorAccount, type CreatorHarness, type Locale,
  type ViewportSpec,
} from './helpers/connected-creator';

type Fixtures = { harness: CreatorHarness };
type ScenarioCity = CreatorHarness['journey']['nara'] | CreatorHarness['journey']['westKowloon'];

const test = base.extend<Fixtures>({
  harness: async ({}, provide) => {
    const harness = await createCreatorHarness();
    await provide(harness);
    await harness.cleanup();
  },
});

test.beforeEach(async ({ context }) => {
  await guardLocalContext(context);
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: creatorJourneyOrigin});
  } catch { /* Clipboard evidence degrades to selection checks on unsupported hosts. */ }
});

const locales: readonly Locale[] = ['en', 'zh-HK'];
const viewports: readonly ViewportSpec[] = [
  {name: 'desktop', width: 1280, height: 900},
  {name: 'mobile', width: 375, height: 812},
];

function suffix() {
  return randomUUID().replaceAll('-', '').slice(0, 10);
}

function assertUuid(value: unknown) {
  expect(typeof value).toBe('string');
  expect(value).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
  return value as string;
}

function placeReference(place: {qid: string}) {
  return `https://www.kinnso.ai/en/places/${place.qid.toLowerCase()}`;
}

function proposalFor(city: ScenarioCity, marker: string): AgentDraft {
  return {
    version: 1,
    kind: 'guide',
    title: `Structured walk ${suffix()}`,
    city: city.destinationName,
    summary: `${marker} assistant summary`,
    stops: [
      {name: 'Museum gate', note: `${marker} first reference`, sourceUrl: placeReference(city.places[0])},
      {name: 'Museum gate', note: `${marker} second reference`, sourceUrl: placeReference(city.places[1])},
    ],
  };
}

async function guideCount(harness: CreatorHarness, creatorId: string) {
  const result = await harness.admin.from('guides').select('id', {count: 'exact', head: true})
    .eq('creator_id', creatorId);
  expect(result.error).toBeNull();
  return result.count ?? 0;
}

async function placeInfo(page: Page, locale: Locale, placeId: string) {
  const response = await page.request.get(creatorJourneyOrigin + '/api/places?' +
    new URLSearchParams({locale, id: placeId.toLowerCase()}), {headers: {Origin: creatorJourneyOrigin}});
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.status).toBe('ready');
  const item = body.items.find((entry: {id?: string}) => entry.id?.toLowerCase() === placeId.toLowerCase());
  expect(item).toBeTruthy();
  return item as {
    id: string; title: string; city: string; country: string; cityId: string;
    timezone?: string; destinationId?: string;
  };
}

async function openEditor(page: Page, locale: Locale, guideId: string) {
  await page.goto(creatorJourneyOrigin + `/${locale}/studio/guides/${guideId}/edit`);
  await waitForClientReady(page);
  await expect(page.getByTestId('creator-editor')).toBeVisible({timeout: 30_000});
}

async function openDetails(details: Locator) {
  await details.evaluate(element => {
    if (element instanceof HTMLDetailsElement) element.open = true;
  });
  await expect(details).toHaveAttribute('open', '');
}

async function createManualGuide(
  page: Page, harness: CreatorHarness, owner: CreatorAccount,
  input: {
    title: string; city: string; summary: string;
    stops: Array<{
      title: string; description: string; placeId: string | null;
      startMinuteOfDay?: number | null; durationMinutes?: number | null;
    }>;
  },
) {
  const guideId = randomUUID();
  harness.registerGuide(guideId);
  const stopIds = input.stops.map(() => randomUUID());
  const payload: DraftPayload = {
    title: input.title,
    city: input.city,
    summary: input.summary,
    content: {
      days: [{
        offset: 0,
        title: 'Day one',
        stops: input.stops.map((stop, index) => ({
          walkStopId: stopIds[index],
          title: stop.title,
          description: stop.description,
          placeId: stop.placeId,
          startMinuteOfDay: stop.startMinuteOfDay ?? null,
          durationMinutes: stop.durationMinutes ?? null,
        })),
      }],
    },
  };
  const created = await harness.api(page, owner, 'PUT', `/api/creator/guides/${guideId}`, {
    expectedRevision: 0,
    requestId: randomUUID(),
    payload,
  });
  expect(created.status).toBe(200);
  expect(created.body?.ok).toBe(true);
  expect(created.body?.data?.id).toBe(guideId);
  expect(created.body?.data?.revision).toBe(1);
  return {guideId, stopIds, payload};
}

async function createImportedGuide(
  page: Page, harness: CreatorHarness, owner: CreatorAccount, locale: Locale,
  city: ScenarioCity, proposal: AgentDraft,
) {
  const guideId = randomUUID();
  const requestId = randomUUID();
  const associations = city.places.map((place, stopIndex) => ({stopIndex, placeId: place.id.toLowerCase()}));
  const response = await page.request.post(creatorJourneyOrigin + '/api/creator/guide-proposals', {
    headers: {
      Origin: creatorJourneyOrigin,
      'X-Kinnso-Intent-Actor': owner.id,
      'Accept-Language': locale,
    },
    data: {guideId, requestId, draft: proposal, associations},
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ok: true, data: {id: guideId}});
  harness.registerGuide(guideId);
  return {guideId, requestId, associations, stopIds: proposalStopIds(guideId, proposal.stops.length)};
}

async function confirmProposalPlace(
  page: Page, locale: Locale, index: number,
  place: {id: string; title: string},
) {
  const t = localeText(locale);
  const stop = page.locator(`[data-testid="proposal-stop"][data-stop-index="${index}"]`);
  await stop.getByTestId(`place-search-${index}`).fill(place.title);
  await enterControl(page, stop.getByTestId(`place-submit-${index}`));
  const candidate = stop.getByTestId(`place-candidate-${place.id.toLowerCase()}`);
  await expect(candidate).toBeVisible({timeout: 30_000});
  await enterControl(page, candidate);
  await expect(stop.getByTestId(`place-linked-${index}`)).toContainText(place.title);
  await expect(stop.getByTestId(`place-choice-${index}`).getByText(t('Linked', '已連結'), {exact: true}))
    .toBeVisible();
}

async function waitForConnectAiSession(page: Page, t: ReturnType<typeof localeText>) {
  await expect(page.locator('#connections')).toBeVisible({timeout: 30_000});
  await expect(page.getByTestId('agent-refresh')).toBeEnabled({timeout: 30_000});
  await expect(page.getByText(t('Checking your account…', '正在核對帳戶…'), {exact: true})).toHaveCount(0);
  await expect(page.getByTestId('agent-retry-session')).toHaveCount(0);
}

async function runStarterAndProposalScenario({
  page, request, browser, harness, locale, viewport,
}: {
  page: Page; request: APIRequestContext; browser: Browser; harness: CreatorHarness;
  locale: Locale; viewport: ViewportSpec;
}) {
  const t = localeText(locale);
  const run = suffix();
  const owner = await harness.createReadyCreator('starter');
  const bystander = await harness.createReadyCreator('bystander');
  await signIn(page, creatorJourneyOrigin, `/${locale}/studio`, owner);

  const city = locale === 'en' ? harness.journey.nara : harness.journey.westKowloon;
  const starter = locale === 'en' ? {
    key: 'nara-kofukuji-yakushiji-rail', lang: 'ja', languageLabel: '日本語',
    route: '興福寺 → 近鉄奈良駅 → 大和西大寺駅 → 西ノ京駅 → 薬師寺',
    articleTitle: '興福寺と薬師寺をめぐる奈良の寺院散策',
    articleUrl: 'https://www.kinnso.ai/ja/articles/destinations/nara-things-to-do',
    supplyTitle: 'Nara temple walk',
  } : {
    key: 'west-kowloon-two-museums', lang: 'zh-HK', languageLabel: '繁體中文（香港）',
    route: '西九文化區：M+ → 香港故宮文化博物館',
    articleTitle: '西九兩館散步：M+ 與香港故宮文化博物館',
    articleUrl: 'https://www.kinnso.ai/zh-hk/articles/destinations/hong-kong-travel-guide',
    supplyTitle: 'West Kowloon museum walk',
  };

  const shelf = page.getByRole('region', {
    name: t('Reviewed starter routes', '已核對的起步路線'), exact: true,
  });
  await expect(shelf).toBeVisible({timeout: 30_000});
  const starterCard = shelf.getByRole('article').filter({
    has: page.getByRole('heading', {name: starter.route, exact: true}),
  });
  await expect(starterCard).toHaveCount(1);
  await expect(starterCard).toContainText(starter.supplyTitle);
  await expect(starterCard).toContainText(
    t('Eligible published guide covers all 2 reviewed stops', '已發布攻略涵蓋全部 2 個已核對站點'),
  );
  await expect(starterCard.getByRole('link', {
    name: t(`View published guide: ${starter.supplyTitle}`, `查看已發布攻略：${starter.supplyTitle}`),
    exact: true,
  })).toHaveAttribute('href', `/${locale}/g/${city.guide.id}`);
  await expect(starterCard.getByRole('link', {name: starter.articleTitle, exact: true}))
    .toHaveAttribute('href', starter.articleUrl);
  await expect(starterCard.locator('ol').getByRole('listitem'))
    .toHaveText(city.places.map(place => place.title));

  const starterAction = starterCard.getByRole('link', {
    name: `${t('Use this route', '使用這條路線')} ${starter.route} ${starter.languageLabel}`,
    exact: true,
  });
  const starterHref = new URL(await starterAction.getAttribute('href') ?? '', creatorJourneyOrigin);
  expect(starterHref.pathname).toBe(`/${locale}/studio/guides/new`);
  expect(starterHref.searchParams.get('starter')).toBe(starter.key);
  expect(starterHref.searchParams.get('lang')).toBe(starter.lang);
  await starterCard.getByRole('link', {
    name: t(`View published guide: ${starter.supplyTitle}`, `查看已發布攻略：${starter.supplyTitle}`),
    exact: true,
  }).focus();
  await page.keyboard.press('Tab');
  await expect(starterAction).toBeFocused();
  expect(await starterAction.evaluate(element => element.matches(':focus-visible'))).toBe(true);
  await page.keyboard.press('Enter');
  await page.waitForURL(url => url.origin === creatorJourneyOrigin &&
    url.pathname === `/${locale}/studio/guides/new` &&
    url.searchParams.get('starter') === starter.key && url.searchParams.get('lang') === starter.lang);
  await waitForClientReady(page);

  const starterApi = await harness.apiData(page, owner, 'GET', '/api/creator/guide-starter?' +
    new URLSearchParams({starter: starter.key, lang: starter.lang}));
  expect(starterApi.route).toBe(starter.route);
  expect(starterApi.article).toEqual({title: starter.articleTitle, url: starter.articleUrl});
  expect(starterApi.stops.map((stop: {placeId: string}) => stop.placeId))
    .toEqual(city.places.map(place => place.id));
  const editor = editorUi(page, locale);
  await expect(page.getByRole('heading', {name: starter.route, exact: true})).toBeVisible();
  const starterPreview = page.locator('section.k-card').filter({
    has: page.getByRole('heading', {name: starter.route, exact: true}),
  });
  await expect(starterPreview.getByRole('link', {name: starter.articleTitle, exact: true}))
    .toHaveAttribute('href', starter.articleUrl);
  await expect(starterPreview.getByRole('listitem'))
    .toHaveText(starterApi.stops.map((stop: {title: string; city: string}) => `${stop.title} · ${stop.city}`));
  const startAction = page.getByRole('button', {name: t('Start private draft', '建立私人草稿'), exact: true});
  await expect(startAction).toBeVisible();
  await expect(editor.guideTitle).toHaveValue('');
  expect(await guideCount(harness, owner.id)).toBe(0);
  if (viewport.name === 'mobile') await expectNoOverflow(page, 'starter preview');

  const createResponse = page.waitForResponse(response => response.request().method() === 'PUT' &&
    response.url().startsWith(creatorJourneyOrigin + '/api/creator/guides/') && response.status() === 200);
  await startAction.focus();
  await enterControl(page, startAction);
  const saved = await createResponse;
  const guideId = assertUuid(new URL(saved.url()).pathname.split('/').at(-1));
  harness.registerGuide(guideId);
  await page.waitForURL(url => url.origin === creatorJourneyOrigin &&
    url.pathname === `/${locale}/studio/guides/${guideId}/edit`);
  await waitForClientReady(page);
  const completion = completionUi(page, locale);
  await expect(completion.panel).toBeVisible({timeout: 30_000});
  await completion.revision(0);
  expect(await guideCount(harness, owner.id)).toBe(1);

  const created = harness.inspectGuide(guideId);
  expect(created.guide?.status).toBe('draft');
  expect(created.guide?.publishedVersion).toBe(0);
  expect(created.versions).toEqual([]);
  expect(created.draft?.revision).toBe(1);
  const createdPayload = created.draft!.payload as DraftPayload;
  expect(createdPayload.title).toBe(starterApi.route);
  const expectedCity = [...new Set(starterApi.stops.map((stop: {city: string}) => stop.city))].join(', ');
  expect(createdPayload.city).toBe(Array.from(expectedCity).length <= 120 ? expectedCity : '');
  expect(createdPayload.content.days[0].stops.map(stop => ({
    title: stop.title, placeId: stop.placeId,
  }))).toEqual(starterApi.stops.map((stop: {title: string; placeId: string}) => ({
    title: stop.title, placeId: stop.placeId,
  })));
  const initialStopIds = createdPayload.content.days[0].stops.map(stop => assertUuid(stop.walkStopId));
  expect(new Set(initialStopIds).size).toBe(2);

  const publicDraft = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}`);
  expect(publicDraft.status()).toBe(404);
  const publicDraftHonesty = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}/honesty`);
  expect(publicDraftHonesty.status()).toBe(404);
  const publicMatch = await request.post(journeyOrigins.matching + '/api/public-guides/matched', {
    data: {cityId: city.cityId, destinationId: city.destinationId, placeIds: city.places.map(place => place.id)},
  });
  expect(publicMatch.status()).toBe(200);
  expect(JSON.stringify(await publicMatch.json())).not.toContain(guideId);

  const bystanderSession = await newLocalPage(browser, viewport);
  try {
    await signIn(bystanderSession.page, creatorJourneyOrigin, `/${locale}/studio`, bystander);
    const list = await harness.api(bystanderSession.page, bystander, 'GET', '/api/creator/guides');
    expect(list.status).toBe(200);
    expect(list.body?.data?.items?.map((item: {id: string}) => item.id)).not.toContain(guideId);
    const foreign = await harness.api(bystanderSession.page, bystander, 'GET',
      `/api/creator/guides/${guideId}`);
    expect(foreign.status).toBe(404);
  } finally {
    await bystanderSession.context.close();
  }

  const guidePut = (response: {request(): {method(): string}; url(): string; status(): number}) =>
    response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/creator/guides/${guideId}` &&
      response.status() === 200;
  let reordered = page.waitForResponse(guidePut);
  await editor.moveStopDown(0).click();
  await reordered;
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  let current = await harness.apiData(page, owner, 'GET', `/api/creator/guides/${guideId}`) as GuideDraft;
  expect(current.payload.content.days[0].stops.map(stop => stop.walkStopId))
    .toEqual([initialStopIds[1], initialStopIds[0]]);

  const renamedStop = `${city.places[0].title} visit ${run}`;
  reordered = page.waitForResponse(guidePut);
  await editor.guideTitle.fill(`Starter route ${run}`);
  await editor.stopTitle(1).fill(renamedStop);
  await editor.saveDraft.click();
  await reordered;
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  current = await harness.apiData(page, owner, 'GET', `/api/creator/guides/${guideId}`) as GuideDraft;
  expect(current.payload.title).toBe(`Starter route ${run}`);
  expect(current.payload.content.days[0].stops.map(stop => ({
    walkStopId: stop.walkStopId, title: stop.title,
  }))).toEqual([
    {walkStopId: initialStopIds[1], title: city.places[1].title},
    {walkStopId: initialStopIds[0], title: renamedStop},
  ]);
  const storedAfterEdit = harness.inspectGuide(guideId);
  expect(storedAfterEdit.draft?.revision).toBeGreaterThan(1);
  expect(storedAfterEdit.guide?.status).toBe('draft');
  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await completion.revision(0);
  await expect(editor.guideTitle).toHaveValue(`Starter route ${run}`);
  await expect(editor.stopTitle(1)).toHaveValue(renamedStop);
  await expect(completion.stop(1, 2).locator('summary')).toContainText(renamedStop);
  if (viewport.name === 'mobile') await expectNoOverflow(page, 'saved starter editor');

  await page.goto(creatorJourneyOrigin + `/${locale}/connect-ai`);
  await waitForClientReady(page);
  await expect(page.getByRole('heading', {
    name: t('Connect your AI', '連接你的 AI 助手'), exact: true,
  })).toBeVisible();
  await waitForConnectAiSession(page, t);
  const proposalMarker = `proposal-${run}`;
  const proposal = proposalFor(city, proposalMarker);
  const place0 = await placeInfo(page, locale, city.places[0].id);
  const place1 = await placeInfo(page, locale, city.places[1].id);
  await page.getByTestId('agent-json').fill(JSON.stringify(proposal));
  await enterControl(page, page.getByTestId('agent-import'));
  const preview = page.getByTestId('agent-preview');
  await expect(preview).toBeVisible({timeout: 30_000});
  const proposalStops = page.getByTestId('proposal-stop');
  await expect(proposalStops).toHaveCount(2);
  for (let index = 0; index < 2; index++) {
    const stop = proposalStops.nth(index);
    await expect(stop.getByRole('heading', {level: 5})).toHaveText('Museum gate');
    await expect(stop).toContainText(proposal.stops[index].note);
    const reference = stop.getByRole('link', {
      name: t('Unverified assistant reference', '未經核實的助手參考'), exact: true,
    });
    await expect(reference).toHaveAttribute('href', proposal.stops[index].sourceUrl!);
    await expect(reference).toHaveAttribute('rel', 'noopener noreferrer');
  }
  await confirmProposalPlace(page, locale, 0, place0);
  await confirmProposalPlace(page, locale, 1, place1);
  const createGuide = page.getByTestId('agent-create-guide');
  await expect(createGuide).toBeDisabled();
  const confirm = page.getByTestId('agent-confirm');
  await confirm.focus();
  await page.keyboard.press('Space');
  await expect(confirm).toBeChecked();
  await expect(createGuide).toBeEnabled();
  if (viewport.name === 'mobile') await expectNoOverflow(page, 'proposal review');

  const posted: Array<Record<string, any>> = [];
  let createdProposalId = '';
  let intercepted = false;
  const proposalRoute = async (route: Route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const postedBody = route.request().postDataJSON();
    posted.push(postedBody);
    if (!intercepted) {
      intercepted = true;
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      const body = await response.json();
      expect(body.ok).toBe(true);
      createdProposalId = assertUuid(body.data.id);
      harness.registerGuide(createdProposalId);
      return route.abort('failed');
    }
    return route.continue();
  };
  await page.route('**/api/creator/guide-proposals', proposalRoute);
  await createGuide.focus();
  await enterControl(page, createGuide);
  await expect(preview.getByRole('alert')).toContainText(
    t('Could not confirm the save. Retry here to check the same draft.',
      '未能確認儲存結果。請在此重試，核對同一份草稿。'));
  expect(posted).toHaveLength(1);
  expect(createdProposalId).not.toBe('');
  expect(await guideCount(harness, owner.id)).toBe(2);
  const committedOnce = harness.inspectGuide(createdProposalId);
  expect(committedOnce.draft?.revision).toBe(1);
  expect(committedOnce.import?.requestId).toBe(posted[0].requestId);
  await expect(createGuide).toBeEnabled();

  const retryResponse = page.waitForResponse(response => response.request().method() === 'POST' &&
    new URL(response.url()).pathname === '/api/creator/guide-proposals' && response.status() === 200);
  await enterControl(page, createGuide);
  await retryResponse;
  await page.waitForURL(url => url.origin === creatorJourneyOrigin &&
    url.pathname === `/${locale}/studio/guides/${createdProposalId}/edit`);
  await page.unroute('**/api/creator/guide-proposals', proposalRoute);
  await waitForClientReady(page);
  expect(posted).toHaveLength(2);
  expect(posted[1]).toEqual(posted[0]);
  expect(posted[0]).toMatchObject({
    guideId: createdProposalId,
    draft: proposal,
    associations: [
      {stopIndex: 0, placeId: city.places[0].id.toLowerCase()},
      {stopIndex: 1, placeId: city.places[1].id.toLowerCase()},
    ],
  });
  expect(await guideCount(harness, owner.id)).toBe(2);
  expect(harness.inspectCreatorRequest(owner.id, posted[0].requestId)).not.toBeNull();

  await expect(editor.root).toBeVisible({timeout: 30_000});
  await expect(editor.guideTitle).toHaveValue(proposal.title);
  await expect(completion.panel).toBeVisible({timeout: 30_000});
  await completion.revision(0);
  await expect(completion.notes.getByTestId('guide-proposal-import')).toBeVisible();
  const firstDraft = harness.inspectGuide(createdProposalId);
  expect(firstDraft.guide?.status).toBe('draft');
  expect(firstDraft.versions).toEqual([]);
  expect(firstDraft.draft?.revision).toBe(1);
  const deterministicIds = proposalStopIds(createdProposalId, 2);
  expect(deterministicIds).toEqual([
    createdProposalId.slice(0, -4) + '0001',
    createdProposalId.slice(0, -4) + '0002',
  ]);
  const draftPayload = firstDraft.draft!.payload as DraftPayload;
  expect(draftPayload.content.days[0].stops.map(stop => stop.walkStopId)).toEqual(deterministicIds);
  expect(draftPayload.content.days[0].stops.map(stop => stop.title)).toEqual(['Museum gate', 'Museum gate']);
  expect(draftPayload.content.days[0].stops.map(stop => stop.placeId))
    .toEqual(city.places.map(place => place.id));
  expect(firstDraft.import?.origin).toBe('assistant-proposal');
  expect(firstDraft.import?.ownerId).toBe(owner.id);
  expect(firstDraft.import?.requestId).toBe(posted[0].requestId);
  expect(firstDraft.import?.proposal).toEqual(proposal);
  expect(firstDraft.import?.stopIds).toEqual(deterministicIds);
  expect(firstDraft.import?.associations).toHaveLength(2);
  expect(firstDraft.import?.associations.map((association: any) => ({
    stopIndex: association.stopIndex, placeId: association.placeId,
  }))).toEqual([
    {stopIndex: 0, placeId: city.places[0].id},
    {stopIndex: 1, placeId: city.places[1].id},
  ]);
  const importBefore = firstDraft.import;
  const receiptBefore = harness.inspectCreatorRequest(owner.id, posted[0].requestId);
  const importRead = await harness.apiData(page, owner, 'GET',
    `/api/creator/guides/${createdProposalId}/proposal-import`);
  expect(importRead.origin).toBe('assistant-proposal');
  expect(importRead.stopIds).toEqual(deterministicIds);
  expect(importRead.proposal).toEqual(proposal);

  const publicSecond = await request.get(creatorJourneyOrigin + `/api/guides/${createdProposalId}`);
  expect(publicSecond.status()).toBe(404);
  const publicSecondHonesty = await request.get(creatorJourneyOrigin + `/api/guides/${createdProposalId}/honesty`);
  expect(publicSecondHonesty.status()).toBe(404);

  const editedTitle = `Edited proposal ${run}`;
  const editedSummary = `Authored summary after import ${run}`;
  const proposalPut = (response: {request(): {method(): string}; url(): string; status(): number}) =>
    response.request().method() === 'PUT' &&
    new URL(response.url()).pathname === `/api/creator/guides/${createdProposalId}` &&
    response.status() === 200;
  const updateResponse = page.waitForResponse(proposalPut);
  await editor.guideTitle.fill(editedTitle);
  await editor.summary.fill(editedSummary);
  await editor.saveDraft.click();
  await updateResponse;
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  const edited = harness.inspectGuide(createdProposalId);
  expect(edited.draft?.revision).toBeGreaterThan(1);
  expect(edited.draft?.payload.title).toBe(editedTitle);
  expect(edited.draft?.payload.summary).toBe(editedSummary);
  expect(edited.draft?.payload.content.days[0].stops.map((stop: any) => stop.walkStopId))
    .toEqual(deterministicIds);
  expect(edited.import).toEqual(importBefore);
  expect(harness.inspectCreatorRequest(owner.id, posted[0].requestId)).toEqual(receiptBefore);
  const importAfter = await harness.apiData(page, owner, 'GET',
    `/api/creator/guides/${createdProposalId}/proposal-import`);
  expect(importAfter).toEqual(importRead);
  expect(await guideCount(harness, owner.id)).toBe(2);
  if (viewport.name === 'mobile') await expectNoOverflow(page, 'proposal editor');
}

function attestationSummary(locale: Locale, revision: number, state: 'missing' | 'recorded') {
  const saved = locale === 'en' ? `Saved draft revision ${revision}` : `已儲存草稿第 ${revision} 版`;
  const rights = locale === 'en'
    ? (state === 'recorded' ? 'Rights attestation recorded' : 'Rights attestation missing')
    : (state === 'recorded' ? '已記錄權利聲明' : '尚未記錄權利聲明');
  return `${saved} · ${rights}`;
}

async function runCompletionAndReferencesScenario({
  page, request, harness, locale, viewport,
}: {
  page: Page; request: APIRequestContext; harness: CreatorHarness;
  locale: Locale; viewport: ViewportSpec;
}) {
  const t = localeText(locale);
  const run = suffix();
  const city = locale === 'en' ? harness.journey.nara : harness.journey.westKowloon;
  const owner = await harness.createReadyCreator('completion');
  await signIn(page, creatorJourneyOrigin, `/${locale}/studio`, owner);

  const proposalMarker = `proposal-${run}`;
  const privateMarker = `private-${run}`;
  const rightsMarker = `rights-${run}`;
  const proposal = proposalFor(city, proposalMarker);
  const created = await createImportedGuide(page, harness, owner, locale, city, proposal);
  const guideId = created.guideId;
  const stopIds = created.stopIds;
  const importInitial = harness.inspectGuide(guideId).import;
  expect(importInitial?.stopIds).toEqual(stopIds);

  await openEditor(page, locale, guideId);
  const ui = completionUi(page, locale);
  const editor = editorUi(page, locale);
  await expect(ui.panel).toBeVisible({timeout: 30_000});
  await ui.revision(0);
  if (viewport.name === 'mobile') await expectNoOverflow(page, 'completion editor initial');

  await ui.add.focus();
  await enterControl(page, ui.add);
  await expect(ui.field(t('Evidence title', '資料標題'))).toBeFocused();
  const ownTitle = `Own field notes ${run}`;
  const ownNote = `${privateMarker} own observations`;
  await ui.fill(ownTitle, ownNote, 'own');
  const ownTargets = ui.form.getByRole('checkbox');
  await expect(ownTargets).toHaveCount(2);
  await expect(ownTargets.first()).toHaveAccessibleName(`${ui.dayStop(1, 1)} · Museum gate`);
  await expect(ownTargets.last()).toHaveAccessibleName(`${ui.dayStop(1, 2)} · Museum gate`);
  await ownTargets.first().press('Space');
  await ownTargets.last().check();
  await ui.saveEvidence.press('Enter');
  await ui.saved(1);
  await expect(ui.add).toBeFocused();
  let state = harness.inspectGuide(guideId);
  expect(state.completion?.revision).toBe(1);
  expect(state.completion?.items).toHaveLength(1);
  expect(state.completion?.items[0]).toMatchObject({
    basis: 'own', title: ownTitle, note: ownNote, stopIds: [...stopIds].sort(),
  });
  await openDetails(ui.stop(1, 1));
  await expect(ui.stop(1, 1).locator('summary')).toContainText(t('1 attached', '已連結 1 項資料'));
  await expect(ui.stop(1, 1)).toContainText(ownNote);

  await ui.add.click();
  const licensedTitle = `Licensed map excerpt ${run}`;
  const licensedNote = `${privateMarker} licensed map note`;
  await ui.fill(licensedTitle, licensedNote, 'licensed');
  await ui.form.getByRole('checkbox').first().check();
  await ui.saveEvidence.click();
  await expect(ui.form.getByRole('alert')).toContainText(
    t('Describe your permission in the rights note.', '請在權利說明中填寫你獲得的許可。'));
  expect(harness.inspectGuide(guideId).completion?.revision).toBe(1);
  await ui.field(t('Rights note', '權利說明')).fill(`${rightsMarker} permission`);
  await ui.saveEvidence.click();
  await ui.saved(2);
  await expect(ui.add).toBeFocused();
  await expect(ui.notes.getByRole('article')).toHaveCount(2);
  await expect(ui.notes.getByRole('article').nth(1)).toContainText(`${rightsMarker} permission`);
  state = harness.inspectGuide(guideId);
  expect(state.completion?.revision).toBe(2);
  expect(state.completion?.items[1]).toMatchObject({
    basis: 'licensed', title: licensedTitle, note: licensedNote,
    rightsNote: `${rightsMarker} permission`, stopIds: [stopIds[0]],
  });

  await ui.add.click();
  const referenceTitle = `Background reading ${run}`;
  const referenceNote = `${privateMarker} reference background`;
  await ui.fill(referenceTitle, referenceNote, 'reference');
  const referenceUrl = `https://example.test/${run}`;
  await ui.field(t('HTTPS URL (optional)', 'HTTPS 網址（選填）')).fill(referenceUrl);
  await ui.saveEvidence.click();
  await ui.saved(3);
  state = harness.inspectGuide(guideId);
  expect(state.completion?.revision).toBe(3);
  expect(state.completion?.items).toHaveLength(3);
  expect(state.completion?.items[2]).toMatchObject({
    basis: 'reference', title: referenceTitle, note: referenceNote, url: referenceUrl, stopIds: [],
  });
  const sheetBeforeDraftEdits = structuredClone(state.completion);

  const guidePut = (response: {request(): {method(): string}; url(): string; status(): number}) =>
    response.request().method() === 'PUT' && new URL(response.url()).pathname === `/api/creator/guides/${guideId}` &&
      response.status() === 200;
  let save = page.waitForResponse(guidePut);
  await editor.moveStopDown(0).click();
  await save;
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  let draft = await harness.apiData(page, owner, 'GET', `/api/creator/guides/${guideId}`) as GuideDraft;
  expect(draft.payload.content.days[0].stops.map(stop => stop.walkStopId)).toEqual([stopIds[1], stopIds[0]]);
  await expect(ui.stop(1, 1).locator('summary')).toContainText(t('1 attached', '已連結 1 項資料'));
  await expect(ui.stop(1, 2).locator('summary')).toContainText(t('2 attached', '已連結 2 項資料'));

  await openDetails(ui.stop(1, 2));
  await ui.stop(1, 2).getByRole('link', {name: t('Edit stop', '編輯站點'), exact: true}).press('Enter');
  await expect(editor.stopTitle(1)).toBeFocused();
  const renamedStop = `Renamed gate ${run}`;
  save = page.waitForResponse(guidePut);
  await editor.stopTitle(1).fill(renamedStop);
  await editor.saveDraft.click();
  await save;
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  draft = await harness.apiData(page, owner, 'GET', `/api/creator/guides/${guideId}`) as GuideDraft;
  expect(draft.payload.content.days[0].stops.map(stop => ({
    walkStopId: stop.walkStopId, title: stop.title,
  }))).toEqual([
    {walkStopId: stopIds[1], title: 'Museum gate'},
    {walkStopId: stopIds[0], title: renamedStop},
  ]);
  expect(harness.inspectGuide(guideId).completion).toEqual(sheetBeforeDraftEdits);
  expect(harness.inspectGuide(guideId).import).toEqual(importInitial);

  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(3);
  await expect(ui.stop(1, 2).locator('summary')).toContainText(renamedStop);

  draft = await harness.apiData(page, owner, 'GET', `/api/creator/guides/${guideId}`) as GuideDraft;
  const [firstStop, secondStop] = draft.payload.content.days[0].stops;
  const crossDayPayload: DraftPayload = {
    ...draft.payload,
    content: {
      days: [
        {offset: 0, title: 'First day', stops: [firstStop]},
        {offset: 1, title: 'Second day', stops: [secondStop]},
      ],
    },
  };
  const crossDay = await harness.api(page, owner, 'PUT', `/api/creator/guides/${guideId}`, {
    expectedRevision: draft.revision,
    requestId: randomUUID(),
    payload: crossDayPayload,
  });
  expect(crossDay.status).toBe(200);
  expect(crossDay.body?.ok).toBe(true);
  expect(crossDay.body?.data?.revision).toBe(draft.revision + 1);
  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(3);
  await expect(ui.stop(2, 1).locator('summary')).toContainText(renamedStop);
  await expect(ui.stop(2, 1).locator('summary')).toContainText(t('2 attached', '已連結 2 項資料'));
  await expect(ui.stop(1, 1).locator('summary')).toContainText(t('1 attached', '已連結 1 項資料'));
  await openDetails(ui.stop(2, 1));
  await expect(ui.stop(2, 1)).toContainText(ownNote);
  await expect(ui.stop(2, 1)).toContainText(licensedNote);
  await expect(ui.notes.locator('details').filter({hasText: licensedNote})).toHaveCount(1);
  expect(harness.inspectGuide(guideId).completion?.revision).toBe(3);
  expect(harness.inspectGuide(guideId).import).toEqual(importInitial);

  save = page.waitForResponse(guidePut);
  await editor.days.nth(0).getByTestId('editor-stop').getByRole('button', {
    name: t('Delete stop', '刪除站點'), exact: true,
  }).click();
  await editor.saveDraft.click();
  await save;
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(3);
  await expect(ui.notes.getByRole('heading', {
    name: t('Unattached links · 1', '已失效的站點連結 · 1'), exact: true,
  })).toBeVisible();
  await expect(ui.notes.getByRole('link', {name: ownTitle, exact: true})).toBeVisible();
  await expect(ui.notes.getByRole('article').filter({hasText: ownNote})).toContainText(ownNote);
  await expect(ui.stop(1, 1)).toHaveCount(0);
  state = harness.inspectGuide(guideId);
  expect(state.completion?.revision).toBe(3);
  expect(state.completion?.items).toEqual(sheetBeforeDraftEdits?.items);
  expect(state.import).toEqual(importInitial);

  save = page.waitForResponse(guidePut);
  await editor.days.nth(0).getByRole('button', {
    name: t('Delete day', '刪除日期'), exact: true,
  }).click();
  await editor.saveDraft.click();
  await save;
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(3);
  await expect(editor.days).toHaveCount(1);

  const factsBeforeReferences = await harness.apiData(page, owner, 'GET',
    `/api/creator/guides/${guideId}/honesty`);
  const importBeforeReferences = harness.inspectGuide(guideId).import;

  let imported = ui.notes.getByTestId('guide-proposal-import');
  await imported.locator('summary').click();
  let importedItems = imported.getByRole('listitem');
  await expect(importedItems).toHaveCount(2);
  const dismissButton = importedItems.nth(1).getByRole('button', {
    name: t('Not using', '不採用'), exact: true,
  });
  page.once('dialog', dialog => dialog.dismiss());
  await dismissButton.click();
  await expect(importedItems.nth(1)).toContainText(t('Unreviewed', '尚未審閱'));
  expect(harness.inspectGuide(guideId).completion?.revision).toBe(3);
  const dismissResponse = page.waitForResponse(response => response.request().method() === 'PUT' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/completion` && response.status() === 200);
  page.once('dialog', dialog => dialog.accept());
  await dismissButton.click();
  await dismissResponse;
  await ui.saved(4);
  expect(harness.inspectGuide(guideId).completion).toMatchObject({
    revision: 4, dismissedImportStops: [1],
  });

  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(4);
  imported = ui.notes.getByTestId('guide-proposal-import');
  await imported.locator('summary').click();
  importedItems = imported.getByRole('listitem');
  await expect(importedItems.nth(1)).toContainText(t('Not using', '不採用'));

  const undoResponse = page.waitForResponse(response => response.request().method() === 'PUT' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/completion` && response.status() === 200);
  await importedItems.nth(1).getByRole('button', {name: t('Undo', '復原'), exact: true}).click();
  await undoResponse;
  await ui.saved(5);
  expect(harness.inspectGuide(guideId).completion).toMatchObject({
    revision: 5, dismissedImportStops: [],
  });

  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(5);
  imported = ui.notes.getByTestId('guide-proposal-import');
  await imported.locator('summary').click();
  importedItems = imported.getByRole('listitem');
  await expect(importedItems.nth(1)).toContainText(t('Unreviewed', '尚未審閱'));
  await importedItems.nth(0).getByRole('button', {
    name: t('Create private evidence', '建立私人資料'), exact: true,
  }).press('Enter');
  await expect(ui.form).toBeVisible();
  await expect(ui.field(t('Evidence title', '資料標題'))).toHaveValue('');
  await expect(ui.field(t('Private note', '私人筆記'))).toHaveValue('');
  await expect(ui.form.getByRole('link')).toHaveAttribute('href', proposal.stops[0].sourceUrl!);
  await expect(ui.form.getByRole('checkbox')).toHaveCount(1);
  await expect(ui.form.getByRole('checkbox')).toBeChecked();
  const reviewedTitle = `Imported link review ${run}`;
  const reviewedNote = `${privateMarker} reviewed imported reference`;
  await ui.field(t('Evidence title', '資料標題')).fill(reviewedTitle);
  await ui.field(t('Basis', '資料依據')).selectOption('own');
  await ui.field(t('Private note', '私人筆記')).fill(reviewedNote);
  const reviewedSave = page.waitForResponse(response => response.request().method() === 'PUT' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/completion` && response.status() === 200);
  await ui.saveEvidence.click();
  await reviewedSave;
  await ui.saved(6);
  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(6);
  imported = ui.notes.getByTestId('guide-proposal-import');
  await imported.locator('summary').click();
  await expect(imported.getByRole('listitem').nth(0)).toContainText(
    t('Reviewed into evidence', '已審閱並建立私人資料'));
  const derivedArticle = ui.notes.getByRole('article').filter({hasText: reviewedTitle});
  await expect(derivedArticle).toContainText(t('Unverified assistant reference', '未經核實的助手參考'));
  await expect(derivedArticle.getByRole('link')).toHaveAttribute('href', proposal.stops[0].sourceUrl!);
  state = harness.inspectGuide(guideId);
  expect(state.completion?.revision).toBe(6);
  const reviewedItem = state.completion?.items.find((item: any) => item.importedStopIndex === 0);
  expect(reviewedItem).toMatchObject({
    basis: 'own', title: reviewedTitle, note: reviewedNote, importedStopIndex: 0, stopIds: [stopIds[0]],
  });

  const factsAfterReferences = await harness.apiData(page, owner, 'GET',
    `/api/creator/guides/${guideId}/honesty`);
  for (const key of ['sourceCount', 'rightsBasis', 'placeVerifiedAt', 'status', 'published', 'draftRevision']) {
    expect(factsAfterReferences[key]).toEqual(factsBeforeReferences[key]);
  }
  expect(harness.inspectGuide(guideId).import).toEqual(importBeforeReferences);

  const draftRevision = state.draft!.revision;
  await expect(ui.panel).toContainText(attestationSummary(locale, draftRevision, 'missing'));
  await expect(editor.publish).toBeEnabled();
  await editor.publish.click();
  const confirmation = editor.confirm('publish');
  await expect(confirmation).toBeVisible();
  const attestation = confirmation.getByTestId('draft-attestation');
  await expect(attestation).toBeVisible();
  await attestation.getByTestId('draft-attestation-rights').selectOption('original');
  await attestation.getByTestId('draft-attestation-statement').fill(
    'I wrote this synthetic acceptance guide and confirm permission to publish every included stop.');
  const attestResponse = page.waitForResponse(response => response.request().method() === 'POST' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/draft-attest` && response.status() === 201);
  await attestation.getByTestId('draft-attestation-submit').click();
  await attestResponse;
  await expect(attestation.getByTestId('draft-attestation-recorded')).toBeVisible();
  await expect(ui.panel).toContainText(attestationSummary(locale, draftRevision, 'recorded'));
  state = harness.inspectGuide(guideId);
  expect(state.attestations).toEqual([expect.objectContaining({
    draftRevision, rightsBasis: 'original', attesterId: owner.id,
  })]);
  await confirmation.getByRole('button', {name: t('Cancel', '取消'), exact: true}).click();
  await expect(confirmation).toHaveCount(0);

  save = page.waitForResponse(guidePut);
  await editor.guideTitle.fill(`Attestation scope ${run}`);
  await editor.saveDraft.click();
  await save;
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  state = harness.inspectGuide(guideId);
  expect(state.draft?.revision).toBe(draftRevision + 1);
  await expect(ui.panel).toContainText(attestationSummary(locale, draftRevision + 1, 'missing'));
  expect(state.attestations.some((row: any) => row.draftRevision === draftRevision + 1)).toBe(false);

  if ((await editor.previewButton.getAttribute('aria-expanded')) !== 'true') {
    await editor.previewButton.click();
  }
  await expect(editor.preview).toBeVisible();
  const previewText = await editor.preview.innerText();
  expect(previewText).not.toContain(privateMarker);
  expect(previewText).not.toContain(rightsMarker);
  expect(previewText).not.toContain(reviewedTitle);
  expect(previewText).not.toContain('Rights note');
  const publicDraft = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}`);
  expect(publicDraft.status()).toBe(404);
  const publicHonesty = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}/honesty`);
  expect(publicHonesty.status()).toBe(404);
  expect(harness.inspectGuide(guideId).import).toEqual(importInitial);

  let releaseAutosave!: () => void;
  const held = new Promise<void>(resolve => { releaseAutosave = resolve; });
  let waitingForAutoSave = false;
  const guidePath = `**/api/creator/guides/${guideId}`;
  const holdRoute = async (route: Route) => {
    if (route.request().method() === 'PUT') {
      waitingForAutoSave = true;
      await held;
    }
    return route.continue();
  };
  await page.route(guidePath, holdRoute);
  await editor.days.first().getByRole('button', {name: t('Add stop', '加入站點'), exact: true}).click();
  await ui.add.click();
  await expect(ui.form).toBeVisible();
  await expect(ui.form.getByRole('checkbox')).toHaveCount(1);
  await expect(ui.form).toContainText(
    t('Save the draft first to include stops without a saved ID.', '請先儲存草稿，才可選擇尚未有已儲存識別碼的站點。'));
  await ui.form.getByRole('button', {name: t('Cancel', '取消'), exact: true}).click();
  await expect(ui.form).toHaveCount(0);
  const autosave = page.waitForResponse(guidePut);
  releaseAutosave();
  await autosave;
  await expect.poll(() => waitingForAutoSave).toBe(true);
  await page.unroute(guidePath, holdRoute);
  await expect(page.getByText(t('Draft saved.', '草稿已保存。'), {exact: true}).first()).toBeVisible();
  await ui.add.click();
  await expect(ui.form.getByRole('checkbox')).toHaveCount(2);
  await expect(ui.form.getByRole('checkbox').last().locator('..')).toContainText(ui.dayStop(2, 2));
  await ui.form.getByRole('button', {name: t('Cancel', '取消'), exact: true}).click();
  await expect(ui.form).toHaveCount(0);
  if (viewport.name === 'mobile') await expectNoOverflow(page, 'completion editor final');
}

function completionPath(guideId: string) {
  return `/api/creator/guides/${guideId}/completion`;
}

function responseFor(
  response: {request(): {method(): string}; url(): string; status(): number},
  path: string, method: string, status?: number,
) {
  return response.request().method() === method && new URL(response.url()).pathname === path &&
    (status === undefined || response.status() === status);
}

async function runConcurrencyAndRecoveryScenario({
  page, context, harness, locale, viewport,
}: {
  page: Page; context: import('@playwright/test').BrowserContext;
  harness: CreatorHarness; locale: Locale; viewport: ViewportSpec;
}) {
  const t = localeText(locale);
  const run = suffix();
  const city = locale === 'en' ? harness.journey.nara : harness.journey.westKowloon;
  const owner = await harness.createReadyCreator('concurrency');
  await signIn(page, creatorJourneyOrigin, `/${locale}/studio`, owner);
  const proposal = proposalFor(city, `concurrent-${run}`);
  const created = await createImportedGuide(page, harness, owner, locale, city, proposal);
  const guideId = created.guideId;
  const completionPathname = completionPath(guideId);
  const originalId = randomUUID();
  const seeded = await harness.api(page, owner, 'PUT', completionPathname, {
    expectedRevision: 0,
    requestId: randomUUID(),
    items: [{
      id: originalId, basis: 'licensed', title: 'Original evidence',
      note: `concurrent-${run} original private note`, rightsNote: 'First permission', stopIds: [],
    }],
    dismissedImportStops: [],
  });
  expect(seeded.status).toBe(200);
  expect(seeded.body?.data?.revision).toBe(1);
  await openEditor(page, locale, guideId);
  const ui = completionUi(page, locale);
  const editor = editorUi(page, locale);
  await expect(ui.panel).toBeVisible({timeout: 30_000});
  await ui.revision(1);
  await expect(ui.notes.getByRole('article')).toHaveCount(1);

  const lostTitle = `Lost acknowledgement ${run}`;
  const lostNote = `concurrent-${run} lost acknowledgement note`;
  await ui.add.click();
  await ui.fill(lostTitle, lostNote, 'own');
  const captured: Array<Record<string, any>> = [];
  let firstCompletionPut = true;
  const completionRoute = async (route: Route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    captured.push(route.request().postDataJSON());
    if (firstCompletionPut) {
      firstCompletionPut = false;
      const real = await route.fetch();
      expect(real.status()).toBe(200);
      expect((await real.json()).ok).toBe(true);
      return route.abort('failed');
    }
    return route.continue();
  };
  await page.route(`**${completionPathname}`, completionRoute);
  await ui.saveEvidence.click();
  await expect(ui.notes.getByRole('alert')).toContainText(
    t('Save unconfirmed', '儲存結果未確認'), {timeout: 30_000});
  await expect(ui.field(t('Evidence title', '資料標題'))).toHaveValue(lostTitle);
  await expect(ui.field(t('Private note', '私人筆記'))).toHaveValue(lostNote);
  await expect(ui.field(t('Private note', '私人筆記'))).not.toBeEditable();
  await ui.revision(1);
  await expect(ui.notes.getByRole('article')).toHaveCount(1);
  const afterCommit = harness.inspectGuide(guideId);
  expect(afterCommit.completion?.revision).toBe(2);
  expect(afterCommit.completion?.items).toHaveLength(2);
  expect(captured).toHaveLength(1);
  const lostRequestId = assertUuid(captured[0].requestId);
  expect(harness.inspectCreatorRequest(owner.id, lostRequestId)).not.toBeNull();

  const retryResponse = page.waitForResponse(response => responseFor(response, completionPathname, 'PUT', 200));
  await ui.button(t('Retry save', '重試儲存')).click();
  await retryResponse;
  await ui.saved(2);
  await expect(ui.add).toBeFocused();
  expect(captured).toHaveLength(2);
  expect(captured[1]).toEqual(captured[0]);
  const afterRetry = harness.inspectGuide(guideId);
  expect(afterRetry.completion?.revision).toBe(2);
  expect(afterRetry.completion?.items).toHaveLength(2);
  expect(harness.inspectCreatorRequest(owner.id, lostRequestId)).not.toBeNull();
  await page.unroute(`**${completionPathname}`, completionRoute);
  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(2);
  await expect(ui.notes.getByRole('article')).toHaveCount(2);
  if (viewport.name === 'mobile') await expectNoOverflow(page, 'lost acknowledgement recovered');

  const failedPage = await context.newPage();
  await failedPage.setViewportSize({width: viewport.width, height: viewport.height});
  const failedUi = completionUi(failedPage, locale);
  const failedReadRoute = async (route: Route) => {
    if (route.request().method() === 'GET' && new URL(route.request().url()).pathname === completionPathname) {
      return route.fulfill({
        status: 503, contentType: 'application/json',
        body: JSON.stringify({ok: false, code: 'UNAVAILABLE', retryable: true, requestId: randomUUID()}),
      });
    }
    return route.continue();
  };
  await failedPage.route(`**${completionPathname}`, failedReadRoute);
  await openEditor(failedPage, locale, guideId);
  await expect(failedUi.notes.getByRole('alert')).toContainText(
    t('Could not check private evidence or imported references. Review status is unknown.',
      '未能核對私人資料或匯入的參考連結，審閱狀態未知。'));
  await expect(failedUi.notes).not.toContainText(t('Evidence revision', '私人資料版本'));
  await expect(failedUi.add).toHaveCount(0);
  expect(harness.inspectGuide(guideId).completion?.revision).toBe(2);
  await failedPage.unroute(`**${completionPathname}`, failedReadRoute);
  const retryGet = failedPage.waitForResponse(response => responseFor(response, completionPathname, 'GET', 200));
  await failedUi.notes.getByRole('button', {name: t('Retry', '重試'), exact: true}).focus();
  await failedPage.keyboard.press('Enter');
  await retryGet;
  await failedUi.revision(2);
  await expect(failedUi.notes.getByRole('article')).toHaveCount(2);
  await failedPage.close();

  const second = await context.newPage();
  await second.setViewportSize({width: viewport.width, height: viewport.height});
  const other = completionUi(second, locale);
  await openEditor(second, locale, guideId);
  await other.revision(2);
  await expect(other.notes.getByRole('article')).toHaveCount(2);
  const articleWith = (target: Page, targetUi: ReturnType<typeof completionUi>, title: string) =>
    targetUi.notes.getByRole('article').filter({
      has: target.getByRole('heading', {name: title, exact: true}),
    });

  await articleWith(second, other, 'Original evidence').getByRole('button', {
    name: t('Edit evidence', '編輯私人資料'), exact: true,
  }).click();
  await other.field(t('Evidence title', '資料標題')).fill('Local title B');

  await articleWith(page, ui, 'Original evidence').getByRole('button', {
    name: t('Edit evidence', '編輯私人資料'), exact: true,
  }).click();
  await ui.field(t('Rights note', '權利說明')).fill('Second permission');
  const changedSave = page.waitForResponse(response => responseFor(response, completionPathname, 'PUT', 200));
  await ui.saveEvidence.click();
  await changedSave;
  await ui.saved(3);

  const staleChanged = second.waitForResponse(response => responseFor(response, completionPathname, 'PUT', 409));
  await other.saveEvidence.click();
  await staleChanged;
  await expect(other.notes.getByRole('alert')).toContainText(
    t('Save conflict', '儲存版本有衝突'));
  await other.revision(2);
  await expect(other.field(t('Evidence title', '資料標題'))).toHaveValue('Local title B');
  await expect(other.field(t('Rights note', '權利說明'))).toHaveValue('First permission');
  const changedReload = second.waitForResponse(response => responseFor(response, completionPathname, 'GET', 200));
  await other.button(t('Reload evidence', '重新載入私人資料')).click();
  await changedReload;
  await other.revision(3);
  await expect(other.form.getByRole('alert')).toContainText(
    t('changed elsewhere', '在別處更改'));
  await expect(other.saveEvidence).toBeDisabled();
  await expect(other.button(t('Keep my version for editing', '保留我的版本繼續編輯'))).toBeVisible();
  await expect(other.notes.getByRole('article').filter({hasText: 'Second permission'})).toHaveCount(1);
  await other.form.evaluate(form => (form as HTMLFormElement).requestSubmit());
  await second.waitForTimeout(150);
  expect(harness.inspectGuide(guideId).completion?.revision).toBe(3);
  await other.button(t('Keep my version for editing', '保留我的版本繼續編輯')).click();
  await other.field(t('Rights note', '權利說明')).fill('Second permission');
  const explicitSave = second.waitForResponse(response => responseFor(response, completionPathname, 'PUT', 200));
  await other.saveEvidence.click();
  await explicitSave;
  await other.saved(4);
  let state = harness.inspectGuide(guideId);
  expect(state.completion?.revision).toBe(4);
  expect(state.completion?.items.find((item: any) => item.id === originalId)).toMatchObject({
    title: 'Local title B', rightsNote: 'Second permission',
  });

  await articleWith(second, other, 'Local title B').getByRole('button', {
    name: t('Edit evidence', '編輯私人資料'), exact: true,
  }).click();
  await other.field(t('Evidence title', '資料標題')).fill('Deleted local edit');
  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(4);
  const removeResponse = page.waitForResponse(response => responseFor(response, completionPathname, 'PUT', 200));
  page.once('dialog', dialog => dialog.accept());
  await articleWith(page, ui, 'Local title B').getByRole('button', {
    name: t('Remove evidence', '移除私人資料'), exact: true,
  }).click();
  await removeResponse;
  await ui.saved(5);
  expect(harness.inspectGuide(guideId).completion?.revision).toBe(5);
  expect(harness.inspectGuide(guideId).completion?.items.some((item: any) => item.id === originalId)).toBe(false);

  const staleDeleted = second.waitForResponse(response => responseFor(response, completionPathname, 'PUT', 409));
  await other.saveEvidence.click();
  await staleDeleted;
  const deletedReload = second.waitForResponse(response => responseFor(response, completionPathname, 'GET', 200));
  await other.button(t('Reload evidence', '重新載入私人資料')).click();
  await deletedReload;
  await other.revision(5);
  await expect(other.form.getByRole('alert')).toContainText(
    t('deleted elsewhere', '在別處刪除'));
  await expect(other.saveEvidence).toBeDisabled();
  await expect(other.button(t('Restore for editing', '還原並繼續編輯'))).toBeVisible();
  await expect(other.field(t('Evidence title', '資料標題'))).toHaveValue('Deleted local edit');
  await other.form.evaluate(form => (form as HTMLFormElement).requestSubmit());
  await second.waitForTimeout(150);
  expect(harness.inspectGuide(guideId).completion?.revision).toBe(5);
  await other.button(t('Restore for editing', '還原並繼續編輯')).click();
  await other.field(t('Evidence title', '資料標題')).fill('Restored in second tab');
  const restoreSave = second.waitForResponse(response => responseFor(response, completionPathname, 'PUT', 200));
  await other.saveEvidence.click();
  await restoreSave;
  await other.saved(6);
  state = harness.inspectGuide(guideId);
  expect(state.completion?.revision).toBe(6);
  expect(state.completion?.items.find((item: any) => item.id === originalId)).toMatchObject({
    title: 'Restored in second tab', rightsNote: 'Second permission',
  });
  await second.close();

  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(6);
  await articleWith(page, ui, 'Restored in second tab').getByRole('button', {
    name: t('Edit evidence', '編輯私人資料'), exact: true,
  }).click();
  const cancellationText = `Cancellation input ${run}`;
  await ui.field(t('Evidence title', '資料標題')).fill(cancellationText);
  const currentItems = harness.inspectGuide(guideId).completion!.items;
  const concurrentWrite = await harness.api(page, owner, 'PUT', completionPathname, {
    expectedRevision: 6,
    requestId: randomUUID(),
    items: [...currentItems, {
      id: randomUUID(), basis: 'reference', title: 'Concurrent reference',
      note: `concurrent-${run} reference`, stopIds: [],
    }],
    dismissedImportStops: [],
  });
  expect(concurrentWrite.status).toBe(200);
  expect(concurrentWrite.body?.data?.revision).toBe(7);
  const staleCancel = page.waitForResponse(response => responseFor(response, completionPathname, 'PUT', 409));
  await ui.saveEvidence.click();
  await staleCancel;
  await expect(ui.notes.getByRole('alert')).toContainText(t('Save conflict', '儲存版本有衝突'));
  await expect(ui.field(t('Evidence title', '資料標題'))).toHaveValue(cancellationText);

  const missingReadRoute = async (route: Route) => {
    if (route.request().method() === 'GET' && new URL(route.request().url()).pathname === completionPathname) {
      return route.fulfill({
        status: 404, contentType: 'application/json',
        body: JSON.stringify({ok: false, code: 'NOT_FOUND', retryable: false, requestId: randomUUID()}),
      });
    }
    return route.continue();
  };
  await page.route(`**${completionPathname}`, missingReadRoute);
  await ui.button(t('Reload evidence', '重新載入私人資料')).click();
  await expect(ui.notes.getByRole('alert')).toContainText(
    t('The saved draft was not found. Saving is unavailable.', '找不到已儲存的草稿，無法儲存。'));
  await expect(ui.notes.getByRole('alert')).toContainText(
    t('You can copy your input and cancel.', '你可以複製輸入的內容，然後取消。'));
  await expect(ui.field(t('Evidence title', '資料標題'))).toHaveValue(cancellationText);
  await expect(ui.field(t('Evidence title', '資料標題'))).not.toBeEditable();
  const copied = await copyText(page, ui.field(t('Evidence title', '資料標題')));
  expect(copied).toBe(cancellationText);
  page.once('dialog', dialog => dialog.accept());
  await ui.form.getByRole('button', {name: t('Cancel', '取消'), exact: true}).click();
  await expect(ui.form).toHaveCount(0);
  await page.waitForTimeout(150);
  expect(harness.inspectGuide(guideId).completion?.revision).toBe(7);
  await page.unroute(`**${completionPathname}`, missingReadRoute);
  await page.reload();
  await waitForClientReady(page);
  await expect(editor.root).toBeVisible();
  await ui.revision(7);
  await expect(ui.notes.getByRole('article')).toHaveCount(3);
  await expect(ui.notes.getByRole('article').filter({hasText: 'Concurrent reference'})).toHaveCount(1);
}

async function capturePublicSurfaces({
  request, harness, guideId, city, locale, query, travellerPage, traveller, tripId,
}: {
  request: APIRequestContext; harness: CreatorHarness; guideId: string;
  city: ScenarioCity; locale: Locale; query: string;
  travellerPage: Page; traveller: Account; tripId: string;
}) {
  const guideResponse = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}`);
  const honestyResponse = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}/honesty`);
  const matchedResponse = await request.post(journeyOrigins.matching + '/api/public-guides/matched', {
    data: {
      cityId: city.cityId, destinationId: city.destinationId,
      placeIds: city.places.map(place => place.id),
    },
  });
  const catalogResponse = await request.get(creatorJourneyOrigin + '/api/agent-catalog?' +
    new URLSearchParams({kind: 'guides', q: query, locale, limit: '10'}));
  const mcpResponse = await request.post(creatorJourneyOrigin + '/mcp', {
    headers: {Origin: creatorJourneyOrigin},
    data: {
      jsonrpc: '2.0', id: 42, method: 'tools/call',
      params: {name: 'kinnso_search_guides', arguments: {q: query, locale, limit: 10}},
    },
  });
  const htmlResponse = await request.get(creatorJourneyOrigin + `/${locale}/g/${guideId}`);
  const tripResponse = await harness.api(travellerPage, traveller, 'GET', `/api/trips/${tripId}`);
  return {
    guideStatus: guideResponse.status(),
    guide: await guideResponse.json(),
    honestyStatus: honestyResponse.status(),
    honesty: await honestyResponse.json(),
    matchedStatus: matchedResponse.status(),
    matched: await matchedResponse.json(),
    catalogStatus: catalogResponse.status(),
    catalog: await catalogResponse.json(),
    mcpStatus: mcpResponse.status(),
    mcp: await mcpResponse.json(),
    htmlStatus: htmlResponse.status(),
    html: await htmlResponse.text(),
    tripStatus: tripResponse.status,
    trip: tripResponse.body,
  };
}

function assertPrivateMaterialAbsent(value: unknown, forbidden: readonly string[]) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const token of forbidden) expect(text, 'private marker leaked').not.toContain(token);
  expect(text).not.toMatch(/"(?:rightsNote|dismissedImportStops|importedStopIndex|stopIds)"/);
}

async function runPrivacyAndAccessScenario({
  page, request, browser, harness, locale, viewport,
}: {
  page: Page; request: APIRequestContext; browser: Browser;
  harness: CreatorHarness; locale: Locale; viewport: ViewportSpec;
}) {
  const t = localeText(locale);
  const run = suffix();
  const city = locale === 'en' ? harness.journey.nara : harness.journey.westKowloon;
  const owner = await harness.createReadyCreator('owner');
  const other = await harness.createReadyCreator('other');
  const revokedCreator = await harness.createReadyCreator('revoked');
  await signIn(page, creatorJourneyOrigin, `/${locale}/studio`, owner);

  const proposalMarker = `proposal-${run}`;
  const privateMarker = `private-${run}`;
  const queryToken = `t4search${run}`;
  const proposal = proposalFor(city, proposalMarker);
  const imported = await createImportedGuide(page, harness, owner, locale, city, proposal);
  const guideId = imported.guideId;
  const stopIds = imported.stopIds;
  const authoredTitle = `Private evidence boundary ${run} ${queryToken}`;
  const authoredSummary = `Authored public summary ${run}`;
  const authoredPayload: DraftPayload = {
    title: authoredTitle,
    city: city.destinationName,
    summary: authoredSummary,
    content: {
      days: [{
        offset: 0,
        title: '',
        stops: [
          {
            walkStopId: stopIds[0], title: 'Authored gate one',
            description: 'Take the north entrance to the temple grounds.',
            placeId: city.places[0].id, startMinuteOfDay: 600, durationMinutes: 45,
          },
          {
            walkStopId: stopIds[1], title: 'Authored gate two',
            description: 'Finish beside the east garden.',
            placeId: city.places[1].id, startMinuteOfDay: 720, durationMinutes: 45,
          },
        ],
      }],
    },
  };
  const edited = await harness.api(page, owner, 'PUT', `/api/creator/guides/${guideId}`, {
    expectedRevision: 1, requestId: randomUUID(), payload: authoredPayload,
  });
  expect(edited.status).toBe(200);
  expect(edited.body?.data?.revision).toBe(2);
  const publicSourceUrl = placeReference(city.places[0]);
  const sources = await harness.api(page, owner, 'PUT', `/api/creator/guides/${guideId}/sources`, {
    sources: [{title: 'Authored public source', url: publicSourceUrl}],
  });
  expect(sources.status).toBe(200);
  const statement = 'I wrote this synthetic acceptance guide and confirm permission to publish its authored stops and summary.';
  const attest = await harness.api(page, owner, 'POST', `/api/creator/guides/${guideId}/draft-attest`, {
    expectedRevision: 2, rightsBasis: 'licensed', statement,
  });
  expect(attest.status).toBe(201);
  const publish = await harness.api(page, owner, 'POST', `/api/creator/guides/${guideId}/publish`, {
    expectedRevision: 2, requestId: randomUUID(),
  });
  expect(publish.status).toBe(200);
  expect(publish.body?.data?.snapshot?.version).toBe(1);
  const publishedDraftRevision = harness.inspectGuide(guideId).draft!.revision;
  expect(publishedDraftRevision).toBeGreaterThan(2);

  const traveller = await harness.createTraveller('privacy');
  const travellerSession = await newLocalPage(browser, viewport);
  try {
    await signIn(travellerSession.page, creatorJourneyOrigin, `/${locale}/trips`, traveller);
    const tripCreate = await harness.api(travellerSession.page, traveller, 'POST', '/api/trips', {
      requestId: randomUUID(),
      input: {title: `Privacy trip ${run}`, timezone: city.timezone, startDate: null},
    });
    expect(tripCreate.status).toBe(201);
    const tripId = assertUuid(tripCreate.body!.data.id);
    const adopt = await harness.api(travellerSession.page, traveller, 'POST',
      `/api/trips/${tripId}/adopt`, {
        guideId, version: 1, expectedRevision: tripCreate.body!.data.revision, requestId: randomUUID(),
      });
    expect(adopt.status).toBe(200);
    const capture = () => capturePublicSurfaces({
      request, harness, guideId, city, locale, query: queryToken,
      travellerPage: travellerSession.page, traveller, tripId,
    });
    const before = await capture();
    expect(before.guideStatus).toBe(200);
    expect(before.guide.ok).toBe(true);
    expect(before.guide.data).toMatchObject({
      kind: 'itinerary', id: guideId, version: 1, title: authoredTitle,
    });
    expect(before.guide.data.days[0].stops.map((stop: any) => stop.title))
      .toEqual(['Authored gate one', 'Authored gate two']);
    expect(before.guide.data.days[0].stops.map((stop: any) => stop.placeId))
      .toEqual(city.places.map(place => place.id));
    expect(before.honestyStatus).toBe(200);
    expect(before.honesty.data).toMatchObject({
      id: guideId, status: 'attested', sourceCount: 1,
      rightsBasis: 'licensed', latestAttestedVersion: 1,
    });
    expect(before.matchedStatus).toBe(200);
    expect(before.matched.ok).toBe(true);
    const matchedItem = before.matched.data.items.find((item: any) => item.id === guideId);
    expect(matchedItem).toBeTruthy();
    expect([...matchedItem.match.matchedPlaceIds].sort())
      .toEqual([...city.places.map(place => place.id)].sort());
    expect(before.catalogStatus).toBe(200);
    expect(before.catalog.status).toBe('ready');
    expect(before.catalog.items.some((item: any) => item.id === guideId)).toBe(true);
    expect(before.mcpStatus).toBe(200);
    expect(before.mcp.error).toBeUndefined();
    expect(before.mcp.result?.isError).not.toBe(true);
    expect(before.mcp.result.structuredContent).toEqual(before.catalog);
    expect(before.tripStatus).toBe(200);
    expect(before.trip?.ok).toBe(true);
    expect(before.trip!.data.days[0].stops.map((stop: any) => stop.title))
      .toEqual(['Authored gate one', 'Authored gate two']);
    expect(before.htmlStatus).toBe(200);
    expect(before.html).toContain(authoredTitle);

    const itemIds = [randomUUID(), randomUUID(), randomUUID()];
    const privateItems = [
      {
        id: itemIds[0], basis: 'own', title: `Own ${privateMarker}`,
        note: `Private own observations ${privateMarker}`, stopIds: [...stopIds].sort(),
        importedStopIndex: 0,
      },
      {
        id: itemIds[1], basis: 'licensed', title: `Licensed ${privateMarker}`,
        note: `Private licensed notes ${privateMarker}`,
        rightsNote: `Rights note ${privateMarker}`, stopIds: [],
      },
      {
        id: itemIds[2], basis: 'reference', title: `Reference ${privateMarker}`,
        note: `Private reference notes ${privateMarker}`,
        url: `https://example.test/${privateMarker}`, stopIds: [],
      },
    ];
    const saved = await harness.api(page, owner, 'PUT', `/api/creator/guides/${guideId}/completion`, {
      expectedRevision: 0, requestId: randomUUID(), items: privateItems, dismissedImportStops: [1],
    });
    expect(saved.status).toBe(200);
    expect(saved.body?.data?.revision).toBe(1);
    const savedState = harness.inspectGuide(guideId);
    expect(savedState.completion).toMatchObject({revision: 1, dismissedImportStops: [1]});
    expect(savedState.completion?.items).toHaveLength(3);

    const after = await capture();
    expect(after.guide).toEqual(before.guide);
    expect(after.honesty).toEqual(before.honesty);
    expect(after.matched).toEqual(before.matched);
    expect(after.catalog).toEqual(before.catalog);
    expect(after.mcp).toEqual(before.mcp);
    expect(after.trip).toEqual(before.trip);
    expect(after.htmlStatus).toBe(200);
    const forbidden = [
      privateMarker, proposalMarker, ...itemIds,
      ...privateItems.flatMap(item => [item.title, item.note,
        ...('rightsNote' in item ? [item.rightsNote] : []),
        ...('url' in item ? [item.url] : [])]).filter((value): value is string => typeof value === 'string'),
    ].filter((value): value is string => typeof value === 'string');
    for (const surface of [before.guide, before.honesty, before.matched, before.catalog, before.mcp, before.trip]) {
      assertPrivateMaterialAbsent(surface, forbidden);
    }
    assertPrivateMaterialAbsent(before.html, forbidden);

    await openEditor(page, locale, guideId);
    const ui = completionUi(page, locale);
    const editor = editorUi(page, locale);
    await expect(ui.panel).toBeVisible({timeout: 30_000});
    await ui.revision(1);
    await expect(ui.notes.getByRole('article')).toHaveCount(3);
    const ownerImport = await harness.apiData(page, owner, 'GET',
      `/api/creator/guides/${guideId}/proposal-import`);
    expect(JSON.stringify(ownerImport)).toContain(proposalMarker);
    await editor.previewButton.click();
    await expect(editor.preview).toBeVisible();
    const previewText = await editor.preview.innerText();
    expect(previewText).toContain(authoredTitle);
    expect(previewText).toContain('Take the north entrance to the temple grounds.');
    for (const token of forbidden) expect(previewText).not.toContain(token);
    expect(previewText).not.toMatch(/rightsNote|dismissedImportStops|importedStopIndex/);

    const otherSession = await newLocalPage(browser, viewport);
    try {
      await signIn(otherSession.page, creatorJourneyOrigin, `/${locale}/studio`, other);
      const deniedReads = [
        ['GET', `/api/creator/guides/${guideId}`, 404],
        ['GET', `/api/creator/guides/${guideId}/completion`, 404],
        ['PUT', `/api/creator/guides/${guideId}/completion`, 404,
          {expectedRevision: 1, requestId: randomUUID(), items: [], dismissedImportStops: []}],
        ['GET', `/api/creator/guides/${guideId}/proposal-import`, 200],
        ['GET', `/api/creator/guides/${guideId}/honesty`, 404],
        ['PUT', `/api/creator/guides/${guideId}/sources`, 404, {sources: []}],
        ['POST', `/api/creator/guides/${guideId}/draft-attest`, 404,
          {expectedRevision: publishedDraftRevision, rightsBasis: 'original', statement}],
        ['POST', `/api/creator/guides/${guideId}/publish`, 403,
          {expectedRevision: publishedDraftRevision, requestId: randomUUID()}],
      ] as const;
      for (const [method, path, expected, data] of deniedReads) {
        const result = await harness.api(otherSession.page, other, method, path, data);
        expect(result.status, `${method} ${path.split('/').at(-1)}`).toBe(expected);
        if (method === 'GET' && path.endsWith('/proposal-import')) {
          expect(result.body?.ok).toBe(true);
          expect(result.body?.data).toBeNull();
        } else {
          expect(result.body?.ok).toBe(false);
        }
      }
      const otherList = await harness.api(otherSession.page, other, 'GET', '/api/creator/guides');
      expect(otherList.status).toBe(200);
      expect(otherList.body?.data?.items?.map((item: any) => item.id)).not.toContain(guideId);
      await openEditor(otherSession.page, locale, guideId);
      await expect(otherSession.page.getByText(t('Guide not found.', '找不到攻略。'), {exact: true}))
        .toBeVisible({timeout: 30_000});
      expect(await otherSession.page.locator('body').innerText()).not.toContain(privateMarker);
    } finally {
      await otherSession.context.close();
    }

    const revokedSession = await newLocalPage(browser, viewport);
    let revokedGuideId: string;
    const revMarker = `revoked-${run}`;
    try {
      await signIn(revokedSession.page, creatorJourneyOrigin, `/${locale}/studio`, revokedCreator);
      const revokedGuide = await createManualGuide(revokedSession.page, harness, revokedCreator, {
        title: `Revoked ${run}`,
        city: city.destinationName,
        summary: 'Revoked synthetic private draft.',
        stops: [{title: 'Revoked stop', description: 'Revoked stop description.', placeId: city.places[0].id}],
      });
      revokedGuideId = revokedGuide.guideId;
      const seeded = await harness.api(revokedSession.page, revokedCreator, 'PUT',
        `/api/creator/guides/${revokedGuideId}/completion`, {
          expectedRevision: 0, requestId: randomUUID(),
          items: [{id: randomUUID(), basis: 'own', title: `Revoked ${revMarker}`,
            note: `Revoked private ${revMarker}`, stopIds: []}],
          dismissedImportStops: [],
        });
      expect(seeded.status).toBe(200);
      await harness.setCreatorStatus(revokedCreator, 'suspended');
      const revokedChecks = [
        ['GET', '/api/creator/profile', 403],
        ['GET', `/api/creator/guides/${revokedGuideId}`, 403],
        ['GET', `/api/creator/guides/${revokedGuideId}/completion`, 403],
        ['PUT', `/api/creator/guides/${revokedGuideId}/completion`, 403,
          {expectedRevision: 1, requestId: randomUUID(), items: [], dismissedImportStops: []}],
        ['GET', `/api/creator/guides/${revokedGuideId}/proposal-import`, 403],
        ['GET', `/api/creator/guides/${revokedGuideId}/honesty`, 403],
        ['GET', '/api/creator/guides', 403],
        ['POST', `/api/creator/guides/${revokedGuideId}/publish`, 403,
          {expectedRevision: 1, requestId: randomUUID()}],
      ] as const;
      for (const [method, path, expected, data] of revokedChecks) {
        const result = await harness.api(revokedSession.page, revokedCreator, method, path, data);
        expect(result.status, `suspended ${method} ${path.split('/').at(-1)}`).toBe(expected);
        expect(result.body?.ok).toBe(false);
        expect(result.body?.code).toBe('FORBIDDEN');
      }
      await revokedSession.page.goto(creatorJourneyOrigin + `/${locale}/studio/guides/${revokedGuideId}/edit`);
      await waitForClientReady(revokedSession.page);
      await expect(revokedSession.page.getByRole('alert').filter({
        hasText: t('Your account cannot access this work. Check your current role or contact support.',
          '此帳戶未能存取這項工作。請核對目前權限或聯絡支援。'),
      })).toBeVisible({timeout: 30_000});
      const revokedBody = await revokedSession.page.locator('body').innerText();
      expect(revokedBody).not.toContain(revMarker);
      expect(revokedBody).not.toContain(`Revoked ${run}`);
    } finally {
      await revokedSession.context.close();
    }

    for (const [method, path, expected, data] of [
      ['GET', `/api/creator/guides/${guideId}`, 401],
      ['GET', `/api/creator/guides/${guideId}/completion`, 401],
      ['PUT', `/api/creator/guides/${guideId}/completion`, 401,
        {expectedRevision: 1, requestId: randomUUID(), items: [], dismissedImportStops: []}],
      ['GET', `/api/creator/guides/${guideId}/proposal-import`, 401],
      ['GET', `/api/creator/guides/${guideId}/honesty`, 401],
      ['POST', `/api/creator/guides/${guideId}/publish`, 401,
        {expectedRevision: publishedDraftRevision, requestId: randomUUID()}],
    ] as const) {
      const response = await request.fetch(creatorJourneyOrigin + path, {
        method, headers: {Origin: creatorJourneyOrigin},
        ...(data === undefined ? {} : {data: data as never}), maxRedirects: 0,
      });
      expect(response.status(), `unsigned ${method} ${path.split('/').at(-1)}`).toBe(expected);
      expect((await response.json()).code).toBe('AUTH_REQUIRED');
    }
    const unsignedGuide = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}`);
    expect(unsignedGuide.status()).toBe(200);
    expect(JSON.stringify(await unsignedGuide.json())).not.toContain(privateMarker);
    const unsignedDraft = await request.get(creatorJourneyOrigin + `/api/guides/${revokedGuideId}`);
    expect(unsignedDraft.status()).toBe(404);
    expect(JSON.stringify(await unsignedDraft.json())).not.toContain(revMarker);

    const signedOut = await newLocalPage(browser, viewport, {signedOut: true});
    try {
      await signedOut.page.goto(creatorJourneyOrigin + `/${locale}/studio/guides/${guideId}/edit`);
      await expect(signedOut.page).toHaveURL(/\/sign-in\?/);
      expect(await signedOut.page.locator('body').innerText()).not.toContain(privateMarker);
    } finally {
      await signedOut.context.close();
    }

    await page.goto(creatorJourneyOrigin + `/${locale}/me`);
    await waitForClientReady(page);
    const signOut = page.getByRole('button', {name: t('Sign out', '登出'), exact: true});
    await expect(signOut).toBeVisible();
    await signOut.click();
    await page.waitForURL(url => url.origin === creatorJourneyOrigin && url.pathname === `/${locale}`,
      {timeout: 30_000});
    await signIn(page, creatorJourneyOrigin, `/${locale}/studio/guides/${guideId}/edit`, other);
    await expect(page.getByText(t('Guide not found.', '找不到攻略。'), {exact: true}))
      .toBeVisible({timeout: 30_000});
    expect(await page.locator('body').innerText()).not.toContain(privateMarker);
    expect(await page.locator('body').innerText()).not.toContain(authoredTitle);
    if (viewport.name === 'mobile') await expectNoOverflow(page, 'switched owner editor');
  } finally {
    await travellerSession.context.close();
  }
}

async function runPublicationAndRestrictionScenario({
  page, request, browser, context, harness, locale, viewport,
}: {
  page: Page; request: APIRequestContext; browser: Browser;
  context: import('@playwright/test').BrowserContext; harness: CreatorHarness;
  locale: Locale; viewport: ViewportSpec;
}) {
  const t = localeText(locale);
  const run = suffix();
  const city = locale === 'en' ? harness.journey.nara : harness.journey.westKowloon;
  const owner = await harness.createReadyCreator('publisher');
  const traveller = await harness.createTraveller('publisher');
  await signIn(page, creatorJourneyOrigin, `/${locale}/studio`, owner);
  const privateMarker = `published-${run}`;
  const statement = 'I wrote this synthetic acceptance guide and confirm permission to publish every included stop.';
  const created = await createManualGuide(page, harness, owner, {
    title: `Manual guide ${run}`,
    city: city.destinationName,
    summary: `Authored manual summary ${run}`,
    stops: [
      {
        title: 'Authored stop one', description: 'Enter from the main gate.',
        placeId: city.places[0].id, startMinuteOfDay: 600, durationMinutes: 45,
      },
      {
        title: 'Authored stop two', description: 'Continue along the courtyard.',
        placeId: city.places[1].id, startMinuteOfDay: 720, durationMinutes: 45,
      },
    ],
  });
  const guideId = created.guideId;
  await openEditor(page, locale, guideId);
  const ui = completionUi(page, locale);
  const editor = editorUi(page, locale);
  await expect(ui.panel).toBeVisible({timeout: 30_000});
  await ui.revision(0);

  await ui.add.click();
  await ui.fill('Private source notes', `${privateMarker} private licensed note`, 'licensed');
  await ui.form.getByRole('checkbox').first().check();
  await ui.field(t('Rights note', '權利說明')).fill(`${privateMarker} permission`);
  await ui.saveEvidence.click();
  await ui.saved(1);
  expect(harness.inspectGuide(guideId).completion?.items[0]).toMatchObject({
    basis: 'licensed', rightsNote: `${privateMarker} permission`,
    stopIds: [created.stopIds[0]],
  });
  expect((await request.get(creatorJourneyOrigin + `/api/guides/${guideId}`)).status()).toBe(404);

  await editor.publish.click();
  let confirmation = editor.confirm('publish');
  await expect(confirmation).toBeVisible();
  let confirmButton = confirmation.getByRole('button', {
    name: t('Confirm publication now', '確認現在發布'), exact: true,
  });
  await expect(confirmButton).toBeDisabled();
  await confirmation.getByRole('checkbox').check();
  await expect(confirmButton).toBeEnabled();
  const missingAttestation = page.waitForResponse(response =>
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/publish` &&
    response.status() === 409);
  await confirmButton.click();
  expect((await missingAttestation).status()).toBe(409);
  await expect(page.getByText(
    t('Record a rights attestation for this saved draft before publishing.',
      '發布前請為此已保存草稿記錄作者權利聲明。'), {exact: true})).toBeVisible();
  expect(harness.inspectGuide(guideId).guide?.status).toBe('draft');
  expect(harness.inspectGuide(guideId).versions).toEqual([]);

  let attestation = confirmation.getByTestId('draft-attestation');
  await attestation.getByTestId('draft-attestation-rights').selectOption('licensed');
  await attestation.getByTestId('draft-attestation-statement').fill(statement);
  const missingSource = page.waitForResponse(response =>
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/draft-attest` &&
    response.status() === 422);
  await attestation.getByTestId('draft-attestation-submit').click();
  expect((await missingSource).status()).toBe(422);
  await expect(attestation.getByTestId('draft-attestation-error')).toHaveAttribute('data-reason', 'source');
  expect(harness.inspectGuide(guideId).attestations).toEqual([]);
  expect(harness.inspectGuide(guideId).guide?.sourceRefs).toEqual([]);
  await confirmation.getByRole('button', {name: t('Cancel', '取消'), exact: true}).click();
  await expect(confirmation).toHaveCount(0);

  const statusPanel = page.getByTestId('creator-content-status');
  await expect(statusPanel.getByTestId('creator-status-chip')).toHaveAttribute('data-status', 'unverified');
  await expect(statusPanel.getByTestId('creator-source-add')).toBeEnabled();
  await statusPanel.getByTestId('creator-source-add').click();
  const sourceTitle = 'Authored public source';
  const sourceUrl = placeReference(city.places[0]);
  await statusPanel.getByTestId('creator-source-title-0').fill(sourceTitle);
  await statusPanel.getByTestId('creator-source-url-0').fill(sourceUrl);
  const sourceSaved = page.waitForResponse(response =>
    response.request().method() === 'PUT' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/sources` &&
    response.status() === 200);
  await statusPanel.getByTestId('creator-sources-save').click();
  await sourceSaved;
  await expect(statusPanel.getByTestId('creator-source-title-0')).toHaveValue(sourceTitle);
  expect(harness.inspectGuide(guideId).guide?.sourceRefs).toEqual([{title: sourceTitle, url: sourceUrl}]);

  await editor.publish.click();
  confirmation = editor.confirm('publish');
  await expect(confirmation).toBeVisible();
  attestation = confirmation.getByTestId('draft-attestation');
  await attestation.getByTestId('draft-attestation-rights').selectOption('licensed');
  await attestation.getByTestId('draft-attestation-statement').fill(statement);
  const attested = page.waitForResponse(response =>
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/draft-attest` &&
    response.status() === 201);
  await attestation.getByTestId('draft-attestation-submit').click();
  await attested;
  await expect(attestation.getByTestId('draft-attestation-recorded')).toBeVisible();
  await expect(ui.panel).toContainText(attestationSummary(locale, 1, 'recorded'));
  confirmButton = confirmation.getByRole('button', {
    name: t('Confirm publication now', '確認現在發布'), exact: true,
  });
  await expect(confirmButton).toBeDisabled();
  await confirmation.getByRole('checkbox').check();
  await expect(confirmButton).toBeEnabled();
  const publishedResponse = page.waitForResponse(response =>
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname === `/api/creator/guides/${guideId}/publish` &&
    response.status() === 200);
  await confirmButton.click();
  expect((await publishedResponse).status()).toBe(200);
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByRole('link', {
    name: t('View published guide', '查看已發布攻略'), exact: true,
  })).toBeVisible();
  if (viewport.name === 'mobile') await expectNoOverflow(page, 'manual publication editor');

  const publishedState = harness.inspectGuide(guideId);
  expect(publishedState.guide?.status).toBe('published');
  expect(publishedState.guide?.publishedVersion).toBe(1);
  expect(publishedState.guide?.sourceRefs).toEqual([{title: sourceTitle, url: sourceUrl}]);
  expect(publishedState.versions).toHaveLength(1);
  expect(publishedState.versions[0].content.days[0].stops.map((stop: any) => stop.title))
    .toEqual(['Authored stop one', 'Authored stop two']);
  expect(publishedState.versions[0].content.days[0].stops.map((stop: any) => stop.placeId))
    .toEqual(city.places.map(place => place.id));
  expect(publishedState.versionAttestations).toHaveLength(1);
  expect(publishedState.versionAttestations[0]).toMatchObject({
    version: 1, rightsBasis: 'licensed', attesterId: owner.id,
  });
  expect(JSON.stringify(publishedState.versions)).not.toContain(privateMarker);
  expect(JSON.stringify(publishedState.versions)).not.toContain('rightsNote');

  const publicGuideResponse = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}`);
  expect(publicGuideResponse.status()).toBe(200);
  const publicGuide = await publicGuideResponse.json();
  expect(publicGuide.ok).toBe(true);
  expect(publicGuide.data.kind).toBe('itinerary');
  expect(publicGuide.data.version).toBe(1);
  expect(publicGuide.data.title).toBe(`Manual guide ${run}`);
  expect(publicGuide.data.days[0].stops.map((stop: any) => stop.title))
    .toEqual(['Authored stop one', 'Authored stop two']);
  expect(publicGuide.data.days[0].stops.map((stop: any) => stop.placeId))
    .toEqual(city.places.map(place => place.id));
  expect(JSON.stringify(publicGuide)).not.toContain(privateMarker);
  const publicHonestyResponse = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}/honesty`);
  expect(publicHonestyResponse.status()).toBe(200);
  const publicHonesty = await publicHonestyResponse.json();
  expect(publicHonesty).toMatchObject({
    ok: true,
    data: {
      id: guideId, status: 'attested', sourceCount: 1, rightsBasis: 'licensed',
      latestAttestedVersion: 1, synthetic: false,
    },
  });
  expect(publicHonesty.data.attestedAt).toBeTruthy();
  expect(JSON.stringify(publicHonesty)).not.toContain(privateMarker);
  expect(JSON.stringify(publicHonesty)).not.toContain('rightsNote');

  const matchedResponse = await request.post(journeyOrigins.matching + '/api/public-guides/matched', {
    data: {
      cityId: city.cityId, destinationId: city.destinationId,
      placeIds: city.places.map(place => place.id),
    },
  });
  expect(matchedResponse.status()).toBe(200);
  const matched = await matchedResponse.json();
  expect(matched.ok).toBe(true);
  const matchedGuide = matched.data.items.find((item: any) => item.id === guideId);
  expect(matchedGuide).toBeTruthy();
  expect([...matchedGuide.match.matchedPlaceIds].sort())
    .toEqual([...city.places.map(place => place.id)].sort());

  const travellerSession = await newLocalPage(browser, viewport);
  let studioPage: Page | undefined;
  let studioPublishTab: Page | undefined;
  try {
    await signIn(travellerSession.page, creatorJourneyOrigin, `/${locale}/trips`, traveller);
    const tripCreate = await harness.api(travellerSession.page, traveller, 'POST', '/api/trips', {
      requestId: randomUUID(),
      input: {title: `Adoption trip ${run}`, timezone: city.timezone, startDate: null},
    });
    expect(tripCreate.status).toBe(201);
    const tripId = assertUuid(tripCreate.body!.data.id);
    const adopt = await harness.api(travellerSession.page, traveller, 'POST',
      `/api/trips/${tripId}/adopt`, {
        guideId, version: 1, expectedRevision: tripCreate.body!.data.revision, requestId: randomUUID(),
      });
    expect(adopt.status).toBe(200);
    const tripBefore = await harness.api(travellerSession.page, traveller, 'GET', `/api/trips/${tripId}`);
    expect(tripBefore.status).toBe(200);
    expect(tripBefore.body!.data.days[0].stops.map((stop: any) => stop.title))
      .toEqual(['Authored stop one', 'Authored stop two']);
    expect(JSON.stringify(tripBefore.body!.data)).not.toContain(privateMarker);

    const withdrawResponse = page.waitForResponse(response =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === `/api/creator/guides/${guideId}/withdraw` &&
      response.status() === 200);
    await page.getByRole('button', {name: t('Withdraw adoption', '撤回套用'), exact: true}).click();
    await withdrawResponse;
    await expect(page.getByText(
      t('New adoptions withdrawn; traveller notes retained.', '已撤回新套用，旅人筆記保留。'),
      {exact: true})).toBeVisible();
    expect(harness.inspectGuide(guideId).versions[0].withdrawnAt).toBeTruthy();
    const tripWithdrawn = await harness.api(travellerSession.page, traveller, 'GET', `/api/trips/${tripId}`);
    expect(tripWithdrawn.status).toBe(200);
    expect(tripWithdrawn.body!.data.days[0].stops.map((stop: any) => stop.source?.withdrawn))
      .toEqual([true, true]);
    expect(tripWithdrawn.body!.data.days[0].stops.map((stop: any) => stop.title))
      .toEqual(['Authored stop one', 'Authored stop two']);
    const withdrawnPublic = await request.get(creatorJourneyOrigin + `/api/guides/${guideId}`);
    expect(withdrawnPublic.status()).toBe(200);
    const withdrawnPublicBody = await withdrawnPublic.json();
    expect(withdrawnPublicBody.data).toMatchObject({
      kind: 'summary', id: guideId, title: `Manual guide ${run}`,
    });
    const matchedWithdrawn = await (await request.post(journeyOrigins.matching + '/api/public-guides/matched', {
      data: {
        cityId: city.cityId, destinationId: city.destinationId,
        placeIds: city.places.map(place => place.id),
      },
    })).json();
    expect(JSON.stringify(matchedWithdrawn)).not.toContain(guideId);

    await page.getByRole('button', {name: t('Unpublish guide', '下架攻略'), exact: true}).click();
    const unpublishConfirm = editor.confirm('unpublish');
    await expect(unpublishConfirm).toBeVisible();
    await unpublishConfirm.getByRole('checkbox').check();
    const unpublishResponse = page.waitForResponse(response =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === `/api/creator/guides/${guideId}/unpublish` &&
      response.status() === 200);
    await unpublishConfirm.getByRole('button', {
      name: t('Confirm unpublish now', '確認現在下架'), exact: true,
    }).click();
    await unpublishResponse;
    await expect(page.getByText(
      t('Guide unpublished. Existing reader copies keep their private notes; versions and edit history are preserved.',
        '攻略已下架。既有旅人副本保留私人筆記；版本及編輯紀錄仍然保留。'), {exact: true})).toBeVisible();
    expect(harness.inspectGuide(guideId).guide?.status).toBe('draft');
    expect((await request.get(creatorJourneyOrigin + `/api/guides/${guideId}`)).status()).toBe(404);
    expect((await request.get(creatorJourneyOrigin + `/api/guides/${guideId}/honesty`)).status()).toBe(404);
    const matchedUnpublished = await (await request.post(journeyOrigins.matching + '/api/public-guides/matched', {
      data: {
        cityId: city.cityId, destinationId: city.destinationId,
        placeIds: city.places.map(place => place.id),
      },
    })).json();
    expect(JSON.stringify(matchedUnpublished)).not.toContain(guideId);

    const studioGuideId = randomUUID();
    harness.registerGuide(studioGuideId, true);
    const threadId = randomUUID();
    const sourceId = randomUUID();
    const artifactId = randomUUID();
    const blockId = randomUUID();
    const preparationId = randomUUID();
    const domainRequestId = randomUUID();
    const studioMarker = `studio-private-${run}`;
    const studioCommand = async (
      targetId: string, expectedRevision: number, kind: string, data: Record<string, unknown>,
    ) => {
      const response = await harness.api(page, owner, 'POST', '/api/studio/commands', {
        requestId: randomUUID(), expectedRevision, payload: {targetId, kind, data},
      });
      expect(response.status, `studio ${kind}`).toBe(200);
      expect(response.body?.ok).toBe(true);
      return response.body!.data as Record<string, any>;
    };
    await studioCommand(threadId, 0, 'createThread', {
      title: `Task 4 source brief ${run}`, topic: 'creation', templateId: 'C1',
    });
    const sourceResult = await studioCommand(sourceId, 0, 'saveSource', {
      threadId, title: `Own source ${run}`,
      text: `Own authored source text ${run}`, rights: 'own', attested: true,
    });
    const sourceSnapshot = sourceResult.data;
    await studioCommand(artifactId, 0, 'saveArtifact', {
      threadId,
      brief: {
        id: artifactId, threadId, revision: 0,
        title: `Studio bound route ${run}`, city: city.destinationName,
        summary: `Studio authored summary ${run}`,
        blocks: [{
          id: blockId, title: 'Own stop', text: 'Own authored stop description.',
          intendedUse: 'public-candidate',
          sources: [{
            sourceId, version: sourceSnapshot.version,
            aclVersion: sourceSnapshot.aclVersion, hash: sourceSnapshot.hash,
          }],
        }],
      },
    });
    const preparation = await studioCommand(preparationId, 0, 'prepareGuideSave', {
      artifactId, artifactRevision: 1, guideId: studioGuideId,
      expectedGuideRevision: 0, domainRequestId, selectedBlockIds: [blockId], confirmed: true,
    });
    const handoff = preparation.data;
    const studioSaved = await harness.api(page, owner, 'PUT', `/api/creator/guides/${studioGuideId}`, {
      expectedRevision: 0, requestId: domainRequestId, payload: handoff.payload,
    });
    expect(studioSaved.status).toBe(200);
    expect(studioSaved.body?.data?.revision).toBe(1);
    expect(studioSaved.body?.data?.studio).toMatchObject({
      artifactId, artifactRevision: 1, threadId, sourceCount: 1, restricted: false,
    });
    expect(harness.inspectGuide(studioGuideId).studioBinding).not.toBeNull();
    const studioInitial = harness.inspectGuide(studioGuideId);
    expect(studioInitial.studioBinding?.threadId).toBe(threadId);
    expect(studioInitial.draft?.revision).toBe(1);

    const studio = await context.newPage();
    studioPage = studio;
    await studio.setViewportSize({width: viewport.width, height: viewport.height});
    await openEditor(studio, locale, studioGuideId);
    const studioUi = completionUi(studio, locale);
    const studioEditor = editorUi(studio, locale);
    await expect(studioEditor.root.getByRole('link', {
      name: t('Open source brief', '開啟來源 brief'), exact: true,
    })).toHaveAttribute('href', `/${locale}/workroom/t/${threadId}`);
    await expect(studioUi.panel).toBeVisible({timeout: 30_000});
    await studioUi.revision(0);
    await studioUi.add.click();
    await studioUi.fill('Studio private note', studioMarker, 'own');
    await studioUi.saveEvidence.click();
    await studioUi.saved(1);
    expect(harness.inspectGuide(studioGuideId).completion?.revision).toBe(1);

    const publishTab = await context.newPage();
    studioPublishTab = publishTab;
    await publishTab.setViewportSize({width: viewport.width, height: viewport.height});
    await openEditor(publishTab, locale, studioGuideId);
    const publishUi = completionUi(publishTab, locale);
    const publishEditor = editorUi(publishTab, locale);
    await expect(publishEditor.root.getByRole('link', {
      name: t('Open source brief', '開啟來源 brief'), exact: true,
    })).toHaveAttribute('href', `/${locale}/workroom/t/${threadId}`);
    await expect(publishUi.panel).toBeVisible({timeout: 30_000});
    await publishUi.revision(1);

    const restricted = await studioCommand(sourceId, 1, 'restrictSource', {});
    expect(restricted.revision).toBe(2);
    expect(restricted.data?.status).toBe('restricted');
    const restrictedSource = harness.inspectStudioSource(sourceId);
    expect(restrictedSource).toMatchObject({
      status: 'restricted', version: 2, aclVersion: 2, ownerId: owner.id, threadId,
    });
    const afterRestriction = harness.inspectGuide(studioGuideId);
    expect(afterRestriction.draft?.revision).toBe(1);
    expect(afterRestriction.versions).toEqual([]);
    expect(afterRestriction.studioBinding?.sourceRefs?.[0]?.sourceId).toBe(sourceId);

    const deniedRead = await harness.api(page, owner, 'GET', `/api/creator/guides/${studioGuideId}`);
    expect(deniedRead.status).toBe(403);
    const deniedStudioContext = await harness.api(page, owner, 'GET',
      `/api/studio/guides/${studioGuideId}`);
    expect(deniedStudioContext.status).toBe(403);
    expect(deniedStudioContext.body?.code).toBe('RESTRICTED');
    const ownerList = await harness.api(page, owner, 'GET', '/api/creator/guides');
    expect(ownerList.status).toBe(403);
    expect(ownerList.body?.ok).toBe(false);
    expect((await request.get(creatorJourneyOrigin + `/api/guides/${studioGuideId}`)).status()).toBe(404);
    const directStudioPublish = await harness.api(page, owner, 'POST',
      `/api/creator/guides/${studioGuideId}/publish`, {
        expectedRevision: 1, requestId: randomUUID(),
      });
    expect(directStudioPublish.status).toBe(403);

    await studioEditor.saveDraft.click();
    let studioConfirm = studioEditor.confirm('save');
    await expect(studioConfirm).toBeVisible();
    await expect(studioConfirm.getByRole('heading', {
      name: t('Confirm private draft save', '確認私人草稿保存'), exact: true,
    })).toBeVisible();
    await studioConfirm.getByRole('checkbox').check();
    const studioPosts: string[] = [];
    const observeStudioPost = (request: import('@playwright/test').Request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/studio/commands') {
        studioPosts.push(request.url());
      }
    };
    studio.on('request', observeStudioPost);
    const deniedSave = studio.waitForResponse(response =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === `/api/studio/guides/${studioGuideId}` &&
      response.status() === 403);
    await studioConfirm.getByRole('button', {name: t('Confirm save', '確認保存'), exact: true}).click();
    await deniedSave;
    const deniedText = t('Account or source access changed. Reload and select permitted sources.',
      '帳戶或來源權限已改變，請重新載入並選擇有權使用的資料。');
    await expect(studio.getByText(deniedText, {exact: true})).toBeVisible();
    await expect(studio.locator('body')).not.toContainText(studioMarker);
    expect(studioPosts).toEqual([]);
    studio.off('request', observeStudioPost);

    await publishEditor.publish.click();
    studioConfirm = publishEditor.confirm('publish');
    await expect(studioConfirm).toBeVisible();
    await studioConfirm.getByRole('checkbox').check();
    const deniedPublish = publishTab.waitForResponse(response =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/studio/commands' &&
      response.status() === 403);
    await studioConfirm.getByRole('button', {
      name: t('Confirm publication now', '確認現在發布'), exact: true,
    }).click();
    await deniedPublish;
    await expect(publishTab.getByText(deniedText, {exact: true})).toBeVisible();
    await expect(publishTab.locator('body')).not.toContainText(studioMarker);
    const studioFinal = harness.inspectGuide(studioGuideId);
    expect(studioFinal.guide?.status).toBe('draft');
    expect(studioFinal.draft?.revision).toBe(1);
    expect(studioFinal.versions).toEqual([]);
    expect(studioFinal.tombstone).toBe(false);
  } finally {
    await studioPage?.close();
    await studioPublishTab?.close();
    await travellerSession.context.close();
  }
}

for (const locale of locales) {
  for (const viewport of viewports) {
    const label = `${locale} ${viewport.name}`;
    test(`starter inventory and structured proposal create private guides (${label})`, async ({
      page, request, browser, harness,
    }) => {
      test.setTimeout(360_000);
      await page.setViewportSize({width: viewport.width, height: viewport.height});
      await runStarterAndProposalScenario({page, request, browser, harness, locale, viewport});
    });

    test(`completion editor preserves identities, references and attestation scope (${label})`, async ({
      page, request, harness,
    }) => {
      test.setTimeout(420_000);
      await page.setViewportSize({width: viewport.width, height: viewport.height});
      await runCompletionAndReferencesScenario({page, request, harness, locale, viewport});
    });

    test(`two tabs, lost completion acknowledgement and failed owner reads recover safely (${label})`, async ({
      page, context, harness,
    }) => {
      test.setTimeout(420_000);
      await page.setViewportSize({width: viewport.width, height: viewport.height});
      await runConcurrencyAndRecoveryScenario({page, context, harness, locale, viewport});
    });

    test(`private evidence stays out of public surfaces and owner denials hold (${label})`, async ({
      page, request, browser, harness,
    }) => {
      test.setTimeout(420_000);
      await page.setViewportSize({width: viewport.width, height: viewport.height});
      await runPrivacyAndAccessScenario({page, request, browser, harness, locale, viewport});
    });

    test(`manual publication, withdrawal and Studio source restriction (${label})`, async ({
      page, request, browser, context, harness,
    }) => {
      test.setTimeout(420_000);
      await page.setViewportSize({width: viewport.width, height: viewport.height});
      await runPublicationAndRestrictionScenario({
        page, request, browser, context, harness, locale, viewport,
      });
    });
  }
}

