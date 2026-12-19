import { expect, test as base, type APIRequestContext, type APIResponse } from '@playwright/test';
import { isDeepStrictEqual } from 'node:util';
import { createConnectedJourney, journeyOrigins, localPlannerPath, type ConnectedJourney } from './helpers/connected-journey';
import {
  runClosedControlJourney, runDesktopNaraJourney, runJapaneseKualaLumpurJourney, runMobileWestKowloonJourney,
} from './helpers/connected-journey-browser';

const test = base.extend({
  context: async ({ context }, provide) => {
    await context.route('**/*', route => {
      const origin = new URL(route.request().url()).origin;
      return origin === journeyOrigins.matching || origin === journeyOrigins.closed
        ? route.fallback() : route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', socket => socket.close());
    await provide(context);
  },
});

let journey: Awaited<ReturnType<typeof createConnectedJourney>>;

test.beforeAll(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'connected-journey', 'Requires the isolated journey profiles');
  journey = await createConnectedJourney();
});

test.afterAll(async () => {
  await journey?.cleanup();
});

function parseResponse(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error('Expected a JSON response');
  }
}

async function responseBody(response: APIResponse, status = 200) {
  expect(response.status()).toBe(status);
  return parseResponse(await response.text());
}

test('Nara MCP and JSON starters agree on the Japanese planner and distinct Studio link', async ({ request }) => {
  const args = { q: '奈良市', locale: 'ja' };
  const query = new URLSearchParams({ kind: 'starters', ...args });
  const catalog = await responseBody(await request.get(journeyOrigins.matching + '/api/agent-catalog?' + query, {
    maxRedirects: 0,
  }));
  const rpc = await responseBody(await request.post(journeyOrigins.matching + '/mcp', {
    maxRedirects: 0,
    data: {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'kinnso_search_starters', arguments: args },
    },
  }));
  expect(rpc.jsonrpc === '2.0' && rpc.id === 1 && !rpc.error && !rpc.result?.isError).toBe(true);
  expect(isDeepStrictEqual(rpc.result.structuredContent, catalog)).toBe(true);
  expect(isDeepStrictEqual(parseResponse(rpc.result.content[0].text), catalog)).toBe(true);
  expect(catalog.status === 'ready' && catalog.kind === 'starters' && catalog.locale === 'ja').toBe(true);
  expect(catalog.items.length).toBe(1);
  const [starter] = catalog.items;
  expect(starter.id === 'starter:nara-kofukuji-yakushiji-rail:ja' && starter.language === 'ja').toBe(true);
  const path = localPlannerPath(starter.planUrl, journey.nara);
  expect(path).toBe('/en/workroom/plan?starter=nara-kofukuji-yakushiji-rail&lang=ja');
  expect(starter.studioUrl === 'https://kinnso-os.vercel.app/en/studio/guides/new?starter=nara-kofukuji-yakushiji-rail&lang=ja').toBe(true);
  expect(starter.url === starter.studioUrl && starter.planUrl !== starter.studioUrl).toBe(true);
});

function matches(request: APIRequestContext, origin: string, city: ConnectedJourney['nara'] | ConnectedJourney['westKowloon'] | ConnectedJourney['kualaLumpur']) {
  return request.post(origin + '/api/public-guides/matched', {
    data: { cityId: city.cityId, destinationId: city.destinationId, placeIds: city.places.map(place => place.id) }, maxRedirects: 0,
  });
}

test('Nara and West Kowloon match their own published itineraries', async ({ request }) => {
  for (const city of [journey.nara, journey.westKowloon] as const) {
    const body = await responseBody(await matches(request, journeyOrigins.matching, city));
    expect(body.ok === true && body.data.status === 'ready').toBe(true);
    const ids = city.places.map(place => place.id).sort();
    const expected = [{ id: city.guide.id, match: { kind: 'saved_places', matchedPlaceIds: ids } }];
    if ('partial' in city) expected.push(
      { id: city.partial.id, match: { kind: 'saved_places', matchedPlaceIds: [city.places[0].id] } },
      { id: city.fallback.id, match: { kind: 'destination', matchedPlaceIds: [] } },
    );
    expect(body.data.items).toMatchObject(expected);
    expect(body.data.items[0].id === city.guide.id && body.data.items[0].title === city.guide.title).toBe(true);
  }
});

