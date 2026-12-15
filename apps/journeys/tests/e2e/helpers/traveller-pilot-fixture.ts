import { expect, test, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  accountGenerationKey, analyticsConsentCookie, journeyConsentWithdrawalKey, journeyTrackingKeys,
} from '../../../lib/journey-flow/consent';
import { runPilotCleanup } from '../../../scripts/pilot-cleanup.mjs';
import { verifiedConnectedArtifact } from '../../../scripts/connected-build-identity.mjs';
import {
  analyticsConsentDecisionKey, analyticsConsentSessionKey, analyticsConsentVersionKey,
} from '../../../lib/telemetry/events';
import { connectedPilotFixture } from './connected-pilot-fixture';

type AccountKey = 'en' | 'zhHK' | 'revoked' | 'outsider';
type SavedState = Awaited<ReturnType<BrowserContext['storageState']>>;
export type TravellerPilotCity = 'Q8646' | 'Q1867' | 'Q334' | 'Q1490';
export type TravellerPilotPartnerCity = 'Q1867' | 'Q334';
type CityKey = TravellerPilotCity;
type PlaceEntry = { id: string; qid: string; slug: string; name: string };
type GuideInfo = { id: string; title: string; version: number };
type CityFixture = {
  destinationId: string;
  destinationName: string;
  destinationSlug: string;
  guide: GuideInfo;
  places: readonly PlaceEntry[];
  timezone: string;
};
type Account = { id: string; storageState: SavedState };
type Locale = 'en' | 'zh-HK';
type EntryKind = 'place' | 'answer';
type ObservedRequest = { method: string; path: string };
const isAutomaticAiRequest = ({ method, path }: ObservedRequest) =>
  method === 'POST' && /^\/api\/(?:agent|ai|assistant|chat|mcp|studio)(?:\/|$)/.test(path);
type ApprovalFixture = { city_qid: CityKey; place_id: string; destination_id: string };
type MembershipFixture = { place_id: string; place_qid: string; city_qid: CityKey };
type ReadResponse = {
  ok(): boolean;
  status(): number;
  text(): Promise<string>;
  headers(): Record<string, string>;
};

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const literalPattern = (value: string) => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const cityMeta: Record<CityKey, { label: string; timezone: string }> = {
  Q8646: { label: 'Hong Kong', timezone: 'Asia/Hong_Kong' },
  Q1867: { label: 'Taipei', timezone: 'Asia/Taipei' },
  Q334: { label: 'Singapore', timezone: 'Asia/Singapore' },
  Q1490: { label: 'Tokyo', timezone: 'Asia/Tokyo' },
};
const reviewedCities = {
  Q8646: {
    id: '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e', slug: 'hong-kong',
    anchorId: 'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3', sortOrder: 1000,
  },
  Q334: {
    id: '45561dec-59fc-4311-bf85-4e08eb1b0697', slug: 'singapore',
    anchorId: 'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e', sortOrder: 1001,
  },
};
const bayfrontBridge = { id: '902c7717-af27-580d-b516-28d69efd2b18', qid: 'Q17750009', slug: 'q17750009', name: 'Bayfront Bridge' };
const places: Record<CityKey, readonly PlaceEntry[]> = {
  Q8646: [
    { id: 'dd36d496-90e7-57b9-8abe-fcced0c0b8bb', qid: 'Q17541', slug: 'q17541', name: 'Victoria Peak' },
    { id: '365f8097-f20d-5b12-9477-473e3c6ed65d', qid: 'Q1626931', slug: 'q1626931', name: 'Hong Kong Museum of History' },
    { id: '7abd8944-fcc9-506e-8d66-f90273a6bf39', qid: 'Q2918611', slug: 'q2918611', name: 'Hong Kong Park' },
    { id: 'ec7f2786-092f-53e6-b51c-1433fcd344f0', qid: 'Q528079', slug: 'q528079', name: 'Tian Tan Buddha' },
    { id: 'ea406044-1bcd-55e2-8ccb-56deb2dad990', qid: 'Q1481864', slug: 'q1481864', name: 'Tai Mo Shan' },
  ],
  Q1867: [
    { id: 'cae2e2f1-a5bb-5bc4-a25b-97c7132f9fe6', qid: 'Q540668', slug: 'q540668', name: 'National Palace Museum' },
    { id: '98252145-626e-52e0-b87a-e6fa6f93001a', qid: 'Q114918', slug: 'q114918', name: 'Daan Forest Park' },
    { id: '91068d70-042c-56b9-a4df-8f3c7b29de5c', qid: 'Q540794', slug: 'q540794', name: 'Chiang Kai-shek Memorial Hall' },
    { id: '8e3e2137-6080-5dfa-ad40-eb7bdbf71520', qid: 'Q706761', slug: 'q706761', name: 'Bangka Lungshan Temple' },
    { id: 'c34cfd95-6592-59b9-b16e-4f5cf9baee6b', qid: 'Q717882', slug: 'q717882', name: 'Taipei Grand Mosque' },
  ],
  Q334: [
    bayfrontBridge,
    { id: 'fea03816-3144-504d-bcc2-76936cd79fb9', qid: 'Q630135', slug: 'q630135', name: 'Gardens by the Bay' },
    { id: 'fed312e1-3ab0-562a-ae1c-17268544a12f', qid: 'Q3046409', slug: 'q3046409', name: 'Singapore Botanic Gardens' },
    { id: '9a107c90-d567-5f53-8195-d1b87c44a494', qid: 'Q2744014', slug: 'q2744014', name: 'ArtScience Museum' },
    { id: '896fcac4-da7f-56cb-8b47-733471cccbac', qid: 'Q6819812', slug: 'q6819812', name: 'Merlion Park' },
    { id: '7754cbd8-dff3-542e-b726-9c6702464738', qid: 'Q2681107', slug: 'q2681107', name: 'The Helix Bridge' },
  ],
  Q1490: [
    { id: 'edade34e-75b1-5aba-a31b-da600c8789c4', qid: 'Q615183', slug: 'q615183', name: 'Sensō-ji Temple' },
  ],
};
const copy = {
  en: {
    planPlace: 'Plan this trip',
    planAnswer: 'Plan around this question',
    startPlace: 'Start with this place',
    startAnswer: 'Start with this question',
    startConversation: 'Start a conversation',
    question: 'Question',
    reviewBrief: 'Review brief',
    preparedBrief: 'Prepared brief',
    prepareDraft: 'Prepare a trip draft',
    tripTitle: 'Trip title',
    stops: 'Stops, one per line',
    tripNote: 'Trip note (optional)',
    reviewItinerary: 'Review itinerary',
    deviceConfirm: 'I want to save this itinerary and its notes on this device.',
    saveDevice: 'Save itinerary on this device',
    deviceSaved: 'Device draft saved. It is not synced to an account.',
    deviceShelf: 'Guides for this device trip',
    previewDrafts: 'Preview device-only drafts',
    editDraft: 'Edit this saved device draft',
    draftTitle: 'Draft trip title',
    draftStop: 'Draft stop title',
    confirmImport: 'Confirm import to this account',
    importStatus: 'Local import status',
    importUncertain: 'Import was not confirmed. Retry the same import; original data is kept.',
    openSavedTrip: 'Open saved trip',
    accountShelf: 'Guides for this trip',
    openGuide: 'Open matching guide',
    sendRequest: 'Send request',
    retryRequest: 'Retry the same request',
    requestUncertain: 'The result is uncertain. Retry this request to check what was saved.',
    requestSaved: 'Request saved. Check My requests for the latest status.',
    continueEditing: 'Continue editing',
    withdrawPermission: 'Withdraw permission',
  },
  'zh-HK': {
    planPlace: '規劃這趟旅程',
    planAnswer: '以這個問題規劃行程',
    startPlace: '以這個地點開始',
    startAnswer: '以這個問題開始',
    startConversation: '開始聊聊',
    question: '問題',
    reviewBrief: '檢視 brief',
    preparedBrief: '已整理的 brief',
    prepareDraft: '整理成行程草稿',
    tripTitle: '行程標題',
    stops: '站點，每行一個',
    tripNote: '行程筆記（可選）',
    reviewItinerary: '檢視行程',
    deviceConfirm: '我確認將此行程及筆記保存於這部裝置。',
    saveDevice: '保存行程至此裝置',
    deviceSaved: '裝置草稿已保存，尚未同步至帳戶。',
    deviceShelf: '此裝置行程的攻略',
    previewDrafts: '預覽裝置草稿',
    editDraft: '編輯此已保存的裝置草稿',
    draftTitle: '草稿行程標題',
    draftStop: '草稿站點名稱',
    confirmImport: '確認匯入此帳戶',
    importStatus: '本機匯入狀態',
    importUncertain: '未確認匯入完成，請重試同一匯入，原資料已保留。',
    openSavedTrip: '開啟已儲存的行程',
    accountShelf: '此行程的攻略',
    openGuide: '開啟相符攻略',
    sendRequest: '送出申請',
    retryRequest: '重試相同申請',
    requestUncertain: '申請結果未明。請重試同一申請以核對儲存結果。',
    requestSaved: '申請已儲存。請到「我的申請」查看最新狀態。',
    continueEditing: '繼續編輯',
    withdrawPermission: '撤回同意',
  },
} as const;

