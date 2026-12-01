#!/usr/bin/env node
// Finishes the isolated pilot once a Supabase access token exists: provision, seed, deploy the
// protected preview and run the both-market acceptance. Nothing prints a key or token.
import {existsSync, mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {locateToken, cliPath, repoRoot, defaultTokenFile} from './provision-pilot-backend.mjs';
import {verifyDatabase} from './walk-hosted-target.mjs';
import {markets, resolveSeedEnv} from './seed-walk-pilot.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, '..');
const workspace = path.resolve(repoRoot, '..', '..');
export const envFile = path.join(appDir, '.env.pilot');
export const deployTool = path.join(workspace, '.local-private', 'kinnso-network', 'shared-pilot-preview.cjs');
export const acceptanceScript = path.join(scriptDir, 'check-walk-pilot-loop.mjs');
const vercelCli = path.join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'vercel', 'dist', 'index.js');
const destinations = markets.map(market => `${market.locale}:${market.destinationSlug}`).join(',');

export function parseArgs(argv) {
  const options = {apply: false, orgId: null, tokenFile: null};
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '--apply') options.apply = true;
    else if (argument === '--check') options.apply = false;
    else if (argument === '--org-id') options.orgId = argv[++index];
    else if (argument === '--token-file') options.tokenFile = argv[++index];
    else throw new Error(`unknown argument: ${argument}`);
  }
  return options;
}

export function readEnvFile(file) {
  if (!existsSync(file)) return null;
  const entries = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator > 0) entries[trimmed.slice(0, separator)] = trimmed.slice(separator + 1);
  }
  return entries;
}

export function prerequisiteStatus(tokenFile = null) {
  let token = null;
  let tokenError = null;
  try { token = locateToken(tokenFile); } catch (error) { tokenError = error.message; }
  const env = readEnvFile(envFile);
  const status = {
    cli: existsSync(cliPath),
    vercel: existsSync(vercelCli),
    deployTool: existsSync(deployTool),
    token: Boolean(token),
    envFile: Boolean(env),
    backend: env ? new URL(env.KINNSO_SUPABASE_URL).host : null,
    tokenFile: tokenFile ?? defaultTokenFile,
  };
  if (tokenError) status.tokenError = tokenError;
  return status;
}

export function missingPrerequisites(status, {apply}) {
  const missing = [];
  if (!status.cli) missing.push('Supabase CLI');
  if (!status.vercel) missing.push('Vercel CLI');
  if (!status.deployTool) missing.push('pilot deploy tool');
  if (!status.token) missing.push('Supabase access token');
  if (apply) {
    if (!status.envFile) missing.push('apps/journeys/.env.pilot (run --apply to create it)');
  }
  return missing;
}

