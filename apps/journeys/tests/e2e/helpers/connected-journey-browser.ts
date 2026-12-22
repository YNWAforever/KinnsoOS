import { isDeepStrictEqual } from 'node:util';
import {
  expect, type APIRequestContext, type Locator, type Page, type Response as PlaywrightResponse, type Route,
} from '@playwright/test';
import { journeyTrackingKeys } from '../../../lib/journey-flow/consent';
import {
  agentJourneyOrigin, journeyOrigins, localPlannerPath, observeConnectedJourney, type ConnectedJourney,
} from './connected-journey';

type Locale = 'en' | 'zh-HK';
type PlannerLocale = Locale | 'ja';
type DraftCity = Pick<ConnectedJourney['nara'], 'cityId' | 'destinationId' | 'stops' | 'timezone' | 'places'>;
type MatchedCity = ConnectedJourney['nara'] | ConnectedJourney['westKowloon'];

const workroom = {
  ja: {
    adjustments: 'ルートの日名と立ち寄り先を調整（任意）',
    planHeading: '旅程を計画', tripTitle: '旅程名', startDate: '開始日（任意）',
    stops: '立ち寄り先（1行に1か所）', tripNote: '旅程メモ（任意）', timezone: 'タイムゾーン',
    confirmDevice: 'この旅程とメモをこの端末に保存します。', saveInitial: 'この端末に旅程を保存',
    deviceHeading: 'この端末だけの下書き', deviceSaved: '端末の下書きを保存しました。アカウントには同期されていません。',
    shelf: 'この端末の旅程に合うガイド', openGuide: '合うガイドを開く', languageNotRecorded: '言語の記録なし',
    emptyShelf: 'この目的地に合う公開ガイドはまだありません。',
    tripsHeading: 'Saved on this device', previewDrafts: 'Show saved trips',
    editDraft: 'Continue editing', draftTitle: '下書きの旅程名',
    draftDate: '下書きの開始日（任意）', draftTimezone: '下書きのタイムゾーン', draftStop: '下書きの立ち寄り先名',
    draftPrivateNote: '下書きの非公開メモ', stopPrefix: '立ち寄り先 ', addDay: '日を追加',
    draftDayTitle: '下書きの日のタイトル', dayTwo: '保存済み：2日目', saveDraft: '端末の下書きを保存',
    importStatus: 'Local import status', editedSaved: 'Device draft saved. Review it before confirming account import.',
  },
  en: {
    adjustments: 'Adjust route and stop names (optional)',
    timezone: 'Time zone', draftTimezone: 'Draft time zone', planHeading: 'Plan my trip', tripTitle: 'Trip title', startDate: 'Start date (optional)',
    stops: 'Stops, one per line', tripNote: 'Trip note (optional)',
    confirmDevice: 'I want to save this itinerary and its notes on this device.',
    saveInitial: 'Save itinerary on this device', deviceHeading: 'Device-only draft',
    deviceSaved: 'Device draft saved. It is not synced to an account.',
    shelf: 'Guides for this device trip', openGuide: 'Open matching guide',
    languageNotRecorded: 'Language not recorded',
    emptyShelf: 'No published guides match this destination yet.',
    tripsHeading: 'Saved on this device', previewDrafts: 'Show saved trips',
    editDraft: 'Continue editing', draftTitle: 'Draft trip title',
    draftDate: 'Draft start date (optional)', draftStop: 'Draft stop title',
    draftPrivateNote: 'Draft private note', stopPrefix: 'Stop ', addDay: 'Add day',
    draftDayTitle: 'Draft day title', dayTwo: 'Saved day 2', saveDraft: 'Save device draft',
    importStatus: 'Local import status',
    editedSaved: 'Device draft saved. Review it before confirming account import.',
  },
  'zh-HK': {
    adjustments: '調整路線及站點名稱（可選）',
    timezone: '時區', draftTimezone: '草稿時區', planHeading: '規劃我的行程', tripTitle: '行程標題', startDate: '開始日期（可選）',
    stops: '站點，每行一個', tripNote: '行程筆記（可選）',
    confirmDevice: '我確認將此行程及筆記保存於這部裝置。',
    saveInitial: '保存行程至此裝置', deviceHeading: '只在此裝置的草稿',
    deviceSaved: '裝置草稿已保存，尚未同步至帳戶。',
    shelf: '此裝置行程的攻略', openGuide: '開啟相符攻略',
    languageNotRecorded: '未記錄語言',
    emptyShelf: '暫時沒有已發布的攻略符合此目的地。',
    tripsHeading: '已儲存在此裝置', previewDrafts: '顯示已儲存的行程',
    editDraft: '繼續編輯', draftTitle: '草稿行程標題',
    draftDate: '草稿開始日期（可選）', draftStop: '草稿站點名稱',
    draftPrivateNote: '草稿私人筆記', stopPrefix: '站點 ', addDay: '加入一天',
    draftDayTitle: '草稿當日標題', dayTwo: '已保存日程 2', saveDraft: '保存裝置草稿',
    importStatus: '本機匯入狀態',
    editedSaved: '裝置草稿已保存，請先核對，再確認匯入帳戶。',
  },
} as const;

const starterCredits = {
  nara: '出典: 興福寺と薬師寺をめぐる奈良の寺院散策\nhttps://www.kinnso.ai/ja/articles/destinations/nara-things-to-do',
  westKowloon: '資料來源: 西九兩館散步：M+ 與香港故宮文化博物館\nhttps://www.kinnso.ai/zh-hk/articles/destinations/hong-kong-travel-guide',
  kualaLumpur: '出典: KLCCからムルデカ広場・国立モスクへ\nhttps://www.kinnso.ai/ja/articles/destinations/kj-tips-travel-malaysia-kuala-lumpur-must-go-info',
} as const;

function expectCreditedNote(actual: string, expected: { credit: string; travellerNote: string }) {
  expect(actual).toBe(expected.credit + '\n\n' + expected.travellerNote);
  expect(actual.split(expected.credit)).toHaveLength(2);
  expect(actual.slice(expected.credit.length + 2)).toBe(expected.travellerNote);
}

