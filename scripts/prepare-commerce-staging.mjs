import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyDatabaseTypes } from './db-type-provenance.mjs';
import {
  assertCatalogPreflight, assertTransactionalSql, authorizeRecoveryEvidence,
  authorizeReleaseApproval, buildMigrationTransaction, claimExecution, freezeCandidate,
} from './migration-release.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const migrationName = /^(\d{14})_([a-z0-9_]+)\.sql$/;
const catalogDigest = /^[a-f0-9]{32}$/;

export function prepareCommerceDelta(entries, applied, reviewedFiles) {
  assert.ok(entries.length && applied.length, 'Use a migration-built staging database, not an empty ledger');
  const versions = entries.map(({ name }) => migrationName.exec(name)?.[1]);
  assert.ok(versions.every(Boolean) && new Set(versions).size === versions.length, 'Invalid migration inventory');
  assert.deepEqual(versions, [...versions].sort(), 'Migrations must be ordered');
  assert.deepEqual(applied, versions.slice(0, applied.length), 'Staging ledger is not the expected source prefix');
  const pending = entries.slice(applied.length);
  assert.ok(pending.length, 'No pending migrations; skip migration apply and verify the catalog');
  assert.deepEqual(reviewedFiles, pending.map(({ name }) => name), 'Review the entire exact pending delta first');
  assert.ok(pending.every(({ name }) => name >= '20261225090000' && name < '20261225220001'),
    'This packet covers only the Stage 10 working migration range; reconcile other prerequisites separately');

  const fragments = pending.map(({ name, bytes }) => {
    const [, version, label] = migrationName.exec(name);
    const raw = bytes.toString('utf8');
    const opening = /^begin;[\r\n]+/i;
    const closing = /[\r\n]+commit;[\t \r\n]*$/i;
    assert.equal(opening.test(raw), closing.test(raw), `Unbalanced top-level wrapper: ${name}`);
    const body = raw.replace(opening, '').replace(closing, '');
    assertTransactionalSql(body);
    const tag = `$stage11_${version}$`;
    assert.ok(!body.includes(tag), `Journal tag collision: ${name}`);
    const journal = `INSERT INTO supabase_migrations.schema_migrations (version, name, statements)\n`
      + `VALUES ('${version}', '${label}', ARRAY[${tag}${body}${tag}]::text[]);`;
    return { name, bytes: Buffer.from(`${body}\n${journal}\n`), sourceSha256: sha(bytes) };
  });
  const manifest = {
    files: fragments.map(({ name, bytes, sourceSha256 }) => ({ name, sourceSha256, sha256: sha(bytes) })),
    sha256: sha(fragments.map(({ name, bytes }) => `-- ${name}\n${bytes}`).join('\n')),
  };
  return { manifest, candidate: freezeCandidate(fragments, manifest), resultLedger: versions };
}

export function verifyCommerceClaim({ packet, approval, recovery, observation }, now = Date.now()) {
  const { head, project, scope, questionId, sha256, envelopeSha256, catalogQuerySha256, baseline, committed } = packet;
  const expected = { head, project, scope, questionId, sha256 };
  authorizeReleaseApproval(approval, expected, now);
  assert.ok(Date.parse(approval.notAfter) >= now && Date.parse(approval.notAfter) > Date.parse(approval.acceptedAt),
    'Approval window has expired or was not recorded');
  authorizeRecoveryEvidence(recovery, expected, now);
  for (const record of [approval, recovery, observation]) {
    assert.equal(record.envelopeSha256, envelopeSha256, 'Envelope hash is not the one reviewed');
    assert.equal(record.catalogQuerySha256, catalogQuerySha256, 'Catalog query hash is not the one reviewed');
  }
  assert.equal(observation.project, project, 'Readback is not bound to the approved project');
  assert.equal(recovery.rehearsal.baselineCatalog, baseline, 'Recovery rehearsal baseline mismatch');
  assert.equal(recovery.rehearsal.committedCatalog, committed, 'Recovery rehearsal postcheck mismatch');
  assertCatalogPreflight(observation, baseline, now);
}