test('mapped Kuala Lumpur has genuinely empty guide inventory', async ({ request }) => {
  const body = await responseBody(await matches(request, journeyOrigins.matching, journey.kualaLumpur));
  expect(body.ok === true && isDeepStrictEqual(body.data, { status: 'empty', items: [] })).toBe(true);
});

test('the closed control refuses the same eligible Nara destination with 403', async ({ request }) => {
  const open = await responseBody(await matches(request, journeyOrigins.matching, journey.nara));
  expect(open.ok === true && open.data.items[0]?.id === journey.nara.guide.id).toBe(true);
  const closed = await responseBody(await matches(request, journeyOrigins.closed, journey.nara), 403);
  expect(closed.ok === false && closed.code === 'FORBIDDEN').toBe(true);
});

test('planner navigation rejects unapproved origins, paths and query changes', () => {
  const { nara } = journey;
  for (const href of [
    'http://kinnso-os.vercel.app' + nara.planPath,
    'https://kinnso-os.vercel.app.example.test' + nara.planPath,
    'https://user@kinnso-os.vercel.app' + nara.planPath,
    nara.planUrl.replace('/workroom/plan', '/studio/guides/new'),
    nara.planUrl + '&lang=en',
    nara.planUrl + '#fragment',
  ]) {
    expect(() => localPlannerPath(href, nara)).toThrow('Unapproved starter planner link');
  }
});

test('competing setup preserves the existing fixtures and cleanup permits a fresh run', async ({ request }) => {
  test.setTimeout(240_000);
  let refused = false;
  try {
    const duplicate = await createConnectedJourney();
    await duplicate.cleanup();
  } catch (error) {
    refused = error instanceof Error && error.message.includes('fixture collision');
  }
  expect(refused).toBe(true);
  const prior = journey;
  const stillMatched = await responseBody(await matches(request, journeyOrigins.matching, prior.westKowloon));
  expect(stillMatched.data.items[0]?.id === prior.westKowloon.guide.id).toBe(true);
  await prior.cleanup();
  await prior.cleanup();
  journey = await createConnectedJourney();
  expect(journey.westKowloon.destinationId === prior.westKowloon.destinationId).toBe(true);
  expect(journey.nara.destinationId !== prior.nara.destinationId).toBe(true);
  expect(journey.kualaLumpur.destinationId !== prior.kualaLumpur.destinationId).toBe(true);
  const fresh = await responseBody(await matches(request, journeyOrigins.matching, journey.westKowloon));
  expect(fresh.data.items[0]?.id === journey.westKowloon.guide.id).toBe(true);
});

test('lost seed and cleanup acknowledgements recover after real commits and permit a fresh run', async () => {
  test.setTimeout(240_000);
  await journey.cleanup();
  const commits: string[] = [];
  let failedSeed = false;
  try {
    journey = await createConnectedJourney({
      afterCommit(step) {
        commits.push(step);
        if (step === 'seed') throw Error('Lost seed acknowledgement');
      },
    });
  } catch (error) {
    failedSeed = error instanceof Error && error.message.includes('seed acknowledgement lost');
  }
  expect(failedSeed).toBe(true);
  expect(commits).toEqual(['seed', 'cleanup']);

  journey = await createConnectedJourney({
    afterCommit(step) {
      commits.push(step);
      if (step === 'cleanup') throw Error('Lost cleanup acknowledgement');
    },
  });
  await journey.cleanup();
  await journey.cleanup();
  expect(commits).toEqual(['seed', 'cleanup', 'seed', 'cleanup']);
  journey = await createConnectedJourney();
});

test('desktop Nara traveller saves privately, returns to the edited trip, requests dates and withdraws', async ({ page }) => {
  test.setTimeout(600_000);
  await runDesktopNaraJourney(page, journey);
});

test('mobile West Kowloon traveller recovers one interrupted request after reload and withdraws it', async ({ page }) => {
  test.setTimeout(600_000);
  await runMobileWestKowloonJourney(page, journey);
});

test('Japanese Kuala Lumpur traveller edits a saved device trip beside a genuinely empty shelf', async ({ page }) => {
  test.setTimeout(600_000);
  await runJapaneseKualaLumpurJourney(page, journey);
});

test('closed control keeps a saved trip usable and hides matching guides without journey writes', async ({ page }) => {
  test.setTimeout(600_000);
  await runClosedControlJourney(page, journey);
});
