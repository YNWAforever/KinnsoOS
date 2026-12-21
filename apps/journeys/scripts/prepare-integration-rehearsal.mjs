import {randomBytes, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {integrationTargetPorts, verifyTestTarget} from './verify-test-target.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repository = path.resolve(app, '../..');
export const integrationPurpose = 'December 21 Journeys integration and internal dogfooding';
export const integrationPorts = Object.freeze([
  integrationTargetPorts.api,
  integrationTargetPorts.db,
  ...integrationTargetPorts.auxiliary,
].map(Number).sort((left, right) => left - right));
const projectPattern = /^kinnsoos-integration-[a-f0-9]{12}$/;
const apiOrigin = 'http://127.0.0.1:' + integrationTargetPorts.api;

function blocked(message) {
  throw new Error('BLOCKED: ' + message);
}

function role(key) {
  try {
    return JSON.parse(Buffer.from(String(key).split('.')[1], 'base64url').toString()).role;
  } catch {
    return null;
  }
}

export function remapIntegrationConfig(source, project) {
  if (!projectPattern.test(project)) blocked('integration project identity is invalid');
  if (!/^project_id = "kinnso-v3"$/m.test(source) || !/^port = 54421$/m.test(source)) {
    blocked('canonical local config required');
  }
  let section = '';
  const remapped = source.split(/\r?\n/).map(line => {
    if (line.startsWith('[')) section = line;
    if (line === 'project_id = "kinnso-v3"') return `project_id = "${project}"`;
    const port = line.match(/^(port|shadow_port) = (544\d\d)$/);
    if (port) return `${port[1]} = ${Number(port[2]) + 5200}`;
    if (section === '[db.seed]' && /^enabled =/.test(line)) return 'enabled = false';
    return line;
  }).join('\n');
  if (!new RegExp(`^port = ${integrationTargetPorts.api}$`, 'm').test(remapped) ||
      !new RegExp(`^port = ${integrationTargetPorts.db}$`, 'm').test(remapped) ||
      !new RegExp(`^shadow_port = ${integrationTargetPorts.auxiliary[0]}$`, 'm').test(remapped)) {
    blocked('integration ports were not applied');
  }
  return remapped;
}

export async function requireFreeIntegrationPorts(ports = integrationPorts) {
  for (const port of ports) {
    await new Promise((resolve, reject) => {
      const server = createServer();
      server.once('error', () => reject(new Error(`BLOCKED: integration port ${port} is occupied`)));
      server.listen(port, '127.0.0.1', () => server.close(resolve));
    });
  }
}

export function prepareIntegrationWorkdir({repository: root, project, migrations}) {
  if (!projectPattern.test(project)) blocked('integration project identity is invalid');
  const workdir = path.join(root, '.local-private', 'rehearsals', project);
  if (existsSync(workdir)) blocked('integration directory already exists');
  const source = readFileSync(path.join(root, 'supabase', 'config.toml'), 'utf8');
  mkdirSync(path.join(workdir, 'supabase', 'migrations'), {recursive: true});
  writeFileSync(path.join(workdir, 'OWNER.json'), JSON.stringify({
    project,
    purpose: integrationPurpose,
    repository: root,
    workdir,
  }, null, 2) + '\n', {flag: 'wx'});
  writeFileSync(path.join(workdir, 'supabase', 'config.toml'), remapIntegrationConfig(source, project), {flag: 'wx'});
  for (const name of migrations) {
    if (!/^\d{14}_[a-z0-9_]+\.sql$/.test(name)) blocked('migration name is invalid');
    writeFileSync(
      path.join(workdir, 'supabase', 'migrations', name),
      readFileSync(path.join(root, 'supabase', 'migrations', name)),
      {flag: 'wx'},
    );
  }
  return {project, workdir};
}

export function integrationTestEnvironment(status, project, workdir) {
  if (!projectPattern.test(project) || status?.API_URL !== apiOrigin || role(status.ANON_KEY) !== 'anon' || role(status.SERVICE_ROLE_KEY) !== 'service_role') {
    blocked('owned local status and test keys required');
  }
  return {
    KINNSO_TEST_TARGET: 'local',
    KINNSO_TEST_PROJECT: project,
    KINNSO_TEST_API_ORIGIN: apiOrigin,
    KINNSO_TEST_DB_CONTAINER: 'supabase_db_' + project,
    KINNSO_TEST_REHEARSAL_DIR: workdir,
    SUPABASE_URL: apiOrigin,
    SUPABASE_ANON_KEY: status.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
    KINNSO_ENVIRONMENT: 'local',
    KINNSO_SUPABASE_URL: apiOrigin,
    KINNSO_SUPABASE_PUBLISHABLE_KEY: status.ANON_KEY,
    KINNSO_APPROVED_SUPABASE_ORIGIN: apiOrigin,
    KINNSO_LEGACY_AUTH_ORIGIN: apiOrigin,
    KINNSO_ENABLED_CAPABILITIES: 'trips,bookmarks,media,sharing,creator,ops,merchant,notifications,agent,telemetry',
    KINNSO_MEDIA_RUNTIME: 'unified',
    KINNSO_SITE_URL: 'http://127.0.0.1:3495',
    KINNSO_CANONICAL_SOURCE_ORIGIN: 'https://remix-kinnso-web.vercel.app',
    KINNSO_SHARE_RECEIPT_ACTIVE_KEY: 'integration-local',
    KINNSO_SHARE_RECEIPT_KEYS: JSON.stringify({'integration-local': randomBytes(32).toString('base64')}),
  };
}

function cliPath() {
  const candidates = [
    path.join(repository, 'node_modules', 'supabase', 'dist', 'supabase.js'),
    path.join(app, 'node_modules', 'supabase', 'dist', 'supabase.js'),
  ];
  const found = candidates.find(candidate => existsSync(candidate));
  if (!found) blocked('pinned Supabase CLI is unavailable');
  return found;
}

export function redactIntegrationLog(value) {
  const secretValue = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|sb_(?:publishable|secret)_[A-Za-z0-9_-]+|postgres(?:ql)?:\/\/[^\s|]+/i;
  const secretLabel = /(?:publishable|secret|access[ _-]?key|anon[ _-]?key|service[ _-]?role|jwt[ _-]?secret|db[ _-]?url|(?:db[ _-]?)?password|token|api[ _-]?key)/i;
  return String(value ?? '').split(/\r?\n/).map(line =>
    secretValue.test(line) || secretLabel.test(line) ? '<redacted-secret-line>' : line).join('\n');
}

function dockerEnvironment(includeHost) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    includeHost ? !/^DOCKER_(?:HOST|CONTEXT|TLS|TLS_VERIFY|CERT_PATH)$/i.test(key) : !/^DOCKER_/i.test(key)));
  if (includeHost) env.DOCKER_HOST = localDockerHost();
  return env;
}

