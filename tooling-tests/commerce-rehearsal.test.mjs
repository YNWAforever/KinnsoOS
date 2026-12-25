import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/rehearse-commerce-local.mjs', import.meta.url));
const blocked = (env, reason) => {
  const result = spawnSync(process.execPath, [script], {
    env: { ...process.env, BOOKING_LIVE: 'false', KINNSO_PAYMENTS_ENABLED: 'false', DOCKER_HOST: '', ...env },
    encoding: 'utf8', timeout: 10000,
  });
  assert.equal(result.error, undefined);
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, reason);
};

test('commerce rehearsal refuses to touch Docker while the Web booking switch is on', () => {
  blocked({ BOOKING_LIVE: 'true' }, /Explicitly set BOOKING_LIVE=false/);
});

test('commerce rehearsal requires the separate payments switch to be off', () => {
  blocked({ KINNSO_PAYMENTS_ENABLED: 'true' }, /Explicitly set KINNSO_PAYMENTS_ENABLED=false/);
});

test('commerce rehearsal rejects an explicit Docker host override before opening the workspace', () => {
  blocked({ DOCKER_HOST: 'tcp://stage6-test.invalid:2375' }, /not a DOCKER_HOST override/);
});
