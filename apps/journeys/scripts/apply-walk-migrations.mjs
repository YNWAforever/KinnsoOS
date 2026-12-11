#!/usr/bin/env node
// Applies the four walk migrations to an isolated local pilot database and records what ran.
// It refuses any target that is not a local Supabase container: this tool must never touch a
// shared or production database.
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const walkMigrations = [
  '20261122082220_kinnso_walk_branch_notes.sql',
  '20261122091000_kinnso_walk_shop_self_link.sql',
  '20261122100039_kinnso_walk_publications.sql',
  '20261122101428_kinnso_walk_events.sql',
];

const packagedSource = existsSync(new URL('../SOURCE_METADATA.json', import.meta.url));
const migrationsDir = new URL(packagedSource ? '../tests/contracts/' : '../../../supabase/migrations/', import.meta.url);
const ledger = 'public.kinnso_pilot_migrations';
const allowedContainer = /^supabase_db_(kinnsoos-pilot-\d{8}|kinnsoos-public-it-\d{8}|kinnso-v3)$/;

const fn = (name, schema = 'public') =>
  `exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname = '${schema}' and p.proname = '${name}')`;
const table = name => `pg_catalog.to_regclass('${name}') is not null`;

/** Each migration is present only when every object it creates can be found. */
export const probes = {
  [walkMigrations[0]]: [table('kinnso_internal.walk_shop_stops'), table('kinnso_internal.branch_visitor_notes'), fn('get_kinnso_walk_shop_notes'), fn('save_kinnso_branch_visitor_note'), fn('get_kinnso_branch_visitor_note')],
  [walkMigrations[1]]: [fn('link_kinnso_walk_shop_stop'), fn('unlink_kinnso_walk_shop_stop')],
  [walkMigrations[2]]: [table('kinnso_internal.walk_publications'), fn('get_kinnso_walk_publication'), fn('admin_apply_kinnso_walk_command'), fn('get_kinnso_ops_walks'), fn('walk_guide_reviewable', 'kinnso_internal')],
  [walkMigrations[3]]: [fn('get_kinnso_walk_metrics'), fn('record_kinnso_pilot_event')],
};

export function checksum(sql) {
  return createHash('sha256').update(sql).digest('hex');
}

export function readScript(file) {
  return readFileSync(new URL(file, migrationsDir), 'utf8');
}

/** A migration is applied when all probes answer true, missing when none do, partial otherwise. */
export function stateFromProbes(results) {
  const found = results.filter(Boolean).length;
  if (found === results.length) return 'applied';
  if (found === 0) return 'missing';
  return 'partial';
}

export function planStatus(states, ledgerRows) {
  return walkMigrations.map(file => ({
    file,
    objects: states[file],
    recorded: ledgerRows[file] ?? null,
  }));
}

/** The apply order is the file order; already-applied migrations are skipped, partial ones stop the run. */
export function planApply(states) {
  for (const file of walkMigrations) {
    if (states[file] === 'partial') throw new Error(`MIGRATION_PARTIAL: ${file} has only some of its objects; inspect before applying`);
  }
  return walkMigrations.filter(file => states[file] !== 'applied');
}

export function baselineCandidates(states) {
  return walkMigrations.filter(file => states[file] === 'applied');
}

export function resolveTarget(env) {
  const container = env.KINNSO_TEST_DB_CONTAINER ?? env.SUPABASE_DB_CONTAINER ?? '';
  if (!allowedContainer.test(container)) {
    throw new Error('BLOCKED: target must be an isolated local Supabase container (supabase_db_kinnsoos-pilot-YYYYMMDD)');
  }
  const origin = env.SUPABASE_URL ?? env.KINNSO_TEST_API_ORIGIN;
  if (origin) {
    const host = new URL(origin).hostname;
    if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('BLOCKED: database origin is not local');
  }
  return {container};
}

function psql(container, {sql, file, tuplesOnly = false}) {
  const args = ['exec', '-i', container, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'];
  if (tuplesOnly) args.push('-t', '-A');
  if (file) args.push('-f', '-');
  else args.push('-c', sql);
  return execFileSync('docker', args, {encoding: 'utf8', input: file ?? undefined});
}

function readStates(container) {
  const states = {};
  for (const file of walkMigrations) {
    const results = probes[file].map(probe => psql(container, {sql: `select ${probe};`, tuplesOnly: true}).trim() === 't');
    states[file] = stateFromProbes(results);
  }
  return states;
}

function ensureLedger(container) {
  psql(container, {sql: `create table if not exists ${ledger} (filename text primary key, checksum text not null, mode text not null check (mode in ('applied','baselined')), applied_at timestamptz not null default now()); alter table ${ledger} enable row level security; revoke all on ${ledger} from public, anon, authenticated;`});
}

function readLedger(container) {
  const rows = psql(container, {sql: `select filename, mode, checksum from ${ledger} order by filename;`, tuplesOnly: true}).trim();
  return Object.fromEntries(rows ? rows.split('\n').map(row => {
    const [filename, mode, checksum] = row.split('|');
    return [filename, {mode, checksum}];
  }) : []);
}

export function run(argv, env = process.env) {
  const command = argv[0];
  if (!['status', 'apply', 'verify', 'baseline'].includes(command)) {
    throw new Error('usage: apply-walk-migrations.mjs <status|apply|baseline|verify>');
  }
  const {container} = resolveTarget(env);
  const states = readStates(container);
  ensureLedger(container);
  const ledgerRows = readLedger(container);
  if (command === 'status') {
    for (const row of planStatus(states, ledgerRows)) {
      console.log(`${row.file}\tobjects=${row.objects}\trecorded=${row.recorded?.mode ?? 'none'}`);
    }
    return;
  }
  if (command === 'apply' || command === 'baseline') {
    const pending = planApply(states);
    if (command === 'baseline') {
      const candidates = baselineCandidates(states);
      if (!candidates.length) throw new Error('Nothing to baseline: no migration is fully present');
      if (pending.length) throw new Error(`Baseline refused: ${pending.join(', ')} is missing or partial`);
    }
    for (const file of (command === 'baseline' ? baselineCandidates(states) : pending)) {
      const sql = readScript(file);
      if (command === 'apply') psql(container, {file: sql});
      psql(container, {sql: `insert into ${ledger}(filename, checksum, mode) values ('${file}', '${checksum(sql)}', '${command === 'apply' ? 'applied' : 'baselined'}') on conflict (filename) do nothing;`});
      console.log(`${command === 'apply' ? 'applied' : 'baselined'}\t${file}`);
    }
    if (!pending.length && command === 'apply') console.log('Nothing to apply: all four migrations are present');
    return;
  }
  const missing = planApply(states);
  if (missing.length) throw new Error(`MIGRATIONS_MISSING: ${missing.join(', ')}`);
  console.log('verified: all four walk migrations are present');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