function run(command, args, {env = process.env, capture = false} = {}) {
  const result = spawnSync(command, args, {cwd: repoRoot, encoding: 'utf8', env,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', maxBuffer: 128 * 1024 * 1024});
  const text = capture ? `${result.stdout ?? ''}${result.stderr ?? ''}` : '';
  return {status: result.status, text};
}

function pilotEnv() {
  const env = readEnvFile(envFile);
  if (!env) throw new Error('Missing apps/journeys/.env.pilot; run the provisioning step first');
  return {...env, SUPABASE_URL:env.KINNSO_SUPABASE_URL, SUPABASE_ANON_KEY:env.KINNSO_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY:env.KINNSO_SUPABASE_SERVICE_ROLE_KEY ?? env.KINNSO_SUPABASE_SECRET_KEY, KINNSO_PILOT_SEED: 'true', KINNSO_PILOT_ALLOW_REMOTE: 'true'};
}

function seed(step) {
  const env = pilotEnv();
  resolveSeedEnv(env);
  const result = run(process.execPath, [path.join(scriptDir, 'seed-walk-pilot.mjs'), step], {env});
  if (result.status !== 0) throw new Error(`pilot ${step} failed`);
}

function stageSource(candidate) {
  const stage = mkdtempSync(path.join(tmpdir(), 'kinnso-pilot-release-'));
  const source = path.join(stage, 'source');
  const archive = path.join(stage, 'source.tar');
  mkdirSync(source, {recursive: true});
  const packed = run('git', ['archive', '--format=tar', '-o', archive, candidate], {capture: true});
  if (packed.status !== 0) throw new Error('git archive failed');
  const unpacked = run('tar', ['-xf', archive, '-C', source], {capture: true});
  if (unpacked.status !== 0) throw new Error('tar extraction failed');
  mkdirSync(path.join(source, '.vercel'), {recursive: true});
  copyFileSync(path.join(repoRoot, '.vercel', 'project.json'), path.join(source, '.vercel', 'project.json'));
  copyFileSync(path.join(repoRoot, '.gitignore'), path.join(source, '.vercelignore'));
  return source;
}

export function publicPreviewProfile(profile) {
  const key = profile.KINNSO_SUPABASE_PUBLISHABLE_KEY ?? '';
  let role;
  try { role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role; } catch {}
  if (!key.startsWith('sb_publishable_') && role !== 'anon') throw Error('A public Supabase key is required for preview deployment');
  const keys = ['KINNSO_SUPABASE_URL', 'KINNSO_SUPABASE_PUBLISHABLE_KEY', 'KINNSO_ENABLED_CAPABILITIES', 'KINNSO_WALK_SHOP_NOTES', 'KINNSO_ARTICLE_PILOT_MARKETS', 'KINNSO_WALK_NETWORK_DEMO'];
  return keys.filter(name => profile[name] !== undefined).map(name => `${name}=${profile[name]}`).join('\n') + '\n';
}

function deploy(candidate) {
  const source = stageSource(candidate);
  const publicProfile = path.join(path.dirname(source), 'preview-public.env');
  writeFileSync(publicProfile, publicPreviewProfile(readEnvFile(envFile)), {flag:'wx', mode:0o600});
  const result = run(process.execPath, [deployTool, 'deploy', source, '--pilot-env', publicProfile], {capture: true});
  const output = result.text;
  if (result.status !== 0) throw new Error('Protected pilot preview deployment failed');
  const url = output.match(/https:\/\/[a-z0-9-]+\.vercel\.app/)?.[0];
  if (!url) throw new Error('deploy did not report a preview URL');
  return url;
}

function inspect(url) {
  const result = run(process.execPath, [vercelCli, 'inspect', url, '--wait', '--timeout', '10m'], {capture: true});
  if (result.status !== 0) throw new Error(`preview did not become ready: ${result.text.trim().split('\n').slice(-4).join(' ')}`);
}

function accept(url) {
  const result = run(process.execPath, [acceptanceScript, '--origin', url, '--pilot', '--destinations', destinations], {capture: true});
  if (result.status !== 0) throw new Error(`pilot acceptance failed: ${result.text.trim().split('\n').slice(-6).join(' ')}`);
  return result.text.trim().split('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const status = prerequisiteStatus(options.tokenFile);
  const missing = missingPrerequisites(status, {apply: options.apply});
  const candidate = process.env.WALK_RELEASE_SHA ?? run('git', ['rev-parse','HEAD'], {capture:true}).text.trim();
  if (status.envFile) await verifyDatabase(readEnvFile(envFile),candidate,{token:locateToken(options.tokenFile)});
  if (!options.apply) {
    console.log(JSON.stringify({mode: 'check', ...status, ready: status.envFile && missing.length === 0, missing}, null, 2));
    if (!status.token) process.exitCode = 2;
    return;
  }
  if (!status.token) throw new Error(`Missing token: ${status.tokenError ?? `save it to ${defaultTokenFile}`}`);
  if (!status.deployTool) throw new Error(`Pilot deploy tool not found at ${deployTool}`);
  if (!status.envFile) {
    if (!options.orgId) throw new Error('Provisioning needs --org-id; run --check first to list organizations');
    const provisioned = run(process.execPath, [path.join(scriptDir, 'provision-pilot-backend.mjs'), '--apply', '--org-id', options.orgId]);
    if (provisioned.status !== 0) throw new Error('provisioning failed');
  }
  if (!status.envFile) await verifyDatabase(readEnvFile(envFile),candidate,{token:locateToken(options.tokenFile)});
  publicPreviewProfile(readEnvFile(envFile));
  console.log('provisioned pilot backend ready');
  seed('seed');
  seed('verify');
  console.log('pilot content seeded and verified');
  const url = deploy(candidate);
  console.log('deployed isolated preview at', url);
  inspect(url);
  const lines = accept(url);
  for (const line of lines) console.log(line);
  console.log(JSON.stringify({mode: 'apply', preview: url, accepted: lines}, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
