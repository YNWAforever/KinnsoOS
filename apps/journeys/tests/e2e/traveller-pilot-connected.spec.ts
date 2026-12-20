import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { travellerPilotFixture, type TravellerPilotCity } from './helpers/traveller-pilot-fixture';

const pilot = travellerPilotFixture('task4');
const { origin } = pilot;

test.beforeEach(() => {
  test.setTimeout(180_000);
});

function deviceShelfPath(destinationId: string, cityId: TravellerPilotCity) {
  return '/api/public-guides/matched?destinationId=' + encodeURIComponent(destinationId) + '&cityId=' + cityId;
}

function futureDate(days: number) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

async function denial(
  response: { status(): number; json(): Promise<any>; headers(): Record<string, string> },
  statuses: number[],
) {
  expect(statuses).toContain(response.status());
  const body = await response.json();
  expect(body).toMatchObject({ ok: false });
  expect(body).not.toHaveProperty('data');
  expect(response.headers()['cache-control'] ?? '').toContain('no-store');
  expect(response.headers()['vary'] ?? '').toContain('Cookie');
}

test('qualifies the selected configured pair with reviewed mappings, visible entries and openable creator guides', async ({ browser }) => {
  const anonymous = await browser.newContext({ baseURL: origin });
  const member = await pilot.as(browser, 'en');
  try {
    const anonymousPage = await anonymous.newPage();
    const memberPage = await member.newPage();
    for (const cityKey of ['Q8646', pilot.partnerCity] as const) {
      const city = pilot.city(cityKey);
      const place = city.places[0];
      expect(pilot.cityIds).toContain(cityKey);
      const entryResponse = await anonymousPage.goto(origin + '/en/places/' + place.slug);
      expect(entryResponse?.status()).toBe(200);
      expect(entryResponse?.headers()['cache-control'] ?? '').toContain('private');
      expect(entryResponse?.headers()['cache-control'] ?? '').toContain('no-store');
      await expect(anonymousPage.getByRole('heading', { name: place.name, exact: true })).toBeVisible();
      const readerResponse = await anonymousPage.request.get(origin + '/api/guides/' + city.guide.id);
      expect(readerResponse.status()).toBe(200);
      const reader = await readerResponse.json();
      expect(reader.data).toMatchObject({ kind: 'itinerary', id: city.guide.id, title: city.guide.title });
      const guideResponse = await anonymousPage.goto(origin + '/en/g/' + city.guide.id);
      expect(guideResponse?.status()).toBe(200);
      await expect(anonymousPage.getByRole('heading', { name: city.guide.title, exact: true })).toBeVisible();

      const memberEntry = await memberPage.goto(origin + '/en/places/' + place.slug);
      expect(memberEntry?.status()).toBe(200);
      expect(memberEntry?.headers()['cache-control'] ?? '').toContain('private');
      expect(memberEntry?.headers()['cache-control'] ?? '').toContain('no-store');
      await expect(memberPage.getByRole('link', { name: 'Plan this trip', exact: true })).toBeVisible();
      const devicePath = deviceShelfPath(city.destinationId, cityKey);
      const shelf = await memberPage.request.get(origin + devicePath, { headers: { Origin: origin } });
      expect(shelf.status()).toBe(200);
      expect(shelf.headers()['cache-control']).toContain('private');
      expect(shelf.headers()['cache-control']).toContain('no-store');
      expect(shelf.headers()['vary']).toContain('Cookie');
      const body = await shelf.json();
      expect(body.data.status).toBe('ready');
      expect(body.data.items).toContainEqual(expect.objectContaining({
        id: city.guide.id, match: { kind: 'destination', matchedPlaceIds: [] },
      }));
    }
    if (pilot.partnerCity === 'Q334') {
      const singapore = pilot.city('Q334');
      const answerPage = await memberPage.goto(origin + '/en/places/cities/q334');
      expect(answerPage?.status()).toBe(200);
      expect(answerPage?.headers()['cache-control'] ?? '').toContain('private');
      expect(answerPage?.headers()['cache-control'] ?? '').toContain('no-store');
      const answerCard = memberPage.locator('#answer-gardens-by-the-bay-visit');
      await expect(answerCard).toBeVisible();
      await expect(answerCard.getByRole('heading', {
        name: /Which MRT exit should I use for Gardens by the Bay/,
      })).toBeVisible();
      const answerLink = answerCard.getByRole('link', {
        name: pilot.copy.en.planAnswer, exact: true,
      });
      await expect(answerLink).toBeVisible();
      const href = new URL((await answerLink.getAttribute('href'))!, origin);
      expect(href.pathname).toBe('/en/workroom/plan');
      expect(Object.fromEntries(href.searchParams)).toMatchObject({
        planSource: 'answer', cityId: 'Q334', topic: 'gardens-by-the-bay-visit',
        destinationId: singapore.destinationId,
      });
      await answerLink.focus();
      await memberPage.keyboard.press('Enter');
      await memberPage.waitForURL(url => url.pathname === '/en/workroom/plan');
      await expect(memberPage.getByRole('heading', {
        name: /Which MRT exit should I use for Gardens by the Bay/,
      })).toBeVisible();
    }
  } finally {
    await Promise.allSettled([anonymous.close(), member.close()]);
  }
});

