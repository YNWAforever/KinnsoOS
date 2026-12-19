import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { gzipSync } from 'node:zlib';
import { pinnedTestDockerEnvironment, verifyTestTarget } from '../../../scripts/verify-test-target.mjs';
import { readSourceArchive } from '../../../lib/editorial/archive.ts';
import { copyId } from '../../../lib/editorial/copies.ts';
import { decodeCopy } from '../../../lib/editorial/copy.server.ts';
import recipes from '../../../lib/editorial/starters.json' with {type: 'json'};
import world from '../../../lib/places/world-data.json' with {type: 'json'};
import { articleBlocks } from '../../../lib/seo/public-article.ts';

const japaneseSources = [
  {key: 'nara-kofukuji-yakushiji-rail', sourceId: 2255},
  {key: 'kuala-lumpur-klcc-merdeka-route', sourceId: 476},
];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type OwnedStop = {key: string; id: string};
type ActiveFixture = {
  ownedStop: OwnedStop | undefined;
  inactivate(id: string): void;
};
let activeFixture: ActiveFixture | undefined;

export function sqlJson(value: unknown): string {
  // Hex keeps the JSON data out of SQL quoting rules, including the gzip bytea prefix.
  return "convert_from(decode('" + Buffer.from(JSON.stringify(value)).toString('hex') + "','hex'),'UTF8')::jsonb";
}

export function runStarterFixtureSql(statement: string, target = verifyTestTarget()): string {
  assert(isDeepStrictEqual(verifyTestTarget(), target), 'Isolated target changed during starter fixture use');
  const dockerOptions = ['--host', target.dockerEndpoint];
  try {
    return execFileSync('docker', [...dockerOptions, 'exec', '-i', target.identity.dbId, 'psql',
      '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'], {
      input: "set lock_timeout = '5s'; set statement_timeout = '15s'; set bytea_output = 'hex';\n" + statement,
      env: pinnedTestDockerEnvironment(), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: 30_000,
    }).trim();
  } catch {
    throw Error('Starter fixture SQL failed on the verified local database');
  }
}

// Lock the Place first, then check dependencies before allowing updates or deletes.
export const starterPlaceDependencies = [
  ['kinnso_world_place_cities', 'place_id'],
  ['kinnso_trip_destination_approvals', 'place_id'],
  ['kinnso_place_facts', 'place_id'],
  ['kinnso_place_reports', 'place_id'],
  ['trip_stops', 'place_id'],
  ['kinnso_place_aliases', 'alias_id'],
  ['kinnso_place_aliases', 'canonical_id'],
];
const unreferenced = starterPlaceDependencies
  .map(([table, column]) => 'not exists (select from public.' + table + ' where ' + column + ' = p.id)').join(' and ');

type PlaceSeed = {id: string; name: string; provider_place_id: string; timezone: string; destination_id?: string};
type HiddenPlace = {id: string; updatedAt?: string};

const timestamp = (value: string) => '(' + sqlJson(value) + " #>> '{}')::timestamptz";
const idsIn = (ids: string[], column: string) => '(' + sqlJson(ids) + ' ? ' + column + ')';

export function starterPlaceStatements(places: PlaceSeed[], createdAt: string, hiddenOffsetMs: number) {
  const stamp = timestamp(createdAt);
  const hiddenOffset = '(' + sqlJson(hiddenOffsetMs) + " #>> '{}')::bigint * interval '1 millisecond'";
  const expected = 'jsonb_populate_recordset(null::public.places, ' + sqlJson(places.map(place => ({
    ...place, provider: 'manual', status: 'active', created_at: createdAt, updated_at: createdAt,
  }))) + ') as f';
  const matches = "p.id = f.id and p.provider = f.provider and p.provider_place_id = f.provider_place_id" +
    " and p.name = f.name and p.timezone = f.timezone and p.status = 'active'";
  const pristine = 'to_jsonb(p) = to_jsonb(f)';
  const insertAll = 'insert into public.places (id, destination_id, name, provider, provider_place_id, timezone, status, created_at, updated_at)' +
    ' select f.id, f.destination_id, f.name, f.provider, f.provider_place_id, f.timezone, f.status, f.created_at, f.updated_at from ' + expected;

  function owned(ids: string[] | undefined) {
    // A missing install response can be recovered from the insert timestamp.
    return ids ? idsIn(ids, 'p.id::text') : 'p.created_at = ' + stamp;
  }
  return {
    insertAll: insertAll + ';',
    insert: 'with inserted as (' + insertAll +
      " on conflict do nothing returning id) select coalesce(jsonb_agg(id), '[]'::jsonb) from inserted;",
    matches: 'select count(*) from public.places p join ' + expected + ' on ' + matches + ';',
    lock: 'do $$ begin perform p.id from public.places p join ' + expected + ' on p.id = f.id for update of p; end $$;',
    hide(id: string, ids: string[]) {
      return "with hidden as (update public.places p set status = 'hidden', created_at = transaction_timestamp() - " + hiddenOffset +
        ' from ' + expected + ' where p.id = f.id and ' + idsIn([id], 'p.id::text') + ' and ' + owned(ids) +
        ' and ' + pristine + ' and ' + unreferenced +
        " returning p.updated_at) select coalesce(jsonb_agg(updated_at::text), '[]'::jsonb) from hidden;";
    },
    remove(ids: string[] | undefined, hidden?: HiddenPlace) {
      // The update trigger stamps updated_at with transaction_timestamp().
      // The run-specific offset detects any later touch, even after a lost UPDATE response.
      const sameHidden = hidden && idsIn([hidden.id], 'p.id::text') +
        ' and p.created_at = p.updated_at - ' + hiddenOffset +
        " and (to_jsonb(p) - 'updated_at' - 'created_at') =" +
        " ((to_jsonb(f) - 'updated_at' - 'created_at') || jsonb_build_object('status', 'hidden'))" +
        (hidden.updatedAt ? ' and p.updated_at = ' + timestamp(hidden.updatedAt) : '');
      return 'delete from public.places p using ' + expected + ' where p.id = f.id and ' + owned(ids) +
        ' and (' + pristine + (sameHidden ? ' or (' + sameHidden + ')' : '') + ') and ' + unreferenced + ';';
    },
    remaining(ids: string[] | undefined) {
      return 'select count(*) from public.places p join ' + expected + ' on p.id = f.id and ' + owned(ids) + ';';
    },
  };
}

