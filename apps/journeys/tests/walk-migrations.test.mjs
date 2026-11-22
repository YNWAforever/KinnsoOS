import test from 'node:test';
import assert from 'node:assert/strict';
import {
  walkMigrations, probes, checksum, readScript, stateFromProbes, planStatus,
  planApply, baselineCandidates, resolveTarget,
} from '../scripts/apply-walk-migrations.mjs';

const states = values => Object.fromEntries(walkMigrations.map((file, index) => [file, values[index]]));

test('the runner knows exactly the four walk migrations in dependency order', () => {
  assert.deepEqual(walkMigrations, [
    '20261122082220_kinnso_walk_branch_notes.sql',
    '20261122091000_kinnso_walk_shop_self_link.sql',
    '20261122100039_kinnso_walk_publications.sql',
    '20261122101428_kinnso_walk_events.sql',
  ]);
  for (const file of walkMigrations) {
    assert.ok(readScript(file).length > 100, file);
    assert.ok(probes[file].length > 0, file);
    assert.match(checksum(readScript(file)), /^[a-f0-9]{64}$/);
  }
});

test('object probes classify a migration as applied, missing or partial', () => {
  assert.equal(stateFromProbes([true, true, true]), 'applied');
  assert.equal(stateFromProbes([false, false, false]), 'missing');
  assert.equal(stateFromProbes([true, false]), 'partial');
  assert.ok(probes[walkMigrations[2]].some(probe => probe.includes('walk_publications')));
  assert.ok(probes[walkMigrations[3]].every(probe => probe.includes('pg_catalog.pg_proc')));
});

test('apply skips what is present, keeps order, and refuses a partial migration', () => {
  const allApplied = states(['applied', 'applied', 'applied', 'applied']);
  assert.deepEqual(planApply(allApplied), []);
  assert.deepEqual(baselineCandidates(allApplied), walkMigrations);
  const fresh = states(['missing', 'missing', 'missing', 'missing']);
  assert.deepEqual(planApply(fresh), walkMigrations);
  assert.deepEqual(baselineCandidates(fresh), []);
  const partial = states(['applied', 'partial', 'missing', 'missing']);
  assert.throws(() => planApply(partial), /MIGRATION_PARTIAL/);
  const rows = planStatus(partial, {[walkMigrations[0]]: {mode: 'applied', checksum: 'a'}});
  assert.deepEqual(rows.map(row => [row.objects, row.recorded?.mode ?? 'none']),
    [['applied', 'applied'], ['partial', 'none'], ['missing', 'none'], ['missing', 'none']]);
});

test('only an isolated local container can be a target', () => {
  assert.deepEqual(resolveTarget({KINNSO_TEST_DB_CONTAINER: 'supabase_db_kinnsoos-pilot-20261013',
    KINNSO_TEST_API_ORIGIN: 'http://127.0.0.1:58421'}), {container: 'supabase_db_kinnsoos-pilot-20261013'});
  assert.deepEqual(resolveTarget({SUPABASE_DB_CONTAINER: 'supabase_db_kinnso-v3'}), {container: 'supabase_db_kinnso-v3'});
  assert.throws(() => resolveTarget({}), /BLOCKED/);
  assert.throws(() => resolveTarget({KINNSO_TEST_DB_CONTAINER: 'postgres'}), /BLOCKED/);
  assert.throws(() => resolveTarget({KINNSO_TEST_DB_CONTAINER: 'supabase_db_production'}), /BLOCKED/);
  assert.throws(() => resolveTarget({KINNSO_TEST_DB_CONTAINER: 'supabase_db_kinnsoos-pilot-20261013',
    SUPABASE_URL: 'https://abcdefgh.supabase.co'}), /BLOCKED/);
});

test('a checksum changes when a migration file changes', () => {
  const original = checksum('select 1;');
  assert.notEqual(original, checksum('select 2;'));
  assert.equal(original, checksum('select 1;'));
});
