import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {testTargetConfiguration, verifyTestTarget} from '../scripts/verify-test-target.mjs';
import {integrationFixture, rehearsalFixture, runtimeFixture} from './helpers/target-runtime.mjs';
import {
  integrationPorts,
  integrationPurpose,
  integrationTestEnvironment,
  prepareIntegrationWorkdir,
  redactIntegrationLog,
  remapIntegrationConfig,
  requireFreeIntegrationPorts,
} from '../scripts/prepare-integration-rehearsal.mjs';

const sourceConfig = `project_id = "kinnso-v3"
[api]
port = 54421
[db]
port = 54422
shadow_port = 54420
[db.pooler]
port = 54429
[db.seed]
enabled = true
[studio]
port = 54423
[inbucket]
port = 54424
[analytics]
port = 54427
`;

test('the integration profile is accepted only with its worktree marker and exact loopback ports', () => {
  const fixture = integrationFixture();
  try {
    const project = fixture.env.KINNSO_TEST_PROJECT;
    const valid = runtimeFixture(project, {apiPort: '59621', dbPort: '59622'});
    const result = verifyTestTarget(fixture.env, valid.run, {worktreeRoot: fixture.root, ambientEnv: {}});
    assert.equal(result.projectRef, project);
    assert.equal(result.apiOrigin, 'http://127.0.0.1:59621');
    assert.equal(result.dockerHost, 'unix:///var/run/docker.sock');
    assert.equal(result.identity.dbId, valid.containers[0].Id);
    assert.equal(JSON.stringify(result).includes('secret'), false);
    assert.equal(testTargetConfiguration(fixture.env, {worktreeRoot: fixture.root, ambientEnv: {}}).projectRef, project);
  } finally {
    fixture.cleanup();
  }
});

test('integration and rehearsal profiles cannot borrow each other ports or markers', () => {
  const integration = integrationFixture();
  const rehearsal = rehearsalFixture();
  try {
    assert.throws(() => testTargetConfiguration({
      ...integration.env,
      KINNSO_TEST_API_ORIGIN: 'http://127.0.0.1:59421',
      SUPABASE_URL: 'http://127.0.0.1:59421',
    }, {worktreeRoot: integration.root, ambientEnv: {}}), /BLOCKED/);
    assert.throws(() => testTargetConfiguration({
      ...rehearsal.env,
      KINNSO_TEST_API_ORIGIN: 'http://127.0.0.1:59621',
      SUPABASE_URL: 'http://127.0.0.1:59621',
    }, {worktreeRoot: rehearsal.root, ambientEnv: {}}), /BLOCKED/);
    const crossed = integrationFixture({purpose: 'December 15 Journeys traveller pilot local connected tests'});
    try {
      assert.throws(() => testTargetConfiguration(crossed.env, {worktreeRoot: crossed.root, ambientEnv: {}}), /BLOCKED/);
    } finally {
      crossed.cleanup();
    }
  } finally {
    integration.cleanup();
    rehearsal.cleanup();
  }
});