const booking = {
  en: {
    signInLink: 'Sign in to request a date', signInHeading: 'Sign in to Kinnso', email: 'Email',
    password: 'Password', signInButton: 'Sign in', useSavedDates: 'Use dates from my saved trip',
    start: 'Preferred start date', end: 'End date (optional)', party: 'Party size',
    note: 'Message to the author (optional)', send: 'Send request',
    retry: 'Retry the same request',
    uncertain: 'The result is uncertain. Retry this request to check what was saved.',
    saved: 'Request saved. Check My requests for the latest status.',
    allRequests: 'See all your requests', historyHeading: 'Your booking requests',
    withdraw: 'Withdraw', withdrawn: 'Request withdrawn.',
  },
  'zh-HK': {
    signInLink: '登入後提出預約', signInHeading: '登入 Kinnso', email: '電郵',
    password: '密碼', signInButton: '登入', useSavedDates: '使用已儲存行程的日期',
    start: '希望開始日期', end: '結束日期（可選）', party: '人數',
    note: '給作者的訊息（可選）', send: '送出申請', retry: '重試相同申請',
    uncertain: '申請結果未明。請重試同一申請以核對儲存結果。',
    saved: '申請已儲存。請到「我的申請」查看最新狀態。',
    allRequests: '查看你所有申請', historyHeading: '你的預訂申請',
    withdraw: '撤回', withdrawn: '申請已撤回。',
  },
} as const;

type SubmittedBooking = {
  guideId: string; requestId: string; startsOn: string; endsOn: string | null;
  partySize: number; message: string;
};

function utcDay(offset: number) {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

function followingDay(day: string) {
  const value = new Date(day + 'T00:00:00.000Z');
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

function trackPage(page: Page) {
  const observed: { method: string; path: string }[] = [];
  const bookings: SubmittedBooking[] = [];
  let pageErrors = 0;
  page.on('pageerror', () => { pageErrors++; });
  page.on('request', request => {
    try {
      const url = new URL(request.url());
      if (url.origin !== journeyOrigins.matching && url.origin !== journeyOrigins.closed &&
          url.origin !== agentJourneyOrigin) return;
      observed.push({ method: request.method(), path: url.pathname });
      if (request.method() !== 'POST' || url.pathname !== '/api/booking-requests') return;
      const body = request.postDataJSON() as Record<string, unknown> | null;
      if (!body || typeof body.guideId !== 'string' || typeof body.requestId !== 'string' ||
          typeof body.startsOn !== 'string' || typeof body.partySize !== 'number' ||
          typeof body.message !== 'string') return;
      bookings.push({
        guideId: body.guideId, requestId: body.requestId, startsOn: body.startsOn,
        endsOn: typeof body.endsOn === 'string' ? body.endsOn : null,
        partySize: body.partySize, message: body.message,
      });
    } catch { /* Ignore malformed test-originated URLs without logging their contents. */ }
  });
  return { observed, bookings, pageErrors: () => pageErrors };
}

type Tracker = ReturnType<typeof trackPage>;

const visible = (target: Locator) => target.filter({ visible: true });

function starterHandoff(page: Page, locale: PlannerLocale) {
  return visible(page.locator('section.cs-trip-handoff')).filter({
    has: page.getByRole('heading', { name: workroom[locale].planHeading, exact: true }),
  });
}

function starterForm(page: Page, locale: PlannerLocale) {
  return starterHandoff(page, locale).locator('form').filter({
    has: page.getByRole('textbox', { name: workroom[locale].tripTitle, exact: true }),
  });
}

function deviceEditor(page: Page) {
  return visible(page.getByTestId('guest-save-state')).locator('..');
}

function bookingPanel(page: Page) {
  return visible(page.getByTestId('booking-request-panel'));
}

function bookingControls(panel: Locator) {
  return {
    start: panel.getByTestId('booking-request-start'),
    end: panel.getByTestId('booking-request-end'),
    party: panel.getByTestId('booking-request-party'),
    note: panel.getByTestId('booking-request-note'),
  };
}

function flowBaseline(journey: ConnectedJourney) {
  return observeConnectedJourney(journey.traveller.id).journeyFlowEvents;
}

async function expectNoOverflow(page: Page, view: string) {
  await expect.poll(() => page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth <= root.clientWidth;
  }), { message: `Horizontal overflow at ${view}` }).toBe(true);
}

async function enterControl(page: Page, target: Locator) {
  await target.focus();
  expect(await target.evaluate(element => document.activeElement === element)).toBe(true);
  await page.keyboard.press('Enter');
}

async function waitForClientReady(page: Page) {
  await page.waitForLoadState('load');
  await expect(page.getByText(/^(Loading workspace…|正在載入工作區…|Loading Kinnso…|正在載入 Kinnso…)$/)).toHaveCount(0);
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

async function expectNoJourneyFlowWrites(page: Page, journey: ConnectedJourney, tracker: Tracker, baseline: number) {
  expect(tracker.pageErrors()).toBe(0);
  expect(tracker.observed.filter(request => request.path === '/api/journey-flow')).toEqual([]);
  expect(observeConnectedJourney(journey.traveller.id).journeyFlowEvents).toBe(baseline);
  const stored = await page.evaluate(keys => keys.map(key => window.localStorage.getItem(key)), [...journeyTrackingKeys]);
  expect(stored).toEqual(journeyTrackingKeys.map(() => null));
}

function publicShelfResponse(origin: string, city: DraftCity) {
  return (response: PlaywrightResponse) => {
    const url = new URL(response.url());
    return url.origin === origin && url.pathname === '/api/public-guides/matched' &&
      response.request().method() === 'POST' && !url.search &&
      isDeepStrictEqual(response.request().postDataJSON(), {
        destinationId: city.destinationId, cityId: city.cityId, placeIds: city.places.map(place => place.id).sort(),
      });
  };
}

function waitForPublicShelf(page: Page, origin: string, city: DraftCity) {
  return page.waitForResponse(publicShelfResponse(origin, city)).catch(() => null);
}

async function expectReadyShelf(page: Page, locale: PlannerLocale, city: MatchedCity, response: PlaywrightResponse | null) {
  if (!response) throw Error('Expected a matching guide shelf response');
  const words = workroom[locale];
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.ok).toBe(true);
  expect(body.data.status).toBe('ready');
  expect(body.data.items.map((item: { id: string }) => item.id)).toContain(city.guide.id);
  const shelf = page.getByRole('region', { name: words.shelf, exact: true });
  await expect(shelf).toBeVisible();
  await expect(shelf.getByRole('heading', { name: city.guide.title, exact: true })).toBeVisible();
  if ('partial' in city) {
    await expect(shelf.locator('h3')).toHaveText([
      city.guide.title, city.partial.title, 'この目的地のほかのガイド', city.fallback.title,
    ]);
    await expect(shelf.locator('li p:first-of-type')).toHaveText([
      '保存した2か所のうち2か所を掲載', '保存した2か所のうち1か所を掲載', '目的地の一致・立ち寄り先を確認してください',
    ]);
  }
  const guideLink = shelf.getByRole('listitem').first().getByRole('link', { name: words.openGuide, exact: true });
  expect(await guideLink.getAttribute('href')).toBe(`/${locale}/g/${city.guide.id}`);
  await expect(shelf.getByText(words.languageNotRecorded, { exact: true })).toHaveCount('partial' in city ? 3 : 1);
  await waitForClientReady(page);
}

