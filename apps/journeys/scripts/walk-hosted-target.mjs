import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { repoRoot, locateToken } from './provision-pilot-backend.mjs';

export const sharedProject = 'scryfkefedzuetfdtrvl';
export function isolatedRef(profile) {
  const ref = profile?.KINNSO_PILOT_PROJECT_REF;
  if (ref === sharedProject || profile?.KINNSO_PILOT_ALLOW_SHARED === 'true')
    throw Error(
      'Configure an isolated pilot project or branch. The current profile permits shared production.',
    );
  if (!/^[a-z]{20}$/.test(ref ?? '') || profile.KINNSO_SUPABASE_URL !== `https://${ref}.supabase.co`)
    throw Error(
      'Set the matching isolated project reference and HTTPS Supabase origin in the private pilot profile.',
    );
  return ref;
}
export async function management(ref, suffix, options = {}) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}${suffix}`, {
    method: options.query ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${options.token ?? locateToken()}`,
      'Content-Type': 'application/json',
    },
    body: options.query ? JSON.stringify({ query: options.query }) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw Error(
      `Supabase ${options.query ? 'database request' : 'project lookup'} returned HTTP ${response.status}. Check the isolated target, scoped credential and database logs.`,
    );
  return response.json();
}
export async function verifyDatabase(profile, sha, { token, request = management, expectedVersions } = {}) {
  const ref = isolatedRef(profile);
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw Error('Supply the full reviewed application commit.');
  const project = await request(ref, '', { token });
  if ((project.ref ?? project.id) !== ref || project.status !== 'ACTIVE_HEALTHY')
    throw Error('The isolated project is unavailable or its identity changed.');
  const parent = profile.KINNSO_PILOT_PARENT_REF;
  if (parent) {
    if (!/^[a-z]{20}$/.test(parent) || parent === ref)
      throw Error('Invalid parent project for the isolated branch.');
    const branches = await request(parent, '/branches', { token });
    if (!branches.some((b) => b.project_ref === ref && b.is_default === false))
      throw Error('Supabase did not identify this target as a development branch of the declared parent.');
  } else if (project.name !== 'kinnso-os-pilot')
    throw Error(
      'Use the designated kinnso-os-pilot project or declare its verified development branch parent.',
    );
  const versions =
    expectedVersions ??
    execFileSync('git', ['ls-tree', '--name-only', `${sha}:supabase/migrations`], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
      .split(/\r?\n/)
      .filter((n) => /^\d{14}_.*\.sql$/.test(n))
      .map((n) => n.slice(0, 14))
      .sort();
  const rows = await request(ref, '/database/query/read-only', {
    token,
    query: 'select version from supabase_migrations.schema_migrations order by version',
  });
  if (!versions.length || rows.map((r) => r.version).join(',') !== versions.join(','))
    throw Error(
      'The isolated migration ledger differs from the pinned commit. Review the schema delta before the rehearsal.',
    );
  return { ref, sha, migrationHead: versions.at(-1) };
}
export function verifyPreview(origin, deployment, projectId, sha) {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    !/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin) ||
    deployment.url !== url.host ||
    deployment.projectId !== projectId ||
    !projectId ||
    deployment.readyState !== 'READY' ||
    ![undefined, null, 'preview'].includes(deployment.target)
  )
    throw Error('Supply the immutable URL of a ready preview for the expected Vercel project.');
  if ((deployment.gitSource?.sha ?? deployment.meta?.githubCommitSha) !== sha)
    throw Error('The preview commit differs from the selected application release.');
}
export function verifyBackendBinding(role, deployment, ref) {
  const expected = `https://${ref}.supabase.co`;
  const keys =
    role === 'editorial'
      ? ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL', 'KINNSO_SUPABASE_URL']
      : ['KINNSO_SUPABASE_URL', 'KINNSO_APPROVED_SUPABASE_ORIGIN', 'KINNSO_LEGACY_AUTH_ORIGIN'];
  for (const env of [deployment.build?.env, deployment.env]) {
    const values = keys.filter((key) => env?.[key] != null).map((key) => env[key]);
    if (values.some((value) => value !== expected))
      throw Error(`The ${role} deployment has a conflicting or unreadable backend origin.`);
  }
  // The owner response lists variable names. walk-preview-bindings derives the
  // provider receipt and both sets of URL overrides from the same isolated ref.
  if (deployment.meta?.walkBackendBinding !== `${role}/${ref}/v1`)
    throw Error(`Missing reviewed backend binding on the ${role} deployment.`);
  for (const env of [deployment.build?.env, deployment.env]) {
    const names = Array.isArray(env) ? env : Object.keys(env ?? {});
    if (!keys.every((key) => names.includes(key)))
      throw Error(`The ${role} deployment lacks its build or runtime backend bindings.`);
  }
}
export async function previewBinding(role, origin, projectId, sha, teamId, ref) {
  const url = new URL(origin);
  if (!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin))
    throw Error(`Set the immutable protected ${role} preview origin.`);
  const cli =
    process.env.VERCEL_CLI_PATH ??
    path.join(process.env.APPDATA ?? '', 'npm/node_modules/vercel/dist/index.js');
  const deployment = JSON.parse(
    execFileSync(
      process.execPath,
      [cli, 'api', `/v13/deployments/${url.host}?teamId=${encodeURIComponent(teamId)}`, '--raw'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ),
  );
  verifyPreview(origin, deployment, projectId, sha);
  verifyBackendBinding(role, deployment, ref);
  const probePath = role === 'Journeys' ? '/en/sign-in' : '/zh-hk';
  const anonymous = await fetch(origin + probePath, {
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });
  if (anonymous.status !== 401 && anonymous.status !== 403)
    throw Error(`Verify Vercel Deployment Protection for the ${role} preview.`);
  return { origin, id: deployment.id, projectId, probePath };
}
export function protectionCookies(text, host, now = Date.now()) {
  const cookies = [];
  for (const line of text.split(/\r?\n/)) {
    const [domain, , cookiePath, secure, expiration, name, value] = line
      .replace(/^#HttpOnly_/, '')
      .split('\t');
    const expires = Number(expiration);
    if (
      domain !== host ||
      cookiePath !== '/' ||
      secure !== 'TRUE' ||
      !Number.isFinite(expires) ||
      (expires !== 0 && expires <= now / 1000)
    )
      continue;
    if (!/^_vercel_(jwt|protection_bypass|share)$/.test(name) || !value) continue;
    cookies.push({
      name,
      value,
      domain: host,
      path: '/',
      expires: expires || -1,
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    });
  }
  if (!cookies.length) throw Error(`Refresh the protection cookie for ${host}.`);
  return cookies;
}
export function linkedProject() {
  return JSON.parse(readFileSync(path.join(repoRoot, '.vercel/project.json'), 'utf8'));
}
