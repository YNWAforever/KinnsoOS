import test from 'node:test';
import assert from 'node:assert/strict';
import {
  markets, seedPlan, guideIds, deterministicUuid, guidePayload, resolveSeedEnv, readEnvFor, pilotSeedTarget, creatorHandle,
} from '../scripts/seed-walk-pilot.mjs';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW,SG';
const target = {KINNSO_TEST_DB_CONTAINER: 'supabase_db_kinnsoos-pilot-20261013',
  SUPABASE_URL: 'http://127.0.0.1:58421', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service'};

test('the seed plan covers every pilot route with stable guide identities', () => {
  const plan = seedPlan();
  // Two routes share a destination in each pilot city, so the seed must keep them distinct.
  assert.deepEqual(plan.map(entry => [entry.market.locale, entry.market.destinationSlug]),
    [['zh-hk', 'west-kowloon'], ['zh-hk', 'west-kowloon'], ['zh-hk', 'central-mid-levels'],
      ['zh-tw', 'xinyi'], ['zh-tw', 'xinyi'], ['zh-tw', 'dadaocheng'], ['zh-hk', 'marina-bay']]);
  for (const entry of plan) {
    assert.equal(entry.plan.stops.length, 3);
    assert.match(entry.guideId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.equal(guideIds[entry.plan.id], entry.guideId);
    assert.ok(entry.destinationName.includes('合成'));
  }
  assert.equal(new Set(plan.map(entry => entry.guideId)).size, plan.length);
});

test('a guide payload mirrors the reviewed walk stops exactly', () => {
  for (const {plan, destinationName} of seedPlan()) {
    const payload = guidePayload(plan, destinationName);
    const stops = payload.content.days[0].stops;
    assert.equal(payload.title, plan.title);
    assert.equal(payload.city, destinationName);
    assert.deepEqual(stops.map(stop => stop.title), plan.stops.map(stop => stop.name));
    assert.deepEqual(stops.map(stop => stop.description), plan.stops.map(stop => stop.detail));
    assert.ok(stops.every(stop => stop.placeId === null && stop.startMinuteOfDay === null));
  }
  assert.equal(guidePayload(seedPlan()[0].plan).city, 'Synthetic pilot');
});

test('deterministic uuids are stable and well formed', () => {
  assert.equal(deterministicUuid('zh-hk'), deterministicUuid('zh-hk'));
  assert.notEqual(deterministicUuid('zh-hk'), deterministicUuid('zh-tw'));
  assert.match(deterministicUuid('anything'), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/);
});

test('seeding refuses a remote or incomplete target', () => {
  assert.deepEqual(resolveSeedEnv(target), {url: target.SUPABASE_URL, serviceKey: 'service', anonKey: 'anon', pilot: false});
  assert.throws(() => resolveSeedEnv({...target, SUPABASE_SERVICE_ROLE_KEY: undefined}), /BLOCKED/);
  assert.throws(() => resolveSeedEnv({...target, SUPABASE_URL: 'https://abcdefgh.supabase.co'}), /BLOCKED/);
  assert.throws(() => resolveSeedEnv({...target, KINNSO_TEST_DB_CONTAINER: 'postgres'}), /BLOCKED/);
  assert.equal(markets.length, 7);
  assert.equal(readEnvFor('http://127.0.0.1:58421', 'anon').KINNSO_SUPABASE_PUBLISHABLE_KEY, 'anon');
});

test('the cloud pilot needs both switches and exactly its declared project', () => {
  const ref = 'abcdefghijklmnopqrst';
  const pilot = {...target, KINNSO_PILOT_SEED: 'true', KINNSO_PILOT_ALLOW_REMOTE: 'true',
    KINNSO_PILOT_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`};
  assert.deepEqual(pilotSeedTarget(target), null);
  assert.deepEqual(pilotSeedTarget({...pilot, KINNSO_PILOT_ALLOW_REMOTE: 'false'}), null);
  assert.deepEqual(resolveSeedEnv(pilot), {url: `https://${ref}.supabase.co`, serviceKey: 'service', anonKey: 'anon', pilot: true});
  assert.throws(() => pilotSeedTarget({...pilot, KINNSO_PILOT_PROJECT_REF: 'short'}), /KINNSO_PILOT_PROJECT_REF/);
  assert.throws(() => pilotSeedTarget({...pilot, SUPABASE_URL: 'https://otherprojectref00000.supabase.co'}), /declared project/);
  assert.throws(() => pilotSeedTarget({...pilot, SUPABASE_URL: 'http://abcdefghijklmnopqrst.supabase.co'}), /declared project/);
  assert.throws(() => pilotSeedTarget({...pilot, SUPABASE_SERVICE_ROLE_KEY: undefined}), /SUPABASE_SERVICE_ROLE_KEY/);
});
test('each route gets a unique creator handle inside one market', () => {
  const handles = seedPlan().map(entry => creatorHandle(entry.plan));
  assert.equal(new Set(handles).size, handles.length);
  assert.ok(handles.every(handle => /^[a-z0-9-]{3,32}$/.test(handle)));
  assert.equal(creatorHandle(seedPlan()[0].plan), creatorHandle(seedPlan()[0].plan));
});
