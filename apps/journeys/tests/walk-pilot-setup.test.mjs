import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { parseEnv } from 'node:util';
import { promptForProfile, setupProfile } from '../scripts/walk-pilot-setup.mjs';
import { sharedProject } from '../scripts/walk-hosted-target.mjs';

const ref = 'abcdefghijklmnopqrst';
const secret = 'sb_secret_fixture';
const token = 'sbp_fixture';
function checkout(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'walk-setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, file: path.join(root, '.local-private/walk-hosted-pilot.env') };
}
function replies(...answers) {
  return async () => { assert.ok(answers.length, 'unexpected prompt'); return answers.shift(); };
}

test('new checkout accepts a dashboard URL and never echoes typed credentials', async (t) => {
  const { root, file } = checkout(t);
  const input = new PassThrough();
  input.isTTY = true;
  let shown = '';
  const responses = [`https://supabase.com/dashboard/project/${ref}/settings/api-keys`, '', secret, token];
  const screen = new Writable({ write(chunk, _, done) {
    const text = chunk.toString();
    shown += text;
    if (text.endsWith(': ')) setImmediate(() => input.write(responses.shift() + '\r'));
    setImmediate(done);
  } });
  screen.isTTY = true;
  const result = await promptForProfile(root, input, screen);
  await new Promise(resolve => screen.end(resolve));
  assert.equal(responses.length, 0);
  assert.equal(result.hasAdmin, true);
  assert.doesNotMatch(shown, /sb_secret_fixture|sbp_fixture/);
  const env = parseEnv(readFileSync(file, 'utf8'));
  assert.equal(env.KINNSO_SUPABASE_URL, `https://${ref}.supabase.co`);
  assert.equal(env.KINNSO_PILOT_PROJECT_REF, ref);
  assert.equal(env.KINNSO_SUPABASE_SECRET_KEY, secret);
  assert.equal(env.SUPABASE_ACCESS_TOKEN, token);
  assert.equal(env.WALK_RELEASE_SHA, 'bd834f2bb837b85ed0d0608967b7a5502f00d344');
  assert.equal(env.WALK_EDITORIAL_COOKIE_JAR, '');
});

test('partial setup can resume while preserving existing credentials, release and preview settings', async (t) => {
  const { root, file } = checkout(t);
  const partial = await setupProfile(root, replies(`https://${ref}.supabase.co/`, sharedProject, '', ''));
  assert.equal(partial.hasAdmin, false);
  const original = readFileSync(file, 'utf8').replace(partial.sha, 'a'.repeat(40))
    .replace('SUPABASE_ACCESS_TOKEN=', `SUPABASE_ACCESS_TOKEN="${token}" # current`)
    .replaceAll('\n', '\r\n') + '# handoff\r\nWALK_JOURNEYS_ORIGIN="https://walk.vercel.app"\r\n';
  writeFileSync(file, original);
  const payload = Buffer.from(JSON.stringify({ role: 'service_role', ref })).toString('base64url');
  const legacy = `header.${payload}.signature`;
  const result = await setupProfile(root, replies(legacy));
  const text = readFileSync(file, 'utf8');
  assert.ok(text.startsWith(original));
  assert.equal(parseEnv(text).KINNSO_SUPABASE_SERVICE_ROLE_KEY, legacy);
  assert.equal(result.sha, 'a'.repeat(40));
  assert.equal(result.token, token);
  await setupProfile(root, replies());
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('rejects shared, mismatched and invalid inputs before persisting supplied credentials', async (t) => {
  const { root, file } = checkout(t);
  await assert.rejects(setupProfile(root, replies(sharedProject)), /shared production/);
  await assert.rejects(setupProfile(root, replies(ref, ref)), /different project/);
  await assert.rejects(setupProfile(root, replies(ref, '', 'sb_publishable_fixture')), /project secret key/);
  const wrongProject = Buffer.from(JSON.stringify({ role: 'service_role', ref: sharedProject })).toString('base64url');
  await assert.rejects(setupProfile(root, replies(ref, '', `header.${wrongProject}.signature`)), /issued for this pilot/);
  await assert.rejects(setupProfile(root, replies(ref, '', secret, 'wrong')), /scoped access token/);
  assert.ok(!existsSync(file));
  mkdirSync(path.dirname(file));
  const conflicting = `KINNSO_PILOT_PROJECT_REF=${ref}\nKINNSO_SUPABASE_URL=https://${sharedProject}.supabase.co\n`;
  writeFileSync(file, conflicting);
  await assert.rejects(setupProfile(root, replies()), /matching isolated project/);
  assert.equal(readFileSync(file, 'utf8'), conflicting);
  await assert.rejects(promptForProfile(root, new PassThrough(), new PassThrough()), /interactive terminal/);
});

test('cancellation and a concurrent profile edit leave operator data intact', async (t) => {
  const { root, file } = checkout(t);
  await assert.rejects(setupProfile(root, async () => { throw Error('cancelled'); }), /cancelled/);
  assert.ok(!existsSync(file));
  const answers = [ref, '', secret, token];
  await assert.rejects(setupProfile(root, async () => {
    if (answers.length === 1) {
      mkdirSync(path.dirname(file));
      writeFileSync(file, '# concurrent operator edit\n');
    }
    return answers.shift();
  }), /changed during setup/);
  assert.equal(readFileSync(file, 'utf8'), '# concurrent operator edit\n');
  assert.deepEqual(readdirSync(path.dirname(file)), [path.basename(file)]);
});
