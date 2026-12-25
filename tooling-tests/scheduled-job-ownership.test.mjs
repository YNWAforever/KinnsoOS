import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { SCHEDULED_JOBS, verifyLegacySchedules, verifySchedules } from '../apps/journeys/lib/ops/scheduled-jobs.ts';

const configuration = app => JSON.parse(readFileSync(new URL(`../apps/${app}/vercel.json`, import.meta.url), 'utf8'));
const empty = { missing: [], unknown: [], mismatched: [] };
const journeys = configuration('journeys').crons;
const web = configuration('web').crons;

test('every cron route and schedule has exactly one checked deployment owner or explicit hold', () => {
  assert.deepEqual(verifySchedules(journeys), empty);
  assert.deepEqual(verifyLegacySchedules(web), empty);
  assert.equal(new Set([...journeys, ...web].map(entry => entry.path)).size, journeys.length + web.length);
  for (const app of ['journeys', 'web']) {
    const routes = new URL(`../apps/${app}/app/api/cron/`, import.meta.url);
    const actual = readdirSync(routes, { withFileTypes: true }).filter(entry =>
      entry.isDirectory() && existsSync(new URL(`${entry.name}/route.ts`, routes)))
      .map(entry => `/api/cron/${entry.name}`).sort();
    const expected = SCHEDULED_JOBS.filter(job => app === 'journeys' ? !job.webOnly : job.webOnly || job.status === 'handoff')
      .map(job => job.path).sort();
    assert.deepEqual(actual, expected, app);
  }
  for (const job of SCHEDULED_JOBS) {
    assert.ok(existsSync(new URL(`../${job.runbook}`, import.meta.url)), job.id);
  }
});

test('rejects double ownership, dropped legacy jobs and unintended activation', () => {
  assert.deepEqual(verifySchedules([...journeys, web[0]]).mismatched, ['travelpayouts_sync']);
  assert.deepEqual(verifyLegacySchedules([...web, journeys[0]]).mismatched, ['health_alert']);
  assert.deepEqual(verifyLegacySchedules(web.slice(1)).missing, ['travelpayouts_sync']);
  assert.deepEqual(verifyLegacySchedules([...web, web[0]]).missing, ['travelpayouts_sync']);
  assert.deepEqual(verifyLegacySchedules([{ ...web[0], schedule: '30 3 * * *' }, web[1]]).mismatched, ['travelpayouts_sync']);
  const held = { path: '/api/cron/payment-expiry', schedule: '*/15 * * * *' };
  assert.deepEqual(verifySchedules([...journeys, held]).mismatched, ['payment_expiry']);
  assert.deepEqual(verifyLegacySchedules([...web, held]).mismatched, ['payment_expiry']);
  const webHeld = { path: '/api/cron/booking-reservation-expire', schedule: '*/15 * * * *' };
  assert.deepEqual(verifySchedules([...journeys, webHeld]).mismatched, ['booking_reservation_expiry']);
  assert.deepEqual(verifyLegacySchedules([...web, webHeld]).mismatched, ['booking_reservation_expiry']);
});
