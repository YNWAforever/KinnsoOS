import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepareCommerceDelta, verifyCommerceClaim } from '../scripts/prepare-commerce-staging.mjs';
import { migrationInventory } from '../scripts/db-type-provenance.mjs';
import { buildMigrationTransaction } from '../scripts/migration-release.mjs';

const root = new URL('../', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');
const entries = [
  ['20261224090000_base.sql', 'CREATE TABLE public.fixture(id integer PRIMARY KEY);\n'],
  ['20261225120000_add_column.sql', 'ALTER TABLE public.fixture ADD COLUMN amount integer;\n'],
  ['20261225220000_fixture_update.sql', 'begin;\nDO $$ BEGIN NULL; END $$;\ncommit;\n'],
].map(([name, sql]) => ({ name, bytes: Buffer.from(sql) }));
const first = 1;
const applied = entries.slice(0, first).map(entry => entry.name.slice(0, 14));
const reviewedFiles = entries.slice(first).map(entry => entry.name);

test('prepares the exact reviewable commerce suffix and one guarded journal envelope', () => {
  const { candidate, manifest, resultLedger } = prepareCommerceDelta(entries, applied, reviewedFiles);
  assert.deepEqual(manifest.files.map(entry => entry.name), reviewedFiles);
  assert.deepEqual(resultLedger, entries.map(entry => entry.name.slice(0, 14)));
  assert.equal((candidate.sql.match(/^INSERT INTO supabase_migrations\.schema_migrations/gm) ?? []).length, reviewedFiles.length);
  const sql = buildMigrationTransaction(candidate, {
    catalogQuery: read('docs/operations/commerce-stage-11-catalog-digest.sql').trim(),
    baseline: '1'.repeat(32), committed: '2'.repeat(32), acknowledgment: 'KINNSO_COMMIT_ACK_STAGE11',
  });
  assert.equal((sql.match(/^COMMIT;/gm) ?? []).length, 1);
  assert.ok(sql.indexOf('MIGRATION_BASELINE_CHANGED') < sql.indexOf(`-- ${reviewedFiles[0]}`));
  assert.ok(sql.lastIndexOf('INSERT INTO supabase_migrations.schema_migrations') < sql.indexOf('MIGRATION_POSTCHECK_FAILED'));
});

test('refuses missing prerequisites, drift, unreviewed/reordered files and unsafe transaction controls', () => {
  assert.throws(() => prepareCommerceDelta(entries, [], reviewedFiles), /empty ledger/);
  assert.throws(() => prepareCommerceDelta(entries, [...applied.slice(0, -1), '20260000000000'], reviewedFiles), /prefix/);
  assert.throws(() => prepareCommerceDelta(entries, applied, reviewedFiles.slice(1)), /exact pending delta/);
  assert.throws(() => prepareCommerceDelta(entries, applied, [...reviewedFiles].reverse()), /exact pending delta/);
  const earlier = { name: '20261224080000_prerequisite.sql', bytes: Buffer.from('SELECT 1;') };
  assert.throws(() => prepareCommerceDelta([earlier, ...entries], ['20261224080000'], entries.map(entry => entry.name)), /prerequisites/);
  const nonCommerce = { name: '20261225093000_non_commerce.sql', bytes: Buffer.from('SELECT 1;') };
  assert.throws(() => prepareCommerceDelta(
    [entries[0], nonCommerce, ...entries.slice(1)],
    applied,
    [nonCommerce.name, ...reviewedFiles],
  ), /commerce migration range/);
  const changed = suffix => [...entries.slice(0, -1), { ...entries.at(-1), bytes: Buffer.from(suffix) }];
  assert.throws(() => prepareCommerceDelta(changed('begin;\nCOMMIT;\nselect 1;\ncommit;'), applied, reviewedFiles), /TRANSACTION_CONTROL/);
  assert.throws(() => prepareCommerceDelta(changed('begin;\nselect 1;'), applied, reviewedFiles), /Unbalanced/);
});

test('claim validation binds explicit approval, fresh backup, current staging readback and exact hashes', () => {
  const now = Date.UTC(2026, 11, 25, 18);
  const at = new Date(now).toISOString();
  const packet = {
    head: 'a'.repeat(40), project: 'a'.repeat(20), scope: 'one staging delta', questionId: 'Q-123',
    sha256: 'b'.repeat(64), envelopeSha256: 'c'.repeat(64), catalogQuerySha256: 'd'.repeat(64),
    baseline: '1'.repeat(32), committed: '2'.repeat(32),
  };
  const approval = { ...packet, authorized: true, humanReply: 'approve', acceptedAt: at, notAfter: new Date(now + 60000).toISOString() };
  const recovery = {
    ...packet,
    backup: { id: 'backup', observedAt: at, result: 'PASS_CONSISTENT_DATABASE_EXPORT', filesVerified: true },
    restoration: { backupId: 'backup', result: 'PASS_DATABASE_LOGICAL_RESTORE', checks: [{ result: 'PASS' }] },
    rehearsal: { backupId: 'backup', result: 'PASS_FAILURE_COMMIT_POSTCHECK_NO_REPLAY',
      baselineCatalog: packet.baseline, committedCatalog: packet.committed },
  };
  const observation = { ...packet, catalog: packet.baseline, observedAt: at, readOnly: true };
  const args = { packet, approval, recovery, observation };
  assert.doesNotThrow(() => verifyCommerceClaim(args, now));
  assert.throws(() => verifyCommerceClaim({ ...args, approval: { ...approval, humanReply: 'continue' } }, now), /HUMAN_APPROVAL/);
  assert.throws(() => verifyCommerceClaim({ ...args, approval: { ...approval, notAfter: at } }, now), /expired/);
  assert.throws(() => verifyCommerceClaim({ ...args, recovery: { ...recovery, envelopeSha256: 'other' } }, now), /Envelope hash/);
  assert.throws(() => verifyCommerceClaim({ ...args, recovery: { ...recovery, rehearsal: {
    ...recovery.rehearsal, committedCatalog: '3'.repeat(32),
  } } }, now), /postcheck mismatch/);
  assert.throws(() => verifyCommerceClaim({ ...args, observation: { ...observation, project: 'other' } }, now), /approved project/);
  assert.throws(() => verifyCommerceClaim({ ...args, observation: { ...observation, catalog: packet.committed } }, now), /CURRENT_CATALOG/);
});

test('release records begin unapproved, with all hosted scenarios unexecuted', () => {
  const approval = JSON.parse(read('docs/operations/commerce-stage-11-approval.template.json'));
  const evidence = JSON.parse(read('docs/operations/commerce-stage-11-evidence.template.json'));
  const inventory = migrationInventory(fileURLToPath(root));
  assert.equal(approval.migrationApprovalInput.authorized, false);
  assert.equal(approval.target.isolatedFromProduction, false);
  assert.equal(approval.candidate.migrationHead, inventory.versions.at(-1));
  assert.equal(approval.candidate.migrationCount, inventory.versions.length);
  assert.equal(approval.candidate.migrationDigest, inventory.migrationDigest);
  assert.equal(evidence.decision.status, 'NO_GO');
  assert.equal(evidence.scenarios.length, 22);
  assert.ok(evidence.scenarios.every(({ status }) => status === 'NOT_RUN'));
});
