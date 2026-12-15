import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export type TravellerPilotCity = 'Q8646' | 'Q1867' | 'Q334' | 'Q1490';
type CityKey = TravellerPilotCity;
type PlaceEntry = { id: string; qid: string; slug: string; name: string };
export type GuideInfo = { id: string; title: string; version: number };
export type CityFixture = {
  destinationId: string;
  destinationName: string;
  destinationSlug: string;
  guide: GuideInfo;
  places: readonly PlaceEntry[];
  timezone: string;
};
type ApprovalFixture = { city_qid: CityKey; place_id: string; destination_id: string };
type MembershipFixture = { place_id: string; place_qid: string; city_qid: CityKey };
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const cityMeta: Record<CityKey, { label: string; timezone: string }> = {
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

type CatalogJournal = {
  destinations: string[];
  places: string[];
  approvals: ApprovalFixture[];
  memberships: MembershipFixture[];
};

type CatalogIO = {
  sql(statement: string): string;
  save(journal: CatalogJournal): void;
  insertRows(table: string, rows: object[], label: string): Promise<void>;
};

export function createTravellerCatalog({ sql, save, insertRows }: CatalogIO) {
  const cities = new Map<CityKey, CityFixture>();
  const ownedDestinationIds: string[] = [];
  const ownedPlaces: Array<{ id: string; destination_id: string }> = [];
  const ownedApprovals: ApprovalFixture[] = [];
  const ownedMemberships: MembershipFixture[] = [];

  function journalCatalog() {
    save({
      destinations: ownedDestinationIds,
      places: ownedPlaces.map(row => row.id),
      approvals: ownedApprovals,
      memberships: ownedMemberships,
    });
  }

  function sqlArray(values: string[]) {
    if (!values.every(value => uuidPattern.test(value))) throw Error('Unsafe catalogue fixture identifier');
    return 'array[' + values.map(value => `'${value}'`).join(',') + ']::uuid[]';
  }

  function qidArray(values: string[]) {
    if (!values.every(value => /^Q[1-9][0-9]*$/.test(value))) throw Error('Unsafe catalogue QID');
    return 'array[' + values.map(value => `'${value}'`).join(',') + ']::text[]';
  }

  function assertReviewedCatalog() {
    for (const key of ['Q8646', 'Q334'] as const) {
      const { id, slug, anchorId, sortOrder } = reviewedCities[key];
      const { label, timezone } = cityMeta[key];
      assert.equal(sql(`select count(*) from public.destinations d
        join public.kinnso_trip_destination_approvals a on a.destination_id = d.id
        join public.places p on p.id = a.place_id and p.destination_id = d.id
        where d.id = '${id}' and d.slug = '${slug}' and d.name = '${label}'
          and d.status = 'published' and d.match_terms = array[d.name] and d.sort_order = ${sortOrder}
          and d.published_at = '2026-12-15T00:00:00Z' and d.description is null and d.hero_image_url is null
          and a.city_qid = '${key}' and p.id = '${anchorId}' and p.name = d.name
          and p.timezone = '${timezone}' and p.status = 'active' and p.provider = 'manual'
          and p.provider_place_id = 'wikidata:${key}'
          and public.destination_id(jsonb_populate_record(null::public.guides,
            jsonb_build_object('city', d.name, 'status', 'published'))) = d.id`), '1',
        'Missing, conflicting or ambiguous reviewed mapping for ' + key);
    }
    // The reviewed membership is authoritative even when the attraction belongs to a district.
    assert.equal(sql(`select count(*) from public.places p
      join public.kinnso_world_place_cities m on m.place_id = p.id
      where p.id = '${bayfrontBridge.id}' and p.provider = 'manual' and p.status = 'active'
        and p.name = '${bayfrontBridge.name}' and p.timezone = '${cityMeta.Q334.timezone}'
        and p.provider_place_id = 'wikidata:${bayfrontBridge.qid}'
        and m.place_qid = '${bayfrontBridge.qid}' and m.city_qid = 'Q334'`), '1',
      'Missing or conflicting reviewed Bayfront Bridge membership');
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

  async function seed(token: string) {
    const allCityKeys: CityKey[] = ['Q8646', 'Q1867', 'Q334', 'Q1490'];
    assertReviewedCatalog();
    const temporaryPlaces = (key: CityKey) => places[key].filter(entry => entry.id !== bayfrontBridge.id);
    const fixedPlaceIds = allCityKeys.flatMap(key => temporaryPlaces(key).map(entry => entry.id));
    assert.equal(sql(`select count(*) from public.places where id = any(${sqlArray(fixedPlaceIds)})`), '0',
      'Temporary fixture place IDs must be free before seeding');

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
  }

  function hasOwners() {
    return [ownedDestinationIds, ownedPlaces, ownedApprovals, ownedMemberships].some(rows => rows.length > 0);
  }

  async function cleanup() {
    if (!hasOwners()) return;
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
          and not exists (select from public.kinnso_trip_destination_approvals a where a.place_id = places.id)
          and not exists (select from public.kinnso_place_facts f where f.place_id = places.id)
          and not exists (select from public.kinnso_place_reports r where r.place_id = places.id)
          and not exists (select from public.trip_stops s where s.place_id = places.id)`,
        expected: ownedPlaceIds.length },
      { table: 'destinations', where: `id = any(${destinations})
          and not exists (select from public.places p where p.destination_id = destinations.id)
          and not exists (select from public.kinnso_trip_destination_approvals a where a.destination_id = destinations.id)
          and not exists (select from public.destination_aliases a where a.destination_id = destinations.id)
          and not exists (select from public.trips t where t.destination_id = destinations.id)`,
        expected: ownedDestinationIds.length },
    ];

    // A single DO statement rolls back every delete if any journal entry no longer
    // matches. Lock parents first so new foreign keys cannot race the dependency checks.
    const deletes = scopes.map(({ table, where, expected }) => `
      delete from public.${table} where ${where};
      get diagnostics removed = row_count;
      if removed <> ${expected} then
        raise exception 'CATALOGUE_OWNERSHIP_CONFLICT: ${table}';
      end if;`).join('\n');
    sql(`do $cleanup$
    declare removed bigint;
    begin
      perform id from public.destinations where id = any(${destinations}) for update;
      perform id from public.places where id in (${placeScope}) for update;
      ${deletes}
    end $cleanup$;`);
    assertReviewedCatalog();
  }

  return { cities, seed, cleanup, hasOwners };
}
