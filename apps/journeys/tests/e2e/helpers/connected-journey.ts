import { randomUUID } from 'node:crypto';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import recipes from '../../../lib/editorial/starters.json' with { type: 'json' };
import world from '../../../lib/places/world-data.json' with { type: 'json' };
import { verifiedConnectedArtifact } from '../../../scripts/connected-build-identity.mjs';
import { verifyTestTarget } from '../../../scripts/verify-test-target.mjs';
import { createConnectedAccount } from './connected-pilot-fixture';
import { runStarterFixtureSql, sqlJson, starterPlaceStatements } from './starter-fixture';

export const journeyOrigins = {
  matching: 'http://127.0.0.1:3498',
  closed: 'http://127.0.0.1:3499',
} as const;
export const agentJourneyOrigin = 'http://127.0.0.1:3500' as const;
export const creatorJourneyOrigin = 'http://127.0.0.1:3501' as const;
export const connectedJourneyProfiles = {
  ...journeyOrigins,
  agent: agentJourneyOrigin,
} as const;
export const connectedCreatorJourneyProfiles = {
  matching: journeyOrigins.matching,
  creator: creatorJourneyOrigin,
} as const;

export type ConnectedJourneyObservation = {
  bookingRows: number;
  bookingStatus: string | null;
  bookingStartsOn: string | null;
  bookingEndsOn: string | null;
  bookingPartySize: number | null;
  journeyFlowEvents: number;
  pilotInterestRows: number;
  accountTrips: number;
};

const observedIdentifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function observedCount(value: string) {
  if (!/^\d+$/.test(value)) throw Error('Unexpected connected journey observation');
  return Number(value);
}

/** Return only bounded counts and request fields, never traveller text or identities. */
export function observeConnectedJourney(travellerId: string, guideId?: string): ConnectedJourneyObservation {
  if (!observedIdentifier.test(travellerId) || (guideId !== undefined && !observedIdentifier.test(guideId))) {
    throw Error('Invalid connected journey observation scope');
  }
  const scope = `traveler_user_id = '${travellerId}'` + (guideId === undefined ? '' : ` and guide_id = '${guideId}'`);
  const latest = `select %s from public.booking_requests where ${scope} order by created_at desc, id desc limit 1`;
  const statement = `select concat_ws('|',
    (select count(*) from public.booking_requests where ${scope}),
    coalesce((${latest.replace('%s', 'status')}), ''),
    coalesce((${latest.replace('%s', 'starts_on::text')}), ''),
    coalesce((${latest.replace('%s', 'ends_on::text')}), ''),
    coalesce((${latest.replace('%s', 'party_size::text')}), ''),
    (select count(*) from kinnso_internal.journey_flow_events),
    (select count(*) from kinnso_internal.pilot_interest where user_id = '${travellerId}'),
    (select count(*) from public.trips where owner_user_id = '${travellerId}'));`;
  const fields = runStarterFixtureSql(statement).split('|');
  if (fields.length !== 8) throw Error('Unexpected connected journey observation');
  const [bookingRows, bookingStatus, bookingStartsOn, bookingEndsOn, bookingPartySize,
    journeyFlowEvents, pilotInterestRows, accountTrips] = fields;
  return {
    bookingRows: observedCount(bookingRows),
    bookingStatus: bookingStatus || null,
    bookingStartsOn: bookingStartsOn || null,
    bookingEndsOn: bookingEndsOn || null,
    bookingPartySize: bookingPartySize === '' ? null : observedCount(bookingPartySize),
    journeyFlowEvents: observedCount(journeyFlowEvents),
    pilotInterestRows: observedCount(pilotInterestRows),
    accountTrips: observedCount(accountTrips),
  };
}

const hongKongId = '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e';
const approvedHongKong = `exists (
  select from public.destinations d
  join public.kinnso_trip_destination_approvals a on a.destination_id = d.id
  join public.places p on p.id = a.place_id and p.destination_id = d.id
  where d.id = '${hongKongId}' and d.slug = 'hong-kong' and d.name = 'Hong Kong'
    and d.status = 'published' and a.city_qid = 'Q8646'
    and p.id = 'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3' and p.status = 'active'
    and p.provider = 'manual' and p.provider_place_id = 'wikidata:Q8646'
    and public.destination_id(jsonb_populate_record(null::public.guides,
      jsonb_build_object('city', d.name, 'status', 'published'))) = d.id
)`;
const noBookings = `not exists (select from public.booking_requests)
  and not exists (select from kinnso_internal.booking_request_receipts)`;

