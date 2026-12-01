import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseEnv } from 'node:util';
import { repoRoot } from './provision-pilot-backend.mjs';
import { isolatedRef } from './walk-hosted-target.mjs';

const profilePath = '.local-private/walk-hosted-pilot.env';
const candidate = '5b90bab05eabd52081f65529d6088ea4704a85ac';
const newProfile = `WALK_PILOT_PROFILE=${profilePath}
WALK_RELEASE_SHA=${candidate}
KINNSO_PILOT_PROJECT_REF=
KINNSO_SUPABASE_URL=
KINNSO_PILOT_PARENT_REF=
KINNSO_SUPABASE_SECRET_KEY=
SUPABASE_ACCESS_TOKEN=
WALK_JOURNEYS_ORIGIN=
WALK_EDITORIAL_ORIGIN=
WALK_EDITORIAL_PROJECT_ID=
WALK_JOURNEYS_COOKIE_JAR=
WALK_EDITORIAL_COOKIE_JAR=
`;

function projectRef(value) {
  const match = /^(?:([a-z]{20})|https:\/\/([a-z]{20})\.supabase\.co\/?|https:\/\/supabase\.com\/dashboard\/project\/([a-z]{20})(?:[/?#].*)?)$/.exec(value.trim());
  if (!match) throw Error('Enter the pilot project URL from Connect, its Supabase dashboard URL or its 20-letter project reference.');
  return match[1] ?? match[2] ?? match[3];
}

function readProfile(file) {
  try { return readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function saveProfile(file, original, text) {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = file + '.lock';
  try { closeSync(openSync(lock, 'wx', 0o600)); }
  catch (error) {
    if (error.code === 'EEXIST') throw Error(`Another setup is saving this profile. Retry when it finishes. If it was interrupted, remove ${path.basename(lock)} after closing setup.`);
    throw error;
  }
  const temp = path.join(dir, `.walk-profile-${randomUUID()}.tmp`);
  try {
    if (readProfile(file) !== original) throw Error('The profile changed during setup. Rerun setup with the latest settings.');
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  } finally {
    try { rmSync(temp, { force: true }); } finally { rmSync(lock); }
  }
}

export async function setupProfile(root, ask) {
  const file = path.join(root, profilePath);
  const original = readProfile(file);
  let text = original ?? newProfile;
  const settings = parseEnv(text.trimStart());
  const ref = projectRef(settings.KINNSO_PILOT_PROJECT_REF || settings.KINNSO_SUPABASE_URL ||
    await ask('Pilot project URL or reference (from https://supabase.com/dashboard/projects): '));
  const origin = `https://${ref}.supabase.co`;
  isolatedRef({ ...settings, KINNSO_PILOT_PROJECT_REF: settings.KINNSO_PILOT_PROJECT_REF || ref,
    KINNSO_SUPABASE_URL: settings.KINNSO_SUPABASE_URL || origin });
  const values = { WALK_PILOT_PROFILE: profilePath, WALK_RELEASE_SHA: settings.WALK_RELEASE_SHA || candidate,
    KINNSO_PILOT_PROJECT_REF: ref, KINNSO_SUPABASE_URL: origin };
  if (!/^[0-9a-f]{40}$/.test(values.WALK_RELEASE_SHA)) throw Error('Use the full reviewed application commit in WALK_RELEASE_SHA.');
  if (settings.WALK_PILOT_PROFILE && path.resolve(root, settings.WALK_PILOT_PROFILE) !== file)
    throw Error('The private settings point to a different WALK_PILOT_PROFILE. Check the selected file.');
  const parent = settings.KINNSO_PILOT_PARENT_REF || (await ask('Parent project ref for a branch (Enter for a standalone project): ')).trim();
  if (parent) {
    values.KINNSO_PILOT_PARENT_REF = projectRef(parent);
    if (settings.KINNSO_PILOT_PARENT_REF && settings.KINNSO_PILOT_PARENT_REF !== values.KINNSO_PILOT_PARENT_REF)
      throw Error('Set KINNSO_PILOT_PARENT_REF to the 20-letter parent reference in the private profile.');
    if (values.KINNSO_PILOT_PARENT_REF === ref) throw Error('A branch and its parent must have different project references.');
  }
  if (!settings.KINNSO_SUPABASE_SERVICE_ROLE_KEY && !settings.KINNSO_SUPABASE_SECRET_KEY) {
    const key = (await ask(`Project secret key from https://supabase.com/dashboard/project/${ref}/settings/api-keys (hidden, Enter to finish later): `, true)).trim();
    if (key) {
      if (/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) values.KINNSO_SUPABASE_SECRET_KEY = key;
      else {
        let claims;
        if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) {
          try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url')); } catch {}
        }
        if (claims?.role !== 'service_role' || claims.ref !== ref)
          throw Error('Use a project secret key or the legacy service_role key issued for this pilot.');
        values.KINNSO_SUPABASE_SERVICE_ROLE_KEY = key;
      }
    }
  }
  if (!settings.SUPABASE_ACCESS_TOKEN) {
    const token = (await ask('Scoped token from https://supabase.com/dashboard/account/tokens (hidden, Enter to keep your current token source): ', true)).trim();
    if (token) {
      if (!/^sbp_[A-Za-z0-9_-]+$/.test(token)) throw Error('Use the scoped access token from Account > Access tokens.');
      values.SUPABASE_ACCESS_TOKEN = token;
    }
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  for (const [key, value] of Object.entries(values)) {
    if (settings[key]) continue;
    const blank = new RegExp(`^${key}=[ \\t]*(?=\\r?$)`, 'm');
    if (blank.test(text)) text = text.replace(blank, () => `${key}=${value}`);
    else text += `${text.endsWith('\n') ? '' : eol}${key}=${value}${eol}`;
    settings[key] = value;
  }
  if (!isDeepStrictEqual({ ...parseEnv(text.trimStart()) }, { ...settings }))
    throw Error('The existing profile formatting needs manual editing. Your settings are still intact.');
  if (text !== original) saveProfile(file, original, text);
  return { file, sha: settings.WALK_RELEASE_SHA, token: settings.SUPABASE_ACCESS_TOKEN, hasAdmin: Boolean(settings.KINNSO_SUPABASE_SERVICE_ROLE_KEY || settings.KINNSO_SUPABASE_SECRET_KEY) };
}

export async function promptForProfile(root, input, screen) {
  if (!input.isTTY || !screen.isTTY) throw Error('Run setup in an interactive terminal for private credential entry.');
  let hidden = false;
  // Filter each readline write immediately, even when the physical terminal is slow.
  const output = new Writable({ write(chunk, encoding, done) {
    if (!hidden) screen.write(chunk, encoding);
    done();
  } });
  const terminal = createInterface({ input, output, terminal: true, historySize: 0 });
  const cancel = new AbortController();
  terminal.on('SIGINT', () => cancel.abort());
  terminal.on('close', () => cancel.abort());
  try {
    return await setupProfile(root, async (prompt, secret = false) => {
      if (!secret) return terminal.question(prompt, { signal: cancel.signal });
      hidden = true;
      screen.write(prompt);
      try { return await terminal.question('', { signal: cancel.signal }); }
      finally { screen.write('\n'); hidden = false; }
    });
  } finally { terminal.close(); }
}

async function main() {
  const profile = await promptForProfile(repoRoot, process.stdin, process.stdout);
  console.log(`Using private pilot settings in ${profilePath}.`);
  if (!profile.hasAdmin) { console.log('Rerun setup with the project secret key to check the backend.'); return; }
  const env = { ...process.env, WALK_PILOT_PROFILE: profile.file, WALK_RELEASE_SHA: profile.sha };
  if (profile.token) env.SUPABASE_ACCESS_TOKEN = profile.token;
  const result = spawnSync(process.execPath, ['apps/journeys/scripts/walk-hosted-rehearsal.mjs', '--check-backend'], { cwd: repoRoot, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url))
  main().catch(error => { console.error(error.name === 'AbortError' ? 'Setup cancelled.' : error.message); process.exitCode = 1; });
