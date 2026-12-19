import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { cleanupPilotFixture } from '../../../scripts/pilot-cleanup.mjs';
import { loadEnvFile } from 'node:process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { verifyTestTarget } from '../../../scripts/verify-test-target.mjs';


export async function createConnectedAccount(admin: SupabaseClient, role: string, label: string) {
  const email = label + '-' + role + '@example.test';
  const password = 'Local-author!' + randomUUID();
  const result = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (result.error || !result.data.user) throw Error('Synthetic Auth bootstrap failed: ' + role);
  return { id: result.data.user.id, email, password };
}

export function connectedPilotFixture(prefix: string, { rehearsal = false } = {}) {
  const origin = 'http://127.0.0.1:3495';
  const suiteLabel = prefix + '-' + randomUUID();
  const runIds: string[] = [];
  const users: Array<{ id: string; role: string }> = [];
  const guides: string[] = [];
  const missions: string[] = [];
  let target: ReturnType<typeof verifyTestTarget>;
  const serviceClient = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  let admin: ReturnType<typeof serviceClient>;

  test.beforeAll(() => {
    loadEnvFile('.env.test');
    target = verifyTestTarget();
    if (rehearsal) {
      if (!target.dockerHost) throw Error('BLOCKED: traveller pilot requires the owned rehearsal target');
    } else if (!['kinnsoos-public-it-20261106', 'kinnsoos-b1-20261002'].includes(target.projectRef)) {
      expect(target.projectRef).toBe('kinnsoos-public-it-20261106');
      expect(target.apiOrigin).toBe('http://127.0.0.1:59721');
      expect(target.dbContainer).toBe('supabase_db_kinnsoos-public-it-20261106');
    }
    admin = serviceClient();
  });

  async function signIn(page: Page, role: string, label: string, { origin: signInOrigin = origin, next = "/en/trips" } = {}) {
    const { id, email, password } = await createConnectedAccount(admin, role, label);
    users.push({ id, role });
    await page.goto(signInOrigin + '/en/sign-in?next=' + encodeURIComponent(next));
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(signInOrigin + next);
    return id;
  }

  async function api(page: Page, path: string, method = 'GET', data?: object) {
    const correlation = ['/api/ops/merchant-applications', '/api/merchant/campaigns'].includes(path.split('?')[0])
      ? randomUUID() : undefined;
    const response = await page.request.fetch(origin + path, {
      method, data, headers: { Origin: origin, ...(correlation ? { 'X-Kinnso-Local-Correlation': correlation } : {}) },
      maxRedirects: 0,
    });
    const body = await response.json();
    if (!response.ok() || body.ok !== true) {
      throw Error(method + ' ' + path.split('?')[0] + ' ' + (data && 'command' in data ?
        (data.command as { type: string }).type : '') + ': ' + response.status() + ' ' + (body.code ?? 'unknown') + (correlation ? ' correlation ' + correlation : ''));
    }
    return body.data;
  }

  const ops = (page: Page, command: object) => api(page, '/api/ops/pilot', 'POST', { requestId: randomUUID(), command });
  function participant(page: Page, command: object) {
    const requestId = randomUUID();
    return api(page, '/api/pilot', 'POST', { requestId, command: { ...command, requestId } });
  }

  function sql(statement: string) {
    const dockerOptions = target.dockerHost ? ['--host', target.dockerHost] : [];
    const database = rehearsal ? target.identity.dbId : target.dbContainer;
    return execFileSync('docker', [...dockerOptions, 'exec', '-i', database, 'psql',
      '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'],
    { input: statement, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  }

  function recheckTarget() {
    expect(verifyTestTarget()).toEqual(target);
  }

  test.afterAll(async ({}, testInfo) => {
    testInfo.setTimeout(120_000);
    if (!users.length) return;
    const journal = '.local-private/pilot-cleanup/' + suiteLabel + '.json';
    const count = await cleanupPilotFixture({
      known: { users, runIds, guides, missions },
      save(value: object) {
        mkdirSync('.local-private/pilot-cleanup', { recursive: true });
        writeFileSync(journal + '.tmp', JSON.stringify(value));
        renameSync(journal + '.tmp', journal);
      },
      verifyTarget: recheckTarget,
      sql,
      async deleteUser(id: string) {
        const result = await admin.auth.admin.deleteUser(id);
        if (!result.error || result.error.status === 404) return;
      if ((result.error.status ?? 0) < 500 || !users.some(user => user.id === id) ||
          !/^[a-f0-9-]{36}$/.test(id)) throw Error('Synthetic Auth cleanup failed');
      // The verified local DB is reachable even when GoTrue cannot open a TCP
      // connection. Only the exact known fixture ID is eligible for this fallback.
      sql(`delete from auth.users where id='${id}'::uuid`);
      },
    });
    console.log(prefix + ' cleanup verified:', count, 'exact predicates');
  });
  return { origin, suiteLabel, runIds, guides, missions, signIn, api, ops, participant, sql, recheckTarget,
    get admin() { return admin; } };
}