type Starter = { key: string; lang: 'ja' | 'zh-HK' };
type Target = ReturnType<typeof verifyTestTarget>;
type Account = Awaited<ReturnType<typeof createConnectedAccount>>;
type AfterCommit = (step: 'seed' | 'cleanup') => void;

class JourneySetupError extends Error {}

async function setupRead(url: URL, label: string, timeout: number) {
  const signal = AbortSignal.timeout(timeout);
  try {
    const response = await fetch(url, { headers: { Connection: 'close' }, redirect: 'error', signal });
    if (!response.ok) throw new JourneySetupError(`${label} returned HTTP ${response.status}`);
    return { headers: response.headers, body: await response.json() };
  } catch (error) {
    if (error instanceof JourneySetupError) throw error;
    if (signal.aborted) throw new JourneySetupError(`${label} timed out`);
    if (error instanceof SyntaxError) throw new JourneySetupError(`${label} returned invalid JSON`);
    const code = (error as { cause?: { code?: string } })?.cause?.code;
    const reason = code && ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'UND_ERR_SOCKET'].includes(code)
      ? code : 'transport error';
    throw new JourneySetupError(`${label} failed (${reason})`);
  }
}

export function localPlannerPath(href: unknown, { key, lang }: Starter) {
  const path = (lang === 'ja' ? '/en' : '/zh-HK') + '/workroom/plan?' + new URLSearchParams({ starter: key, lang });
  if (href !== 'https://kinnso-os.vercel.app' + path) throw new JourneySetupError('Unapproved starter planner link');
  const approved = new URL(href);
  return approved.pathname + approved.search;
}

async function verifiedRehearsal(includeAgent: boolean, includeCreator = false) {
  loadEnvFile('.env.test');
  const target = verifyTestTarget();
  if (!target.dockerHost || !/^kinnsoos-(?:rehearsal|integration)-[a-f0-9]{12}$/.test(target.projectRef)) {
    throw Error('BLOCKED: connected journeys require an owned rehearsal target');
  }
  const build = verifiedConnectedArtifact(fileURLToPath(new URL('../../../', import.meta.url)));
  const profiles = includeAgent ? connectedJourneyProfiles :
    includeCreator ? connectedCreatorJourneyProfiles : journeyOrigins;
  for (const [profile, origin] of Object.entries(profiles)) {
    const health = await setupRead(new URL('/api/health', origin), `${profile} health`, 15_000);
    if (health.body?.ok !== true) throw Error(`BLOCKED: ${profile} database health check failed`);
    if (health.headers.get('x-kinnso-local-build') !== JSON.stringify(build)) {
      throw Error(`BLOCKED: ${profile} build identity mismatch`);
    }
  }
  return target;
}

function scenario(key: string, lang: Starter['lang'], cityId: keyof typeof world.cities,
  destinationName: string, stopCount: number, destinationId: string = randomUUID()) {
  const recipe = recipes.find(row => row.key === key && row.locale === lang);
  if (!recipe || new Set(recipe.placeIds).size !== stopCount || recipe.placeIds.length !== stopCount) {
    throw Error('Missing reviewed journey starter');
  }
  const timezone = world.cities[cityId].timezone;
  const places = recipe.placeIds.map(id => {
    const place = world.places.find(row => row.id === id && row.cityId === cityId);
    const title = place?.names[lang];
    if (!place || !title || !/^Q[1-9]\d*$/.test(place.qid)) throw Error('Invalid reviewed journey Place');
    return { id, qid: place.qid, name: place.names.en, title };
  });
  return {
    key, lang, cityId, destinationName, destinationId, timezone, places,
    placePath: `/${lang}/places/${places[0].qid.toLowerCase()}`,
    stops: places.map(place => place.title),
  };
}

type Scenario = ReturnType<typeof scenario>;