function run() {
  const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
  const [mode, argument, ...extra] = process.argv.slice(2);
  assert.ok(['prepare', 'assemble', 'claim'].includes(mode) && argument && !extra.length,
    'Usage: node scripts/prepare-commerce-staging.mjs <prepare|assemble|claim> <private packet directory>');
  const directory = realpathSync(argument);
  const privateRoot = realpathSync(path.join(root, '.local-private'));
  const relative = path.relative(privateRoot, directory);
  assert.match(relative, /^stage11-[A-Za-z0-9-]{3,80}$/, 'Packet must be one named Stage 11 directory in .local-private');
  const git = args => execFileSync('git', args, { cwd: root });
  const head = git(['rev-parse', 'HEAD']).toString().trim();
  assert.equal(git(['status', '--porcelain', '--untracked-files=normal']).toString(), '', 'Use an isolated, clean candidate checkout');
  const file = name => path.join(directory, name);
  const json = name => JSON.parse(readFileSync(file(name), 'utf8'));
  const write = (name, bytes) => writeFileSync(file(name), bytes, { flag: 'wx' });
  const writeJson = (name, value) => write(name, `${JSON.stringify(value, null, 2)}\n`);
  const plan = json('plan.json');
  const { project, scope, questionId } = plan;
  assert.equal(head, plan.head, 'Wrong Git commit');
  assert.match(project, /^[a-z0-9]{20}$/, 'Expected a Supabase project ref');
  assert.ok(typeof scope === 'string' && scope.trim() && /^[A-Za-z0-9_-]{3,80}$/.test(questionId), 'Provide explicit scope and question ID');
  const sourceDirectory = path.join(root, 'supabase', 'migrations');
  const entries = readdirSync(sourceDirectory).filter(name => name.endsWith('.sql')).sort()
    .map(name => ({ name, bytes: git(['show', `${head}:supabase/migrations/${name}`]) }));
  const applied = readFileSync(file('baseline-ledger.txt'), 'utf8').trim().split(/\r?\n/);
  const { manifest, candidate, resultLedger } = prepareCommerceDelta(entries, applied, plan.reviewedFiles);
  const catalogBytes = git(['show', `${head}:docs/operations/commerce-stage-11-catalog-digest.sql`]);
  assert.deepEqual(catalogBytes, readFileSync(path.join(root, 'docs/operations/commerce-stage-11-catalog-digest.sql')),
    'Catalog query working bytes differ from Git');
  const catalogQuery = catalogBytes.toString('utf8').trim();
  const sourceInventory = entries.map(({ name, bytes }) => [name, sha(bytes)]);
  const types = verifyDatabaseTypes(root);
  assert.equal(types.migrationDigest, sha(JSON.stringify(sourceInventory)), 'Types provenance does not match committed migrations');
  const metadata = {
    head, project, scope, questionId, ...manifest, types, sourceInventory,
    baselineHead: applied.at(-1), baselineCount: applied.length, catalogQuerySha256: sha(catalogBytes),
  };
  if (mode === 'prepare') {
    write('payload.sql', candidate.sql);
    write('result-ledger.txt', `${resultLedger.join('\n')}\n`);
    writeJson('manifest.json', metadata);
    console.log(`Prepared ${manifest.files.length} reviewed migrations; payload SHA-256 ${manifest.sha256}`);
    return;
  }

  assert.deepEqual(json('manifest.json'), metadata, 'Manifest changed');
  assert.equal(sha(readFileSync(file('payload.sql'))), manifest.sha256, 'Payload changed');
  const { baseline, committed } = json('catalog-plan.json');
  assert.ok(catalogDigest.test(baseline) && catalogDigest.test(committed) && baseline !== committed,
    'Capture distinct restored baseline and candidate catalog digests');
  const acknowledgment = `KINNSO_COMMIT_ACK_${questionId.replaceAll('-', '_')}`;
  const transaction = buildMigrationTransaction(candidate, { catalogQuery, baseline, committed, acknowledgment });
  const packet = { ...metadata, baseline, committed, envelopeSha256: sha(transaction), acknowledgment,
    manifestSha256: sha(readFileSync(file('manifest.json'))) };
  if (mode === 'assemble') {
    const wrongCatalog = ['0', '1', '2'].map(digit => digit.repeat(32)).find(digest => ![baseline, committed].includes(digest));
    const failure = buildMigrationTransaction(candidate, {
      catalogQuery, baseline, committed: wrongCatalog, acknowledgment: 'KINNSO_COMMIT_ACK_FAILURE_DRILL',
    });
    write('transaction.sql', transaction);
    write('failure-transaction.sql', failure);
    writeJson('packet.json', packet);
    console.log(`Envelope SHA-256 ${packet.envelopeSha256}; review packet.json before rehearsal or approval.`);
    return;
  }

  assert.deepEqual(json('packet.json'), packet, 'Reviewed packet changed');
  assert.equal(sha(readFileSync(file('transaction.sql'))), packet.envelopeSha256, 'Transaction file changed');
  verifyCommerceClaim({
    packet, approval: json('migration-approval.json'), recovery: json('recovery.json'),
    observation: json('observed-baseline.json'),
  });
  claimExecution(file('execution-claim.json'), { ...packet, claimedAt: new Date().toISOString(), outcome: 'NOT_YET_CONFIRMED' });
  console.log('Claim created. No database connection was opened.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) run();