export async function installStarterFixture(): Promise<() => Promise<void>> {
  assert(!activeFixture, 'A starter fixture is already installed in this worker');
  const target = verifyTestTarget();
  const tables = [...new Set(['places', 'editorial_copies', ...starterPlaceDependencies.map(([table]) => table)])];
  const missingTables = runStarterFixtureSql("select name from jsonb_array_elements_text(" + sqlJson(tables) +
    ") as tables(name) where to_regclass('public.' || name) is null;", target);
  if (missingTables) throw Error('BLOCKED: starter fixture requires current local migrations for ' + missingTables.split(/\r?\n/).join(', '));
  const archive = await readSourceArchive('ja', {});
  assert.equal(archive.source, 'bundled');
  const runId = randomUUID();
  // Recovery markers are only used on disposable rows inserted by this fixture.
  const markerTime = Date.now() * 1000 - randomInt(1_000_000_000);
  const marker = (value: number) => new Date(Math.floor(value / 1000)).toISOString()
    .replace('Z', String(value % 1000).padStart(3, '0') + 'Z');
  const createdAt = marker(markerTime);
  const hiddenOffsetMs = randomInt(1_000_000, 1_000_000_000);
  const placeIds = [...new Set(recipes.flatMap(recipe => recipe.placeIds))];
  const places = placeIds.map(id => {
    const place = world.places.find(item => item.id === id);
    assert(place && uuid.test(id) && /^Q[1-9]\d*$/.test(place.qid), 'Invalid reviewed starter Place');
    const city = world.cities[place.cityId as keyof typeof world.cities];
    assert(city, 'Missing reviewed starter city');
    return {id, name: place.names.en, provider_place_id: 'wikidata:' + place.qid, timezone: city.timezone};
  });
  const copies = japaneseSources.map(({key, sourceId}) => {
    const recipe = recipes.find(row => row.key === key && row.locale === 'ja');
    assert(recipe && copyId('ja', recipe.id) === sourceId, 'Missing reviewed Japanese copy mapping');
    const reading = archive.search('').find(row => row.id === recipe.id);
    assert(reading && reading.title === recipe.title, 'Missing reviewed Japanese archive edition');
    const [category, slug] = recipe.id.split('/');
    const bytes = gzipSync(JSON.stringify({
      version: 1, sourceId, url: reading.url, title: reading.title,
      description: 'ブラウザー検証用の記事。',
      publishedAt: reading.date + 'T02:00:00Z', updatedAt: null, author: 'Kinnso',
      content: [{id: runId, type: 'text', content: '<p>ブラウザー検証用の記事。</p>'}],
      faqs: [],
    }));
    const digest = createHash('sha256').update(bytes).digest('hex');
    return {recipe, reading, row: {edition: 'ja', slug, category, source_id: sourceId, digest, payload: '\\x' + bytes.toString('hex'), active: true}};
  });

  const placeSql = starterPlaceStatements(places, createdAt, hiddenOffsetMs);
  const copyRows = 'jsonb_to_recordset(' + sqlJson(copies.map(copy => copy.row)) +
    ') as f(edition text, slug text, category text, source_id bigint, digest text, payload text, active boolean)';
  const sameCopyKey = 'c.edition = f.edition and c.slug = f.slug';
  const ownedCopyMarker = 'c.digest = f.digest';
  const locks = 'lock table public.places, public.editorial_copies in share row exclusive mode;';

  let cleaned = false;
  let insertedPlaces: string[] | undefined;
  let insertedCopies: string[] | undefined;
  let hiddenPlace: HiddenPlace | undefined;
  async function cleanup() {
    if (cleaned) return;
    const ownedCopies = insertedCopies ? idsIn(insertedCopies, 'c.slug') : ownedCopyMarker;
    const remaining = runStarterFixtureSql([
      'begin;', locks, placeSql.lock,
      'delete from public.editorial_copies c using ' + copyRows + ' where ' + sameCopyKey + ' and ' +
        ownedCopies + ' and ' + ownedCopyMarker +
        ' and c.category = f.category and c.source_id = f.source_id and c.payload = f.payload::bytea and c.active;',
      placeSql.remove(insertedPlaces, hiddenPlace),
      placeSql.remaining(insertedPlaces),
      'select count(*) from public.editorial_copies c join ' + copyRows + ' on ' + sameCopyKey + ' and ' + ownedCopies + ';',
      'commit;',
    ].join('\n'), target);
    const [placesRemaining, copiesRemaining] = remaining.split(/\r?\n/);
    assert.deepEqual(
      {placesRemaining, copiesRemaining}, {placesRemaining: '0', copiesRemaining: '0'},
      'Starter fixture cleanup preserved changed or referenced rows',
    );
    cleaned = true;
    activeFixture = undefined;
  }

  try {
    const [returnedPlaceIds, returnedCopySlugs, matchedPlaces, existingCopies] = runStarterFixtureSql([
      'begin;', locks, placeSql.insert,
      'with inserted as (insert into public.editorial_copies (edition, slug, category, source_id, digest, payload, active)' +
        ' select f.edition, f.slug, f.category, f.source_id, f.digest, f.payload::bytea, f.active from ' +
        copyRows + " on conflict (edition, slug) do nothing returning slug) select coalesce(jsonb_agg(slug), '[]'::jsonb) from inserted;",
      placeSql.matches,
      "select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) from public.editorial_copies c join " + copyRows +
        ' on ' + sameCopyKey + ' and c.category = f.category and c.source_id = f.source_id and c.active;',
      'commit;',
    ].join('\n'), target).split(/\r?\n/);
    insertedPlaces = JSON.parse(returnedPlaceIds) as string[];
    insertedCopies = JSON.parse(returnedCopySlugs) as string[];
    const installedCopies = JSON.parse(existingCopies) as Array<{slug: string; source_id: number; payload: string; digest: string}>;
    assert.equal(Number(matchedPlaces), places.length, 'Reviewed starter Place name, identity or active state conflicts with local rows');
    for (const {reading, row} of copies) {
      const current = installedCopies.find(copy => copy.slug === row.slug);
      assert(current, 'Reviewed Japanese copy identity or active state conflicts with local rows');
      decodeCopy(reading, row.source_id, current, articleBlocks);
    }

    const sharedIds = new Set(recipes.flatMap(recipe => recipe.placeIds).filter((id, index, ids) => ids.indexOf(id) !== index));
    const ownedIds = insertedPlaces.filter(id => !sharedIds.has(id));
    const ownedStop = [...copies].reverse().flatMap(({recipe}) =>
      recipe.placeIds.map(id => ({key: recipe.key, id})))
      .find(stop => ownedIds.includes(stop.id));
    activeFixture = {
      ownedStop,
      inactivate(id) {
        assert(id === ownedStop?.id && uuid.test(id) && !hiddenPlace, 'Inactivation requires the owned Japanese Place');
        // Keep the attempted row so teardown can recover an acknowledged or lost UPDATE response.
        hiddenPlace = {id};
        const changed = JSON.parse(runStarterFixtureSql([
          'begin;', locks, placeSql.lock, placeSql.hide(id, ownedIds), 'commit;',
        ].join('\n'), target)) as string[];
        assert.equal(changed.length, 1, 'Owned Japanese Place changed or gained references before inactivation');
        hiddenPlace.updatedAt = changed[0];
      },
    };
    return cleanup;
  } catch (error) {
    try {
      await cleanup();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Starter fixture setup and cleanup failed');
    }
    throw error;
  }
}

export function ownedJapaneseStarterStop(): OwnedStop {
  const stop = activeFixture?.ownedStop;
  assert(stop, 'Inactivation case requires a Japanese Place inserted by this run on a disposable target');
  return stop;
}

export async function inactivateOwnedStarterStop(id: string): Promise<void> {
  assert(activeFixture, 'Install the starter fixture before inactivating a stop');
  activeFixture.inactivate(id);
}
