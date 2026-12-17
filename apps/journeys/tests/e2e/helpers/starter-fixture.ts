import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { verifyTestTarget } from '../../../scripts/verify-test-target.mjs';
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

function sqlJson(value: unknown): string {
  // Hex keeps the JSON data out of SQL quoting rules, including the gzip bytea prefix.
  return "convert_from(decode('" + Buffer.from(JSON.stringify(value)).toString('hex') + "','hex'),'UTF8')::jsonb";
}

function localSql(target: ReturnType<typeof verifyTestTarget>, statement: string): string {
  assert.deepEqual(verifyTestTarget(), target, 'Isolated target changed during starter fixture use');
  const dockerOptions = target.dockerHost ? ['--host', target.dockerHost] : [];
  try {
    return execFileSync('docker', [...dockerOptions, 'exec', '-i', target.identity.dbId, 'psql',
      '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'], {
      input: "set lock_timeout = '5s'; set statement_timeout = '15s'; set bytea_output = 'hex';\n" + statement,
      encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: 30_000,
    }).trim();
  } catch {
    throw Error('Starter fixture SQL failed on the verified local database');
  }
}

// Lock the Place first, then check dependencies before allowing updates or deletes.
const placeDependencies = [
  ['kinnso_world_place_cities', 'place_id'],
  ['kinnso_trip_destination_approvals', 'place_id'],
  ['kinnso_place_facts', 'place_id'],
  ['kinnso_place_reports', 'place_id'],
  ['trip_stops', 'place_id'],
  ['kinnso_place_aliases', 'alias_id'],
  ['kinnso_place_aliases', 'canonical_id'],
];
const unreferenced = placeDependencies
  .map(([table, column]) => 'not exists (select from public.' + table + ' where ' + column + ' = p.id)').join(' and ');

