import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');
const typesPath = root => path.join(root, 'packages', 'db', 'types.ts');
const receiptPath = root => path.join(root, '.local-private', 'db-types-provenance.json');

export function migrationInventory(root) {
  const directory = path.join(root, 'supabase', 'migrations');
  const files = readdirSync(directory).filter(name => name.endsWith('.sql')).sort();
  const versions = files.map(name => /^(\d{14})_.+\.sql$/.exec(name)?.[1]);
  if (!versions.length || versions.includes(undefined) || new Set(versions).size !== versions.length) {
    throw new Error('BLOCKED: migration inventory is empty or has invalid or duplicate versions');
  }
  const migrationDigest = hash(JSON.stringify(files.map(name => [name, hash(readFileSync(path.join(directory, name)))])));
  return { versions, migrationDigest };
}

export function assertMigrationLedger(inventory, ledger) {
  if (inventory.versions.length !== ledger.length ||
      inventory.versions.some((version, index) => version !== ledger[index])) {
    throw new Error(`BLOCKED: database ledger does not match this checkout (${ledger.length} applied; ${inventory.versions.length} expected). Replay migrations on an approved disposable local stack before generating types.`);
  }
}

export function writeDatabaseTypes(root, output, inventory, ledger) {
  assertMigrationLedger(inventory, ledger);
  const receipt = {
    migrationDigest: inventory.migrationDigest,
    migrationHead: inventory.versions.at(-1),
    migrationCount: inventory.versions.length,
    typesDigest: hash(output),
  };
  mkdirSync(path.dirname(receiptPath(root)), { recursive: true });
  writeFileSync(typesPath(root), output);
  writeFileSync(receiptPath(root), JSON.stringify(receipt, null, 2) + '\n');
  return receipt;
}

export function verifyDatabaseTypes(root) {
  const inventory = migrationInventory(root);
  const output = readFileSync(typesPath(root));
  const receipt = JSON.parse(readFileSync(receiptPath(root), 'utf8'));
  if (receipt.migrationDigest !== inventory.migrationDigest ||
      receipt.migrationHead !== inventory.versions.at(-1) ||
      receipt.migrationCount !== inventory.versions.length || receipt.typesDigest !== hash(output)) {
    throw new Error('BLOCKED: generated database types are stale or changed since generation');
  }
  return receipt;
}
