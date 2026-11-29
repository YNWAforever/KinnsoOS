import test from 'node:test';
import assert from 'node:assert/strict';
import {publishedWalk, readAuthoredWalkTarget} from '../lib/walks/published-walk.ts';
import {publicWalkRows, readPublicWalks} from '../lib/walks/public-walks.ts';

const guideId = '11111111-1111-4111-8111-111111111111';
const creator = {id: '22222222-2222-4222-8222-222222222222', name: 'Authored author', handle: 'authored'};
const target = {id: 'creator-abcdef123456', locale: 'zh-hk'};
const env = {KINNSO_ENVIRONMENT: 'local', KINNSO_SUPABASE_URL: 'https://synthetic.supabase.co',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://synthetic.supabase.co', KINNSO_LEGACY_AUTH_ORIGIN: 'https://synthetic.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic'};
const stop = (id, title, position) => ({id, walkStopId: id, title, description: `Walk to ${title}.`, placeId: null,
  position, startMinuteOfDay: null, durationMinutes: null, source: null});
const guide = (version, stops) => ({kind: 'itinerary', id: guideId, title: 'Authored walk', destinationId: null, version,
  publishedAt: '2026-11-26T00:00:00Z', creator,
  days: [{id: 'day', offset: 0, title: 'Day', stops}]});
const [a, b, c] = [stop('visit-a', 'Gallery', 0), stop('visit-b', 'Park', 1), stop('visit-c', 'Museum', 2)];

test('authored walks keep one identity across rename and reorder without reviewed seed stops', () => {
  const before = publishedWalk(target, guide(1, [a, b, c]));
  const next = publishedWalk(target, guide(2, [
    {...c, title: 'Waterfront park', description: 'Use the upper promenade.', position: 0},
    {...b, position: 1},
    {...a, position: 2}]));
  assert.equal(before.id, target.id);
  assert.equal(before.locale, 'zh-hk');
  assert.ok(before.stops.every(item => item.id.startsWith(`stop:${guideId}:`)), before.stops.map(item => item.id).join(','));
  assert.deepEqual(next.stops.map(item => item.id), [c, b, a].map(item => `stop:${guideId}:${item.walkStopId}`));
  assert.deepEqual(next.stops.map(item => item.name), ['Waterfront park', 'Park', 'Gallery']);
  assert.equal(before.stops[0].reviewedId, undefined);
});

test('an incomplete authored guide never composes a walk', () => {
  assert.equal(publishedWalk(target, guide(1, [a, b])), null);
  assert.equal(publishedWalk(target, guide(1, [a, b, {...c, description: ' '}])), null);
});

test('the authored target resolves only the approval for its own locale', async () => {
  const binding = (patch = {}) => ({id: '55555555-5555-4555-8555-555555555555', walkId: target.id, destinationSlug: 'west-kowloon', locale: 'zh-hk', guideId,
    guideVersion: 1, approvedAt: '2026-11-26T00:00:00Z', ...patch});
  const transport = async () => Response.json(binding());
  assert.deepEqual(await readAuthoredWalkTarget(target.id, 'zh-hk', env, transport),
    {destinationSlug: 'west-kowloon', target: {...target, destinationSlug: 'west-kowloon', stops: []}});
  assert.equal(await readAuthoredWalkTarget(target.id, 'zh-tw', env, transport), null);
  assert.equal(await readAuthoredWalkTarget('not a walk id', 'zh-hk', env, transport), null);
  assert.equal(await readAuthoredWalkTarget(target.id, 'zh-hk', env, async () => Response.json(null)), null);
  assert.equal(await readAuthoredWalkTarget(target.id, 'zh-hk', env, async () => Response.json(binding({walkId: 'another-walk'}))), null);
});

test('public listing rows are strictly validated and deduplicated', () => {
  const row = {walkId: target.id, destinationSlug: 'west-kowloon', locale: 'zh-hk', guideId, guideVersion: 1,
    approvedAt: '2026-11-26T00:00:00Z'};
  assert.deepEqual(publicWalkRows([row]), [row]);
  assert.deepEqual(publicWalkRows([row], 'zh-hk', 'west-kowloon'), [row]);
  assert.equal(publicWalkRows([row], 'zh-tw'), null);
  assert.equal(publicWalkRows([row], 'zh-hk', 'another-destination'), null);
  for (const bad of [{...row, walkId: 'Bad Id'}, {...row, locale: 'en'}, {...row, guideId: 'nope'},
    {...row, guideVersion: 0}, {...row, approvedAt: 'not-a-date'}, {...row, extra: true}]) {
    assert.equal(publicWalkRows([bad]), null);
  }
  assert.equal(publicWalkRows([row, row]), null);
  assert.equal(publicWalkRows(Array.from({length: 51}, (_, i) => ({...row, walkId: `creator-${i}`}))), null);
});

test('the listing reader sends its filters and tolerates an undeployed backend', async () => {
  const row = {walkId: target.id, destinationSlug: 'west-kowloon', locale: 'zh-hk', guideId, guideVersion: 1,
    approvedAt: '2026-11-26T00:00:00Z'};
  let body = null;
  const ok = async (_input, init) => { body = JSON.parse(init.body); return Response.json([row]); };
  assert.deepEqual(await readPublicWalks('zh-hk', 'west-kowloon', env, ok), [row]);
  assert.deepEqual(body, {p_locale: 'zh-hk', p_destination_slug: 'west-kowloon'});
  assert.deepEqual(await readPublicWalks('zh-hk', null, env, async () => new Response(null, {status: 404})), []);
  await assert.rejects(() => readPublicWalks('zh-hk', null, env, async () => new Response('x', {status: 503})), /walk_list_unavailable/);
  await assert.rejects(() => readPublicWalks('zh-hk', null, env, async () => Response.json([{bad: true}])), /walk_list_schema/);
});
