import { expect, test as base, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createConnectedAccount } from './helpers/connected-pilot-fixture';
import {
  agentJourneyOrigin, createConnectedJourney, journeyOrigins, type ConnectedJourney,
} from './helpers/connected-journey';
import {
  deviceEditor, enterControl, expectNoJourneyFlowWrites, expectNoOverflow, expectReadyShelf,
  flowBaseline, openSavedDraftForEditing, trackPage, visible, waitForClientReady,
  waitForPublicShelf, workroom,
} from './helpers/connected-journey-browser';
import { runStarterFixtureSql } from './helpers/starter-fixture';

const test = base.extend({
  context: async ({ context }, provide) => {
    await context.route('**/*', route => {
      const origin = new URL(route.request().url()).origin;
      return origin === journeyOrigins.matching || origin === journeyOrigins.closed ||
        origin === agentJourneyOrigin
        ? route.fallback() : route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', socket => socket.close());
    await provide(context);
  },
});

type Locale = 'en' | 'zh-HK';
type Account = Awaited<ReturnType<typeof createConnectedAccount>>;

let journey: ConnectedJourney;
let agentDeliveryTouched = false;

test.beforeAll(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'connected-agent', 'Requires the isolated connected-agent profile');
  journey = await createConnectedJourney({ includeAgent: true });
  expect(runStarterFixtureSql("select enabled::text from kinnso_internal.runtime_flags where flag='agent_delivery';")).toBe('false');
});

test.afterAll(async () => {
  try {
    if (agentDeliveryTouched) {
      runStarterFixtureSql("update kinnso_internal.runtime_flags set enabled=false where flag='agent_delivery';");
      agentDeliveryTouched = false;
    }
  } finally {
    await journey?.cleanup();
  }
});

function guestDraftLabel(locale: Locale) {
  return workroom[locale];
}

function stopGroup(editor: ReturnType<typeof deviceEditor>, locale: Locale, position: number) {
  const label = locale === 'en' ? `Stop ${position + 1}` : locale === 'zh-HK' ? `站點 ${position + 1}` : `立ち寄り先 ${position + 1}`;
  return editor.getByRole('group', { name: label, exact: true });
}

async function guestDrafts(page: Page): Promise<any[]> {
  return await page.evaluate(async () => {
    const name = 'kinnso_guest_drafts_v1';
    const databases = await indexedDB.databases();
    if (!databases.some(database => database.name === name)) return [];
    return await new Promise<any[]>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.transaction?.abort();
        reject(new Error('Unexpected device draft schema'));
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Device draft storage is blocked'));
      request.onsuccess = () => {
        const db = request.result;
        try {
          if (!db.objectStoreNames.contains('trips')) {
            db.close();
            resolve([]);
            return;
          }
          const read = db.transaction('trips').objectStore('trips').getAll();
          read.onsuccess = () => { db.close(); resolve(read.result); };
          read.onerror = () => { db.close(); reject(read.error); };
        } catch (error) {
          db.close();
          reject(error);
        }
      };
    });
  });
}

async function accountTripCount(accountId: string) {
  const result = await journey.admin.from('trips').select('id', { count: 'exact', head: true }).eq('owner_user_id', accountId);
  expect(result.error).toBeNull();
  return result.count ?? 0;
}

async function guideCount(creatorId?: string) {
  let query = journey.admin.from('guides').select('id', { count: 'exact', head: true });
  if (creatorId) query = query.eq('creator_id', creatorId);
  const result = await query;
  expect(result.error).toBeNull();
  return result.count ?? 0;
}

async function deleteAccount(account: Account) {
  const result = await journey.admin.auth.admin.deleteUser(account.id);
  if (result.error && result.error.status !== 404) throw Error('Synthetic account cleanup failed');
}

