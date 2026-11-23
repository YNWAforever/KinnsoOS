#!/usr/bin/env node
// Provisions the isolated kinnso-os pilot backend on Supabase Cloud, then links and pushes the
// repository migrations. Requires a personal access token saved to a file; it never prints keys.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(scriptDir, '..', '..', '..');
const appDir = path.resolve(scriptDir, '..');
const cliCandidates = [
  path.join(appDir, 'node_modules', 'supabase', 'dist', 'supabase.js'),
  path.join(repoRoot, 'node_modules', 'supabase', 'dist', 'supabase.js'),
];
export const cliPath = cliCandidates.find(candidate => existsSync(candidate)) ?? cliCandidates[0];
const privateDir = path.resolve(repoRoot, '..', '..', '.local-private', 'kinnso-network');
export const defaultTokenFile = path.join(privateDir, 'supabase-token.txt');
export const projectName = 'kinnso-os-pilot';
export const region = 'ap-southeast-1';
const regionChoices = new Set(['ap-east-1', 'ap-northeast-1', 'ap-northeast-2', 'ap-south-1', 'ap-southeast-1', 'ap-southeast-2',
  'ca-central-1', 'eu-central-1', 'eu-central-2', 'eu-north-1', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'sa-east-1',
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2']);

export function parseArgs(argv) {
  const options = {apply: false, orgId: null, tokenFile: null, region};
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '--apply') options.apply = true;
    else if (argument === '--plan') options.apply = false;
    else if (argument === '--org-id') options.orgId = argv[++index];
    else if (argument === '--token-file') options.tokenFile = argv[++index];
    else if (argument === '--region') options.region = argv[++index];
    else throw new Error(`unknown argument: ${argument}`);
  }
  if (!regionChoices.has(options.region)) throw new Error(`unsupported region: ${options.region}`);
  return options;
}

export function locateToken(explicitFile, env = process.env, fallbackFile = defaultTokenFile) {
  if (explicitFile) {
    if (!existsSync(explicitFile)) throw new Error(`TOKEN_MISSING: ${explicitFile} does not exist`);
    return readFileSync(explicitFile, 'utf8').trim();
  }
  if (env.SUPABASE_ACCESS_TOKEN) return env.SUPABASE_ACCESS_TOKEN.trim();
  if (existsSync(fallbackFile)) return readFileSync(fallbackFile, 'utf8').trim();
  const cliToken = path.join(env.USERPROFILE ?? '', '.supabase', 'access-token');
  if (env.USERPROFILE && existsSync(cliToken)) return readFileSync(cliToken, 'utf8').trim();
  throw new Error(`TOKEN_MISSING: save a personal access token to ${fallbackFile}, run supabase login in a terminal, or set SUPABASE_ACCESS_TOKEN`);
}

export function generatedDatabasePassword() {
  return 'Pilot-' + randomBytes(24).toString('base64url');
}

export function envFileBody(ref, anonKey, serviceKey) {
  return [
    `KINNSO_SUPABASE_URL=https://${ref}.supabase.co`,
    `KINNSO_SUPABASE_PUBLISHABLE_KEY=${anonKey}`,
    `KINNSO_SUPABASE_SERVICE_ROLE_KEY=${serviceKey}`,
    `KINNSO_PILOT_PROJECT_REF=${ref}`,
    '',
  ].join('\n');
}

function cli(token, args, {cwd = repoRoot} = {}) {
  if (!existsSync(cliPath)) throw new Error(`Supabase CLI not found at ${cliPath}`);
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: {...process.env, SUPABASE_ACCESS_TOKEN: token, DO_NOT_TRACK: '1'},
    maxBuffer: 64 * 1024 * 1024,
  });
  return {status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? ''};
}