function runCli(args, logPath) {
  const cliHome = path.join(repository, '.local-private', 'supabase-home');
  mkdirSync(cliHome, {recursive: true});
  try {
    const output = execFileSync(process.execPath, [cliPath(), ...args], {
      cwd: repository,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...dockerEnvironment(true),
        HOME: cliHome,
        USERPROFILE: cliHome,
        SUPABASE_TELEMETRY_DISABLED: '1',
      },
    });
    writeFileSync(logPath, redactIntegrationLog(output));
    return output;
  } catch (error) {
    writeFileSync(logPath, redactIntegrationLog(String(error.stdout ?? '') + String(error.stderr ?? '')));
    blocked('integration stack command failed; diagnostic log retained privately');
  }
}

function localDockerHost() {
  const endpoint = execFileSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
  if (!/^(?:npipe:\/\/\/\/\.\/pipe\/(?:docker_engine|dockerDesktopLinuxEngine)|unix:\/\/\/var\/run\/docker\.sock)$/.test(endpoint)) {
    blocked('local Docker endpoint required');
  }
  return endpoint;
}

export async function provisionIntegrationTarget() {
  if (!existsSync(path.join(repository, 'pnpm-workspace.yaml'))) blocked('unified repository required');
  const envPath = path.join(app, '.env.test');
  if (existsSync(envPath)) blocked('existing local test environment must not be overwritten');
  await requireFreeIntegrationPorts();
  const migrations = readdirSync(path.join(repository, 'supabase', 'migrations'))
    .filter(name => /^\d{14}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  if (!migrations.length) blocked('candidate migrations are missing');
  const project = `kinnsoos-integration-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const {workdir} = prepareIntegrationWorkdir({repository, project, migrations});
  try {
    runCli(['start', '--workdir', workdir, '--yes'], path.join(workdir, 'start.log'));
    if (existsSync(path.join(workdir, 'supabase', '.temp', 'project-ref'))) blocked('integration stack must stay unlinked');
    const statusText = runCli(['status', '--workdir', workdir, '--output', 'json'], path.join(workdir, 'status.log'));
    const status = JSON.parse(statusText);
    const env = integrationTestEnvironment(status, project, workdir);
    const verified = verifyTestTarget(env, undefined, {
      worktreeRoot: repository,
      ambientEnv: dockerEnvironment(false),
    });
    if (verified.projectRef !== project || verified.apiOrigin !== apiOrigin || !verified.dockerHost) {
      blocked('verified integration target identity mismatch');
    }
    writeFileSync(envPath, Object.entries(env).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', {flag: 'wx', mode: 0o600});
    return {project, workdir, apiOrigin, dbContainer: verified.dbContainer, dockerHost: verified.dockerHost};
  } catch (error) {
    try {
      runCli(['stop', '--workdir', workdir, '--yes'], path.join(workdir, 'stop.log'));
    } catch {}
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await provisionIntegrationTarget();
  console.log(`Integration target provisioned: ${result.project} ${result.apiOrigin}`);
}