test('English traveller carries a real place through device save, import, shelf and confirmed request', async ({ browser }) => {
  await pilot.runLanguageJourney(browser, { locale: 'en', account: 'en', entry: 'place' });
});

test('Hong Kong Traditional Chinese traveller carries a real answer through the mobile keyboard path', async ({ browser }) => {
  await pilot.runLanguageJourney(browser, { locale: 'zh-HK', account: 'zhHK', entry: 'answer', mobile: true });
});

test('warm v2 browser stays unmeasured until withdrawal clears tracking', async ({ browser }) => {
  await pilot.runWarmMeasurementExercise(browser);
});

test('a guide withdrawn between reads leaves an honest empty account shelf', async ({ browser }) => {
  const context = await pilot.as(browser, 'en');
  const page = await context.newPage();
  const target = pilot.city(pilot.partnerCity);
  const guide = target.guide;
  const path = '/api/trips/TRIP_ID/matched-guides';
  try {
    const trip = await pilot.createContextualTrip(page, 'en', pilot.partnerCity, 'Withdrawal shelf ' + randomUUID().slice(0, 8));
    const firstRead = page.waitForResponse(response =>
      new URL(response.url()).pathname === path.replace('TRIP_ID', trip.id) &&
      response.request().method() === 'GET');
    const tripResponse = await page.goto(origin + '/en/trips/' + trip.id);
    expect(tripResponse?.status()).toBe(200);
    const first = await firstRead;
    expect(first.status()).toBe(200);
    expect((await first.json()).data.items.map((item: { id: string }) => item.id)).toContain(guide.id);
    await expect(page.getByRole('heading', { name: 'Guides for this trip', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open matching guide', exact: true })).toBeVisible();

    const version = await pilot.withdrawGuide(guide.id);
    try {
      const reread = page.waitForResponse(response =>
        new URL(response.url()).pathname === path.replace('TRIP_ID', trip.id) &&
        response.request().method() === 'GET');
      await page.reload();
      const second = await reread;
      expect(second.status()).toBe(200);
      expect((await second.json()).data.items).toEqual([]);
      await expect(page.getByRole('link', { name: 'Open matching guide', exact: true })).toHaveCount(0);
      await expect(page.getByText('No published guides match this destination yet.', { exact: true })).toBeVisible();
    } finally {
      pilot.restoreGuide(guide.id, version);
    }
  } finally {
    await context.close();
  }
});

test('a linked device draft posts only its reviewed stop, not the first city Place', async ({ browser }) => {
  const context = await pilot.as(browser, 'en');
  try {
    const page = await context.newPage();
    const city = pilot.city('Q8646');
    const place = city.places[1];
    const title = 'Linked device draft ' + randomUUID().slice(0, 8);
    // Manual free-text entry never links a stop. Seed a confirmed starter-style record instead.
    await page.goto(origin + '/en/trips');
    await page.evaluate(draft => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('kinnso_guest_drafts_v1', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('trips', { keyPath: 'id' });
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('trips', 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.objectStore('trips').add(draft);
        open.result.close();
      };
    }), {
      id: randomUUID(), ownerId: 'guest-' + randomUUID(), purpose: 'personal', origin: 'manual',
      title, timezone: city.timezone, startDate: null, pendingPhotos: [],
      guideContext: { cityId: 'Q8646', destinationId: city.destinationId },
      days: [{ offset: 0, title: 'Day 1', stops: [{
        title: place.name, placeId: place.id, travellerNote: 'Private note', startMinuteOfDay: null, durationMinutes: null,
      }] }],
    });
    await page.getByRole('button', { name: 'Show saved trips', exact: true }).click();
    const shelf = pilot.deviceShelfResponse(page, 'Q8646', [place.id]);
    await page.getByRole('button', { name: 'Continue editing · ' + title, exact: true }).click();
    const response = await shelf;
    expect(response.status()).toBe(200);
    expect((await response.json()).data.items).toContainEqual(expect.objectContaining({
      id: city.guide.id, match: { kind: 'destination', matchedPlaceIds: [] },
    }));
  } finally {
    await context.close();
  }
});

test('pausing the designated run closes pilot shelf reads and preserves the saved account trip', async ({ browser }) => {
  const context = await pilot.as(browser, 'en');
  const page = await context.newPage();
  const hongKong = pilot.city('Q8646');
  const draftTitle = 'Paused device draft ' + randomUUID().slice(0, 8);
  try {
    await pilot.openDraftEditor(page, { locale: 'en', entry: 'place' });
    await pilot.saveDeviceDraft(page, { locale: 'en', title: draftTitle,
      stop: 'Paused draft stop', expectedPlaceIds: [], note: 'Paused draft note' });
    const trip = await pilot.createContextualTrip(page, 'en', 'Q8646', 'Paused run trip ' + randomUUID().slice(0, 8));
    const path = '/api/trips/' + trip.id + '/matched-guides';
    const first = page.waitForResponse(response =>
      new URL(response.url()).pathname === path && response.request().method() === 'GET');
    await page.goto(origin + '/en/trips/' + trip.id);
    expect((await first).status()).toBe(200);
    await expect(page.getByRole('link', { name: 'Open matching guide', exact: true })).toBeVisible();

    const paused = pilot.sql(`with changed as (
      update kinnso_internal.pilot_runs
      set status='paused', revision=revision+1, updated_at=clock_timestamp()
      where id='${pilot.runId}'::uuid and status='running' returning 1
    ) select count(*) from changed`);
    expect(paused).toBe('1');
    try {
      const deniedRead = page.waitForResponse(response =>
        new URL(response.url()).pathname === path && response.request().method() === 'GET');
      await page.getByRole('button', { name: 'Load current version', exact: true }).click();
      expect((await deniedRead).status()).toBe(403);
      await expect(page).toHaveURL(origin + '/en/trips/' + trip.id);
      await expect(page.getByRole('heading', { name: trip.title, exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Guides for this trip', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Open matching guide', exact: true })).toHaveCount(0);
      const device = await page.request.get(origin +
        deviceShelfPath(hongKong.destinationId, 'Q8646'), { headers: { Origin: origin } });
      await denial(device, [403]);

      const listResponse = page.waitForResponse(response =>
        new URL(response.url()).pathname === '/api/trips' && response.request().method() === 'GET');
      await page.locator('main').getByRole('link', { name: 'My trips', exact: true }).click();
      await listResponse;
      await page.getByRole('button', { name: 'Show saved trips', exact: true }).click();
      const deniedDraftShelf = pilot.deviceShelfResponse(page, pilot.partnerCity, []);
      await page.getByRole('button', { name: 'Continue editing · ' + draftTitle, exact: true }).click();
      expect((await deniedDraftShelf).status()).toBe(403);
      await expect(page.getByRole('textbox', { name: 'Draft trip title', exact: true })).toHaveValue(draftTitle);
      await expect(page.getByRole('heading', { name: 'Guides for this device trip', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Open matching guide', exact: true })).toHaveCount(0);
    } finally {
      pilot.sql(`update kinnso_internal.pilot_runs
        set status='running', revision=revision+1, updated_at=clock_timestamp()
        where id='${pilot.runId}'::uuid and status='paused'`);
    }
  } finally {
    await context.close();
  }
});

test('signed-out and nonparticipant requests cannot enter the pilot or reuse an eligible shelf', async ({ browser }) => {
  const hongKong = pilot.city('Q8646');
  const path = deviceShelfPath(hongKong.destinationId, 'Q8646');
  const anonymous = await browser.newContext({ baseURL: origin });
  const outsider = await pilot.as(browser, 'outsider');
  const member = await pilot.as(browser, 'en');
  try {
    const anonymousPage = await anonymous.newPage();
    const outsiderPage = await outsider.newPage();
    const memberPage = await member.newPage();

    const allowed = await memberPage.request.get(origin + path, { headers: { Origin: origin } });
    expect(allowed.status()).toBe(200);
    expect(allowed.headers()['cache-control']).toContain('private, no-store');
    expect(allowed.headers()['vary']).toContain('Cookie');
    expect((await allowed.json()).data.items.map((item: { id: string }) => item.id)).toContain(hongKong.guide.id);

    const anonymousApi = await anonymousPage.request.get(origin + path, { headers: { Origin: origin } });
    await denial(anonymousApi, [401]);
    const outsiderApi = await outsiderPage.request.get(origin + path, { headers: { Origin: origin } });
    await denial(outsiderApi, [403, 404]);

    const placeResponse = await anonymousPage.goto(origin + '/en/places/q17541');
    expect(placeResponse?.status()).toBe(200);
    await expect(anonymousPage.getByRole('link', { name: 'Plan this trip', exact: true })).toHaveCount(0);
    const outsiderPlace = await outsiderPage.goto(origin + '/en/places/q17541');
    expect(outsiderPlace?.status()).toBe(200);
    await expect(outsiderPage.getByRole('link', { name: 'Plan this trip', exact: true })).toHaveCount(0);
    const outsiderCity = await outsiderPage.goto(origin + '/zh-HK/places/cities/q8646');
    expect(outsiderCity?.status()).toBe(200);
    await expect(outsiderPage.locator('a[href*="/workroom/plan"]')).toHaveCount(0);
    const outsiderReadings = await outsiderPage.goto(origin + '/en/readings');
    expect(outsiderReadings?.status()).toBe(200);
    await expect(outsiderPage.locator('a[href*="/workroom/plan"]')).toHaveCount(0);

    const shelfRequests: string[] = [];
    outsiderPage.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname === '/api/public-guides/matched') shelfRequests.push(url.pathname + url.search);
    });
    const directStudio = await outsiderPage.goto(origin +
      '/zh-HK/workroom/plan?planSource=answer&cityId=Q8646&topic=star-ferry-piers');
    expect(directStudio?.status()).toBe(200);
    await expect(outsiderPage.locator('#studio-question')).toBeVisible();
    await expect(outsiderPage.getByText('Planning around', { exact: true })).toHaveCount(0);
    await expect(outsiderPage.getByRole('button', { name: '以這個問題開始', exact: true })).toHaveCount(0);
    await expect(outsiderPage.getByRole('heading', { name: '此行程的攻略', exact: true })).toHaveCount(0);
    expect(shelfRequests).toEqual([]);

    const outsiderTrip = await pilot.createContextualTrip(outsiderPage, 'en', 'Q8646',
      'Outside membership trip ' + randomUUID().slice(0, 8));
    const outsiderAccountShelf = await outsiderPage.request.get(origin +
      '/api/trips/' + outsiderTrip.id + '/matched-guides', { headers: { Origin: origin } });
    await denial(outsiderAccountShelf, [403]);
    const anonymousAccountShelf = await anonymousPage.request.get(origin +
      '/api/trips/' + outsiderTrip.id + '/matched-guides', { headers: { Origin: origin } });
    await denial(anonymousAccountShelf, [401]);
  } finally {
    await Promise.allSettled([anonymous.close(), outsider.close(), member.close()]);
  }
});

test('nonpilot destination and forged destination requests stay closed for an active traveller', async ({ browser }) => {
  const context = await pilot.as(browser, 'en');
  const page = await context.newPage();
  const tokyo = pilot.city('Q1490');
  const hongKong = pilot.city('Q8646');
  const partner = pilot.city(pilot.partnerCity);
  const unselected = pilot.city(pilot.unselectedCity);
  try {
    const placeResponse = await page.goto(origin + '/en/places/q615183');
    expect(placeResponse?.status()).toBe(200);
    await expect(page.getByRole('link', { name: 'Plan this trip', exact: true })).toHaveCount(0);
    const directStudio = await page.goto(origin +
      '/en/workroom/plan?planSource=place&cityId=Q1490&placeId=Q615183');
    expect(directStudio?.status()).toBe(200);
    await expect(page.locator('#studio-question')).toBeVisible();
    await expect(page.getByText('Planning around', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Start with this place', exact: true })).toHaveCount(0);
    const unselectedPlace = await page.goto(origin + '/en/places/' + unselected.places[0].slug);
    expect(unselectedPlace?.status()).toBe(200);
    await expect(page.getByRole('link', { name: 'Plan this trip', exact: true })).toHaveCount(0);
    const forgedPlace = await page.goto(origin +
      '/en/workroom/plan?planSource=place&cityId=Q8646&placeId=' + partner.places[0].qid);
    expect(forgedPlace?.status()).toBe(200);
    await expect(page.getByRole('button', { name: 'Start with this place', exact: true })).toHaveCount(0);

    const nonpilotShelf = await page.request.get(origin +
      deviceShelfPath(tokyo.destinationId, 'Q1490'), { headers: { Origin: origin } });
    await pilot.denyOrHide(nonpilotShelf);
    const forgedShelf = await page.request.get(origin +
      deviceShelfPath(tokyo.destinationId, 'Q8646'), { headers: { Origin: origin } });
    await pilot.denyOrHide(forgedShelf);
    const unselectedShelf = await page.request.get(origin +
      deviceShelfPath(unselected.destinationId, pilot.unselectedCity), { headers: { Origin: origin } });
    await pilot.denyOrHide(unselectedShelf);
    const forgedReverse = await page.request.get(origin +
      deviceShelfPath(hongKong.destinationId, pilot.unselectedCity), { headers: { Origin: origin } });
    await pilot.denyOrHide(forgedReverse);
    const forgedPartner = await page.request.get(origin +
      deviceShelfPath(partner.destinationId, 'Q8646'), { headers: { Origin: origin } });
    await pilot.denyOrHide(forgedPartner);
    const forgedHongKong = await page.request.get(origin +
      deviceShelfPath(hongKong.destinationId, pilot.partnerCity), { headers: { Origin: origin } });
    await pilot.denyOrHide(forgedHongKong);

    const trip = await pilot.createContextualTrip(page, 'en', 'Q1490', 'Outside qualified city ' + randomUUID().slice(0, 8));
    const matchedPath = '/api/trips/' + trip.id + '/matched-guides';
    const direct = await page.request.get(origin + matchedPath, { headers: { Origin: origin } });
    await pilot.denyOrHide(direct);
    const forgedQuery = await page.request.get(origin + matchedPath + '?destinationId=' + hongKong.destinationId,
      { headers: { Origin: origin } });
    await pilot.denyOrHide(forgedQuery);
    const shelf = page.waitForResponse(response =>
      new URL(response.url()).pathname === matchedPath && response.request().method() === 'GET');
    await page.goto(origin + '/en/trips/' + trip.id);
    const shelfResponse = await shelf;
    await pilot.denyOrHide(shelfResponse);
    await expect(page.getByRole('heading', { name: trip.title, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open matching guide', exact: true })).toHaveCount(0);
    await expect(page.getByText('Matching guides are temporarily unavailable.', { exact: true })
      .or(page.getByText('No published guides match this destination yet.', { exact: true }))).toBeVisible();
  } finally {
    await context.close();
  }
});

test('revoked membership stops the pilot shelf while ordinary trip, bookmark, request and recovery paths remain usable', async ({ browser }) => {
  const revokedContext = await pilot.as(browser, 'revoked');
  const outsiderContext = await pilot.as(browser, 'outsider');
  try {
    const revokedPage = await revokedContext.newPage();
    const hongKong = pilot.city('Q8646');
    const trip = await pilot.createContextualTrip(revokedPage, 'en', 'Q8646',
      'Revocable saved trip ' + randomUUID().slice(0, 8));
    const firstShelf = revokedPage.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/trips/' + trip.id + '/matched-guides' &&
      response.request().method() === 'GET');
    await revokedPage.goto(origin + '/en/trips/' + trip.id);
    expect((await firstShelf).status()).toBe(200);
    await expect(revokedPage.getByRole('link', { name: 'Open matching guide', exact: true })).toBeVisible();

    const changed = pilot.sql(`with changed as (
      update kinnso_internal.pilot_participants
      set status='withdrawn', revision=revision+1, updated_at=clock_timestamp()
      where run_id='${pilot.runId}'::uuid and user_id='${pilot.account('revoked').id}'::uuid
      returning 1
    ) select count(*) from changed`);
    expect(changed).toBe('1');
    const revokedShelf = revokedPage.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/trips/' + trip.id + '/matched-guides' &&
      response.request().method() === 'GET');
    await revokedPage.getByRole('button', { name: 'Load current version', exact: true }).click();
    const revokedShelfResponse = await revokedShelf;
    expect(revokedShelfResponse.status()).toBe(403);
    expect(revokedShelfResponse.headers()['cache-control'] ?? '').toContain('no-store');
    expect(revokedShelfResponse.headers()['vary'] ?? '').toContain('Cookie');
    await expect(revokedPage).toHaveURL(origin + '/en/trips/' + trip.id);
    await expect(revokedPage.getByRole('heading', { name: trip.title, exact: true })).toBeVisible();
    await expect(revokedPage.getByRole('heading', { name: 'Guides for this trip', exact: true })).toHaveCount(0);
    await expect(revokedPage.getByRole('link', { name: 'Open matching guide', exact: true })).toHaveCount(0);

    const editedTitle = trip.title + ' edited';
    await revokedPage.getByRole('textbox', { name: 'Trip title', exact: true }).fill(editedTitle);
    const editResponse = revokedPage.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/trips/' + trip.id + '/commands' &&
      response.request().method() === 'POST');
    await revokedPage.getByRole('button', { name: 'Save trip details', exact: true }).click();
    expect((await editResponse).status()).toBe(200);
    const retained = await revokedPage.request.get(origin + '/api/trips/' + trip.id, { headers: { Origin: origin } });
    expect(retained.status()).toBe(200);
    expect((await retained.json()).data.title).toBe(editedTitle);
    const revokedDevice = await revokedPage.request.get(origin +
      deviceShelfPath(hongKong.destinationId, 'Q8646'), { headers: { Origin: origin } });
    await denial(revokedDevice, [403]);

    const outsiderPage = await outsiderContext.newPage();
    const ordinary = await pilot.createOrdinaryTrip(outsiderPage, 'Ordinary outsider trip ' + randomUUID().slice(0, 8));
    const ordinaryPage = await outsiderPage.goto(origin + '/en/trips/' + ordinary.id);
    expect(ordinaryPage?.status()).toBe(200);
    await expect(outsiderPage.getByRole('heading', { name: ordinary.title, exact: true })).toBeVisible();
    const ordinaryEdited = ordinary.title + ' updated';
    await outsiderPage.getByRole('textbox', { name: 'Trip title', exact: true }).fill(ordinaryEdited);
    const ordinarySave = outsiderPage.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/trips/' + ordinary.id + '/commands' &&
      response.request().method() === 'POST');
    await outsiderPage.getByRole('button', { name: 'Save trip details', exact: true }).click();
    expect((await ordinarySave).status()).toBe(200);

    const bookmark = await outsiderPage.request.post(origin + '/api/bookmarks', {
      headers: { Origin: origin },
      data: { requestId: randomUUID(), guideId: hongKong.guide.id, desiredState: true },
    });
    expect(bookmark.status()).toBe(200);
    const bookmarks = await outsiderPage.request.get(origin + '/api/bookmarks?guideId=' + hongKong.guide.id,
      { headers: { Origin: origin } });
    expect(bookmarks.status()).toBe(200);
    expect((await bookmarks.json()).data).toEqual([
      expect.objectContaining({ guide_id: hongKong.guide.id }),
    ]);

    const bookingId = randomUUID();
    const bookingDate = futureDate(30);
    const booking = await outsiderPage.request.post(origin + '/api/booking-requests', {
      headers: { Origin: origin },
      data: { requestId: bookingId, guideId: hongKong.guide.id, startsOn: bookingDate,
        endsOn: null, partySize: 1, message: 'Outside pilot ordinary request' },
    });
    expect(booking.status()).toBe(201);
    const bookingReceipt = (await booking.json()).data;
    expect(bookingReceipt.id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
    expect(bookingReceipt).toMatchObject({ guideId: hongKong.guide.id, status: 'requested' });
    const replay = await outsiderPage.request.post(origin + '/api/booking-requests', {
      headers: { Origin: origin },
      data: { requestId: bookingId, guideId: hongKong.guide.id, startsOn: bookingDate,
        endsOn: null, partySize: 1, message: 'Outside pilot ordinary request' },
    });
    expect(replay.status()).toBe(201);
    expect((await replay.json()).data.id).toBe(bookingReceipt.id);
    expect(pilot.sql(`select count(*) from public.booking_requests
      where id='${bookingReceipt.id}'::uuid and traveler_user_id='${pilot.account('outsider').id}'::uuid`)).toBe('1');

    const recoveredTitle = 'Outside pilot recovered draft ' + randomUUID().slice(0, 8);
    const recoveryRequests: string[] = [];
    outsiderPage.on('request', request => {
      if (new URL(request.url()).pathname === '/api/public-guides/matched') recoveryRequests.push(request.url());
    });
    await pilot.recoverOrdinaryDeviceDraft(outsiderPage, recoveredTitle);
    await expect(outsiderPage.getByRole('heading', { name: 'Guides for this device trip', exact: true })).toHaveCount(0);
    expect(recoveryRequests).toEqual([]);
  } finally {
    await Promise.allSettled([revokedContext.close(), outsiderContext.close()]);
  }
});

test('switching accounts in one browser denies the first account trip and shelf', async ({ browser }) => {
  const context = await pilot.as(browser, 'en');
  const page = await context.newPage();
  try {
    const trip = await pilot.createContextualTrip(page, 'en', 'Q8646',
      'Account switch trip ' + randomUUID().slice(0, 8));
    const firstShelf = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/trips/' + trip.id + '/matched-guides' &&
      response.request().method() === 'GET');
    await page.goto(origin + '/en/trips/' + trip.id);
    expect((await firstShelf).status()).toBe(200);
    await expect(page.getByRole('heading', { name: trip.title, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open matching guide', exact: true })).toBeVisible();

    await page.goto(origin + '/en/me');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.waitForURL(url => url.pathname !== '/en/me');
    const signedOut = await page.request.get(origin + '/api/session');
    expect((await signedOut.json()).data).toBeNull();

    await context.clearCookies();
    await context.addCookies(pilot.account('outsider').storageState.cookies);
    const switched = await page.request.get(origin + '/api/session');
    expect((await switched.json()).data.id).toBe(pilot.account('outsider').id);

    const listResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/trips' && response.request().method() === 'GET');
    await page.goto(origin + '/en/trips');
    await listResponse;
    await expect(page.getByText(trip.title, { exact: true })).toHaveCount(0);

    const deniedTrip = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/trips/' + trip.id && response.request().method() === 'GET');
    await page.goto(origin + '/en/trips/' + trip.id);
    await denial(await deniedTrip, [404]);
    await expect(page.getByRole('heading', { name: trip.title, exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Open matching guide', exact: true })).toHaveCount(0);
    const deniedShelf = await page.request.get(origin + '/api/trips/' + trip.id + '/matched-guides',
      { headers: { Origin: origin } });
    await denial(deniedShelf, [403, 404]);

    expect(pilot.sql(`select count(*) from public.trips
      where id='${trip.id}'::uuid and owner_user_id='${pilot.account('en').id}'::uuid`)).toBe('1');
  } finally {
    await context.close();
  }
});