export function travellerPilotFixture(prefix: string) {
  const base = connectedPilotFixture(prefix, { rehearsal: true });
  const { origin, suiteLabel, sql } = base;
  let runId = '';
  let cityIds: CityKey[] = [];
  let partnerCity: TravellerPilotPartnerCity = 'Q1867';
  let unselectedCity: TravellerPilotPartnerCity = 'Q334';
  let configuredNotices: {
    participationNoticeVersion: string;
    participationNoticeDigest: string;
    privacyNoticeVersion: string;
    privacyNoticeDigest: string;
  } | null = null;
  const cities = new Map<CityKey, CityFixture>();
  const accounts = new Map<AccountKey, Account>();
  const ownedDestinationIds: string[] = [];
  const ownedPlaces: Array<{ id: string; destination_id: string }> = [];
  const ownedApprovals: ApprovalFixture[] = [];
  const ownedMemberships: MembershipFixture[] = [];
  const catalogJournal = '.local-private/traveller-pilot-catalog/' + suiteLabel + '.json';

  function digest(label: string) {
    return createHash('sha256').update(suiteLabel + ':' + label).digest('hex');
  }

  function journalCatalog() {
    mkdirSync('.local-private/traveller-pilot-catalog', { recursive: true });
    writeFileSync(catalogJournal + '.tmp', JSON.stringify({
      destinations: ownedDestinationIds,
      places: ownedPlaces.map(row => row.id),
      approvals: ownedApprovals,
      memberships: ownedMemberships,
    }));
    renameSync(catalogJournal + '.tmp', catalogJournal);
  }

  function sqlArray(values: string[]) {
    if (!values.every(value => uuidPattern.test(value))) throw Error('Unsafe catalogue fixture identifier');
    return 'array[' + values.map(value => `'${value}'`).join(',') + ']::uuid[]';
  }

  async function insertRows(table: string, rows: object | object[], label: string) {
    const result = await base.admin.from(table).insert(rows);
    if (result.error) throw Error(label + ': ' + result.error.message);
  }

  function qidArray(values: string[]) {
    if (!values.every(value => /^Q[1-9][0-9]*$/.test(value))) throw Error('Unsafe catalogue QID');
    return 'array[' + values.map(value => `'${value}'`).join(',') + ']::text[]';
  }

  function assertReviewedCatalog() {
    for (const key of ['Q8646', 'Q334'] as const) {
      const { id, slug, anchorId, sortOrder } = reviewedCities[key];
      const { label, timezone } = cityMeta[key];
      expect(sql(`select count(*) from public.destinations d
        join public.kinnso_trip_destination_approvals a on a.destination_id = d.id
        join public.places p on p.id = a.place_id and p.destination_id = d.id
        where d.id = '${id}' and d.slug = '${slug}' and d.name = '${label}'
          and d.status = 'published' and d.match_terms = array[d.name] and d.sort_order = ${sortOrder}
          and d.published_at = '2026-12-15T00:00:00Z' and d.description is null and d.hero_image_url is null
          and a.city_qid = '${key}' and p.id = '${anchorId}' and p.name = d.name
          and p.timezone = '${timezone}' and p.status = 'active' and p.provider = 'manual'
          and p.provider_place_id = 'wikidata:${key}'
          and public.destination_id(jsonb_populate_record(null::public.guides,
            jsonb_build_object('city', d.name, 'status', 'published'))) = d.id`),
      'Missing, conflicting or ambiguous reviewed mapping for ' + key).toBe('1');
    }
    // The reviewed membership is authoritative even when the attraction belongs to a district.
    expect(sql(`select count(*) from public.places p
      join public.kinnso_world_place_cities m on m.place_id = p.id
      where p.id = '${bayfrontBridge.id}' and p.provider = 'manual' and p.status = 'active'
        and p.name = '${bayfrontBridge.name}' and p.timezone = '${cityMeta.Q334.timezone}'
        and p.provider_place_id = 'wikidata:${bayfrontBridge.qid}'
        and m.place_qid = '${bayfrontBridge.qid}' and m.city_qid = 'Q334'`),
    'Missing or conflicting reviewed Bayfront Bridge membership').toBe('1');
  }

  // Journal intent before each insert. Only a successful batch is eligible for deletion.
  async function seedCatalog<T extends object, U>(
    table: string, rows: T[], owners: U[], identify: (row: T) => U,
  ) {
    if (!rows.length) return;
    const previous = owners.length;
    owners.push(...rows.map(identify));
    try {
      journalCatalog();
      await insertRows(table, rows, 'Seed ' + table);
    } catch (error) {
      owners.length = previous;
      throw error;
    }
  }

  async function apiOk(page: Page, path: string, method = 'GET', data?: object) {
    const response = await page.request.fetch(origin + path, {
      method, data, headers: { Origin: origin }, maxRedirects: 0,
    });
    const text = await response.text();
    let payload: any = null;
    try { payload = text ? JSON.parse(text) : null; } catch {}
    if (!response.ok() || payload?.ok !== true) {
      throw Error(method + ' ' + path.split('?')[0] + ': ' + response.status() + ' ' + (payload?.code ?? 'unknown'));
    }
    return { response, payload, data: payload.data };
  }

  async function publishGuide(page: Page, cityKey: CityKey, title: string): Promise<GuideInfo> {
    const city = cities.get(cityKey);
    if (!city) throw Error('City fixture missing');
    const id = randomUUID();
    base.guides.push(id);
    const draft = await apiOk(page, '/api/creator/guides/' + id, 'PUT', {
      expectedRevision: 0,
      requestId: randomUUID(),
      payload: {
        title,
        city: city.destinationName,
        summary: 'Original route notes from the connected acceptance fixture.',
        content: {
          days: [{
            offset: 0,
            title: 'Connected walk day',
            stops: [{
              title: 'Harbour meeting point',
              description: 'Meet by the waterfront, then follow the signed footpath.',
              placeId: null,
              startMinuteOfDay: 600,
              durationMinutes: 45,
            }],
          }],
        },
      },
    });
    const revision = Number(draft.data?.revision);
    if (!Number.isSafeInteger(revision) || revision < 1) throw Error('Guide draft revision missing');
    await apiOk(page, '/api/creator/guides/' + id + '/draft-attest', 'POST', {
      expectedRevision: revision,
      rightsBasis: 'original',
      statement: 'I wrote this original connected acceptance itinerary and its directions.',
    });
    const published = await apiOk(page, '/api/creator/guides/' + id + '/publish', 'POST', {
      expectedRevision: revision,
      requestId: randomUUID(),
    });
    const version = Number(published.data?.snapshot?.version ?? published.data?.draft?.publishedVersion);
    if (!Number.isSafeInteger(version) || version < 1) throw Error('Guide publication version missing');
    return { id, title, version };
  }

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(180_000);
    const configuredRun = process.env.KINNSO_TRAVELLER_PILOT_RUN_ID?.trim() ?? '';
    if (!uuidPattern.test(configuredRun)) throw Error('BLOCKED: configured traveller pilot run is missing');
    runId = configuredRun;
    cityIds = (process.env.KINNSO_TRAVELLER_PILOT_CITY_IDS ?? '')
      .split(',').map(value => value.trim()).filter(Boolean) as CityKey[];
    const pair = [...cityIds].sort().join(',');
    if (cityIds.length !== 2 || new Set(cityIds).size !== 2 || cityIds.includes('Q1490') ||
        (pair !== 'Q1867,Q8646' && pair !== 'Q334,Q8646')) {
      throw Error('BLOCKED: traveller pilot requires only the Hong Kong+Taipei or Hong Kong+Singapore pair');
    }
    partnerCity = pair === 'Q334,Q8646' ? 'Q334' : 'Q1867';
    unselectedCity = partnerCity === 'Q334' ? 'Q1867' : 'Q334';
    if (
        process.env.KINNSO_TRIP_INTENT_LOOP_ENABLED !== 'true' ||
        process.env.KINNSO_TRIP_GUIDE_MATCHING_ENABLED !== 'true' ||
        process.env.KINNSO_JOURNEY_FLOW_ENABLED !== 'false' ||
        !['trips', 'bookmarks', 'creator', 'ops', 'pilot', 'telemetry'].every(
          capability => process.env.KINNSO_ENABLED_CAPABILITIES?.split(',').includes(capability))) {
      throw Error('BLOCKED: traveller pilot rehearsal flags or capabilities are incomplete');
    }
    const build = verifiedConnectedArtifact(fileURLToPath(new URL('../../../', import.meta.url)));
    const health = await fetch(origin + '/api/health');
    let served = null;
    try { served = JSON.parse(health.headers.get('x-kinnso-local-build') ?? 'null'); } catch {}
    if (!health.ok || JSON.stringify(served) !== JSON.stringify(build)) {
      throw Error('BLOCKED: served build does not match verified HEAD/tree/BUILD_ID');
    }
    expect(sql(`select to_regprocedure('public.can_use_kinnso_traveller_pilot(uuid)') is not null`)).toBe('t');
    expect(sql(`select count(*) from kinnso_internal.pilot_runs where id='${runId}'::uuid`)).toBe('0');
    expect(sql(`select count(*) from kinnso_internal.pilot_runs where status in ('recruiting','paused','running')`)).toBe('0');

    const temporary: BrowserContext[] = [];
    const contextFor = async () => {
      const context = await browser.newContext({ baseURL: origin });
      temporary.push(context);
      return context;
    };
    try {
      const token = randomUUID().slice(0, 8);
      const allCityKeys: CityKey[] = ['Q8646', 'Q1867', 'Q334', 'Q1490'];
      assertReviewedCatalog();
      const temporaryPlaces = (key: CityKey) => places[key].filter(entry => entry.id !== bayfrontBridge.id);
      const fixedPlaceIds = allCityKeys.flatMap(key => temporaryPlaces(key).map(entry => entry.id));
      expect(sql(`select count(*) from public.places where id = any(${sqlArray(fixedPlaceIds)})`),
        'Temporary fixture place IDs must be free before seeding').toBe('0');

      for (const cityKey of allCityKeys) {
        const meta = cityMeta[cityKey];
        const reviewed = cityKey === 'Q8646' || cityKey === 'Q334' ? reviewedCities[cityKey] : null;
        const destinationId = reviewed?.id ?? randomUUID();
        const destinationName = reviewed ? meta.label : 'Connected ' + meta.label + ' ' + token;
        const destinationSlug = reviewed?.slug ?? 'connected-' + meta.label.toLowerCase() + '-' + token;
        const entries = temporaryPlaces(cityKey);
        const newPlaces = entries.map(entry => ({
          id: entry.id, destination_id: destinationId, name: entry.name,
          timezone: meta.timezone, provider: 'manual',
          provider_place_id: 'wikidata:' + entry.qid, status: 'active',
        }));
        const approvals: ApprovalFixture[] = [];
        if (!reviewed) {
          await seedCatalog('destinations', [{
            id: destinationId, slug: destinationSlug, name: destinationName,
            status: 'published', published_at: new Date().toISOString(), match_terms: [destinationName],
          }], ownedDestinationIds, row => row.id);
          const anchorId = randomUUID();
          newPlaces.unshift({
            id: anchorId, destination_id: destinationId,
            name: 'Connected city mapping ' + cityKey + ' ' + token,
            timezone: meta.timezone, provider: 'manual',
            provider_place_id: 'wikidata:' + cityKey, status: 'active',
          });
          approvals.push({ city_qid: cityKey, place_id: anchorId, destination_id: destinationId });
        }
        await seedCatalog('places', newPlaces, ownedPlaces, ({ id, destination_id }) => ({ id, destination_id }));
        await seedCatalog('kinnso_trip_destination_approvals', approvals, ownedApprovals, row => row);
        await seedCatalog('kinnso_world_place_cities', entries.map(entry => ({
          place_id: entry.id, place_qid: entry.qid, city_qid: cityKey,
        })), ownedMemberships, row => row);
        cities.set(cityKey, {
          destinationId, destinationName, destinationSlug,
          guide: { id: '', title: '', version: 0 },
          places: places[cityKey], timezone: meta.timezone,
        });
      }

      const operatorContext = await contextFor();
      const operatorPage = await operatorContext.newPage();
      const operatorId = await base.signIn(operatorPage, 'operator', suiteLabel);
      await insertRows('kinnso_ops_members', {
        user_id: operatorId, display_name: suiteLabel, role: 'admin', status: 'active',
      }, 'Seed operator');

      base.runIds.push(runId);
      const candidateReleaseSha = build.head;
      const created = await base.ops(operatorPage, {
        type: 'createRun', runType: 'traveller', id: runId, name: suiteLabel,
        dataClassification: 'synthetic',
        candidateReleaseSha, environmentOrigin: origin,
      });
      expect(created.snapshot.run.runType).toBe('traveller');
      const notices = {
        participationNoticeVersion: suiteLabel + '-participation',
        participationNoticeDigest: digest('participation'),
        privacyNoticeVersion: suiteLabel + '-privacy',
        privacyNoticeDigest: digest('privacy'),
      };
      configuredNotices = notices;
      let { snapshot } = await base.ops(operatorPage, {
        type: 'configureRun', id: runId, expectedRevision: created.snapshot.run.revision,
        ...notices, syntheticRehearsalRunId: null,
        coordinatorReference: suiteLabel + ':coordinator',
        supportOwnerReference: suiteLabel + ':support',
        privacyOwnerReference: suiteLabel + ':privacy',
        alertOwnerReference: suiteLabel + ':alerts',
        privateChannelReference: suiteLabel + ':channel',
      });
      const slots: Array<{ key: string; id: string; role: string; cohortRole: string }> = [
        { key: 'en', id: randomUUID(), role: 'traveller', cohortRole: 'required_traveller' },
        { key: 'zhHK', id: randomUUID(), role: 'traveller', cohortRole: 'required_traveller' },
        { key: 'revoked', id: randomUUID(), role: 'traveller', cohortRole: 'required_traveller' },
      ];
      for (const slot of slots) {
        ({ snapshot } = await base.ops(operatorPage, {
          type: 'addParticipant', id: slot.id, runId, role: slot.role,
          cohortRole: slot.cohortRole, displayLabel: suiteLabel + ':' + slot.key,
        }));
      }
      ({ snapshot } = await base.ops(operatorPage, {
        type: 'setRunStatus', id: runId, expectedRevision: snapshot.run.revision,
        status: 'recruiting', reason: 'Connected traveller acceptance fixture',
      }));

      async function enrol(accountKey: Exclude<AccountKey, 'outsider'>, role: string, participantId: string) {
        const context = await contextFor();
        const page = await context.newPage();
        const userId = await base.signIn(page, role, suiteLabel);
        let latest = (await base.api(operatorPage, '/api/ops/pilot?runId=' + runId))
          .participants.find((participant: { id: string }) => participant.id === participantId);
        const invite = await base.ops(operatorPage, {
          type: 'createInvite', id: randomUUID(), participantId,
          expectedRevision: latest.revision, expiresInHours: 1,
        });
        await base.participant(page, { type: 'claimInvite', code: invite.inviteCode });
        await base.participant(page, {
          type: 'acceptConsent',
          noticeVersion: notices.participationNoticeVersion,
          noticeDigest: notices.participationNoticeDigest,
          privacyNoticeVersion: notices.privacyNoticeVersion,
          privacyNoticeDigest: notices.privacyNoticeDigest,
        });
        latest = (await base.api(operatorPage, '/api/ops/pilot?runId=' + runId))
          .participants.find((participant: { id: string }) => participant.id === participantId);
        const activated = await base.ops(operatorPage, {
          type: 'setParticipantStatus', id: participantId, expectedRevision: latest.revision,
          status: 'active', reason: 'Connected traveller acceptance fixture',
        });
        const storageState = await context.storageState();
        accounts.set(accountKey, { id: userId, storageState });
        return activated.snapshot;
      }
      for (const [accountKey, role, slot] of [
        ['en', 'traveller-en', slots[0]],
        ['zhHK', 'traveller-zhhk', slots[1]],
        ['revoked', 'traveller-revoked', slots[2]],
      ] as const) {
        snapshot = await enrol(accountKey, role, slot.id);
      }
      ({ snapshot } = await base.ops(operatorPage, {
        type: 'setRunStatus', id: runId, expectedRevision: snapshot.run.revision,
        status: 'running', reason: 'Connected traveller acceptance fixture',
      }));

      const outsiderContext = await contextFor();
      const outsiderPage = await outsiderContext.newPage();
      const outsiderId = await base.signIn(outsiderPage, 'outsider', suiteLabel);
      accounts.set('outsider', { id: outsiderId, storageState: await outsiderContext.storageState() });

      const creatorContext = await contextFor();
      const creatorPage = await creatorContext.newPage();
      const creatorId = await base.signIn(creatorPage, 'guide-author', suiteLabel);
      const creatorUpdate = await base.admin.from('creators').update({
        status: 'active', display_name: 'Connected Author ' + token,
        handle: 'connected-' + token, public_profile: { niches: ['Travel'] },
      }).eq('id', creatorId);
      if (creatorUpdate.error) throw Error('Seed creator: ' + creatorUpdate.error.message);
      const guideTitles: Record<CityKey, string> = {
        Q8646: 'Victoria harbour walk ' + token,
        Q1867: 'Museum garden walk ' + token,
        Q334: 'Bayfront gardens walk ' + token,
        Q1490: 'Senso-ji riverside walk ' + token,
      };
      for (const cityKey of allCityKeys) {
        const guide = await publishGuide(creatorPage, cityKey, guideTitles[cityKey]);
        cities.get(cityKey)!.guide = guide;
      }
    } finally {
      await Promise.allSettled(temporary.map(context => context.close()));
    }
  });

  test.afterAll(async () => {
    if (!ownedDestinationIds.length && !ownedPlaces.length && !ownedApprovals.length && !ownedMemberships.length) return;
    base.recheckTarget();
    const destinations = sqlArray(ownedDestinationIds);
    const ownedPlaceIds = ownedPlaces.map(row => row.id);
    // Pair each temporary place with its actual parent, including the two permanent cities.
    const placeScope = `select id from public.places where (id, destination_id) in (
      select * from unnest(${sqlArray(ownedPlaceIds)}, ${sqlArray(ownedPlaces.map(row => row.destination_id))})
    )`;
    const scopes = [
      { table: 'kinnso_trip_destination_approvals', where:
        `(place_id, destination_id, city_qid) in (select * from unnest(
          ${sqlArray(ownedApprovals.map(row => row.place_id))},
          ${sqlArray(ownedApprovals.map(row => row.destination_id))},
          ${qidArray(ownedApprovals.map(row => row.city_qid))}))`,
        expected: ownedApprovals.length },
      { table: 'kinnso_world_place_cities', where:
        `place_id in (${placeScope}) and (place_id, place_qid, city_qid) in (select * from unnest(
          ${sqlArray(ownedMemberships.map(row => row.place_id))},
          ${qidArray(ownedMemberships.map(row => row.place_qid))},
          ${qidArray(ownedMemberships.map(row => row.city_qid))}))`,
        expected: ownedMemberships.length },
      // Never cascade through a membership or approval that failed the exact checks above.
      { table: 'places', where: `id in (${placeScope})
          and not exists (select from public.kinnso_world_place_cities m where m.place_id = places.id)
          and not exists (select from public.kinnso_trip_destination_approvals a where a.place_id = places.id)`,
        expected: ownedPlaceIds.length },
      { table: 'destinations', where: `id = any(${destinations})`, expected: ownedDestinationIds.length },
    ];
    const removed = scopes.map(({ table, where, expected }) => ({
      label: table, run() {
        const count = sql(`with removed as (delete from public.${table} where ${where} returning 1)
          select count(*) from removed`);
        if (count !== String(expected)) throw Error('Catalogue deletion count mismatch');
      },
    }));
    const checks = scopes.map(({ table, where }) => ({
      label: table, run() {
        if (sql(`select count(*) from public.${table} where ${where}`) !== '0')
          throw Error('Catalogue cleanup residue');
      },
    }));
    checks.push({ label: 'journalled place and membership IDs', run() {
      const count = sql(`select
        (select count(*) from public.places where id = any(${sqlArray(ownedPlaceIds)})) +
        (select count(*) from public.kinnso_world_place_cities
          where place_id = any(${sqlArray(ownedMemberships.map(row => row.place_id))}))`);
      if (count !== '0') throw Error('Catalogue cleanup residue at journalled IDs');
    }});
    await runPilotCleanup(removed, checks);
    assertReviewedCatalog();
    console.log('Traveller pilot catalogue cleanup verified:', checks.length, 'exact predicates');
  });

  function account(key: AccountKey): Account {
    const value = accounts.get(key);
    if (!value) throw Error('Traveller pilot fixture account missing: ' + key);
    return value;
  }

  function city(key: CityKey): CityFixture {
    const value = cities.get(key);
    if (!value) throw Error('Traveller pilot city fixture missing: ' + key);
    return value;
  }

  function as(browser: Browser, key: AccountKey, viewport?: { width: number; height: number }) {
    return browser.newContext({
      baseURL: origin,
      storageState: account(key).storageState,
      ...(viewport ? { viewport } : {}),
    });
  }

  function track(context: BrowserContext): ObservedRequest[] {
    const observed: ObservedRequest[] = [];
    context.on('request', request => {
      try {
        const url = new URL(request.url());
        if (url.origin === origin) observed.push({ method: request.method(), path: url.pathname });
      } catch {}
    });
    return observed;
  }

  async function assertMeasurementBoundaries(
    page: Page, context: BrowserContext, ledgerBefore: number, observed: ObservedRequest[],
  ) {
    const stored = await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [...journeyTrackingKeys]);
    expect(stored).toEqual(journeyTrackingKeys.map(() => null));
    expect(observed.filter(request => request.path === '/api/journey-flow')).toEqual([]);
    expect(observed.filter(isAutomaticAiRequest)).toEqual([]);
    expect(Number(sql('select count(*) from kinnso_internal.journey_flow_events'))).toBe(ledgerBefore);
    expect((await context.cookies(origin)).some(cookie =>
      cookie.name === 'kinnso-analytics-consent' && cookie.value.includes('v2:accepted'))).toBe(false);
    const probe = await page.request.post(origin + '/api/telemetry/consent', {
      headers: { Origin: origin }, data: { accepted: true, version: 'v2' },
    });
    expect(probe.status()).toBe(403);
    expect((await probe.json()).ok).toBe(false);
    expect(probe.headersArray().filter(header => header.name.toLowerCase() === 'set-cookie')).toEqual([]);
  }

  function noOverflow(page: Page) {
    return expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }

  async function openDraftEditor(page: Page, options: {
    locale: Locale;
    entry: EntryKind;
    mobile?: boolean;
    cityKey?: CityKey;
  }) {
    const { locale, entry, mobile = false } = options;
    const words = copy[locale];
    let expectedEntry: RegExp = /天星小輪/;
    if (entry === 'place') {
      const placeCity = options.cityKey ?? partnerCity;
      const place = city(placeCity).places[0];
      expectedEntry = literalPattern(place.name);
      await page.goto('/en/places/' + place.slug);
      const plan = page.getByRole('link', { name: words.planPlace, exact: true });
      await expect(plan).toBeVisible();
      await plan.focus();
      await page.keyboard.press('Enter');
      await page.waitForURL(url => url.pathname === '/en/workroom/plan');
      const params = new URL(page.url()).searchParams;
      expect(params.get('planSource')).toBe('place');
      expect(params.get('cityId')).toBe(placeCity);
      expect(params.get('placeId')).toBe(place.qid);
      await expect(page.locator('#studio-question')).toHaveCount(1, { timeout: 15_000 });
      await expect(page.getByRole('heading', {
        name: place.name + ' · ' + cityMeta[placeCity].label, exact: true,
      })).toBeVisible();
      await expect(page.locator('#studio-question')).toHaveValue('');
      await page.getByRole('button', { name: words.startPlace, exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#studio-question')).toHaveValue(expectedEntry);
    } else {
      await page.goto('/zh-HK/places/cities/q8646');
      const answer = page.locator('#answer-star-ferry-piers');
      const plan = answer.getByRole('link', { name: words.planAnswer, exact: true });
      await expect(plan).toBeVisible();
      await plan.focus();
      await page.keyboard.press('Enter');
      await page.waitForURL(url => url.pathname === '/zh-HK/workroom/plan');
      const params = new URL(page.url()).searchParams;
      expect(params.get('planSource')).toBe('answer');
      expect(params.get('cityId')).toBe('Q8646');
      expect(params.get('topic')).toBe('star-ferry-piers');
      await expect(page.locator('#studio-question')).toHaveCount(1, { timeout: 15_000 });
      await expect(page.getByRole('heading', { name: /天星小輪/, exact: false })).toBeVisible();
      await expect(page.locator('#studio-question')).toHaveValue('');
      await page.getByRole('button', { name: words.startAnswer, exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#studio-question')).toHaveValue(/天星小輪/);
    }
    if (mobile) await noOverflow(page);
    await page.getByRole('button', { name: words.startConversation, exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(url => url.pathname === '/' + locale + '/workroom' && url.searchParams.get('template') === 'T1');
    await expect(page.locator('.cs-task-starter')).toHaveCount(1, { timeout: 15_000 });
    await expect(page.locator('.cs-task-starter textarea').first()).toHaveValue(expectedEntry);
    const reviewBrief = page.getByRole('button', { name: words.reviewBrief, exact: true });
    await expect(reviewBrief).toBeEnabled();
    await reviewBrief.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.cs-brief-preview textarea').first()).toHaveValue(expectedEntry);
    await page.getByRole('button', { name: words.prepareDraft, exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: words.tripTitle, exact: true })).toBeVisible();
  }

  async function saveDeviceDraft(page: Page, options: {
    locale: Locale;
    title: string;
    stop: string;
    note: string;
    cityKey?: CityKey;
  }) {
    const { locale, title, stop, note } = options;
    const words = copy[locale];
    const cityKey = options.cityKey ?? partnerCity;
    const targetCity = city(cityKey);
    const guide = targetCity.guide;
    await page.getByRole('textbox', { name: words.tripTitle, exact: true }).fill(title);
    await page.getByRole('textbox', { name: words.stops, exact: true }).fill(stop);
    await page.getByRole('textbox', { name: words.tripNote, exact: true }).fill(note);
    await page.getByRole('button', { name: words.reviewItinerary, exact: true }).click();
    await page.getByRole('checkbox', { name: words.deviceConfirm, exact: true }).check();
    const deviceShelf = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/public-guides/matched' &&
        url.searchParams.get('destinationId') === targetCity.destinationId &&
        url.searchParams.get('cityId') === cityKey && response.request().method() === 'GET';
    });
    await page.getByRole('button', { name: words.saveDevice, exact: true }).focus();
    await page.keyboard.press('Enter');
    const deviceResponse = await deviceShelf;
    expect(deviceResponse.status()).toBe(200);
    expect(deviceResponse.headers()['cache-control'] ?? '').toContain('no-store');
    const deviceBody = await deviceResponse.json();
    expect(deviceBody.data.status).toBe('ready');
    expect(deviceBody.data.items.map((item: { id: string }) => item.id)).toContain(guide.id);
    await expect(page.getByRole('heading', { name: words.deviceShelf, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: words.openGuide, exact: true })).toBeVisible();
    await expect(page.getByText(words.deviceSaved, { exact: true }).first()).toBeVisible();
  }

  async function runLanguageJourney(browser: Browser, options: {
    locale: Locale;
    account: AccountKey;
    entry: EntryKind;
    mobile?: boolean;
  }) {
    const { locale, entry, mobile = false } = options;
    const words = copy[locale];
    const journeyCityKey: CityKey = entry === 'place' ? partnerCity : 'Q8646';
    const guide = city(journeyCityKey).guide;
    const context = await as(browser, options.account, mobile ? { width: 390, height: 844 } : undefined);
    const page = await context.newPage();
    const observed = track(context);
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const ledgerBefore = Number(sql('select count(*) from kinnso_internal.journey_flow_events'));
    const title = (locale === 'en' ? 'Connected English journey ' : '已連接中文旅程 ') + randomUUID().slice(0, 8);
    const stop = locale === 'en'
      ? (partnerCity === 'Q334' ? 'Bayfront Bridge walk' : 'National Palace Museum walk')
      : '太平山頂纜車';
    const note = locale === 'en' ? 'Private connected note' : '私人連接筆記';
    try {
      await openDraftEditor(page, { locale, entry, mobile, cityKey: journeyCityKey });
      expect(observed.filter(isAutomaticAiRequest)).toEqual([]);
      await saveDeviceDraft(page, { locale, title, stop, note, cityKey: journeyCityKey });
      if (mobile) await noOverflow(page);

      await page.goto('/' + locale + '/trips');
      await page.getByRole('button', { name: words.previewDrafts, exact: true }).click();
      await page.getByRole('button', { name: title, exact: true }).click();
      await page.getByRole('button', { name: words.editDraft, exact: true }).click();
      await expect(page.getByRole('textbox', { name: words.draftTitle, exact: true })).toHaveValue(title);
      await expect(page.getByRole('textbox', { name: words.draftStop, exact: true })).toHaveValue(stop);

      await page.goto('/' + locale + '/trips');
      await page.getByRole('button', { name: words.previewDrafts, exact: true }).click();
      await page.getByRole('button', { name: title, exact: true }).click();
      await expect(page.getByRole('button', { name: words.confirmImport, exact: true })).toBeVisible();
      const importRequestIds: string[] = [];
      let loseImportAcknowledgement = true;
      const importRoute = async (route: Route) => {
        if (route.request().method() !== 'POST') return route.continue();
        importRequestIds.push(route.request().postDataJSON().requestId);
        if (loseImportAcknowledgement) {
          loseImportAcknowledgement = false;
          const committed = await route.fetch();
          expect(committed.ok()).toBe(true);
          await route.abort('failed');
        } else {
          await route.continue();
        }
      };
      const importPattern = '**/api/trips/import';
      await page.route(importPattern, importRoute);
      try {
        await page.getByRole('button', { name: words.confirmImport, exact: true }).click();
        await expect(page.getByRole('status', { name: words.importStatus, exact: true }))
          .toHaveText(words.importUncertain);
        const importedResponse = page.waitForResponse(response =>
          new URL(response.url()).pathname === '/api/trips/import' && response.request().method() === 'POST');
        await page.getByRole('button', { name: words.confirmImport, exact: true }).click();
        expect((await importedResponse).ok()).toBe(true);
      } finally {
        await page.unroute(importPattern, importRoute);
      }
      expect(importRequestIds).toHaveLength(2);
      expect(importRequestIds[0]).toBe(importRequestIds[1]);
      expect(sql(`select count(*) from public.trips
        where owner_user_id='${account(options.account).id}' and title='${title.replaceAll("'", "''")}'`)).toBe('1');
      const openSaved = page.getByRole('link', { name: words.openSavedTrip, exact: true });
      await expect(openSaved).toBeVisible();
      const savedHref = (await openSaved.getAttribute('href'))!;
      const tripId = savedHref.split('/').pop()!;
      expect(tripId).toMatch(uuidPattern);
      const accountShelf = page.waitForResponse(response =>
        new URL(response.url()).pathname === `/api/trips/${tripId}/matched-guides` &&
        response.request().method() === 'GET');
      await openSaved.click();
      const shelfResponse = await accountShelf;
      expect(shelfResponse.status()).toBe(200);
      expect(shelfResponse.headers()['cache-control'] ?? '').toContain('no-store');
      const shelfBody = await shelfResponse.json();
      expect(shelfBody.data.status).toBe('ready');
      expect(shelfBody.data.items.map((item: { id: string }) => item.id)).toContain(guide.id);
      await page.waitForURL(url => url.pathname === '/' + locale + '/trips/' + tripId);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: words.accountShelf, exact: true })).toBeVisible();
      if (mobile) await noOverflow(page);

      const guideLink = page.getByRole('link', { name: words.openGuide, exact: true }).first();
      await guideLink.focus();
      await page.keyboard.press('Enter');
      await page.waitForURL(url => url.pathname === '/' + locale + '/g/' + guide.id);
      expect(new URL(page.url()).hash).toBe('');
      await expect(page.getByRole('heading', { name: guide.title, exact: true })).toBeVisible();
      await expect(page.getByTestId('booking-request-panel')).toBeVisible();
      const submit = page.getByTestId('booking-request-submit');
      await expect(submit).toBeEnabled();
      if (mobile) await noOverflow(page);

      const bookingRequestIds: string[] = [];
      let loseBookingAcknowledgement = true;
      const bookingRoute = async (route: Route) => {
        if (route.request().method() !== 'POST') return route.continue();
        bookingRequestIds.push(route.request().postDataJSON().requestId);
        if (loseBookingAcknowledgement) {
          loseBookingAcknowledgement = false;
          const committed = await route.fetch();
          expect(committed.status()).toBe(201);
          await route.abort('failed');
        } else {
          await route.continue();
        }
      };
      const bookingPattern = '**/api/booking-requests';
      await page.route(bookingPattern, bookingRoute);
      try {
        await submit.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByTestId('booking-request-error')).toHaveText(words.requestUncertain);
        const retried = page.waitForResponse(response =>
          new URL(response.url()).pathname === '/api/booking-requests' &&
          response.request().method() === 'POST' && response.status() === 201);
        const retry = page.getByRole('button', { name: words.retryRequest, exact: true });
        await retry.focus();
        await page.keyboard.press('Enter');
        const retriedResponse = await retried;
        const bookingReceipt = (await retriedResponse.json()).data;
        await expect(page.getByTestId('booking-request-message')).toHaveText(words.requestSaved);
        await expect(page.getByTestId('booking-request-row')).toHaveAttribute('data-status', 'requested');
        expect(bookingReceipt.id).toMatch(uuidPattern);
        expect(sql(`select count(*) from public.booking_requests
          where id='${bookingReceipt.id}'::uuid and traveler_user_id='${account(options.account).id}'::uuid`)).toBe('1');
      } finally {
        await page.unroute(bookingPattern, bookingRoute);
      }
      expect(bookingRequestIds).toHaveLength(2);
      expect(bookingRequestIds[0]).toBe(bookingRequestIds[1]);

      const reloadedShelf = page.waitForResponse(response =>
        new URL(response.url()).pathname === `/api/trips/${tripId}/matched-guides` &&
        response.request().method() === 'GET');
      await page.goto(origin + savedHref);
      await reloadedShelf;
      const unsavedTitle = title + (locale === 'en' ? ' unsaved' : ' 未保存');
      await page.getByRole('textbox', { name: words.tripTitle, exact: true }).fill(unsavedTitle);
      const departure = page.getByRole('link', { name: words.openGuide, exact: true }).first();
      await departure.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByRole('button', { name: words.continueEditing, exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page).toHaveURL(origin + savedHref);
      await expect(page.getByRole('textbox', { name: words.tripTitle, exact: true })).toHaveValue(unsavedTitle);
      if (mobile) await noOverflow(page);

      await assertMeasurementBoundaries(page, context, ledgerBefore, observed);
      expect(pageErrors).toEqual([]);
      return { tripId, savedHref, guideId: guide.id };
    } finally {
      await context.close();
    }
  }

  async function runWarmMeasurementExercise(browser: Browser) {
    const context = await as(browser, 'en');
    const page = await context.newPage();
    const observed = track(context);
    const target = city(partnerCity);
    const place = target.places[0];
    const flowId = randomUUID();
    const expiry = Date.now() + 3600000;
    const generation = '7';
    const watchedKeys = [
      ...journeyTrackingKeys, accountGenerationKey, journeyConsentWithdrawalKey, analyticsConsentDecisionKey,
      analyticsConsentSessionKey, analyticsConsentVersionKey,
    ];
    const existingFlow = {
      id: flowId,
      context: {
        planSource: 'place', cityId: partnerCity, placeId: place.qid,
        destinationId: target.destinationId, locale: 'en',
      },
      source: 'google', generation, plannerOpened: true,
      createdAt: new Date().toISOString(), expiresAt: expiry,
    };
    try {
      await context.addCookies([{
        name: analyticsConsentCookie, value: 'v2:accepted', url: origin + '/',
        httpOnly: true, sameSite: 'Strict',
      }]);
      await page.goto(origin + '/en');
      await page.evaluate(({ entries }) => {
        for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
      }, { entries: {
        [analyticsConsentDecisionKey]: 'accepted',
        [analyticsConsentSessionKey]: randomUUID(),
        [analyticsConsentVersionKey]: 'v2:' + expiry,
        [accountGenerationKey]: generation,
        [journeyTrackingKeys[0]]: JSON.stringify(existingFlow),
        [journeyTrackingKeys[1]]: JSON.stringify({
          expiresAt: expiry, generation, trips: {}, openedGuides: {}, guideSelections: {}, guideRequests: {},
        }),
        [journeyTrackingKeys[2]]: JSON.stringify({}),
      }});
      const readState = () => page.evaluate(keys => Object.fromEntries(
        keys.map(key => [key, localStorage.getItem(key)])), watchedKeys);
      const baseline = await readState();
      const ledgerBefore = Number(sql('select count(*) from kinnso_internal.journey_flow_events'));
      const title = 'Warm browser draft ' + randomUUID().slice(0, 8);
      await openDraftEditor(page, { locale: 'en', entry: 'place', cityKey: partnerCity });
      await saveDeviceDraft(page, {
        locale: 'en', cityKey: partnerCity, title,
        stop: 'Warm bridge walk', note: 'Warm private note',
      });
      await page.getByRole('link', { name: copy.en.openGuide, exact: true }).click();
      await page.waitForURL(url => url.pathname === '/en/g/' + target.guide.id);
      expect(new URL(page.url()).hash).toBe('');

      expect(observed.filter(request => request.path === '/api/journey-flow')).toEqual([]);
      expect(observed.filter(request => request.path === '/api/telemetry/consent')).toEqual([]);
      expect(Number(sql('select count(*) from kinnso_internal.journey_flow_events'))).toBe(ledgerBefore);
      expect(await readState()).toEqual(baseline);
      expect((await context.cookies(origin)).find(cookie => cookie.name === analyticsConsentCookie)?.value)
        .toBe('v2:accepted');

      const withdrawal = page.waitForResponse(response =>
        new URL(response.url()).pathname === '/api/telemetry/consent' &&
        response.request().method() === 'POST');
      const withdraw = page.getByRole('button', { name: copy.en.withdrawPermission, exact: true });
      await expect(withdraw).toBeVisible();
      await withdraw.click();
      const consentResponse = await withdrawal;
      expect(consentResponse.status()).toBe(200);
      expect(consentResponse.request().method()).toBe('POST');
      expect(new URL(consentResponse.url()).pathname).toBe('/api/telemetry/consent');
      expect(consentResponse.request().postDataJSON()).toEqual({ accepted: false, version: 'v2', flowId });
      const responseHeaders = await consentResponse.headersArray();
      const responseHeader = (name: string) => responseHeaders
        .filter(header => header.name.toLowerCase() === name)
        .map(header => header.value).join('\n');
      expect(responseHeader('cache-control')).toContain('private');
      expect(responseHeader('cache-control')).toContain('no-store');
      const setCookies = responseHeaders
        .filter(header => header.name.toLowerCase() === 'set-cookie')
        .map(header => header.value).join('\n');
      expect(setCookies).toMatch(new RegExp(analyticsConsentCookie + '=v2(?::|%3A)denied'));
      expect(setCookies).not.toMatch(new RegExp(analyticsConsentCookie + '=v2(?::|%3A)accepted'));
      await expect.poll(readState).toEqual({
        [journeyTrackingKeys[0]]: null,
        [journeyTrackingKeys[1]]: null,
        [journeyTrackingKeys[2]]: null,
        [accountGenerationKey]: null,
        [journeyConsentWithdrawalKey]: null,
        [analyticsConsentDecisionKey]: 'denied',
        [analyticsConsentSessionKey]: null,
        [analyticsConsentVersionKey]: null,
      });
      expect(['v2:denied', 'v2%3Adenied']).toContain(
        (await context.cookies(origin)).find(cookie => cookie.name === analyticsConsentCookie)?.value);
      expect(Number(sql('select count(*) from kinnso_internal.journey_flow_events'))).toBe(ledgerBefore);
      expect(observed.filter(request => request.path === '/api/journey-flow')).toEqual([]);
      expect(observed.filter(request => request.path === '/api/telemetry/consent'))
        .toEqual([{ method: 'POST', path: '/api/telemetry/consent' }]);
    } finally {
      await context.close();
    }
  }

  async function createContextualTrip(page: Page, locale: Locale, cityKey: CityKey, title: string) {
    const target = city(cityKey);
    const entry = target.places[0];
    const response = await page.request.post(origin + '/api/trips/import', {
      headers: { Origin: origin },
      data: {
        requestId: randomUUID(), sourceId: 'connected:' + randomUUID(),
        payload: {
          title, timezone: target.timezone, startDate: null,
          days: [{ offset: 0, title: 'Connected day', stops: [{
            title: 'Connected stop', travellerNote: '', startMinuteOfDay: null, durationMinutes: null,
          }] }],
          pendingPhotos: [],
          tripIntent: {
            planSource: 'place', cityId: cityKey, placeId: entry.qid,
            destinationId: target.destinationId, locale,
          },
        },
      },
    });
    const body = await response.json();
    if (!response.ok() || body.ok !== true) throw Error('Contextual trip import failed: ' + response.status());
    return body.data as { id: string; title: string };
  }

  async function createOrdinaryTrip(page: Page, title: string) {
    const response = await page.request.post(origin + '/api/trips', {
      headers: { Origin: origin },
      data: { requestId: randomUUID(), input: { title, timezone: 'UTC', startDate: null, destinationId: null } },
    });
    const body = await response.json();
    if (!response.ok() || body.ok !== true) throw Error('Ordinary trip creation failed: ' + response.status());
    return body.data as { id: string; title: string };
  }

  async function recoverOrdinaryDeviceDraft(page: Page, title: string) {
    await page.goto('/en/workroom?template=T1');
    await page.locator('.cs-task-starter textarea').first().fill('Show me how to plan a quiet museum day.');
    await page.getByRole('button', { name: 'Review brief', exact: true }).click();
    await page.getByRole('button', { name: 'Prepare a trip draft', exact: true }).click();
    await page.getByRole('textbox', { name: 'Trip title', exact: true }).fill(title);
    await page.getByRole('textbox', { name: 'Stops, one per line', exact: true }).fill('Museum entrance');
    await page.getByRole('button', { name: 'Review itinerary', exact: true }).click();
    await page.getByRole('checkbox', { name: 'I want to save this itinerary and its notes on this device.', exact: true }).check();
    await page.getByRole('button', { name: 'Save itinerary on this device', exact: true }).click();
    await expect(page.getByText('Device draft saved. It is not synced to an account.', { exact: true }).first()).toBeVisible();
    await page.goto('/en/trips');
    await page.getByRole('button', { name: 'Preview device-only drafts', exact: true }).click();
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: 'Edit this saved device draft', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Draft trip title', exact: true })).toHaveValue(title);
  }

  async function denyOrHide(response: ReadResponse, deniedStatuses: number[] = [403, 404]) {
    const raw = await response.text();
    let body: any = null;
    try { body = raw ? JSON.parse(raw) : null; } catch {}
    if (response.ok()) {
      expect(body?.ok).toBe(true);
      expect(['empty', 'unavailable']).toContain(body?.data?.status);
      expect(body?.data?.items).toEqual([]);
    } else {
      expect(deniedStatuses).toContain(response.status());
      expect(body?.ok).toBe(false);
      expect(body?.data).toBeUndefined();
    }
    expect(response.headers()['cache-control'] ?? '').toContain('no-store');
    expect(response.headers()['vary'] ?? '').toContain('Cookie');
  }

  async function withdrawGuide(guideId: string) {
    const version = sql(`select max(version) from public.guide_versions where guide_id='${guideId}'::uuid`);
    if (!version) throw Error('Guide version missing for withdrawal');
    sql(`update public.guide_versions set withdrawn_at=clock_timestamp()
      where guide_id='${guideId}'::uuid and version=${Number(version)}`);
    return Number(version);
  }

  function restoreGuide(guideId: string, version: number) {
    sql(`update public.guide_versions set withdrawn_at=null
      where guide_id='${guideId}'::uuid and version=${version}`);
  }

  return {
    ...base,
    get admin() { return base.admin; },
    get runId() { return runId; },
    get cityIds() { return cityIds; },
    get partnerCity() { return partnerCity; },
    get unselectedCity() { return unselectedCity; },
    get notices() { return configuredNotices; },
    account,
    city,
    as,
    track,
    noOverflow,
    openDraftEditor,
    saveDeviceDraft,
    runLanguageJourney,
    runWarmMeasurementExercise,
    assertMeasurementBoundaries,
    createContextualTrip,
    createOrdinaryTrip,
    recoverOrdinaryDeviceDraft,
    denyOrHide,
    withdrawGuide,
    restoreGuide,
    copy,
  };
}
