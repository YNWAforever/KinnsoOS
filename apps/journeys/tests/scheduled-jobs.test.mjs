import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SCHEDULED_JOBS, verifySchedules } from '../lib/ops/scheduled-jobs.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const config = JSON.parse(readFileSync(root + 'vercel.json', 'utf8'));

test('every checked provider cron is represented exactly once in the job registry', () => {
  assert.deepEqual(verifySchedules(config.crons), { missing: [], unknown: [], mismatched: [] });
  assert.equal(new Set(SCHEDULED_JOBS.map(job => job.id)).size, SCHEDULED_JOBS.length);
  assert.equal(new Set(SCHEDULED_JOBS.map(job => job.path)).size, SCHEDULED_JOBS.length);
});

test('every registered route exists and unscheduled jobs state why they are not activated', () => {
  for (const job of SCHEDULED_JOBS) {
    if (!job.webOnly) assert.ok(existsSync(root + 'app' + job.path + '/route.ts'), job.path);
    assert.ok(job.owner && job.runbook, job.id);
    if (job.status !== 'scheduled') assert.ok(job.reason, job.id);
    if (job.status === 'scheduled') assert.ok(job.schedule, job.id);
  }
});

test('registry verification detects missing, mismatched and unknown schedules', () => {
  assert.deepEqual(verifySchedules([{ path: '/api/cron/health-alert', schedule: '*/5 * * * *' }]), {
    missing: ['email_outbox'],
    unknown: [],
    mismatched: ['health_alert'],
  });
  assert.deepEqual(verifySchedules([
    ...config.crons,
    { path: '/api/cron/unregistered', schedule: '0 0 * * *' },
  ]).unknown, ['/api/cron/unregistered']);
});