async function plannerLinks(city: Scenario) {
  const url = new URL('/api/agent-catalog', journeyOrigins.matching);
  url.search = new URLSearchParams({ kind: 'starters', locale: city.lang, limit: '10' }).toString();
  const label = `${city.destinationName} starter catalogue (${city.lang})`;
  const { body: catalog } = await setupRead(url, label, 20_000);
  if (catalog?.status !== 'ready' || catalog.locale !== city.lang || !Array.isArray(catalog.items)) {
    throw new JourneySetupError(`${label} returned an unexpected status, locale or item list`);
  }
  const items = catalog.items.filter((item: { id: string }) => item?.id === `starter:${city.key}:${city.lang}`);
  if (items.length !== 1) throw new JourneySetupError(`${label} matched ${items.length} reviewed routes, expected one`);
  if (items[0].summary !== city.stops.join(' → ')) {
    throw new JourneySetupError(`${label} returned a different stop sequence`);
  }
  const planUrl: string = items[0].planUrl;
  return { planUrl, planPath: localPlannerPath(planUrl, city) };
}

function journeyCatalog(target: Target, nara: Scenario, westKowloon: Scenario, kualaLumpur: Scenario,
  afterCommit?: AfterCommit) {
  const createdAt = new Date().toISOString();
  const temporary = [nara, kualaLumpur];
  const destinations = temporary.map(city => ({
    id: city.destinationId, name: city.destinationName, slug: 'journey-' + city.destinationId,
    match_terms: [city.destinationName], status: 'published', published_at: createdAt,
    created_at: createdAt, updated_at: createdAt,
  }));
  const approvals = temporary.map(city => ({
    city_qid: city.cityId, place_id: randomUUID(), destination_id: city.destinationId,
  }));
  const approvalPlaces = approvals.map((approval, index) => {
    const city = temporary[index];
    return {
      id: approval.place_id, name: city.destinationName, provider_place_id: 'wikidata:' + city.cityId,
      timezone: city.timezone, destination_id: city.destinationId,
    };
  });
  const cities = [nara, westKowloon, kualaLumpur];
  const reviewedPlaces = cities.flatMap(city => city.places.map(place => {
    const source = world.places.find(row => row.id === place.id && row.qid === place.qid &&
      row.cityId === city.cityId);
    const sourceCity = source && world.cities[source.cityId as keyof typeof world.cities];
    if (!source || !sourceCity || sourceCity.qid !== city.cityId) {
      throw new JourneySetupError('Missing reviewed world Place');
    }
    return {
      id: place.id, destination_id: null, name: source.names.en, formatted_address: null,
      country_code: sourceCity.countryCode, lat: source.lat, lng: source.lng,
      timezone: sourceCity.timezone, provider: 'manual', provider_place_id: 'wikidata:' + source.qid,
      status: 'active', created_by_user_id: null,
    };
  }));
  const memberships = cities.flatMap(city => city.places.map(place => ({
    place_id: place.id, place_qid: place.qid, city_qid: city.cityId,
  })));
  const placeSql = starterPlaceStatements(approvalPlaces, createdAt, 0);
  const scope = `
    begin;
    lock table public.destinations, public.places, public.kinnso_trip_destination_approvals,
      public.kinnso_world_place_cities in share row exclusive mode;
    create temp table journey_destinations on commit drop as
      select * from jsonb_populate_recordset(null::public.destinations, ${sqlJson(destinations)});
    create temp table journey_approvals on commit drop as
      select * from jsonb_populate_recordset(null::public.kinnso_trip_destination_approvals, ${sqlJson(approvals)});
    create temp table journey_world_places on commit drop as
      select * from jsonb_populate_recordset(null::public.places, ${sqlJson(reviewedPlaces)});
    create temp table journey_memberships on commit drop as
      select * from jsonb_populate_recordset(null::public.kinnso_world_place_cities, ${sqlJson(memberships)});`;
  const sql = (statement: string) => runStarterFixtureSql(statement, target);
  const sameReviewedPlace = `p.id = f.id and p.destination_id is not distinct from f.destination_id
    and p.name = f.name and p.formatted_address is not distinct from f.formatted_address
    and p.country_code is not distinct from f.country_code and p.lat = f.lat and p.lng = f.lng
    and p.timezone = f.timezone and p.provider = f.provider
    and p.provider_place_id = f.provider_place_id and p.status = f.status
    and p.created_by_user_id is not distinct from f.created_by_user_id`;
  const reviewedCatalogue = `(select count(*) from public.places p
      join journey_world_places f on ${sameReviewedPlace}) = ${reviewedPlaces.length}
    and not exists (select from public.places p join journey_world_places f
      on p.provider_place_id = f.provider_place_id and p.id <> f.id)
    and (select count(*) from public.kinnso_world_place_cities m join journey_memberships f
      on m.place_id = f.place_id and m.place_qid = f.place_qid and m.city_qid = f.city_qid) = ${memberships.length}
    and not exists (select from public.kinnso_world_place_cities m join journey_memberships f
      on m.place_id = f.place_id or m.place_qid = f.place_qid
      where m.place_id <> f.place_id or m.place_qid <> f.place_qid or m.city_qid <> f.city_qid)`;
  const noOwnedApproval = `not exists (select from public.kinnso_trip_destination_approvals a
      join journey_approvals f on a.city_qid = f.city_qid or a.place_id = f.place_id
        or a.destination_id = f.destination_id)`;
  const noOwnedPlace = `not exists (select from public.places p
      join jsonb_populate_recordset(null::public.places, ${sqlJson(approvalPlaces)}) f
        on p.id = f.id or p.provider_place_id = f.provider_place_id)`;
  const noOwnedDestination = `not exists (select from public.destinations d
      join journey_destinations f on d.id = f.id or d.slug = f.slug or lower(d.name) = lower(f.name))`;
  const vacant = `${approvedHongKong} and ${noBookings} and ${reviewedCatalogue}
        and ${noOwnedApproval} and ${noOwnedPlace} and ${noOwnedDestination}
        and not exists (select from public.guides g where public.trip_match_visible(g) and
          (public.destination_id(g) = '${hongKongId}' or public.trip_match_city(g) in
            (select lower(name) from journey_destinations)))`;
  const sameDestination = `d.id = f.id and d.slug = f.slug and d.name = f.name and d.created_at = f.created_at
    and d.updated_at = f.updated_at and d.match_terms = f.match_terms and d.status = f.status
    and d.published_at = f.published_at`;
  const sameApproval = 'a.city_qid = f.city_qid and a.place_id = f.place_id and a.destination_id = f.destination_id';
  let installed = false;

  function transaction(statement: string) {
    try {
      const result = sql(scope + statement);
      if (result === 'installed') afterCommit?.('seed');
      if (result === 'cleaned') afterCommit?.('cleanup');
      return result;
    } catch {
      return undefined;
    }
  }

  function readback(condition: string) {
    return sql(`${scope} select (${condition}); rollback;`) === 't';
  }

  function seed() {
    const result = transaction(`
      select ${vacant} as available \\gset
      \\if :available
        insert into public.destinations (id, slug, name, match_terms, status, published_at, created_at, updated_at)
          select id, slug, name, match_terms, status, published_at, created_at, updated_at from journey_destinations;
        ${placeSql.insertAll}
        insert into public.kinnso_trip_destination_approvals select * from journey_approvals;
        do $$ begin
          if exists (select from journey_destinations d where public.destination_id(
            jsonb_populate_record(null::public.guides, jsonb_build_object('city', d.name, 'status', 'published'))
          ) is distinct from d.id) then raise exception 'Ambiguous journey destination'; end if;
        end $$;
        commit;
        select 'installed';
      \\else
        rollback;
        select 'occupied';
      \\endif`);
    if (result === 'occupied') throw new JourneySetupError('BLOCKED: connected journey fixture collision or invalid baseline');
    if (result !== 'installed') {
      installed = readback(`${approvedHongKong} and ${noBookings} and ${reviewedCatalogue}
        and (select count(*) from public.destinations d join journey_destinations f on ${sameDestination}) = ${destinations.length}
        and (select count(*) from public.kinnso_trip_destination_approvals a join journey_approvals f on ${sameApproval}) = ${approvals.length}
        and (select count(*) from public.places p
          join jsonb_populate_recordset(null::public.places, ${sqlJson(approvalPlaces)}) f
          on p.id = f.id and p.name = f.name and p.provider = 'manual'
          and p.provider_place_id = f.provider_place_id and p.timezone = f.timezone
          and p.destination_id is not distinct from f.destination_id and p.status = 'active'
          and p.created_at = '${createdAt}'::timestamptz) = ${approvalPlaces.length}`);
      if (!installed) throw new JourneySetupError('BLOCKED: seed failed and fixture ownership could not be confirmed');
      throw new JourneySetupError('Connected journey seed acknowledgement lost after verified commit');
    }
    installed = true;
  }

  function cleanup(creatorIds: string[], travellerId: string | undefined, guideIds: string[]) {
    if (!installed) return;
    const creator = sqlJson(creatorIds);
    const traveller = sqlJson(travellerId ? [travellerId] : []);
    const guides = sqlJson(guideIds);
    const users = sqlJson(travellerId ? [...creatorIds, travellerId] : creatorIds);
    const noAccountsOrGuides = `not exists (select from auth.users where ${users} ? id::text)
      and not exists (select from public.creators where ${users} ? id::text)
      and not exists (select from public.guides where ${guides} ? id::text)
      and not exists (select from public.guide_versions where ${guides} ? guide_id::text)`;
    const result = transaction(`
      ${placeSql.lock}
      do $cleanup$
      declare removed integer;
      begin
        perform id from auth.users where ${users} ? id::text for update;
        perform id from public.guides where ${guides} ? id::text for update;
        if exists (select from public.guides where (${guides} ? id::text) <> (${creator} ? creator_id::text))
          or exists (select from public.booking_requests where not (
            ${traveller} ? traveler_user_id::text and ${creator} ? creator_id::text and ${guides} ? guide_id::text))
          or exists (select from kinnso_internal.booking_request_receipts where not (${traveller} ? traveller_id::text))
          or exists (select from public.guide_saves where ${guides} ? guide_id::text
            and not (${traveller} ? traveler_user_id::text))
        then raise exception 'Journey ownership conflict'; end if;

        delete from public.guides where ${guides} ? id::text and ${creator} ? creator_id::text;
        delete from auth.users where ${users} ? id::text;
        delete from public.kinnso_trip_destination_approvals a using journey_approvals f
          where ${sameApproval};
        get diagnostics removed = row_count;
        if removed <> ${approvals.length} then raise exception 'Journey approvals changed'; end if;
        ${placeSql.remove(undefined)}
        get diagnostics removed = row_count;
        if removed <> ${approvalPlaces.length} then raise exception 'Journey Places changed'; end if;
        delete from public.destinations d using journey_destinations f
          where ${sameDestination}
            and not exists (select from public.places where destination_id = d.id)
            and not exists (select from public.kinnso_trip_destination_approvals where destination_id = d.id)
            and not exists (select from public.destination_aliases where destination_id = d.id)
            and not exists (select from public.trips where destination_id = d.id);
        get diagnostics removed = row_count;
        if removed <> ${destinations.length} then raise exception 'Journey destinations changed'; end if;
        if not (${approvedHongKong} and ${noBookings} and ${reviewedCatalogue}
          and ${noOwnedApproval} and ${noOwnedPlace} and ${noOwnedDestination} and ${noAccountsOrGuides})
        then raise exception 'Journey cleanup incomplete'; end if;
      end $cleanup$;
      commit;
      select 'cleaned';`);
    if (result !== 'cleaned' && !readback(`${approvedHongKong} and ${noBookings} and ${reviewedCatalogue}
      and ${noOwnedApproval} and ${noOwnedPlace} and ${noOwnedDestination} and ${noAccountsOrGuides}`)) {
      throw Error('BLOCKED: connected journey cleanup failed and fixture absence could not be confirmed');
    }
    installed = false;
  }
  return { seed, cleanup };
}

