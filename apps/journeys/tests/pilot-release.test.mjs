import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseArgs, readEnvFile, prerequisiteStatus, missingPrerequisites, envFile, deployTool} from '../scripts/pilot-release.mjs';

test('the release command has a safe default and never takes a token on the command line', () => {
  assert.deepEqual(parseArgs([]), {apply: false, orgId: null, tokenFile: null});
  assert.equal(parseArgs(['--apply']).apply, true);
  assert.equal(parseArgs(['--org-id', 'org-1']).orgId, 'org-1');
  assert.throws(() => parseArgs(['--token', 'secret']), /unknown argument/);
  assert.ok(envFile.endsWith('.env.pilot'));
  assert.ok(deployTool.includes(path.join('.local-private', 'kinnso-network')));
});

test('an env file is read without exposing anything but the backend host', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'kinnso-env-')), '.env.pilot');
  writeFileSync(file, '\uFEFFKINNSO_SUPABASE_URL="https://abcdefghijklmnopqrst.supabase.co" # isolated origin\r\nKINNSO_SUPABASE_PUBLISHABLE_KEY=anon\r\nLABEL = \'district #2\'\r\n', 'utf8');
  const entries = readEnvFile(file);
  assert.equal(entries.KINNSO_SUPABASE_URL, 'https://abcdefghijklmnopqrst.supabase.co');
  assert.equal(entries.KINNSO_SUPABASE_PUBLISHABLE_KEY, 'anon');
  assert.equal(entries.LABEL, 'district #2');
  assert.equal(readEnvFile(path.join(tmpdir(), 'missing-env-file')), null);
});

test('prerequisites name exactly what is missing before anything is created', () => {
  const missingToken = prerequisiteStatus(path.join(tmpdir(), 'missing-token-file'));
  assert.equal(missingToken.token, false);
  assert.match(missingToken.tokenError, /TOKEN_MISSING/);
  assert.deepEqual(missingPrerequisites({...missingToken, cli: true, vercel: true, deployTool: true, envFile: true}, {apply: false}),
    ['Supabase access token']);
  assert.deepEqual(missingPrerequisites({token: true, cli: false, vercel: true, deployTool: true, envFile: false}, {apply: true}),
    ['Supabase CLI', 'apps/journeys/.env.pilot (run --apply to create it)']);
});
