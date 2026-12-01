import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { envFile, readEnvFile } from './pilot-release.mjs';
import { repoRoot } from './provision-pilot-backend.mjs';
import {
  verifyDatabase,
  previewBinding,
  management,
  linkedProject,
  protectionCookies,
} from './walk-hosted-target.mjs';
import { hostedFixtures } from './walk-hosted-fixtures.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2] ?? '--check';
if (!['--check-backend', '--check', '--run', '--recover'].includes(mode) || process.argv.length > (mode === '--recover' ? 4 : 3))
  throw Error('Use --check-backend, --check, --run or --recover <run UUID>.');
const profile = readEnvFile(process.env.WALK_PILOT_PROFILE ?? envFile);
const sha = process.env.WALK_RELEASE_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], {cwd:repoRoot, encoding:'utf8'}).trim();
const db = await verifyDatabase(profile, sha);
const f = hostedFixtures(mode === '--recover' ? process.argv[3] : randomUUID());
const dir = path.join(repoRoot, '.local-private/hosted-walk-rehearsals', f.run);
const sql = (query, readOnly = false) =>
  management(db.ref, '/database/query' + (readOnly ? '/read-only' : ''), { query });
const proof = () => sql(f.evidenceSql, true);
async function retire() {
  const before = await proof();
  await sql(f.retirementSql);
  const after = await proof();
  if (before[0]?.status === 'completed')
    assert.deepEqual(after, before, 'Completed evidence changed during retirement');
  return after;
}
async function checkBackendAccess() {
  const serverKey = profile.KINNSO_SUPABASE_SERVICE_ROLE_KEY || profile.KINNSO_SUPABASE_SECRET_KEY;
  if (!serverKey) throw Error('Configure the isolated Auth admin credential in the private profile.');
  const admin = createClient(profile.KINNSO_SUPABASE_URL, serverKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const access = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (access.error) throw Error('The isolated Auth admin credential could not be verified.');
  const busy = await sql(
    "select exists(select 1 from kinnso_internal.pilot_runs where status in ('recruiting','paused','running')) as busy",
    true,
  );
  if (busy[0]?.busy !== false)
    throw Error('The isolated database has another active pilot. Finish it or select an available isolated target.');
  return admin;
}
if (mode === '--check-backend') {
  await checkBackendAccess();
  console.log(JSON.stringify({ ...db, backendReady: true }));
} else if (mode === '--recover') {
  const record = JSON.parse(readFileSync(path.join(dir, 'target.json'), 'utf8'));
  assert.equal(record.ref, db.ref);
  assert.equal(record.sha, sha);
  assert.equal(record.run, f.run);
  if (record.host === hostname() && Number.isSafeInteger(record.runnerPid)) {
    try {
      process.kill(record.runnerPid, 0);
      throw Error('This run still has a live owner. Wait for it to finish before recovery.');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  const retained = await retire();
  writeFileSync(path.join(dir, 'recovery.json'), JSON.stringify({ retired: true, retained }, null, 2));
  console.log(`Retired fixtures for ${f.run}.`);
} else {
  const project = linkedProject();
  const journeys = process.env.WALK_JOURNEYS_ORIGIN,
    editorial = process.env.WALK_EDITORIAL_ORIGIN;
  if (
    !journeys ||
    !editorial ||
    journeys === editorial ||
    !process.env.WALK_EDITORIAL_PROJECT_ID ||
    project.projectId === process.env.WALK_EDITORIAL_PROJECT_ID
  )
    throw Error(
      'Configure distinct protected Journeys and editorial preview origins and the editorial Vercel project ID.',
    );
  const previews = await Promise.all([
    previewBinding('Journeys', journeys, project.projectId, sha, project.orgId, db.ref),
    previewBinding('editorial', editorial, process.env.WALK_EDITORIAL_PROJECT_ID, sha, project.orgId, db.ref),
  ]);
  const jars = [process.env.WALK_JOURNEYS_COOKIE_JAR, process.env.WALK_EDITORIAL_COOKIE_JAR];
  const cookies = [];
  for (const [i, { origin, probePath }] of previews.entries()) {
    if (!jars[i]) throw Error('Configure an exact-host Vercel protection cookie jar for each preview.');
    const host = new URL(origin).hostname;
    const scopedCookies = protectionCookies(readFileSync(jars[i], 'utf8'), host);
    const r = await fetch(origin + probePath, {
      headers: { cookie: scopedCookies.map((c) => c.name + '=' + c.value).join('; ') },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw Error(`Protected preview ${host} returned HTTP ${r.status}.`);
    cookies.push(...scopedCookies);
  }
  const admin = await checkBackendAccess();
  if (mode === '--check') console.log(JSON.stringify({ ...db, previews, ready: true }));
  else {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const toolingCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim();
    writeFileSync(
      path.join(dir, 'target.json'),
      JSON.stringify(
        { ...db, toolingCommit, previews, run: f.run, host: hostname(), runnerPid: process.pid },
        null,
        2,
      ),
      { flag: 'wx' },
    );
    const result = {
      run: f.run,
      browser: 'pending',
      retirement: 'pending',
      startedAt: new Date().toISOString(),
    };
    console.log(`Started hosted run ${f.run}. Evidence: ${dir}`);
    const password = randomUUID() + randomUUID();
    try {
      for (const role of f.roles) {
        const account = await admin.auth.admin.createUser({
          email: f.email(role),
          password,
          email_confirm: true,
          app_metadata: { walk_rehearsal: f.run },
        });
        if (account.error) throw Error(`Could not create the owned ${role} account.`);
      }
      await sql(f.setupSql);
      const browserEnv = Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
          [
            'path',
            'systemroot',
            'windir',
            'comspec',
            'pathext',
            'temp',
            'tmp',
            'home',
            'userprofile',
            'localappdata',
            'appdata',
            'lang',
            'playwright_browsers_path',
            'playwright_chromium_executable_path',
          ].includes(key.toLowerCase()),
        ),
      );
      const env = {
        ...browserEnv,
        WALK_JOURNEYS_ORIGIN: journeys,
        WALK_EDITORIAL_ORIGIN: editorial,
        WALK_HOSTED: '1',
        WALK_REHEARSAL_DIR: dir,
        WALK_REHEARSAL_RUN: f.run,
        WALK_CANDIDATE: sha,
        WALK_ARTICLES: f.slugs.join(','),
        WALK_BRANCHES: f.branches.join(','),
        WALK_REHEARSAL_PASSWORD: password,
        WALK_PREVIEW_STORAGE: JSON.stringify({ cookies, origins: [] }),
      };
      execFileSync(
        process.execPath,
        [
          path.join(app, 'node_modules/@playwright/test/cli.js'),
          'test',
          '--config',
          'playwright.walk-rehearsal.config.ts',
        ],
        { cwd: app, env, stdio: 'inherit' },
      );
      const [saved] = await proof();
      assert.equal(saved?.status, 'completed');
      assert.equal(saved.candidate_release_sha, sha);
      assert.equal(saved.environment_origin, journeys);
      assert.equal(saved.decisions, 2);
      result.browser = 'passed';
    } finally {
      if (result.browser !== 'passed') result.browser = 'incomplete';
      try {
        result.retained = await retire();
        result.retirement = 'passed';
      } finally {
        result.finishedAt = new Date().toISOString();
        writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2));
        console.log(`Hosted walk evidence: ${dir}`);
      }
    }
  }
}