async function revokeOwnedGrant(browser: Browser, account: Account, connectionId: string) {
  const context = await browser.newContext();
  try {
    await context.route('**/*', route => {
      const origin = new URL(route.request().url()).origin;
      return origin === agentJourneyOrigin ? route.fallback() : route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', socket => socket.close());
    const page = await context.newPage();
    await signIn(page, agentJourneyOrigin, '/en/connect-ai', account);
    const response = await page.request.post(agentJourneyOrigin + '/api/agent-connections', {
      headers: { Origin: agentJourneyOrigin, 'X-Kinnso-Intent-Actor': account.id },
      data: { action: 'revoke', id: connectionId },
    });
    expect(response.status()).toBe(200);
  } finally {
    await context.close();
  }
}

async function waitForSavedState(page: Page, locale: Locale) {
  const expected = locale === 'en'
    ? 'Device draft saved. It is not synced to an account.'
    : '裝置草稿已保存，尚未同步至帳戶。';
  await expect(page.getByTestId('guest-save-state')).toHaveText(expected, { timeout: 30_000 });
}

async function signIn(page: Page, origin: string, next: string, account: Account) {
  await page.goto(origin + '/en/sign-in?next=' + encodeURIComponent(next));
  await waitForClientReady(page);
  const form = page.locator('form.k-form');
  await form.getByLabel('Email', { exact: true }).fill(account.email);
  await form.getByLabel('Password', { exact: true }).fill(account.password);
  await enterControl(page, form.getByRole('button', { name: 'Sign in', exact: true }));
  await page.waitForURL(url => url.origin === origin && url.pathname === next.split('?')[0], { timeout: 30_000 });
  await waitForClientReady(page);
}

async function openConnectAi(page: Page, origin: string, locale: Locale) {
  await page.goto(origin + '/' + locale + '/connect-ai');
  await waitForClientReady(page);
  await expect(page.getByRole('heading', {
    name: locale === 'en' ? 'Connect your AI' : '連接你的 AI 助手', exact: true,
  })).toBeVisible();
}

async function importProposal(page: Page, proposal: Record<string, unknown>, file = false) {
  if (file) {
    await page.getByTestId('agent-file').setInputFiles({
      name: 'local-v1-proposal.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(proposal)),
    });
  } else {
    await page.getByTestId('agent-json').fill(JSON.stringify(proposal));
    await page.getByTestId('agent-import').click();
  }
  await expect(page.getByTestId('agent-preview')).toBeVisible({ timeout: 30_000 });
}

async function confirmPlaceInReview(page: Page, index: number, place: {
  id: string; title: string; query: string;
}) {
  const stop = page.locator(`[data-testid="proposal-stop"][data-stop-index="${index}"]`);
  await stop.getByTestId('place-search-' + index).fill(place.query);
  await enterControl(page, stop.getByTestId('place-submit-' + index));
  const candidate = stop.getByTestId('place-candidate-' + place.id.toLowerCase());
  await expect(candidate).toBeVisible({ timeout: 30_000 });
  await candidate.click();
  const linked = stop.getByTestId('place-linked-' + index);
  await expect(linked).toBeVisible({ timeout: 30_000 });
  await expect(linked).toContainText(place.title);
}

function reviewStop(page: Page, index: number) {
  return page.locator(`[data-testid="proposal-stop"][data-stop-index="${index}"]`);
}

async function expectReview(page: Page, locale: Locale, proposal: {
  title: string; city: string; summary: string; stops: Array<{ name: string; note: string; sourceUrl?: string }>;
}) {
  const summary = page.getByTestId('proposal-summary');
  await expect(summary.getByRole('heading', { name: proposal.title, exact: true })).toBeVisible();
  await expect(summary).toContainText(proposal.city);
  await expect(summary).toContainText(proposal.summary);
  await expect(page.getByTestId('proposal-stop')).toHaveCount(proposal.stops.length);
  for (const [index, stop] of proposal.stops.entries()) {
    const card = reviewStop(page, index);
    await expect(card.locator('h5')).toHaveText(stop.name);
    await expect(card.getByText(stop.note, { exact: true })).toBeVisible();
    if (stop.sourceUrl) {
      await expect(card.locator(`a[href="${stop.sourceUrl}"]`)).toBeVisible();
    } else {
      await expect(card.locator('a')).toHaveCount(0);
    }
  }
}

async function confirmAndOpenPlanner(page: Page, origin: string, locale: Locale) {
  await expect(page.getByTestId('agent-confirm')).not.toBeChecked();
  await expect(page.getByTestId('agent-handoff')).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('agent-confirm').check();
  await expect(page.getByTestId('agent-handoff')).not.toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('agent-handoff').click();
  await page.waitForURL(url => url.origin === origin && url.pathname === '/' + locale + '/workroom/plan', { timeout: 30_000 });
  await waitForClientReady(page);
}

function plannerText(locale: Locale) {
  return locale === 'en' ? {
    heading: 'Plan my trip', title: 'Trip title', timezone: 'Time zone', imported: 'Imported proposal',
    stop: 'Stop title', note: 'Private note', reference: 'Unverified assistant reference',
    confirm: 'I want to save this itinerary and its notes on this device.', save: 'Save itinerary on this device',
  } : {
    heading: '規劃我的行程', title: '行程標題', timezone: '時區', imported: '已匯入的提案',
    stop: '站點名稱', note: '私人筆記', reference: '未經核實的助手參考',
    confirm: '我確認將此行程及筆記保存於這部裝置。', save: '保存行程至此裝置',
  };
}

async function expectPlanner(page: Page, locale: Locale, expected: {
  title: string; city: string; summary: string; timezone: string;
  stops: Array<{ name: string; note: string; sourceUrl?: string }>;
}) {
  const copy = plannerText(locale);
  await expect(page.getByRole('heading', { name: copy.heading, exact: true })).toBeVisible();
  const imported = page.getByRole('region', { name: copy.imported, exact: true });
  await expect(imported.getByRole('heading', { name: expected.title, exact: true })).toBeVisible();
  await expect(imported).toContainText(expected.city);
  await expect(imported).toContainText(expected.summary);
  await expect(page.getByRole('textbox', { name: copy.title, exact: true })).toHaveValue(expected.title);
  await expect(page.getByRole('textbox', { name: copy.timezone, exact: true })).toHaveValue(expected.timezone);
  const stopTitles = page.getByRole('textbox', { name: copy.stop, exact: true });
  const stopNotes = page.getByRole('textbox', { name: copy.note, exact: true });
  await expect(stopTitles).toHaveCount(expected.stops.length);
  await expect(stopNotes).toHaveCount(expected.stops.length);
  for (const [index, stop] of expected.stops.entries()) {
    await expect(stopTitles.nth(index)).toHaveValue(stop.name);
    await expect(stopNotes.nth(index)).toHaveValue(stop.note);
    const link = imported.locator(`a[href="${stop.sourceUrl}"]`);
    if (stop.sourceUrl) await expect(link).toHaveCount(1);
    else await expect(link).toHaveCount(0);
  }
  await expect(imported.getByRole('link', { name: copy.reference, exact: true })).toHaveCount(
    expected.stops.filter(stop => stop.sourceUrl).length,
  );
}

async function saveFromProposalPlanner(page: Page, locale: Locale, expected: {
  title: string; city: string; summary: string; timezone: string;
  stops: Array<{ name: string; note: string; sourceUrl?: string }>;
}) {
  const copy = plannerText(locale);
  await expectPlanner(page, locale, expected);
  await expect(page.getByTestId('agent-preview')).toHaveCount(0);
  await page.getByRole('checkbox', { name: copy.confirm, exact: true }).check();
  await enterControl(page, page.getByRole('button', { name: copy.save, exact: true }));
  await expect(page.getByRole('heading', {
    name: locale === 'en' ? 'Device-only draft' : '只在此裝置的草稿', exact: true,
  })).toBeVisible();
  await waitForSavedState(page, locale);
  await expect.poll(async () => (await guestDrafts(page)).length, { timeout: 15_000 }).toBe(1);
}

async function expectSavedDraftShape(page: Page, locale: Locale, expected: {
  title: string; city: string; summary: string; timezone: string;
  guideContext?: { cityId: string; destinationId: string };
  stops: Array<{ title: string; note: string; sourceUrl?: string; placeId?: string | null }>;
}) {
  const [draft] = await guestDrafts(page);
  expect(draft.origin).toBe('manual');
  expect(draft.title).toBe(expected.title);
  expect(draft.timezone).toBe(expected.timezone);
  expect(draft.proposal).toEqual({ origin: 'assistant-proposal', summary: expected.summary, city: expected.city });
  if (expected.guideContext) expect(draft.guideContext).toEqual(expected.guideContext);
  else expect(Object.hasOwn(draft, 'guideContext')).toBe(false);
  expect(draft.days).toHaveLength(1);
  expect(draft.days[0].stops.map((stop: any) => stop.title)).toEqual(expected.stops.map(stop => stop.title));
  expect(draft.days[0].stops.map((stop: any) => stop.travellerNote)).toEqual(expected.stops.map(stop => stop.note));
  expect(draft.days[0].stops.map((stop: any) => stop.placeId ?? null))
    .toEqual(expected.stops.map(stop => stop.placeId ?? null));
  for (const [index, stop] of expected.stops.entries()) {
    expect(draft.days[0].stops[index].proposalSourceUrl).toBe(stop.sourceUrl);
  }
}

async function expectNoTripMutation(tracker: ReturnType<typeof trackPage>, account?: Account) {
  expect(tracker.pageErrors()).toBe(0);
  expect(tracker.observed.filter(request =>
    request.path === '/api/journey-flow' ||
    (request.method !== 'GET' && (
      request.path === '/api/trips' || request.path.startsWith('/api/trips/') ||
      request.path === '/api/booking-requests')))).toEqual([]);
  if (account) expect(await accountTripCount(account.id)).toBe(0);
}

async function expectEditorProposal(page: Page, locale: Locale, expected: {
  title: string; timezone: string; stops: Array<{ title: string; note: string; sourceUrl?: string; placeId?: string }>;
}) {
  const words = guestDraftLabel(locale);
  const editor = deviceEditor(page);
  await expect(editor.getByRole('textbox', { name: words.draftTitle, exact: true })).toHaveValue(expected.title);
  await expect(editor.getByRole('textbox', { name: words.draftTimezone, exact: true })).toHaveValue(expected.timezone);
  for (const [index, stop] of expected.stops.entries()) {
    const group = stopGroup(editor, locale, index);
    await expect(group.getByRole('textbox', { name: words.draftStop, exact: true })).toHaveValue(stop.title);
    await expect(group.getByRole('textbox', { name: words.draftPrivateNote, exact: true })).toHaveValue(stop.note);
    if (stop.sourceUrl) await expect(group.locator(`a[href="${stop.sourceUrl}"]`)).toHaveCount(1);
    if (stop.placeId) {
      const label = (locale === 'en' ? 'Linked Place: ' : '已連結地點: ') + stop.placeId;
      await expect(group.getByText(label, { exact: true })).toBeVisible();
    }
  }
}

function naraProposal() {
  const [firstPlace, secondPlace] = journey.nara.places;
  return {
    version: 1, kind: 'trip', title: 'Nara private temple afternoon', city: 'Nara',
    summary: 'A reviewed two-stop walk saved only to this device first.',
    stops: [
      {
        name: 'Temple gate stop', note: 'Private note: arrive before the morning tour.',
        sourceUrl: 'https://www.kinnso.ai/en/places/' + firstPlace.qid.toLowerCase(),
      },
      {
        name: 'Garden tea stop', note: 'Private note: keep fifteen minutes for tea.',
        sourceUrl: 'https://www.kinnso.ai/en/places/' + secondPlace.qid.toLowerCase(),
      },
    ],
  };
}

test('English local v1 proposal saves privately, survives reload, updates guide context and imports only after separate confirmation', async ({ page }) => {
  test.setTimeout(600_000);
  const account = await createConnectedAccount(journey.admin, 'traveller', 'task3-local-' + randomUUID().slice(0, 8));
  const baseline = flowBaseline(journey);
  const tracker = trackPage(page);
  const matchedBodies: Array<{ destinationId: string; cityId: string; placeIds: string[] }> = [];
  page.on('request', request => {
    try {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/public-guides/matched') {
        matchedBodies.push(request.postDataJSON() as { destinationId: string; cityId: string; placeIds: string[] });
      }
    } catch { /* ignore malformed fixture requests */ }
  });
  try {
    const proposal = naraProposal();
    const places = journey.nara.places;
    await page.setViewportSize({ width: 1440, height: 900 });
    await openConnectAi(page, journeyOrigins.matching, 'en');
    await importProposal(page, proposal);
    await expectReview(page, 'en', proposal);
    expect(await guestDrafts(page)).toEqual([]);
    await expectNoTripMutation(tracker, account);
    for (const [index, place] of places.entries()) {
      await confirmPlaceInReview(page, index, {
        id: place.id, title: place.name, query: place.name,
      });
    }
    await expectReview(page, 'en', proposal);
    await expect(page.getByTestId('agent-confirm')).not.toBeChecked();
    await expect(page.getByTestId('agent-handoff')).toHaveAttribute('aria-disabled', 'true');
    expect(await guestDrafts(page)).toEqual([]);
    await expectNoTripMutation(tracker, account);
    await confirmAndOpenPlanner(page, journeyOrigins.matching, 'en');
    await expectPlanner(page, 'en', {
      title: proposal.title, city: proposal.city, summary: proposal.summary,
      timezone: journey.nara.timezone, stops: proposal.stops,
    });
    expect(await guestDrafts(page)).toEqual([]);
    await expectNoTripMutation(tracker, account);
    await saveFromProposalPlanner(page, 'en', {
      title: proposal.title, city: proposal.city, summary: proposal.summary,
      timezone: journey.nara.timezone, stops: proposal.stops,
    });
    await expectSavedDraftShape(page, 'en', {
      title: proposal.title, city: proposal.city, summary: proposal.summary, timezone: journey.nara.timezone,
      guideContext: { cityId: journey.nara.cityId, destinationId: journey.nara.destinationId },
      stops: [
        { title: proposal.stops[0].name, note: proposal.stops[0].note, sourceUrl: proposal.stops[0].sourceUrl, placeId: places[0].id },
        { title: proposal.stops[1].name, note: proposal.stops[1].note, sourceUrl: proposal.stops[1].sourceUrl, placeId: places[1].id },
      ],
    });
    expect(tracker.observed.filter(request => request.path === '/api/journey-flow')).toEqual([]);
    expect(await guestDrafts(page)).toHaveLength(1);

    await page.goto(journeyOrigins.matching + '/en/trips');
    await waitForClientReady(page);
    await page.reload();
    await waitForClientReady(page);
    expect(await guestDrafts(page)).toHaveLength(1);
    const shelfResponsePromise = waitForPublicShelf(page, journeyOrigins.matching, journey.nara);
    await openSavedDraftForEditing(page, journeyOrigins.matching, 'en', proposal.title);
    const shelfResponse = await shelfResponsePromise;
    expect(shelfResponse).not.toBeNull();
    const shelfBody = await shelfResponse!.json();
    expect(shelfBody.ok).toBe(true);
    expect(['ready', 'partial']).toContain(shelfBody.data.status);
    expect(shelfBody.data.items.map((item: { id: string }) => item.id)).toContain(journey.nara.guide.id);
    const shelf = visible(page.getByRole('region', { name: workroom.en.shelf, exact: true }));
    await expect(shelf).toBeVisible();
    const mainCard = shelf.getByRole('listitem').filter({
      has: page.getByRole('heading', { name: journey.nara.guide.title, exact: true }),
    });
    await expect(mainCard).toHaveCount(1);
    await expect(mainCard.getByRole('link', { name: workroom.en.openGuide, exact: true }))
      .toHaveAttribute('href', '/en/g/' + journey.nara.guide.id);
    const editor = deviceEditor(page);
    await expectEditorProposal(page, 'en', {
      title: proposal.title, timezone: journey.nara.timezone,
      stops: [
        { title: proposal.stops[0].name, note: proposal.stops[0].note, sourceUrl: proposal.stops[0].sourceUrl, placeId: places[0].id },
        { title: proposal.stops[1].name, note: proposal.stops[1].note, sourceUrl: proposal.stops[1].sourceUrl, placeId: places[1].id },
      ],
    });

    await enterControl(page, stopGroup(editor, 'en', 0)
      .getByRole('button', { name: 'Move stop later', exact: true }));
    await expect(stopGroup(editor, 'en', 0).getByRole('textbox', { name: workroom.en.draftStop, exact: true })).toHaveValue(proposal.stops[1].name);
    await enterControl(page, editor.getByRole('button', { name: 'Save device draft', exact: true }));
    await expect(visible(page.getByRole('status', { name: workroom.en.importStatus, exact: true })))
      .toHaveText(workroom.en.editedSaved);
    await expect.poll(async () => (await guestDrafts(page))[0]?.days[0]?.stops?.map((stop: any) => stop.title), { timeout: 15_000 })
      .toEqual([proposal.stops[1].name, proposal.stops[0].name]);
    await openSavedDraftForEditing(page, journeyOrigins.matching, 'en', proposal.title);
    const reopenedEditor = deviceEditor(page);
    await expect.poll(() => matchedBodies.at(-1)?.placeIds, { timeout: 15_000 })
      .toEqual([places[1].id, places[0].id].sort());

    const beforeRemoval = matchedBodies.length;
    const stopOne = stopGroup(reopenedEditor, 'en', 0);
    await enterControl(page, stopOne.getByRole('button', { name: 'Remove Place', exact: true }));
    await expect(stopOne.getByText('No linked Place', { exact: true })).toBeVisible();
    await expect.poll(() => matchedBodies.length, { timeout: 15_000 }).toBeGreaterThan(beforeRemoval);
    expect(matchedBodies.at(-1)).toEqual({
      destinationId: journey.nara.destinationId, cityId: journey.nara.cityId, placeIds: [places[0].id],
    });
    expect((await guestDrafts(page))[0]).toMatchObject({
      guideContext: { cityId: journey.nara.cityId, destinationId: journey.nara.destinationId },
    });

    const tokyoPlaceId = '005bf5f4-35a4-5a6a-b206-039042ceec2c';
    await stopOne.getByRole('searchbox', { name: 'Search a public Place', exact: true }).fill('Tokyo Tower');
    const searchPlaces = stopOne.getByRole('button', { name: 'Search Places', exact: true });
    await expect(searchPlaces).toBeEnabled();
    await enterControl(page, searchPlaces);
    const tokyoCandidate = stopOne.getByTestId('saved-place-candidate-' + tokyoPlaceId);
    await expect(tokyoCandidate).toBeVisible({ timeout: 30_000 });
    await tokyoCandidate.click();
    await expect(stopOne.getByText('Linked Place: ' + tokyoPlaceId, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(visible(page.getByRole('region', { name: workroom.en.shelf, exact: true }))).toHaveCount(0);
    expect((await guestDrafts(page))[0]).toMatchObject({
      guideContext: { cityId: journey.nara.cityId, destinationId: journey.nara.destinationId },
    });
    const matchesBeforeTokyoRemoval = matchedBodies.length;
    await enterControl(page, stopOne.getByRole('button', { name: 'Remove Place', exact: true }));
    await expect(stopOne.getByText('No linked Place', { exact: true })).toBeVisible();
    await expect(visible(page.getByRole('region', { name: workroom.en.shelf, exact: true }))).toBeVisible();
    await expect.poll(() => matchedBodies.length, { timeout: 15_000 }).toBeGreaterThan(matchesBeforeTokyoRemoval);
    await expect.poll(() => matchedBodies.at(-1), { timeout: 15_000 }).toEqual({
      destinationId: journey.nara.destinationId, cityId: journey.nara.cityId, placeIds: [places[0].id],
    });

    const placesBeforeNameEdit = tracker.observed.filter(request => request.path === '/api/places').length;
    await stopOne.getByRole('textbox', { name: workroom.en.draftStop, exact: true }).fill(places[1].name);
    await expect(stopOne.getByText('No linked Place', { exact: true })).toBeVisible();
    expect(tracker.observed.filter(request => request.path === '/api/places').length).toBe(placesBeforeNameEdit);

    const unavailablePlaces = (route: import('@playwright/test').Route) => route.fulfill({
      status: 503, contentType: 'application/json', body: JSON.stringify({ status: 'unavailable' }),
    });
    await page.route('**/api/places?*', unavailablePlaces);
    try {
      await stopOne.getByRole('searchbox', { name: 'Search a public Place', exact: true }).fill('Nara');
      const retrySearch = stopOne.getByRole('button', { name: 'Search Places', exact: true });
      await expect(retrySearch).toBeEnabled();
      await enterControl(page, retrySearch);
      await expect(stopOne.getByText('Places unavailable. Retry or continue with this stop unlinked.', { exact: true })).toBeVisible();
    } finally {
      await page.unroute('**/api/places?*', unavailablePlaces);
    }
    await enterControl(page, reopenedEditor.getByRole('button', { name: 'Save device draft', exact: true }));
    await expect(visible(page.getByRole('status', { name: workroom.en.importStatus, exact: true })))
      .toHaveText(workroom.en.editedSaved);
    await expect.poll(async () => {
      const [draft] = await guestDrafts(page);
      return {
        titles: draft?.days[0]?.stops?.map((stop: any) => stop.title),
        notes: draft?.days[0]?.stops?.map((stop: any) => stop.travellerNote),
        placeIds: draft?.days[0]?.stops?.map((stop: any) => stop.placeId ?? null),
        sources: draft?.days[0]?.stops?.map((stop: any) => stop.proposalSourceUrl),
        guideContext: draft?.guideContext,
      };
    }, { timeout: 15_000 }).toEqual({
      titles: [places[1].name, proposal.stops[0].name],
      notes: [proposal.stops[1].note, proposal.stops[0].note],
      placeIds: [null, places[0].id],
      sources: [proposal.stops[1].sourceUrl, proposal.stops[0].sourceUrl],
      guideContext: { cityId: journey.nara.cityId, destinationId: journey.nara.destinationId },
    });
    await expectNoTripMutation(tracker, account);

    await signIn(page, journeyOrigins.matching, '/en/trips', account);
    await expect(visible(page.getByRole('heading', { name: workroom.en.tripsHeading, exact: true }))).toBeVisible();
    await expect(page.locator('body')).not.toContainText(proposal.title);
    const showDrafts = visible(page.getByRole('button', { name: workroom.en.previewDrafts, exact: true }));
    await expect(showDrafts).toBeEnabled();
    await enterControl(page, showDrafts);
    const reviewImport = visible(page.getByRole('button', { name: 'Review for account import · ' + proposal.title, exact: true }));
    await expect(reviewImport).toBeVisible();
    await expect(reviewImport).toBeEnabled();
    await enterControl(page, reviewImport);
    const confirmImport = visible(page.getByRole('button', { name: 'Confirm import to this account', exact: true }));
    await expect(confirmImport).toBeVisible();
    await expect(confirmImport).toBeEnabled();
    expect(await accountTripCount(account.id)).toBe(0);
    const importResponse = page.waitForResponse(response =>
      new URL(response.url()).origin === journeyOrigins.matching &&
      new URL(response.url()).pathname === '/api/trips/import' &&
      response.request().method() === 'POST');
    await enterControl(page, confirmImport);
    const imported = await importResponse;
    expect(imported.status()).toBe(200);
    const body = await imported.json();
    expect(body.ok).toBe(true);
    expect(body.data.id).toMatch(/^[a-f0-9-]{36}$/i);
    const snapshotResponse = await page.request.get(journeyOrigins.matching + '/api/trips/' + body.data.id);
    expect(snapshotResponse.status()).toBe(200);
    const snapshot = (await snapshotResponse.json()).data;
    expect(snapshot.title).toBe(proposal.title);
    expect(snapshot.timezone).toBe(journey.nara.timezone);
    expect(snapshot.days).toHaveLength(1);
    expect(snapshot.days[0].stops.map((stop: any) => stop.title)).toEqual([places[1].name, proposal.stops[0].name]);
    expect(snapshot.days[0].stops.map((stop: any) => stop.travellerNote))
      .toEqual([proposal.stops[1].note, proposal.stops[0].note]);
    expect(snapshot.days[0].stops.map((stop: any) => stop.placeId)).toEqual([null, null]);
    expect(snapshot.days[0].stops.map((stop: any) => stop.source)).toEqual([null, null]);
    const importedText = JSON.stringify(snapshot);
    expect(importedText).not.toContain('assistant-proposal');
    expect(importedText).not.toContain('proposalSourceUrl');
    expect(importedText).not.toContain(places[0].id);
    expect(importedText).not.toContain(proposal.stops[0].sourceUrl);
    expect(importedText).not.toContain(proposal.stops[1].sourceUrl);
    await expect.poll(() => accountTripCount(account.id), { timeout: 15_000 }).toBe(1);
    await expect(visible(page.getByRole('link', { name: 'Open saved trip', exact: true }))).toBeVisible();
    await expectNoOverflow(page, 'desktop Task 3 local proposal');
    await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
  } finally {
    await journey.admin.from('trips').delete().eq('owner_user_id', account.id);
    await deleteAccount(account);
  }
});

test('Hong Kong Chinese local v1 trip proposal from a JSON file saves privately and restores its confirmed Places', async ({ page }) => {
  test.setTimeout(300_000);
  const baseline = flowBaseline(journey);
  const places = journey.westKowloon.places;
  const proposal = {
    version: 1, kind: 'trip', title: '西九龍藝術半日提案', city: '香港',
    summary: '兩個已核對地點的私人行程，儲存前不會同步帳戶。',
    stops: [
      {
        name: 'M+ 博物館', note: '先看專題展覽，預留九十分鐘。',
        sourceUrl: 'https://www.kinnso.ai/zh-HK/places/' + places[0].qid.toLowerCase(),
      },
      {
        name: '香港故宮文化博物館', note: '傍晚再看陶瓷展廳。',
        sourceUrl: 'https://www.kinnso.ai/zh-HK/places/' + places[1].qid.toLowerCase(),
      },
    ],
  };
  const tracker = trackPage(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openConnectAi(page, journeyOrigins.matching, 'zh-HK');
  await importProposal(page, proposal, true);
  await expectReview(page, 'zh-HK', proposal);
  expect(await guestDrafts(page)).toEqual([]);
  await expectNoTripMutation(tracker);
  for (const [index, place] of places.entries()) {
    await confirmPlaceInReview(page, index, { id: place.id, title: place.title, query: place.title });
  }
  expect(await guestDrafts(page)).toEqual([]);
  await expectNoTripMutation(tracker);
  await confirmAndOpenPlanner(page, journeyOrigins.matching, 'zh-HK');
  await expectPlanner(page, 'zh-HK', {
    title: proposal.title, city: proposal.city, summary: proposal.summary,
    timezone: journey.westKowloon.timezone, stops: proposal.stops,
  });
  expect(await guestDrafts(page)).toEqual([]);
  await expectNoTripMutation(tracker);
  await saveFromProposalPlanner(page, 'zh-HK', {
    title: proposal.title, city: proposal.city, summary: proposal.summary,
    timezone: journey.westKowloon.timezone, stops: proposal.stops,
  });
  await expectSavedDraftShape(page, 'zh-HK', {
    title: proposal.title, city: proposal.city, summary: proposal.summary, timezone: journey.westKowloon.timezone,
    guideContext: { cityId: journey.westKowloon.cityId, destinationId: journey.westKowloon.destinationId },
    stops: [
      { title: proposal.stops[0].name, note: proposal.stops[0].note, sourceUrl: proposal.stops[0].sourceUrl, placeId: places[0].id },
      { title: proposal.stops[1].name, note: proposal.stops[1].note, sourceUrl: proposal.stops[1].sourceUrl, placeId: places[1].id },
    ],
  });
  await page.goto(journeyOrigins.matching + '/zh-HK/trips');
  await waitForClientReady(page);
  await page.reload();
  await waitForClientReady(page);
  expect(await guestDrafts(page)).toHaveLength(1);
  const shelfResponse = waitForPublicShelf(page, journeyOrigins.matching, journey.westKowloon);
  await openSavedDraftForEditing(page, journeyOrigins.matching, 'zh-HK', proposal.title);
  await expectReadyShelf(page, 'zh-HK', journey.westKowloon, await shelfResponse);
  await expectEditorProposal(page, 'zh-HK', {
    title: proposal.title, timezone: journey.westKowloon.timezone,
    stops: [
      { title: proposal.stops[0].name, note: proposal.stops[0].note, sourceUrl: proposal.stops[0].sourceUrl, placeId: places[0].id },
      { title: proposal.stops[1].name, note: proposal.stops[1].note, sourceUrl: proposal.stops[1].sourceUrl, placeId: places[1].id },
    ],
  });
  await expectNoOverflow(page, 'mobile Task 3 Hong Kong proposal');
  await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
});

test('authenticated draft-only agent delivery submits through the private inbox and owner consent controls saving', async ({ page, request, browser }) => {
  test.setTimeout(600_000);
  const account = await createConnectedAccount(journey.admin, 'traveller', 'task3-agent-' + randomUUID().slice(0, 8));
  const baseline = flowBaseline(journey);
  const tracker = trackPage(page);
  let connectionId: string | undefined;
  let token: string | undefined;
  let grantRevoked = false;
  let secondAccount: Account | undefined;
  try {
    agentDeliveryTouched = true;
    expect(runStarterFixtureSql(
      "update kinnso_internal.runtime_flags set enabled=true where flag='agent_delivery' returning enabled::text;",
    )).toBe('true');
    await signIn(page, agentJourneyOrigin, '/en/connect-ai', account);
    await expect(page.getByRole('heading', { name: 'Connect your AI', exact: true })).toBeVisible();
    const delivery = page.locator('#connections');
    await expect(delivery).toBeVisible();
    await expect(delivery.getByRole('heading', { name: 'Private draft inbox', exact: true })).toBeVisible();
    const created = await page.request.post(agentJourneyOrigin + '/api/agent-connections', {
      headers: { Origin: agentJourneyOrigin, 'X-Kinnso-Intent-Actor': account.id },
      data: { action: 'connect', label: 'Task 3 local agent', kind: 'trip' },
    });
    expect(created.status()).toBe(200);
    const createdBody = await created.json();
    expect(createdBody.ok).toBe(true);
    connectionId = createdBody.data.id;
    token = createdBody.data.token;
    expect(connectionId).toMatch(/^[a-f0-9-]{36}$/i);
    expect(typeof token).toBe('string');
    const listed = await page.request.get(agentJourneyOrigin + '/api/agent-connections', {
      headers: { Origin: agentJourneyOrigin, 'X-Kinnso-Intent-Actor': account.id },
    });
    expect(listed.status()).toBe(200);
    const inbox = (await listed.json()).data;
    expect(inbox.connections).toHaveLength(1);
    expect(inbox.connections[0]).toMatchObject({ id: connectionId, kind: 'trip', revokedAt: null });
    expect(inbox.drafts).toEqual([]);
    const guideGrant = await page.request.post(agentJourneyOrigin + '/api/agent-connections', {
      headers: { Origin: agentJourneyOrigin, 'X-Kinnso-Intent-Actor': account.id, 'Content-Type': 'application/json' },
      data: { action: 'connect', label: 'Guide attempt', kind: 'guide' },
    });
    expect(guideGrant.status()).toBe(403);
    const privateTrip = await page.request.post(agentJourneyOrigin + '/api/trips', {
      headers: { Origin: agentJourneyOrigin, 'Content-Type': 'application/json' },
      data: { requestId: randomUUID(), input: { title: 'Private account trip', timezone: 'Asia/Tokyo', startDate: null } },
    });
    expect(privateTrip.status()).toBe(201);
    const privateTripId = (await privateTrip.json()).data.id;
    const tokenHeaders = { Authorization: 'Bearer ' + token, Origin: agentJourneyOrigin };
    expect((await request.get(agentJourneyOrigin + '/api/trips', { headers: tokenHeaders })).status()).toBe(401);
    expect((await request.get(agentJourneyOrigin + '/api/trips/' + privateTripId, { headers: tokenHeaders })).status()).toBe(401);
    expect((await request.post(agentJourneyOrigin + '/api/creator/guides/' + journey.nara.guide.id + '/publish', {
      headers: tokenHeaders, data: {},
    })).status()).toBe(401);
    const mcpHeaders = { ...tokenHeaders, 'Content-Type': 'application/json' };
    const tools = await request.post(agentJourneyOrigin + '/mcp/inbox', {
      headers: mcpHeaders,
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
    expect(tools.status()).toBe(200);
    expect((await tools.json()).result.tools.map((tool: { name: string }) => tool.name)).toEqual(['kinnso_submit_draft']);
    const guideDraft = {
      version: 1, kind: 'guide', title: 'Attempted guide draft', city: 'Nara', summary: 'Must not publish.',
      stops: [{ name: 'Temple gate stop', note: 'Private note.' }],
    };
    const guideAttempt = await request.post(agentJourneyOrigin + '/mcp/inbox', {
      headers: mcpHeaders,
      data: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'kinnso_submit_draft', arguments: { requestId: randomUUID(), draft: guideDraft } } },
    });
    expect(guideAttempt.status()).toBe(200);
    const guideAttemptBody = await guideAttempt.json();
    expect(guideAttemptBody.error).toMatchObject({ code: -32602 });
    expect(guideAttemptBody.result).toBeUndefined();
    expect(await guideCount(account.id)).toBe(0);

    const proposal = naraProposal();
    const requestId = randomUUID();
    const agentDraft = {
      version: 1, kind: 'trip', title: proposal.title, city: proposal.city, summary: proposal.summary, stops: proposal.stops,
    };
    const submit = await request.post(agentJourneyOrigin + '/mcp/inbox', {
      headers: mcpHeaders,
      data: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'kinnso_submit_draft', arguments: { requestId, draft: agentDraft } } },
    });
    expect(submit.status()).toBe(200);
    const submitted = await submit.json();
    expect(submitted.result?.isError).not.toBe(true);
    const receiptId = submitted.result.structuredContent.receiptId;
    expect(receiptId).toMatch(/^[a-f0-9-]{36}$/i);
    const replay = await request.post(agentJourneyOrigin + '/mcp/inbox', {
      headers: mcpHeaders,
      data: { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'kinnso_submit_draft', arguments: { requestId, draft: agentDraft } } },
    });
    expect(replay.status()).toBe(200);
    expect((await replay.json()).result.structuredContent.receiptId).toBe(receiptId);
    expect(await accountTripCount(account.id)).toBe(1);
    await expectNoJourneyFlowWrites(page, journey, tracker, baseline);

    await openConnectAi(page, agentJourneyOrigin, 'en');
    const refresh = page.getByTestId('agent-refresh');
    await expect(refresh).toBeEnabled({ timeout: 30_000 });
    await enterControl(page, refresh);
    const receipt = page.locator(`[data-testid="agent-receipt"][data-receipt-id="${receiptId}"]`);
    await expect(receipt).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('agent-receipt')).toHaveCount(1);
    const reviewReceipt = receipt.getByTestId('agent-review');
    await expect(reviewReceipt).toBeEnabled({ timeout: 30_000 });
    await enterControl(page, reviewReceipt);
    await expect(receipt.getByTestId('agent-preview')).toBeVisible({ timeout: 30_000 });
    await expectReview(page, 'en', proposal);
    expect(await guestDrafts(page)).toEqual([]);
    expect(await accountTripCount(account.id)).toBe(1);
    await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
    for (const [index, place] of journey.nara.places.entries()) {
      await confirmPlaceInReview(page, index, { id: place.id, title: place.name, query: place.name });
    }
    await expect(receipt.getByTestId('agent-confirm')).not.toBeChecked();
    await expect(receipt.getByTestId('agent-handoff')).toHaveAttribute('aria-disabled', 'true');
    expect(await guestDrafts(page)).toEqual([]);
    expect(await accountTripCount(account.id)).toBe(1);
    await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
    await confirmAndOpenPlanner(page, agentJourneyOrigin, 'en');
    await expectPlanner(page, 'en', {
      title: proposal.title, city: proposal.city, summary: proposal.summary,
      timezone: journey.nara.timezone, stops: proposal.stops,
    });
    expect(await guestDrafts(page)).toEqual([]);
    expect(await accountTripCount(account.id)).toBe(1);
    await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
    await saveFromProposalPlanner(page, 'en', {
      title: proposal.title, city: proposal.city, summary: proposal.summary,
      timezone: journey.nara.timezone, stops: proposal.stops,
    });
    await expectSavedDraftShape(page, 'en', {
      title: proposal.title, city: proposal.city, summary: proposal.summary, timezone: journey.nara.timezone,
      guideContext: { cityId: journey.nara.cityId, destinationId: journey.nara.destinationId },
      stops: [
        { title: proposal.stops[0].name, note: proposal.stops[0].note, sourceUrl: proposal.stops[0].sourceUrl, placeId: journey.nara.places[0].id },
        { title: proposal.stops[1].name, note: proposal.stops[1].note, sourceUrl: proposal.stops[1].sourceUrl, placeId: journey.nara.places[1].id },
      ],
    });
    expect(await accountTripCount(account.id)).toBe(1);
    await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
    const revoke = await page.request.post(agentJourneyOrigin + '/api/agent-connections', {
      headers: { Origin: agentJourneyOrigin, 'X-Kinnso-Intent-Actor': account.id, 'Content-Type': 'application/json' },
      data: { action: 'revoke', id: connectionId },
    });
    expect(revoke.status()).toBe(200);
    grantRevoked = true;
    expect((await request.post(agentJourneyOrigin + '/mcp/inbox', {
      headers: mcpHeaders,
      data: { jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} },
    })).status()).toBe(401);
    const afterRevokeResponse = await page.request.get(agentJourneyOrigin + '/api/agent-connections', {
      headers: { Origin: agentJourneyOrigin, 'X-Kinnso-Intent-Actor': account.id },
    });
    expect(afterRevokeResponse.status()).toBe(200);
    const afterRevoke = (await afterRevokeResponse.json()).data;
    expect(afterRevoke.connections.find((item: any) => item.id === connectionId).revokedAt).not.toBeNull();
    expect(afterRevoke.drafts.map((item: any) => item.id)).toEqual([receiptId]);
    await page.context().clearCookies();
    await page.goto(agentJourneyOrigin + '/en/connect-ai');
    await waitForClientReady(page);
    await expect(page.getByRole('heading', { name: 'Connect your AI', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Private draft inbox', exact: true })).toBeVisible();
    await expect(page.getByTestId('agent-receipt')).toHaveCount(0);
    await expect(page.getByText(proposal.title, { exact: true })).toHaveCount(0);
    secondAccount = await createConnectedAccount(journey.admin, 'traveller', 'task3-switch-' + randomUUID().slice(0, 8));
    await signIn(page, agentJourneyOrigin, '/en/connect-ai', secondAccount);
    await expect(page.getByRole('heading', { name: 'Connect your AI', exact: true })).toBeVisible();
    await expect(page.locator('#connections')).toBeVisible();
    await expect(page.getByTestId('agent-receipt')).toHaveCount(0);
    await expect(page.getByText(proposal.title, { exact: true })).toHaveCount(0);
    const secondInboxResponse = await page.request.get(agentJourneyOrigin + '/api/agent-connections', {
      headers: { Origin: agentJourneyOrigin, 'X-Kinnso-Intent-Actor': secondAccount.id },
    });
    expect(secondInboxResponse.status()).toBe(200);
    const secondInbox = await secondInboxResponse.json();
    expect(secondInbox.ok).toBe(true);
    expect(secondInbox.data.connections).toEqual([]);
    expect(secondInbox.data.drafts).toEqual([]);
  } finally {
    try {
      if (connectionId && !grantRevoked) {
        await revokeOwnedGrant(browser, account, connectionId);
        grantRevoked = true;
      }
    } finally {
      try {
        if (agentDeliveryTouched) {
          expect(runStarterFixtureSql(
            "update kinnso_internal.runtime_flags set enabled=false where flag='agent_delivery' returning enabled::text;",
          )).toBe('false');
          agentDeliveryTouched = false;
        }
      } finally {
        await journey.admin.from('trips').delete().eq('owner_user_id', account.id);
        let cleanupError: unknown;
        try {
          await deleteAccount(account);
        } catch (error) {
          cleanupError = error;
        }
        if (secondAccount) {
          try {
            await deleteAccount(secondAccount);
            secondAccount = undefined;
          } catch (error) {
            cleanupError ??= error;
          }
        }
        if (cleanupError) throw cleanupError;
      }
    }
  }
});