async function fetchNaraCatalogue(request: APIRequestContext) {
  const query = new URLSearchParams({ kind: 'starters', q: '奈良市', locale: 'ja' });
  const response = await request.get(journeyOrigins.matching + '/api/agent-catalog?' + query, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  const catalog = await response.json();
  expect(catalog.status).toBe('ready');
  expect(catalog.kind).toBe('starters');
  expect(catalog.locale).toBe('ja');
  const items = catalog.items.filter((item: { id?: string }) => item.id === 'starter:nara-kofukuji-yakushiji-rail:ja');
  expect(items).toHaveLength(1);
  return items[0] as { title: string; planUrl: string; language: string; summary: string };
}

async function openStarterPlanner(page: Page, origin: string, planPath: string, routeTitle: string | null, expectedTitle: string | null) {
  const response = await page.goto(origin + planPath);
  expect(response?.status()).toBe(200);
  await waitForClientReady(page);
  const url = new URL(page.url());
  expect(url.origin).toBe(origin);
  expect(url.pathname).toBe('/en/workroom/plan');
  expect(url.searchParams.get('starter')).toBeTruthy();
  expect(url.searchParams.get('lang')).toBeTruthy();
  if (expectedTitle !== null) {
    expect(routeTitle?.length).toBeGreaterThan(0);
    expect(routeTitle).toBe(expectedTitle);
  }
}

async function openPublicStarter(page: Page, origin: string, entryPath: string, planPath: string, action: string) {
  const response = await page.goto(origin + entryPath);
  expect(response?.status()).toBe(200);
  await waitForClientReady(page);
  await expectNoOverflow(page, `public entry ${entryPath}`);
  const entry = page.locator(`a[href=${JSON.stringify(planPath)}]`);
  await expect(entry).toHaveCount(1);
  await expect(entry).toBeVisible();
  const card = page.getByRole('article').filter({ has: entry });
  await expect(entry).toHaveAttribute('data-starter-action', 'plan');
  await expect(card.locator('[data-starter-action]').first()).toHaveAttribute('data-starter-action', 'plan');
  const creator = card.locator('a[data-starter-action="creator"]');
  await expect(creator).toBeVisible();
  await expect(entry).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(creator).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const label = await entry.getAttribute('aria-label');
  expect(typeof label).toBe('string');
  expect(label?.startsWith(action + ' · ')).toBe(true);
  const routeTitle = (label ?? '').slice(action.length + 3);
  expect(routeTitle.length).toBeGreaterThan(0);
  await enterControl(page, entry);
  await expect(page).toHaveURL(new URL(planPath, origin).href);
  await waitForClientReady(page);
  return routeTitle;
}

async function saveInitialDraft(page: Page, locale: PlannerLocale, city: DraftCity, draft: {
  title: string; date: string; note: string; expectedTitle: string | null; timezoneOverride?: string;
  credit: string;
}) {
  const words = workroom[locale];
  const handoff = starterHandoff(page, locale);
  await expect(handoff).toHaveCount(1);
  await expect(handoff.getByRole('heading', { name: words.planHeading, exact: true })).toBeVisible();
  const form = starterForm(page, locale);
  await expect(form).toHaveCount(1);
  const title = form.getByRole('textbox', { name: words.tripTitle, exact: true });
  const summary = form.locator('details > summary').filter({ hasText: words.adjustments });
  await expect(summary.locator('..')).toHaveJSProperty('open', false);
  await summary.click();
  const stops = form.getByRole('textbox', { name: words.stops, exact: true });
  const startDate = form.getByLabel(words.startDate, { exact: true });
  const autoTitle = await title.inputValue();
  const route = handoff.getByRole('region', { name: locale === 'ja' ? '確認済みのルート' : locale === 'en' ? 'Reviewed route' : '已核對路線', exact: true });
  await expect(route.getByRole('heading', { name: autoTitle, exact: true })).toBeVisible();
  await expect(route.locator('ol li')).toHaveText([...city.stops]);
  const [source, url] = draft.credit.split('\n');
  const article = route.locator(`a[href=${JSON.stringify(url)}]`);
  await expect(article).toBeVisible();
  await expect(article).toHaveText(source.slice(source.indexOf(': ') + 2));
  expect(autoTitle.length).toBeGreaterThan(0);
  if (draft.expectedTitle !== null) expect(autoTitle).toBe(draft.expectedTitle);
  expect(await stops.inputValue()).toBe(city.stops.join('\n'));
  await summary.click();
  await expect(summary.locator('..')).toHaveJSProperty('open', false);
  await expect(stops).toBeHidden();
  expect(await startDate.inputValue()).toBe('');
  const zone = form.getByRole('textbox',{name: words.timezone, exact:true});
  await expect(zone).toHaveValue(city.timezone);
  if(draft.timezoneOverride) {
    await zone.fill(draft.timezoneOverride);
    await expect(zone).toHaveValue(draft.timezoneOverride);
  }
  if (locale === 'ja') await expect(handoff).toHaveAttribute('lang','ja');
  await expectNoOverflow(page, `${locale} starter planner`);
  await title.fill(draft.title);
  await startDate.fill(draft.date);
  const note = form.getByRole('textbox', { name: words.tripNote, exact: true });
  await note.fill(draft.note);
  await expect(title).toHaveValue(draft.title);
  await expect(startDate).toHaveValue(draft.date);
  await expect(note).toHaveValue(draft.note);
  const confirm = visible(handoff.getByRole('checkbox', { name: words.confirmDevice, exact: true }));
  await expect(confirm).toHaveCount(1);
  await expect(confirm).toBeEnabled();
  await confirm.focus();
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Space');
  await expect(confirm).toBeChecked();
  const save = visible(handoff.getByRole('button', { name: words.saveInitial, exact: true }));
  await expect(save).toBeEnabled();
  await page.keyboard.press('Tab');
  await expect(save).toBeFocused();
  const nav = page.locator('.k-bottom-nav');
  if (await nav.isVisible()) {
    const panel = handoff.locator('.cs-save-panel');
    await expect(panel).toBeInViewport({ ratio: 1 });
    const bounds = (await panel.boundingBox())!;
    expect(bounds.y + bounds.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
  }
  await page.keyboard.press('Enter');
  const editor = deviceEditor(page);
  await expect(editor).toHaveCount(1);
  await expect(editor.getByRole('heading', { name: words.deviceHeading, exact: true })).toBeVisible();
  await expect(visible(page.getByTestId('guest-save-state'))).toHaveText(words.deviceSaved);
  await expect(editor.getByRole('heading', { name: words.deviceHeading, exact: true })).toBeFocused();
  await waitForClientReady(page);
}

async function openSavedDraftForEditing(page: Page, origin: string, locale: PlannerLocale, title: string) {
  const words = workroom[locale];
  const response = await page.goto(origin + `/${locale === 'ja' ? 'en' : locale}/trips`);
  expect(response?.status()).toBe(200);
  await waitForClientReady(page);
  await expect(visible(page.getByRole('heading', { name: words.tripsHeading, exact: true }))).toBeVisible();
  await expectNoOverflow(page, `${locale} saved draft list`);
  const preview = visible(page.getByRole('button', { name: words.previewDrafts, exact: true }));
  await expect(preview).toBeEnabled();
  await expect(page.locator('body')).not.toContainText(title);
  await enterControl(page, preview);
  await enterControl(page, visible(page.getByRole('button', { name: words.editDraft + ' · ' + title, exact: true })));
  const editor = deviceEditor(page);
  await expect(editor).toHaveCount(1);
  await expect(editor.getByRole('heading', { name: words.deviceHeading, exact: true })).toBeVisible();
  await expect(editor.getByTestId('guest-save-state')).toBeVisible();
  await waitForClientReady(page);
}

function stopOne(editor: Locator, locale: PlannerLocale) {
  return editor.getByRole('group', { name: workroom[locale].stopPrefix + '1', exact: true }).first();
}

async function expectRestoredDraft(page: Page, locale: PlannerLocale, expected: {
  title: string; date: string; timezone?: string; stops: string[]; credit: string; travellerNote: string; secondDayTitle: string | null;
}) {
  const words = workroom[locale];
  const editor = deviceEditor(page);
  await expect(editor).toHaveCount(1);
  expect(await editor.getByRole('textbox', { name: words.draftTitle, exact: true }).inputValue()).toBe(expected.title);
  expect(await editor.getByLabel(words.draftDate, { exact: true }).inputValue()).toBe(expected.date);
  if(expected.timezone) await expect(editor.getByRole('textbox',{name:words.draftTimezone,exact:true})).toHaveValue(expected.timezone);
  if(locale==='ja') await expect(editor).toHaveAttribute('lang','ja');
  await expect(editor.getByRole('textbox', { name: words.draftStop, exact: true })).toHaveCount(expected.stops.length);
  for (const [index, expectedStop] of expected.stops.entries()) {
    const stop = editor.getByRole('group', { name: words.stopPrefix + (index + 1), exact: true });
    await expect(stop).toHaveCount(1);
    expect(await stop.getByRole('textbox', { name: words.draftStop, exact: true }).inputValue()).toBe(expectedStop);
    const privateNote = await stop.getByRole('textbox', { name: words.draftPrivateNote, exact: true }).inputValue();
    if (index === 0) expectCreditedNote(privateNote, expected);
    else expect(privateNote).toBe('');
  }
  const dayTwo = editor.getByRole('group', { name: words.dayTwo, exact: true });
  if (expected.secondDayTitle === null) {
    await expect(dayTwo).toHaveCount(0);
  } else {
    await expect(dayTwo).toHaveCount(1);
    expect(await dayTwo.getByRole('textbox', { name: words.draftDayTitle, exact: true }).inputValue()).toBe(expected.secondDayTitle);
  }
}

async function editAndSaveDraft(page: Page, locale: PlannerLocale, edit: {
  title: string; date: string; credit: string;
  initialTravellerNote: string; travellerNote: string; secondDayTitle: string;
}) {
  const words = workroom[locale];
  const editor = deviceEditor(page);
  await expect(editor).toHaveCount(1);
  await editor.getByRole('textbox', { name: words.draftTitle, exact: true }).fill(edit.title);
  await editor.getByLabel(words.draftDate, { exact: true }).fill(edit.date);
  await expect(editor.getByRole('textbox', { name: words.draftTitle, exact: true })).toHaveValue(edit.title);
  await expect(editor.getByLabel(words.draftDate, { exact: true })).toHaveValue(edit.date);
  const stop = stopOne(editor, locale);
  const privateNote = stop.getByRole('textbox', { name: words.draftPrivateNote, exact: true });
  expectCreditedNote(await privateNote.inputValue(), {
    credit: edit.credit, travellerNote: edit.initialTravellerNote,
  });
  await privateNote.fill(edit.credit + '\n\n' + edit.travellerNote);
  await expect(privateNote).toHaveValue(edit.credit + '\n\n' + edit.travellerNote);
  await enterControl(page, visible(editor.getByRole('button', { name: words.addDay, exact: true })));
  const dayTwo = editor.getByRole('group', { name: words.dayTwo, exact: true });
  await expect(dayTwo).toBeVisible();
  await dayTwo.getByRole('textbox', { name: words.draftDayTitle, exact: true }).fill(edit.secondDayTitle);
  await expect(dayTwo.getByRole('textbox', { name: words.draftDayTitle, exact: true })).toHaveValue(edit.secondDayTitle);
  await expectNoOverflow(page, `${locale} edited device draft`);
  await enterControl(page, visible(editor.getByRole('button', { name: words.saveDraft, exact: true })));
  await expect(visible(page.getByRole('status', { name: words.importStatus, exact: true }))).toHaveText(words.editedSaved);
  await expect(visible(page.getByRole('button', { name: words.editDraft + ' · ' + edit.title, exact: true }))).toBeVisible();
}

async function signInFromGuide(page: Page, journey: ConnectedJourney, locale: Locale, guideTitle: string, guideId: string) {
  const words = booking[locale];
  const nextPath = `/${locale}/g/${guideId}`;
  await expect(visible(page.getByRole('heading', { name: guideTitle, exact: true }))).toBeVisible();
  const panel = bookingPanel(page);
  await expect(panel).toHaveCount(1);
  await expect(panel).toBeVisible();
  const signIn = visible(panel.getByRole('link', { name: words.signInLink, exact: true }));
  await expect(signIn).toBeVisible();
  expect(await signIn.getAttribute('href')).toBe(`/${locale}/sign-in?next=${encodeURIComponent(nextPath)}`);
  await enterControl(page, signIn);
  await page.waitForURL(url => url.origin === journeyOrigins.matching && url.pathname === `/${locale}/sign-in`);
  await waitForClientReady(page);
  expect(new URL(page.url()).searchParams.get('next')).toBe(nextPath);
  await expect(visible(page.getByRole('heading', { name: words.signInHeading, exact: true }))).toBeVisible();
  const signInForm = visible(page.locator('form.k-form'));
  await expect(signInForm).toHaveCount(1);
  await signInForm.getByLabel(words.email, { exact: true }).fill(journey.traveller.email);
  await signInForm.getByLabel(words.password, { exact: true }).fill(journey.traveller.password);
  await enterControl(page, visible(signInForm.getByRole('button', { name: words.signInButton, exact: true })));
  await page.waitForURL(url => url.origin === journeyOrigins.matching && url.pathname === nextPath &&
    url.search === '' && url.hash === '', { timeout: 30_000 });
  await waitForClientReady(page);
}

async function chooseSavedDates(page: Page, locale: Locale, expected: {
  start: string; end: string; party: number; message: string;
}) {
  const words = booking[locale];
  const panel = bookingPanel(page);
  await expect(panel).toHaveCount(1);
  const action = visible(panel.getByRole('button', { name: words.useSavedDates, exact: true }));
  await expect(action).toBeVisible();
  const { start, end, party, note } = bookingControls(panel);
  expect(await start.inputValue()).not.toBe(expected.start);
  expect(await end.inputValue()).toBe('');
  await party.selectOption(String(expected.party));
  await note.fill(expected.message);
  await enterControl(page, action);
  expect(await start.inputValue()).toBe(expected.start);
  expect(await end.inputValue()).toBe(expected.end);
  expect(await party.inputValue()).toBe(String(expected.party));
  expect(await note.inputValue()).toBe(expected.message);
  await expect(action).toHaveCount(0);
}

async function expectSubmittedCommand(command: SubmittedBooking, expected: {
  guideId: string; start: string; end: string; party: number; message: string;
}) {
  expect(command.guideId).toBe(expected.guideId);
  expect(command.requestId).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
  expect(command.startsOn).toBe(expected.start);
  expect(command.endsOn).toBe(expected.end);
  expect(command.partySize).toBe(expected.party);
  expect(command.message).toBe(expected.message);
}

async function expectStoredBooking(journey: ConnectedJourney, guideId: string, expected: {
  status: string; start: string; end: string | null; party: number;
}) {
  const stored = observeConnectedJourney(journey.traveller.id, guideId);
  expect(stored.bookingRows).toBe(1);
  expect(stored.bookingStatus).toBe(expected.status);
  expect(stored.bookingStartsOn).toBe(expected.start);
  expect(stored.bookingEndsOn).toBe(expected.end);
  expect(stored.bookingPartySize).toBe(expected.party);
  expect(stored.accountTrips).toBe(0);
}

function historyRow(page: Page, locale: Locale, guideId: string) {
  return visible(page.getByTestId('my-booking-row')).filter({ has: page.locator(`a[href="/${locale}/g/${guideId}"]`) });
}

async function withdrawFromHistory(page: Page, locale: Locale, journey: ConnectedJourney, guideId: string) {
  const words = booking[locale];
  const panel = bookingPanel(page);
  await expect(panel).toHaveCount(1);
  const all = visible(panel.getByRole('link', { name: words.allRequests, exact: true }));
  await enterControl(page, all);
  await page.waitForURL(url => url.origin === journeyOrigins.matching && url.pathname === `/${locale}/requests`);
  await waitForClientReady(page);
  await expect(visible(page.getByRole('heading', { name: words.historyHeading, exact: true }))).toBeVisible();
  await expectNoOverflow(page, `${locale} request history`);
  const row = historyRow(page, locale, guideId);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-status', 'requested');
  await enterControl(page, visible(row.getByTestId('my-booking-withdraw')));
  await expect(visible(page.getByTestId('my-booking-notice'))).toHaveText(words.withdrawn);
  await expect(row).toHaveAttribute('data-status', 'withdrawn');
  await expect(visible(row.getByTestId('my-booking-withdraw'))).toHaveCount(0);
}

async function expectEmptyShelf(page: Page, city: ConnectedJourney['kualaLumpur'], response: PlaywrightResponse | null) {
  if (!response) throw Error('Expected an empty matching guide shelf response');
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.ok).toBe(true);
  expect(body.data).toEqual({ status: 'empty', items: [] });
  const shelf = page.getByRole('region', { name: workroom.ja.shelf, exact: true });
  await expect(shelf).toBeVisible();
  await expect(shelf.getByText(workroom.ja.emptyShelf, { exact: true })).toBeVisible();
  await expect(shelf.getByRole('link', { name: workroom.ja.openGuide, exact: true })).toHaveCount(0);
  expect(city.guide).toBeNull();
  await waitForClientReady(page);
}

export async function runDesktopNaraJourney(page: Page, journey: ConnectedJourney) {
  const baseline = flowBaseline(journey);
  const tracker = trackPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const starter = await fetchNaraCatalogue(page.request);
  expect(starter.language).toBe('ja');
  expect(starter.summary).toBe(journey.nara.stops.join(' → '));
  expect(starter.planUrl).toBe('https://kinnso-os.vercel.app' + journey.nara.planPath);
  const planPath = localPlannerPath(starter.planUrl, journey.nara);
  expect(planPath).toBe(journey.nara.planPath);
  await openStarterPlanner(page, journeyOrigins.matching, planPath, starter.title, starter.title);
  const initialDate = utcDay(21);
  const finalDate = utcDay(35);
  const finalEnd = followingDay(finalDate);
  const initialTitle = 'Nara draft before editing';
  const finalTitle = 'Nara edited private day';
  const initialNote = 'Initial private note for the Nara day.';
  const finalNote = 'Edited private note after returning to the saved trip.';
  const shelfResponse = waitForPublicShelf(page, journeyOrigins.matching, journey.nara);
  await saveInitialDraft(page, 'ja', journey.nara, {
    credit: starterCredits.nara,
    title: initialTitle, date: initialDate, note: initialNote, expectedTitle: starter.title, timezoneOverride: 'Asia/Singapore',
  });
  await expectReadyShelf(page, 'ja', journey.nara, await shelfResponse);
  await expectNoOverflow(page, 'desktop Nara confirmed device draft');
  await openSavedDraftForEditing(page, journeyOrigins.matching, 'ja', initialTitle);
  await expectRestoredDraft(page, 'ja', {
    title: initialTitle, date: initialDate, stops: journey.nara.stops, timezone: 'Asia/Singapore',
    credit: starterCredits.nara, travellerNote: initialNote, secondDayTitle: null,
  });
  await expectNoOverflow(page, 'desktop Nara restored draft');
  await editAndSaveDraft(page, 'ja', {
    title: finalTitle, date: finalDate, credit: starterCredits.nara,
    initialTravellerNote: initialNote, travellerNote: finalNote, secondDayTitle: 'Second Nara day',
  });
  await openSavedDraftForEditing(page, journeyOrigins.matching, 'ja', finalTitle);
  await expectRestoredDraft(page, 'ja', {
    title: finalTitle, date: finalDate, stops: journey.nara.stops, timezone: 'Asia/Singapore',
    credit: starterCredits.nara, travellerNote: finalNote, secondDayTitle: 'Second Nara day',
  });
  await expectNoOverflow(page, 'desktop Nara edited draft restored');
  expect(observeConnectedJourney(journey.traveller.id).accountTrips).toBe(0);
  expect(tracker.observed.filter(request => (request.path === '/api/trips' || request.path.startsWith('/api/trips/')) &&
    request.method !== 'GET')).toEqual([]);
  const shelf = visible(page.getByRole('region', { name: workroom.ja.shelf, exact: true }));
  const guideLink = visible(shelf.getByRole('listitem').first().getByRole('link', { name: workroom.ja.openGuide, exact: true }));
  await expect(guideLink).toBeVisible();
  await enterControl(page, guideLink);
  const guidePath = `/ja/g/${journey.nara.guide.id}`;
  await page.waitForURL(url => url.origin === journeyOrigins.matching && url.pathname === guidePath &&
    url.search === '' && url.hash === '');
  await waitForClientReady(page);
  await expect(visible(page.getByRole('heading', { name: journey.nara.guide.title, exact: true }))).toBeVisible();
  await expectNoOverflow(page, 'desktop Nara guide signed out');
  await signInFromGuide(page, journey, 'en', journey.nara.guide.title, journey.nara.guide.id);
  const interest = await page.request.get(journeyOrigins.matching + '/api/pilot-interest', { maxRedirects: 0 });
  expect(interest.status()).toBe(200);
  const interestBody = await interest.json();
  expect(interestBody).toEqual({ ok: true, data: { status: 'none', revision: 0, noticeMatches: false } });
  expect(Object.hasOwn(interestBody.data, 'activeNotice')).toBe(false);
  expect(observeConnectedJourney(journey.traveller.id).pilotInterestRows).toBe(0);
  expect(tracker.observed.filter(request => (request.path === '/api/pilot-interest' && request.method !== 'GET') ||
    request.path === '/api/ops/pilot-interest')).toEqual([]);
  await expect(visible(page.getByRole('heading', { name: journey.nara.guide.title, exact: true }))).toBeVisible();
  await expectNoOverflow(page, 'desktop Nara guide signed in');
  const expectedCommand = {
    guideId: journey.nara.guide.id, start: finalDate, end: finalEnd, party: 3,
    message: 'Please confirm the morning meeting point.',
  };
  await chooseSavedDates(page, 'en', expectedCommand);
  expect(tracker.bookings).toEqual([]);
  expect(observeConnectedJourney(journey.traveller.id, journey.nara.guide.id).bookingRows).toBe(0);
  const panel = bookingPanel(page);
  await expect(panel).toHaveCount(1);
  await enterControl(page, visible(panel.getByRole('button', { name: booking.en.send, exact: true })));
  await expect(visible(panel.getByTestId('booking-request-message'))).toHaveText(booking.en.saved);
  const inlineRow = visible(panel.getByTestId('booking-request-row'));
  await expect(inlineRow).toHaveCount(1);
  await expect(inlineRow).toHaveAttribute('data-status', 'requested');
  await expect.poll(() => tracker.bookings.length).toBe(1);
  await expectSubmittedCommand(tracker.bookings[0], expectedCommand);
  await expectStoredBooking(journey, journey.nara.guide.id, {
    status: 'requested', start: finalDate, end: finalEnd, party: expectedCommand.party,
  });
  await withdrawFromHistory(page, 'en', journey, journey.nara.guide.id);
  await expectStoredBooking(journey, journey.nara.guide.id, {
    status: 'withdrawn', start: finalDate, end: finalEnd, party: expectedCommand.party,
  });
  await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
}

export {
  workroom, visible, trackPage, waitForClientReady, enterControl, expectNoOverflow,
  expectNoJourneyFlowWrites, flowBaseline, publicShelfResponse, waitForPublicShelf,
  expectReadyShelf, expectEmptyShelf, openSavedDraftForEditing, deviceEditor,
};

export async function runMobileWestKowloonJourney(page: Page, journey: ConnectedJourney) {
  const baseline = flowBaseline(journey);
  const tracker = trackPage(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const origin = journeyOrigins.matching;
  const routeTitle = await openPublicStarter(page, origin, '/zh-HK/readings?city=q8646',
    journey.westKowloon.planPath, '規劃我的行程');
  await expect(page).toHaveURL(new URL(journey.westKowloon.planPath, origin).href);
  await expect(visible(page.getByRole('heading', { name: workroom['zh-HK'].planHeading, exact: true }))).toBeVisible();
  const initialDate = utcDay(22);
  const finalDate = utcDay(36);
  const finalEnd = followingDay(finalDate);
  const initialTitle = '西九龍私人行程草稿';
  const finalTitle = '西九龍私人行程（已修改）';
  const initialNote = '西九龍行程私人筆記初稿。';
  const finalNote = '返回裝置草稿後修改的私人筆記。';
  const shelfResponse = waitForPublicShelf(page, origin, journey.westKowloon);
  await saveInitialDraft(page, 'zh-HK', journey.westKowloon, {
    credit: starterCredits.westKowloon,
    title: initialTitle, date: initialDate, note: initialNote, expectedTitle: routeTitle,
  });
  await expectReadyShelf(page, 'zh-HK', journey.westKowloon, await shelfResponse);
  await expectNoOverflow(page, 'mobile West Kowloon confirmed device draft');
  await openSavedDraftForEditing(page, origin, 'zh-HK', initialTitle);
  await expectRestoredDraft(page, 'zh-HK', {
    title: initialTitle, date: initialDate, stops: journey.westKowloon.stops, timezone: journey.westKowloon.timezone,
    credit: starterCredits.westKowloon, travellerNote: initialNote, secondDayTitle: null,
  });
  await expectNoOverflow(page, 'mobile West Kowloon restored draft');
  await editAndSaveDraft(page, 'zh-HK', {
    title: finalTitle, date: finalDate, credit: starterCredits.westKowloon,
    initialTravellerNote: initialNote, travellerNote: finalNote, secondDayTitle: '西九龍第二天',
  });
  await openSavedDraftForEditing(page, origin, 'zh-HK', finalTitle);
  await expectRestoredDraft(page, 'zh-HK', {
    title: finalTitle, date: finalDate, stops: journey.westKowloon.stops, timezone: journey.westKowloon.timezone,
    credit: starterCredits.westKowloon, travellerNote: finalNote, secondDayTitle: '西九龍第二天',
  });
  await expectNoOverflow(page, 'mobile West Kowloon edited draft restored');
  expect(observeConnectedJourney(journey.traveller.id).accountTrips).toBe(0);
  expect(tracker.observed.filter(request => (request.path === '/api/trips' || request.path.startsWith('/api/trips/')) &&
    request.method !== 'GET')).toEqual([]);
  const shelf = visible(page.getByRole('region', { name: workroom['zh-HK'].shelf, exact: true }));
  const guideLink = visible(shelf.getByRole('link', { name: workroom['zh-HK'].openGuide, exact: true }));
  await expect(guideLink).toBeVisible();
  await enterControl(page, guideLink);
  const guidePath = `/zh-HK/g/${journey.westKowloon.guide.id}`;
  await page.waitForURL(url => url.origin === origin && url.pathname === guidePath && url.search === '' && url.hash === '');
  await waitForClientReady(page);
  await expect(visible(page.getByRole('heading', { name: journey.westKowloon.guide.title, exact: true }))).toBeVisible();
  await expectNoOverflow(page, 'mobile West Kowloon guide signed out');
  await signInFromGuide(page, journey, 'zh-HK', journey.westKowloon.guide.title, journey.westKowloon.guide.id);
  await expect(visible(page.getByRole('heading', { name: journey.westKowloon.guide.title, exact: true }))).toBeVisible();
  await expectNoOverflow(page, 'mobile West Kowloon guide signed in');
  const expectedCommand = {
    guideId: journey.westKowloon.guide.id, start: finalDate, end: finalEnd, party: 4,
    message: '請確認早上集合地點。',
  };
  await chooseSavedDates(page, 'zh-HK', expectedCommand);
  expect(tracker.bookings).toEqual([]);
  expect(observeConnectedJourney(journey.traveller.id, journey.westKowloon.guide.id).bookingRows).toBe(0);
  const panel = bookingPanel(page);
  await expect(panel).toHaveCount(1);
  let protectedStatus: number | null = null;
  let loseAcknowledgement = true;
  const pattern = '**/api/booking-requests';
  const routeHandler = async (route: Route) => {
    if (route.request().method() !== 'POST' || !loseAcknowledgement) {
      await route.continue();
      return;
    }
    loseAcknowledgement = false;
    const response = await route.fetch();
    protectedStatus = response.status();
    if (protectedStatus === 201) await route.abort('failed');
    else await route.fulfill({ response });
  };
  await page.route(pattern, routeHandler);
  try {
    await enterControl(page, visible(panel.getByRole('button', { name: booking['zh-HK'].send, exact: true })));
    await expect(visible(panel.getByTestId('booking-request-error'))).toHaveText(booking['zh-HK'].uncertain);
    const retry = visible(panel.getByRole('button', { name: booking['zh-HK'].retry, exact: true }));
    await expect(retry).toBeEnabled();
    expect(protectedStatus).toBe(201);
    expect(tracker.bookings).toHaveLength(1);
    await expectSubmittedCommand(tracker.bookings[0], expectedCommand);
    await expectStoredBooking(journey, journey.westKowloon.guide.id, {
      status: 'requested', start: finalDate, end: finalEnd, party: expectedCommand.party,
    });
    const words = booking['zh-HK'];
    expect(await panel.getByTestId('booking-request-start').isDisabled()).toBe(true);
    await page.reload();
    await waitForClientReady(page);
    const restoredPanel = bookingPanel(page);
    await expect(restoredPanel).toHaveCount(1);
    const restoredControls = bookingControls(restoredPanel);
    const restoredRetry = visible(restoredPanel.getByRole('button', { name: words.retry, exact: true }));
    await expect(restoredRetry).toBeVisible();
    await expect(restoredRetry).toBeEnabled();
    await expect(visible(restoredPanel.getByTestId('booking-request-error'))).toHaveText(words.uncertain);
    expect(await restoredControls.start.inputValue()).toBe(finalDate);
    expect(await restoredControls.end.inputValue()).toBe(finalEnd);
    expect(await restoredControls.party.inputValue()).toBe(String(expectedCommand.party));
    expect(await restoredControls.note.inputValue()).toBe(expectedCommand.message);
    expect(await restoredControls.start.isDisabled()).toBe(true);
    expect(await restoredControls.party.isDisabled()).toBe(true);
    expect(tracker.bookings).toHaveLength(1);
    await expectStoredBooking(journey, journey.westKowloon.guide.id, {
      status: 'requested', start: finalDate, end: finalEnd, party: expectedCommand.party,
    });
    await expectNoOverflow(page, 'mobile West Kowloon recovered request');
    const retried = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/booking-requests' &&
      response.request().method() === 'POST' && response.status() === 201).catch(() => null);
    await enterControl(page, restoredRetry);
    expect((await retried)?.status()).toBe(201);
    await expect(visible(restoredPanel.getByTestId('booking-request-message'))).toHaveText(words.saved);
    const restoredRow = visible(restoredPanel.getByTestId('booking-request-row'));
    await expect(restoredRow).toHaveCount(1);
    await expect(restoredRow).toHaveAttribute('data-status', 'requested');
    await expect.poll(() => tracker.bookings.length).toBe(2);
    expect(tracker.bookings[1].requestId).toBe(tracker.bookings[0].requestId);
    await expectSubmittedCommand(tracker.bookings[1], expectedCommand);
    await expectStoredBooking(journey, journey.westKowloon.guide.id, {
      status: 'requested', start: finalDate, end: finalEnd, party: expectedCommand.party,
    });
  } finally {
    await page.unroute(pattern, routeHandler);
  }
  await withdrawFromHistory(page, 'zh-HK', journey, journey.westKowloon.guide.id);
  await expectStoredBooking(journey, journey.westKowloon.guide.id, {
    status: 'withdrawn', start: finalDate, end: finalEnd, party: expectedCommand.party,
  });
  await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
}

export async function runJapaneseKualaLumpurJourney(page: Page, journey: ConnectedJourney) {
  const before = observeConnectedJourney(journey.traveller.id);
  const baseline = before.journeyFlowEvents;
  const tracker = trackPage(page);
  const origin = journeyOrigins.matching;
  const routeTitle = await openPublicStarter(page, origin, journey.kualaLumpur.placePath,
    journey.kualaLumpur.planPath, '旅のプランを作る');
  await expect(page).toHaveURL(new URL(journey.kualaLumpur.planPath, origin).href);
  await expect(visible(page.getByRole('heading', { name: workroom.ja.planHeading, exact: true }))).toBeVisible();
  const initialDate = utcDay(23);
  const finalDate = utcDay(37);
  const initialTitle = 'クアラルンプール草稿';
  const finalTitle = 'クアラルンプールの非公開プラン';
  const initialNote = 'クアラルンプールの最初のメモ。';
  const finalNote = '端末に戻ってから編集したメモ。';
  const shelfResponse = waitForPublicShelf(page, origin, journey.kualaLumpur);
  await saveInitialDraft(page, 'ja', journey.kualaLumpur, {
    credit: starterCredits.kualaLumpur,
    title: initialTitle, date: initialDate, note: initialNote, expectedTitle: routeTitle,
  });
  await expectEmptyShelf(page, journey.kualaLumpur, await shelfResponse);
  await expectNoOverflow(page, 'Kuala Lumpur confirmed device draft');
  await openSavedDraftForEditing(page, origin, 'ja', initialTitle);
  await expectRestoredDraft(page, 'ja', {
    title: initialTitle, date: initialDate, stops: journey.kualaLumpur.stops, timezone: journey.kualaLumpur.timezone,
    credit: starterCredits.kualaLumpur, travellerNote: initialNote, secondDayTitle: null,
  });
  await expectNoOverflow(page, 'Kuala Lumpur restored draft');
  await editAndSaveDraft(page, 'ja', {
    title: finalTitle, date: finalDate, credit: starterCredits.kualaLumpur,
    initialTravellerNote: initialNote, travellerNote: finalNote, secondDayTitle: 'Second Kuala Lumpur day',
  });
  await openSavedDraftForEditing(page, origin, 'ja', finalTitle);
  await expectRestoredDraft(page, 'ja', {
    title: finalTitle, date: finalDate, stops: journey.kualaLumpur.stops, timezone: journey.kualaLumpur.timezone,
    credit: starterCredits.kualaLumpur, travellerNote: finalNote, secondDayTitle: 'Second Kuala Lumpur day',
  });
  await expect(visible(page.getByRole('region', { name: workroom.ja.shelf, exact: true }))).toBeVisible();
  await expect(visible(page.getByRole('region', { name: workroom.ja.shelf, exact: true }))
    .getByText(workroom.ja.emptyShelf, { exact: true })).toBeVisible();
  await expectNoOverflow(page, 'Kuala Lumpur edited draft restored with empty shelf');
  expect(tracker.observed.some(request => request.path === '/api/public-guides/matched')).toBe(true);
  expect(tracker.bookings).toEqual([]);
  const stored = observeConnectedJourney(journey.traveller.id);
  expect(stored.accountTrips).toBe(0);
  expect(stored.bookingRows).toBe(before.bookingRows);
  await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
}

export async function runClosedControlJourney(page: Page, journey: ConnectedJourney) {
  const before = observeConnectedJourney(journey.traveller.id);
  const baseline = before.journeyFlowEvents;
  const origin = journeyOrigins.closed;
  const closedMatch = await page.request.get(origin + '/api/public-guides/matched', {
    params: { destinationId: journey.nara.destinationId, cityId: journey.nara.cityId }, maxRedirects: 0,
  });
  expect(closedMatch.status()).toBe(403);
  const closedBody = await closedMatch.json();
  expect(closedBody.ok).toBe(false);
  expect(closedBody.code).toBe('FORBIDDEN');
  const tracker = trackPage(page);
  await openStarterPlanner(page, origin, journey.nara.planPath, null, null);
  const initialDate = utcDay(24);
  const finalDate = utcDay(38);
  const initialTitle = 'Closed control draft before editing';
  const finalTitle = 'Closed control usable saved trip';
  const initialNote = 'Closed control private note before editing.';
  const finalNote = 'Closed control private note after editing and returning.';
  await saveInitialDraft(page, 'ja', journey.nara, {
    credit: starterCredits.nara,
    title: initialTitle, date: initialDate, note: initialNote, expectedTitle: null,
  });
  await expect(visible(page.getByRole('region', { name: workroom.ja.shelf, exact: true }))).toHaveCount(0);
  await expect(visible(page.getByRole('link', { name: workroom.ja.openGuide, exact: true }))).toHaveCount(0);
  await expectNoOverflow(page, 'closed control confirmed device draft');
  await openSavedDraftForEditing(page, origin, 'ja', initialTitle);
  await expectRestoredDraft(page, 'ja', {
    title: initialTitle, date: initialDate, stops: journey.nara.stops, timezone: journey.nara.timezone,
    credit: starterCredits.nara, travellerNote: initialNote, secondDayTitle: null,
  });
  await expectNoOverflow(page, 'closed control restored draft');
  await editAndSaveDraft(page, 'ja', {
    title: finalTitle, date: finalDate, credit: starterCredits.nara,
    initialTravellerNote: initialNote, travellerNote: finalNote, secondDayTitle: 'Second closed control day',
  });
  await openSavedDraftForEditing(page, origin, 'ja', finalTitle);
  await expectRestoredDraft(page, 'ja', {
    title: finalTitle, date: finalDate, stops: journey.nara.stops, timezone: journey.nara.timezone,
    credit: starterCredits.nara, travellerNote: finalNote, secondDayTitle: 'Second closed control day',
  });
  await expect(visible(page.getByRole('region', { name: workroom.ja.shelf, exact: true }))).toHaveCount(0);
  await expect(visible(page.getByRole('link', { name: workroom.ja.openGuide, exact: true }))).toHaveCount(0);
  await expectNoOverflow(page, 'closed control edited draft restored');
  expect(tracker.observed.filter(request => request.path === '/api/public-guides/matched' ||
    request.path.includes('/matched-guides'))).toEqual([]);
  expect(tracker.bookings).toEqual([]);
  const stored = observeConnectedJourney(journey.traveller.id);
  expect(stored.accountTrips).toBe(0);
  expect(stored.bookingRows).toBe(before.bookingRows);
  await expectNoJourneyFlowWrites(page, journey, tracker, baseline);
}