export async function installStarterFixture(): Promise<() => Promise<void>> {
  assert(!activeFixture, 'A starter fixture is already installed in this worker');
  const target = verifyTestTarget();
  const tables = [...new Set(['places', 'editorial_copies', ...placeDependencies.map(([table]) => table)])];
  const missingTables = localSql(target, "select name from jsonb_array_elements_text(" + sqlJson(tables) +
    ") as tables(name) where to_regclass('public.' || name) is null;");
  if (missingTables) throw Error('BLOCKED: starter fixture requires current local migrations for ' + missingTables.split(/\r?\n/).join(', '));
  const archive = await readSourceArchive('ja', {});
  assert.equal(archive.source, 'bundled');
  const runId = randomUUID();
  // Tag rows through existing insert-only fields so even a failed SQL response can be cleaned up.
  const createdAt = new Date().toISOString().replace('Z', String(randomInt(1000)).padStart(3, '0') + 'Z');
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

  const placeRows = 'jsonb_to_recordset(' + sqlJson(places) +
    ') as f(id uuid, name text, provider_place_id text, timezone text)';
  const copyRows = 'jsonb_to_recordset(' + sqlJson(copies.map(copy => copy.row)) +
    ') as f(edition text, slug text, category text, source_id bigint, digest text, payload text, active boolean)';
  const stamp = "'" + createdAt + "'::timestamptz";
  const ownedPlace = 'p.id = f.id and p.created_at = ' + stamp;
  const samePlace = "p.provider = 'manual' and p.provider_place_id = f.provider_place_id";
  const ownedCopy = 'c.edition = f.edition and c.slug = f.slug and c.digest = f.digest';
  const locks = 'lock table public.places, public.editorial_copies in share row exclusive mode;';
  const lockOwnedPlaces = 'do $$ begin perform p.id from public.places p join ' + placeRows +
    ' on ' + ownedPlace + ' for update of p; end $$;';

  let cleaned = false;
  let insertedPlaces: string[] = [];
  let insertedCopies: string[] = [];
  async function cleanup() {
    if (cleaned) return;
    const remaining = localSql(target, [
      'begin;', locks, lockOwnedPlaces,
      'delete from public.editorial_copies c using ' + copyRows + ' where ' + ownedCopy +
        ' and c.category = f.category and c.source_id = f.source_id and c.payload = f.payload::bytea and c.active;',
      'delete from public.places p using ' + placeRows + ' where ' + ownedPlace + ' and ' + samePlace +
        " and p.name = f.name and p.timezone = f.timezone and p.destination_id is null and p.created_by_user_id is null" +
        " and p.status in ('active', 'hidden') and " + unreferenced + ';',
      'select (select count(*) from public.places p join ' + placeRows + ' on ' + ownedPlace +
        ' or (p.id = f.id and ' + sqlJson(insertedPlaces) + ' ? f.id::text)) + ' +
        '(select count(*) from public.editorial_copies c join ' + copyRows + ' on ' + ownedCopy +
        ' or (c.edition = f.edition and c.slug = f.slug and ' + sqlJson(insertedCopies) + ' ? f.slug));',
      'commit;',
    ].join('\n'));
    assert.equal(remaining, '0', 'Starter fixture cleanup found changed or referenced rows');
    cleaned = true;
    activeFixture = undefined;
  }

  try {
    // Both tables are filled atomically. Conflicts leave existing rows untouched.
    const data = JSON.parse(localSql(target, [
      'begin;', locks,
      'insert into public.places (id, name, timezone, provider, provider_place_id, status, created_at)' +
        " select f.id, f.name, f.timezone, 'manual', f.provider_place_id, 'active', " + stamp +
        ' from ' + placeRows + ' on conflict do nothing;',
      'insert into public.editorial_copies (edition, slug, category, source_id, digest, payload, active)' +
        ' select f.edition, f.slug, f.category, f.source_id, f.digest, f.payload::bytea, f.active from ' +
        copyRows + ' on conflict (edition, slug) do nothing;',
      "select jsonb_build_object('places', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'owned', p.created_at = " +
        stamp + ")), '[]'::jsonb) from public.places p join " + placeRows + ' on p.id = f.id and ' + samePlace +
        " and p.timezone = f.timezone and p.status = 'active'), 'copies', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)" +
        ' from public.editorial_copies c join ' + copyRows + ' on c.edition = f.edition and c.slug = f.slug' +
        ' and c.category = f.category and c.source_id = f.source_id and c.active));',
      'commit;',
    ].join('\n'))) as {
      places: Array<{id: string; owned: boolean}>;
      copies: Array<{slug: string; source_id: number; payload: string; digest: string}>;
    };
    insertedPlaces = data.places.filter(place => place.owned).map(place => place.id);
    insertedCopies = data.copies.filter(copy =>
      copies.some(({row}) => row.slug === copy.slug && row.digest === copy.digest)).map(copy => copy.slug);
    assert.equal(data.places.length, places.length, 'Reviewed starter Place identity or active state conflicts with local rows');
    for (const {reading, row} of copies) {
      const current = data.copies.find(copy => copy.slug === row.slug);
      assert(current, 'Reviewed Japanese copy identity or active state conflicts with local rows');
      decodeCopy(reading, row.source_id, current, articleBlocks);
    }

    // Prefer Kuala Lumpur for withdrawal so Nara can independently prove explicit acceptance.
    const ownedStop = [...copies].reverse().flatMap(({recipe}) =>
      recipe.placeIds.map(id => ({key: recipe.key, id})))
      .find(stop => data.places.some(place => place.id === stop.id && place.owned));
    activeFixture = {
      ownedStop,
      inactivate(id) {
        assert(id === ownedStop?.id && uuid.test(id), 'Inactivation requires the owned Japanese Place');
        const changed = localSql(target, [
          'begin;', locks, lockOwnedPlaces,
          "update public.places p set status = 'hidden' from " + placeRows +
            ' where ' + ownedPlace + ' and ' + samePlace + " and p.id = '" + id +
            "'::uuid and p.status = 'active' and " + unreferenced + ' returning p.id;',
          'commit;',
        ].join('\n'));
        assert.equal(changed, id, 'Owned Japanese Place could not be inactivated');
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
