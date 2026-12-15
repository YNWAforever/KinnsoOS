import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';
import { createTravellerCatalog } from '../e2e/helpers/traveller-pilot-catalog.ts';

const target = verifyTestTarget();
const args = [
  ...(target.dockerHost ? ['--host', target.dockerHost] : []),
  'exec', '-i', target.identity.dbId, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
  '-v', 'ON_ERROR_STOP=1', '-Atq',
];
const tables = ['destinations', 'places', 'kinnso_trip_destination_approvals', 'kinnso_world_place_cities'];
const snapshot = 'select ' + tables.map(table =>
  `(select md5(jsonb_agg(t order by to_jsonb(t))::text) from public.${table} t)`).join(', ');

// Rebuild the last successful state inside each rollback-only session. Failed calls
// contribute no writes, just like separate psql calls from the browser fixture.
function rehearsal({ interruptAfter } = {}) {
  let history = '';
  let journal;
  let batches = 0;
  function sql(statement) {
    assert.doesNotMatch(statement, /\b(commit|rollback)\b/i);
    const input = `begin;\n${history}\n${statement};\nrollback;`;
    const result = spawnSync('docker', args, { input, encoding: 'utf8', windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw Error(result.stderr.match(/^ERROR:\s+(.+)$/m)?.[1] ?? 'Catalogue SQL failed');
    }
    if (!/^\s*select\b/i.test(statement)) history += '\n' + statement + ';';
    return result.stdout.trim().split(/\r?\n/).at(-1);
  }
  const catalog = createTravellerCatalog({
    sql,
    save(value) { journal = structuredClone(value); },
    async insertRows(table, rows) {
      assert.ok(tables.includes(table) && journal && rows.length);
      if (batches === interruptAfter) throw Error('Interrupted setup');
      // Replayed rows need stable timestamps for a full before/after comparison.
      if (table === 'places' || table === 'destinations') {
        rows = rows.map(row => ({ ...row, created_at: '2026-12-15T00:00:00Z', updated_at: '2026-12-15T00:00:00Z' }));
      }
      const columns = Object.keys(rows[0]).join(', ');
      const data = JSON.stringify(rows).replaceAll("'", "''");
      history += `\ninsert into public.${table} (${columns}) select ${columns}
        from jsonb_populate_recordset(null::public.${table}, '${data}'::jsonb);`;
      batches++;
    },
  });
  return { catalog, sql, get journal() { return journal; } };
}

test('reuses the permanent cities and Bayfront Bridge and removes only temporary rows', async () => {
  const fixture = rehearsal();
  const { catalog, sql } = fixture;
  const before = sql(snapshot);
  await catalog.seed('catalog');
  const { destinations, places, approvals, memberships } = fixture.journal;
  const hongKong = catalog.cities.get('Q8646');
  const singapore = catalog.cities.get('Q334');
  assert.equal(hongKong.destinationName, 'Hong Kong');
  assert.equal(hongKong.destinationId, '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e');
  assert.equal(singapore.destinationName, 'Singapore');
  assert.equal(singapore.destinationId, '45561dec-59fc-4311-bf85-4e08eb1b0697');
  assert.equal(singapore.places[0].id, '902c7717-af27-580d-b516-28d69efd2b18');
  assert.deepEqual(destinations, ['Q1867', 'Q1490'].map(key => catalog.cities.get(key).destinationId));
  assert.deepEqual(approvals.map(row => row.city_qid), ['Q1867', 'Q1490']);
  assert.equal(places.length, 18);
  assert.equal(memberships.length, 16);
  for (const id of [hongKong.destinationId, singapore.destinationId, singapore.places[0].id,
    'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3', 'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e']) {
    assert.ok(!JSON.stringify(fixture.journal).includes(id));
  }
  assert.notEqual(sql(snapshot), before);
  await catalog.cleanup();
  assert.equal(sql(snapshot), before);
});

test('interrupted setup cleans temporary places with no owned destinations or approvals', async () => {
  const { catalog, sql } = rehearsal({ interruptAfter: 1 });
  const before = sql(snapshot);
  await assert.rejects(catalog.seed('partial'), /Interrupted setup/);
  assert.notEqual(sql(snapshot), before);
  await catalog.cleanup();
  assert.equal(sql(snapshot), before);
});

for (const [label, change] of [
  ['a changed approval and its anchor', id =>
    `update public.kinnso_trip_destination_approvals set city_qid = 'Q1' where destination_id = '${id}'`],
  ['an unexpected dependent place', id =>
    `insert into public.places(id, destination_id, name, timezone, created_at, updated_at)
     values ('b29c5fe4-4962-4bd4-8dc7-dfc899c54443', '${id}', 'Extra place', 'Asia/Taipei', '2026-12-15', '2026-12-15')`],
  ['an unexpected approval from another city', id =>
    `insert into public.kinnso_trip_destination_approvals(city_qid, place_id, destination_id)
     values ('Q1', '902c7717-af27-580d-b516-28d69efd2b18', '${id}')`],
  ['a changed attraction membership', () =>
    "update public.kinnso_world_place_cities set city_qid = 'Q1' where place_qid = 'Q540668'"],
]) {
  test(`cleanup retains ${label} and rolls back all other deletions`, async () => {
    const { catalog, sql } = rehearsal();
    await catalog.seed('conflict');
    const id = catalog.cities.get('Q1867').destinationId;
    sql(change(id));
    const before = sql(snapshot);
    const error = await catalog.cleanup().then(() => null, failure => failure);
    assert.equal(sql(snapshot), before, 'Cleanup changed catalogue rows despite an ownership conflict');
    assert.match(error?.message ?? '', /CATALOGUE_OWNERSHIP_CONFLICT/);
  });
}