function cliJson(token, args) {
  const result = cli(token, [...args, '--output', 'json']);
  if (result.status !== 0) throw new Error(result.stderr.trim().split('\n').slice(0, 4).join(' ') || `command failed: ${args.join(' ')}`);
  const text = result.stdout.trim();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`unexpected JSON from ${args.join(' ')}: ${text.slice(0, 160)}`);
  }
}

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export async function plan(options, token) {
  const projects = cliJson(token, ['projects', 'list']);
  let orgs = [];
  if (!options.orgId) {
    try {
      orgs = cliJson(token, ['orgs', 'list']);
    } catch (error) {
      const known = projects.map(project => project.organization_id).find(Boolean);
      throw new Error(`ORGANIZATION_LIST_DENIED: this token cannot list organizations; pass --org-id${known ? ` (existing project belongs to ${known})` : ''}. ${error.message}`);
    }
  }
  const org = options.orgId ?? orgs[0]?.id;
  if (!org) throw new Error('NO_ORGANIZATION: create or join a Supabase organization first');
  const name = projects.some(project => project.name === projectName);
  return {
    organizations: orgs.map(row => ({id: row.id, name: row.name})),
    projects: projects.map(project => ({name: project.name, ref: project.id, status: project.status})),
    target: {orgId: org, region: options.region, name: projectName},
    alreadyExists: name,
  };
}

async function waitForHealthy(token, ref) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const projects = cliJson(token, ['projects', 'list']);
    const project = projects.find(row => row.id === ref);
    if (project?.status === 'ACTIVE_HEALTHY') return project;
    if (project?.status === 'INACTIVE' || project?.status === 'REMOVED') throw new Error(`PROJECT_STATE: ${project.status}`);
    await sleep(10000);
  }
  throw new Error('PROJECT_TIMEOUT: the project did not become healthy in ten minutes');
}

export async function apply(options, token) {
  const status = await plan(options, token);
  if (status.alreadyExists) throw new Error(`PROJECT_EXISTS: ${projectName} already exists; adopt it manually instead of creating another`);
  const databasePassword = generatedDatabasePassword();
  mkdirSync(privateDir, {recursive: true});
  writeFileSync(path.join(privateDir, 'pilot-db-password.txt'), databasePassword + '\n', {encoding: 'utf8'});
  const created = cli(token, ['projects', 'create', projectName, '--org-id', options.orgId ?? status.target.orgId,
    '--region', options.region, '--db-password', databasePassword]);
  if (created.status !== 0) {
    const detail = created.stderr.trim().split('\n').slice(0, 4).join(' ');
    throw new Error(/forbidden|permission/i.test(detail)
      ? `PROJECT_CREATE_FORBIDDEN: this token cannot create projects (${detail}). Run supabase login in a terminal for a full account token, or create the project in the Supabase dashboard and adopt it.`
      : detail || 'project creation failed');
  }
  const projects = cliJson(token, ['projects', 'list']);
  const project = projects.find(row => row.name === projectName);
  if (!project) throw new Error('PROJECT_MISSING: the new project is not listed yet; re-run later');
  await waitForHealthy(token, project.id);
  const link = cli(token, ['link', '--project-ref', project.id, '--password', databasePassword]);
  if (link.status !== 0) throw new Error(link.stderr.trim().split('\n').slice(0, 4).join(' ') || 'link failed');
  const push = cli(token, ['db', 'push', '--linked', '--include-all']);
  if (push.status !== 0) throw new Error(`MIGRATIONS_FAILED: ${push.stderr.trim().split('\n').slice(-6).join(' ')}`);
  const keys = cliJson(token, ['projects', 'api-keys', '--project-ref', project.id]);
  const anonKey = keys.find(row => row.name === 'anon')?.api_key ?? keys.find(row => row.type === 'publishable')?.api_key;
  const serviceKey = keys.find(row => row.name === 'service_role')?.api_key ?? keys.find(row => row.type === 'secret')?.api_key;
  if (!anonKey || !serviceKey) throw new Error('KEYS_MISSING: the API keys response did not include anon and service_role');
  writeFileSync(path.join(appDir, '.env.pilot'), envFileBody(project.id, anonKey, serviceKey), {encoding: 'utf8'});
  return {ref: project.id, url: `https://${project.id}.supabase.co`, envFile: path.join(appDir, '.env.pilot')};
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const token = locateToken(options.tokenFile);
  if (!options.apply) {
    const status = await plan(options, token);
    console.log(JSON.stringify({mode: 'plan', ...status}, null, 2));
    return;
  }
  const result = await apply(options, token);
  console.log(JSON.stringify({mode: 'apply', ...result, next: [
    'Dry-run the isolated preview deploy with --pilot-env apps/journeys/.env.pilot',
    'Seed the pilot content against this backend',
    'Deploy the protected preview and run check-walk-pilot-loop.mjs',
  ]}, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