test('integration target checks reject wrong marker, port, owner, Docker routing and runtime identity', () => {
  const fixture = integrationFixture();
  try {
    const project = fixture.env.KINNSO_TEST_PROJECT;
    for (const change of [
      {KINNSO_TEST_REHEARSAL_DIR: undefined},
      {KINNSO_TEST_REHEARSAL_DIR: fixture.root},
      {KINNSO_TEST_API_ORIGIN: 'http://127.0.0.1:59622', SUPABASE_URL: 'http://127.0.0.1:59622'},
      {KINNSO_TEST_PROJECT: 'kinnsoos-integration-test', KINNSO_TEST_DB_CONTAINER: 'supabase_db_kinnsoos-integration-test'},
      {KINNSO_TEST_TARGET: 'hosted'},
      {DOCKER_HOST: 'tcp://remote.example:2376'},
      {DOCKER_CONTEXT: 'remote'},
      {DOCKER_CONFIG: 'elsewhere'},
      {NEXT_PUBLIC_SUPABASE_URL: 'https://production.example'},
    ]) {
      assert.throws(() => testTargetConfiguration({...fixture.env, ...change}, {worktreeRoot: fixture.root, ambientEnv: {}}), /BLOCKED/);
    }
    for (const mutateMarker of [
      marker => ({...marker, project: 'kinnsoos-integration-000000000000'}),
      marker => ({...marker, workdir: fixture.dir + '\\other'}),
      marker => ({...marker, repository: fixture.root + '\\other'}),
      marker => ({...marker, purpose: 'other integration'}),
      marker => ({...marker, extra: true}),
    ]) {
      const invalid = integrationFixture({mutateMarker});
      try {
        assert.throws(() => testTargetConfiguration(invalid.env, {worktreeRoot: invalid.root, ambientEnv: {}}), /BLOCKED/);
      } finally {
        invalid.cleanup();
      }
    }
    const wrongDatabasePort = runtimeFixture(project, {apiPort: '59621', dbPort: '59623'});
    assert.throws(() => verifyTestTarget(fixture.env, wrongDatabasePort.run, {worktreeRoot: fixture.root, ambientEnv: {}}), /BLOCKED/);
    const wrongGatewayPort = runtimeFixture(project, {apiPort: '59622', dbPort: '59622'});
    assert.throws(() => verifyTestTarget(fixture.env, wrongGatewayPort.run, {worktreeRoot: fixture.root, ambientEnv: {}}), /BLOCKED/);
    for (const dockerHost of ['ssh://remote.example', 'tcp://127.0.0.1:2375', 'unix:///tmp/docker-proxy.sock']) {
      const remote = runtimeFixture(project, {apiPort: '59621', dbPort: '59622', dockerHost});
      assert.throws(() => verifyTestTarget(fixture.env, remote.run, {worktreeRoot: fixture.root, ambientEnv: {}}), /BLOCKED/);
      assert.equal(remote.calls.length, 1);
    }
    for (const mutate of [
      runtime => { runtime.resources.network.Labels['com.supabase.cli.project'] = 'foreign'; },
      runtime => { runtime.resources.volume.Scope = 'global'; },
      runtime => { runtime.containers[0].State.Health.Status = 'unhealthy'; },
      runtime => { runtime.containers[2].Config.Labels['com.docker.compose.project'] = 'other'; },
      runtime => { runtime.containers[0].NetworkSettings.Ports['5432/tcp'].push({HostIp: '0.0.0.0', HostPort: '59623'}); },
      runtime => { runtime.setConfig(runtime.config().replace('/rest/v1/', '/other/')); },
      runtime => { runtime.containers[3].State.Running = false; },
    ]) {
      const unsafe = runtimeFixture(project, {apiPort: '59621', dbPort: '59622'});
      mutate(unsafe);
      assert.throws(() => verifyTestTarget(fixture.env, unsafe.run, {worktreeRoot: fixture.root, ambientEnv: {}}), /BLOCKED/);
    }
    for (const port of ['59620', '59623', '59624', '59627', '59629']) {
      const occupied = runtimeFixture(project, {
        apiPort: '59621',
        dbPort: '59622',
        auxiliaryOwners: {[port]: 'f'.repeat(64) + ' foreign\n'},
      });
      assert.throws(() => verifyTestTarget(fixture.env, occupied.run, {worktreeRoot: fixture.root, ambientEnv: {}}), /BLOCKED/);
    }
  } finally {
    fixture.cleanup();
  }
});

test('integration config remap uses only the 5962x ports and disables seed loading', () => {
  const remapped = remapIntegrationConfig(sourceConfig, 'kinnsoos-integration-0123456789ab');
  assert.match(remapped, /^project_id = "kinnsoos-integration-0123456789ab"$/m);
  assert.match(remapped, /^port = 59621$/m);
  assert.match(remapped, /^port = 59622$/m);
  assert.match(remapped, /^shadow_port = 59620$/m);
  assert.match(remapped, /^port = 59629$/m);
  assert.match(remapped, /^port = 59623$/m);
  assert.match(remapped, /^port = 59624$/m);
  assert.match(remapped, /^port = 59627$/m);
  assert.match(remapped, /\[db\.seed\]\nenabled = false/);
  assert.doesNotMatch(remapped, /5442\d/);
  assert.throws(() => remapIntegrationConfig(sourceConfig, 'kinnsoos-rehearsal-0123456789ab'), /BLOCKED/);
  assert.deepEqual(integrationPorts, [59620, 59621, 59622, 59623, 59624, 59627, 59629]);
  assert.equal(integrationPurpose, 'December 21 Journeys integration and internal dogfooding');
});