export async function createConnectedJourney({
  afterCommit, includeAgent = false, includeCreator = false,
}: { afterCommit?: AfterCommit; includeAgent?: boolean; includeCreator?: boolean } = {}) {
  if (includeAgent && includeCreator) throw Error('Select one connected journey profile set');
  const target = await verifiedRehearsal(includeAgent, includeCreator);
  const nara = scenario('nara-kofukuji-yakushiji-rail', 'ja', 'Q169134', 'Nara', 2);
  const westKowloon = scenario('west-kowloon-two-museums', 'zh-HK', 'Q8646', 'Hong Kong', 2, hongKongId);
  const kualaLumpur = scenario('kuala-lumpur-klcc-merdeka-route', 'ja', 'Q1865', 'Kuala Lumpur', 3);
  const catalog = journeyCatalog(target, nara, westKowloon, kualaLumpur, afterCommit);
  const { admin, anonymous, fixture, attestFixtureDraft } = await import('../../integration/local-fixtures.mjs');
  const actors = await fixture();
  const guideIds: string[] = [];
  let traveller: Account | undefined;

  async function cleanup() {
    catalog.cleanup(actors.actorIds(), traveller?.id, guideIds);
  }

  let stage = 'catalogue seed';
  try {
    catalog.seed();
    stage = 'starter catalogue';
    const naraLinks = await plannerLinks(nara);
    const westLinks = await plannerLinks(westKowloon);
    const kualaLinks = await plannerLinks(kualaLumpur);
    stage = 'local account creation';
    if (!isDeepStrictEqual(verifyTestTarget(), target)) throw Error('Rehearsal target changed');
    const run = randomUUID();
    traveller = await createConnectedAccount(admin, 'traveller', 'journey-' + run);
    const author = await actors.actor(true);
    const profile = await admin.from('creators').update({
      handle: 'journey-' + run.slice(0, 12), display_name: 'Local journey author', public_profile: { niches: ['Travel'] },
    }).eq('id', author.id).select('id').single();
    if (profile.error || profile.data?.id !== author.id) throw Error('Creator unavailable');

    async function publish(city: Scenario, title: string, overlap = city.places.length) {
      const id = randomUUID();
      const stops = city.places.slice(0, Math.max(1, overlap)).map((place, index) => ({
        title: overlap ? place.name : 'Town centre', description: 'Meet at the visitor entrance and follow the marked path.',
        placeId: overlap ? place.id : null, startMinuteOfDay: 600 + index * 90, durationMinutes: 45,
      }));
      stage = 'local itinerary draft';
      guideIds.push(id);
      const draft = await author.client.rpc('save_kinnso_guide_draft', {
        p_draft_id: id, p_expected_revision: 0, p_request_id: randomUUID(),
        p_payload: {
          title, city: city.destinationName, summary: 'Local journey rehearsal itinerary.',
          content: { days: [{ offset: 0, title: 'Morning walk', stops }] },
        },
      });
      if (draft.error || draft.data?.revision !== 1) throw Error('Draft unavailable');
      stage = 'local itinerary attestation';
      await attestFixtureDraft(author.client, id, draft.data.revision);
      stage = 'local itinerary publication';
      const published = await author.client.rpc('publish_kinnso_guide_draft', {
        p_draft_id: id, p_expected_revision: draft.data.revision, p_request_id: randomUUID(),
      });
      if (published.error || published.data?.snapshot?.version !== 1) throw Error('Publication failed');
      stage = 'public itinerary read';
      const { data, error } = await anonymous.rpc('kinnso_guide', { p_guide_id: id });
      if (error || data?.kind !== 'itinerary' || data.id !== id || data.version !== 1 ||
          data.days?.[0]?.stops?.length !== stops.length) throw Error('Itinerary unavailable');
      return { id, title, version: data.version as number };
    }

    const naraGuide = await publish(nara, 'Nara temple walk');
    const partial = await publish(nara, 'One Nara temple', 1);
    const fallback = await publish(nara, 'Nara town centre', 0);
    const westGuide = await publish(westKowloon, 'West Kowloon museum walk');
    return {
      nara: { ...nara, ...naraLinks, guide: naraGuide, partial, fallback },
      westKowloon: { ...westKowloon, ...westLinks, guide: westGuide },
      kualaLumpur: { ...kualaLumpur, ...kualaLinks, guide: null },
      traveller, admin, cleanup,
    };
  } catch (error) {
    await cleanup();
    if (error instanceof JourneySetupError) throw error;
    throw Error('Connected journey setup failed during ' + stage);
  }
}

export type ConnectedJourney = Awaited<ReturnType<typeof createConnectedJourney>>;
