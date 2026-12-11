import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  parseArgs, locateToken, generatedDatabasePassword, envFileBody, projectName, region, defaultTokenFile,
} from '../scripts/provision-pilot-backend.mjs';

test('the provisioning plan defaults to a protected, Singapore pilot project', () => {
  assert.equal(projectName, 'kinnso-os-pilot');
  assert.equal(region, 'ap-southeast-1');
  assert.deepEqual(parseArgs([]), {apply: false, orgId: null, tokenFile: null, region});
  assert.equal(parseArgs(['--apply']).apply, true);
  assert.equal(parseArgs(['--plan', '--org-id', 'org-1', '--region', 'ap-east-1']).orgId, 'org-1');
  assert.throws(() => parseArgs(['--region', 'mars-1']), /unsupported region/);
  assert.throws(() => parseArgs(['--unknown']), /unknown argument/);
});

test('a token comes from an explicit file, the environment, the private file, or a CLI login', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kinnso-token-'));
  const file = path.join(dir, 'token.txt');
  writeFileSync(file, '  sbp_explicit  \n', 'utf8');
  assert.equal(locateToken(file), 'sbp_explicit');
  assert.equal(locateToken(null, {SUPABASE_ACCESS_TOKEN: ' sbp_env '}), 'sbp_env');
  if (existsSync(defaultTokenFile)) assert.equal(locateToken(null, {}).length > 0, true, `expected ${defaultTokenFile}`);
  else assert.throws(() => locateToken(null, {}), /TOKEN_MISSING/);
  const home = mkdtempSync(path.join(tmpdir(), 'kinnso-home-'));
  mkdirSync(path.join(home, '.supabase'), {recursive: true});
  writeFileSync(path.join(home, '.supabase', 'access-token'), 'sbp_cli_login\n', 'utf8');
  assert.equal(locateToken(null, {USERPROFILE: home}, path.join(dir, 'absent-token.txt')), 'sbp_cli_login');
  assert.throws(() => locateToken(path.join(dir, 'missing.txt')), /TOKEN_MISSING/);
});

test('the generated database password is long, random and never logged', () => {
  const first = generatedDatabasePassword();
  const second = generatedDatabasePassword();
  assert.match(first, /^Pilot-[A-Za-z0-9_-]{30,}$/);
  assert.notEqual(first, second);
});

test('the pilot env file carries the backend URL and both keys without a ref in the URL path', () => {
  const body = envFileBody('abcdefghijklmnopqrst', 'anon-key', 'service-key');
  assert.match(body, /^KINNSO_SUPABASE_URL=https:\/\/abcdefghijklmnopqrst\.supabase\.co$/m);
  assert.match(body, /^KINNSO_SUPABASE_PUBLISHABLE_KEY=anon-key$/m);
  assert.match(body, /^KINNSO_SUPABASE_SERVICE_ROLE_KEY=service-key$/m);
  assert.match(body, /^KINNSO_PILOT_PROJECT_REF=abcdefghijklmnopqrst$/m);
  assert.ok(!/https:\/\/abcdefghijklmnopqrst\.supabase\.co\/\w/.test(body));
});