test('integration workdir creation writes only this worktree marker and refuses collisions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kinnso-integration-workdir-'));
  try {
    mkdirSync(join(root, 'supabase', 'migrations'), {recursive: true});
    writeFileSync(join(root, 'supabase', 'config.toml'), sourceConfig);
    writeFileSync(join(root, 'supabase', 'migrations', '20261220121000_guide_import_stop_identities.sql'), '-- fixture\n');
    const prepared = prepareIntegrationWorkdir({
      repository: root,
      project: 'kinnsoos-integration-abcdef123456',
      migrations: ['20261220121000_guide_import_stop_identities.sql'],
    });
    const marker = JSON.parse(readFileSync(join(prepared.workdir, 'OWNER.json'), 'utf8'));
    assert.deepEqual(Object.keys(marker).sort(), ['project', 'purpose', 'repository', 'workdir']);
    assert.equal(marker.project, 'kinnsoos-integration-abcdef123456');
    assert.equal(marker.purpose, integrationPurpose);
    assert.equal(marker.repository, root);
    assert.equal(marker.workdir, prepared.workdir);
    assert.match(readFileSync(join(prepared.workdir, 'supabase', 'config.toml'), 'utf8'), /port = 59621/);
    assert.equal(readFileSync(join(prepared.workdir, 'supabase', 'migrations', '20261220121000_guide_import_stop_identities.sql'), 'utf8'), '-- fixture\n');
    assert.throws(() => prepareIntegrationWorkdir({
      repository: root,
      project: 'kinnsoos-integration-abcdef123456',
      migrations: ['20261220121000_guide_import_stop_identities.sql'],
    }), /BLOCKED/);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('integration environment derivation rejects foreign status and never returns credential material in errors', () => {
  const status = {
    API_URL: 'http://127.0.0.1:59621',
    ANON_KEY: 'header.' + Buffer.from(JSON.stringify({role: 'anon'})).toString('base64url') + '.sig',
    SERVICE_ROLE_KEY: 'header.' + Buffer.from(JSON.stringify({role: 'service_role'})).toString('base64url') + '.sig',
  };
  const env = integrationTestEnvironment(status, 'kinnsoos-integration-abcdef123456', 'C:\\repo\\.local-private\\rehearsals\\kinnsoos-integration-abcdef123456');
  assert.equal(env.KINNSO_TEST_API_ORIGIN, status.API_URL);
  assert.equal(env.KINNSO_TEST_PROJECT, 'kinnsoos-integration-abcdef123456');
  assert.equal(env.SUPABASE_ANON_KEY, status.ANON_KEY);
  assert.throws(() => integrationTestEnvironment({...status, API_URL: 'http://127.0.0.1:59421'}, 'kinnsoos-integration-abcdef123456', 'C:\\repo'), /BLOCKED/);
  assert.throws(() => integrationTestEnvironment({...status, ANON_KEY: status.SERVICE_ROLE_KEY}, 'kinnsoos-integration-abcdef123456', 'C:\\repo'), error => /BLOCKED/.test(error.message) && !error.message.includes(status.SERVICE_ROLE_KEY));
});

test('occupied integration ports fail closed without touching another listener', async () => {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  try {
    await assert.rejects(() => requireFreeIntegrationPorts([port]), new RegExp(`BLOCKED: integration port ${port} is occupied`));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('integration setup logs never persist JWTs or secret JSON fields', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature';
  const output = `API URL: http://127.0.0.1:59621
anon key: ${jwt}
service_role key: ${jwt}
│ Publishable │ sb_publishable_abcdef123456 │
│ Secret      │ sb_secret_abcdef123456      │
│ Access Key  │ 0123456789abcdef0123456789abcdef │
│ Secret Key  │ fedcba9876543210fedcba9876543210 │
│ S3 Access Key │ 0123456789abcdef0123456789abcdef │
│ S3 Secret Key │ fedcba9876543210fedcba9876543210 │
│ URL         │ postgresql://postgres:postgres@127.0.0.1:59622/postgres │
"S3_ACCESS_KEY": "0123456789abcdef0123456789abcdef"
"S3_SECRET_KEY": "fedcba9876543210fedcba9876543210"
"DB_PASSWORD": "local-secret"
{"ANON_KEY":"${jwt}","SERVICE_ROLE_KEY":"${jwt}","JWT_SECRET":"local-secret","API_URL":"http://127.0.0.1:59621"}`;
  const redacted = redactIntegrationLog(output);
  assert.equal(redacted.includes(jwt), false);
  assert.equal(redacted.includes('local-secret'), false);
  assert.equal(redacted.includes('sb_publishable_abcdef123456'), false);
  assert.equal(redacted.includes('sb_secret_abcdef123456'), false);
  assert.equal(redacted.includes('0123456789abcdef0123456789abcdef'), false);
  assert.equal(redacted.includes('fedcba9876543210fedcba9876543210'), false);
  assert.equal(redacted.includes('postgres:postgres@'), false);
  assert.match(redacted, /API URL: http:\/\/127\.0\.0\.1:59621/);
  assert.equal(redacted.split('\n').filter(line => line === '<redacted-secret-line>').length >= 7, true);
});
