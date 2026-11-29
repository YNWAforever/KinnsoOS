import test from 'node:test';
import assert from 'node:assert/strict';
import {branchLinks, branchNoteFields, linkedWalkPreviews, merchantWalkOptions} from '../lib/walks/merchant-walk-options.ts';
import {enabledPilotPlans} from '../lib/walks/plans.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW,SG';
process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
const env = {KINNSO_ENVIRONMENT: 'local'};
const ready = plan => ({state: 'ready', walk: {id: plan.id, locale: plan.locale, title: plan.title,
  stops: plan.stops.map(stop => ({id: stop.id, name: stop.name, detail: stop.detail}))}});

test('linked previews resolve each linked walk once and isolate an unavailable route', async () => {
  const calls = [];
  const read = async plan => {
    calls.push(plan.id);
    return plan.id === 'xinyi-taipei-101' ? {state: 'unavailable'} : ready(plan);
  };
  const {previews, unavailable} = await linkedWalkPreviews([
    {walkId: 'west-kowloon-waterfront', stopId: 'm-plus'},
    {walkId: 'west-kowloon-waterfront', stopId: 'art-park'},
    {walkId: 'xinyi-taipei-101', stopId: 'xinyi'},
  ], env, read);

  // Two routes, three links: the shared walk is read once, not once per link.
  assert.deepEqual(calls.sort(), ['west-kowloon-waterfront', 'xinyi-taipei-101']);
  assert.deepEqual(previews.map(preview => preview.stopId), ['m-plus', 'art-park']);
  assert.ok(previews.every(preview => preview.walkId === 'west-kowloon-waterfront' && preview.destinationSlug === 'west-kowloon'));
  assert.deepEqual(unavailable, ['xinyi-taipei-101']);
});

test('a reader that throws or a disabled market never hides the branch note', async () => {
  const broken = await linkedWalkPreviews([{walkId: 'west-kowloon-waterfront', stopId: 'm-plus'}], env, async () => { throw Error('route down'); });
  assert.deepEqual(broken.previews, []);
  assert.deepEqual(broken.unavailable, ['west-kowloon-waterfront']);

  let reads = 0;
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'TW';
  try {
    const disabled = await linkedWalkPreviews([{walkId: 'west-kowloon-waterfront', stopId: 'm-plus'}], env,
      async () => { reads++; return {state: 'unavailable'}; });
    // A route that is not enabled for this deployment is not an outage.
    assert.deepEqual(disabled, {previews: [], unavailable: []});
    assert.equal(reads, 0);
  } finally {
    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW,SG';
  }
});

test('a link to a stop the walk no longer contains is skipped without claiming a route outage', async () => {
  const result = await linkedWalkPreviews([{walkId: 'west-kowloon-waterfront', stopId: 'removed-stop'}], env, ready);
  assert.deepEqual(result, {previews: [], unavailable: []});
});

test('the linking picker is bounded, paged and never reads the whole catalogue', async () => {
  const calls = [];
  const read = async plan => { calls.push(plan.id); return ready(plan); };
  const total = enabledPilotPlans().length;
  let page = await merchantWalkOptions({limit: 2}, env, read);
  let seen = page.options.length;
  assert.equal(seen, 2);
  assert.equal(calls.length, 2);
  assert.ok(page.nextCursor);
  while (page.nextCursor) {
    page = await merchantWalkOptions({limit: 2, cursor: page.nextCursor}, env, read);
    seen += page.options.length;
    assert.ok(page.options.length <= 2);
  }
  assert.equal(seen, total);
  // Every page read only what it returned, never the whole catalogue at once.
  assert.equal(calls.length, total);

  // The page size is clamped, so a caller cannot ask for the whole catalogue in one request.
  const clamped = await merchantWalkOptions({limit: 100}, env, async plan => ready(plan));
  assert.ok(clamped.options.length <= 10);
  assert.equal((await merchantWalkOptions({limit: 0}, env, async plan => ready(plan))).options.length, 1);
});

test('the picker filters by destination without resolving other destinations', async () => {
  const calls = [];
  const page = await merchantWalkOptions({destination: 'xinyi', limit: 5}, env, async plan => {
    calls.push(plan); return ready(plan);
  });
  // Both Xinyi routes are offered; no other destination is read.
  assert.deepEqual(page.options.map(option => option.walkId), ['xinyi-taipei-101', 'xinyi-city-hall-walk']);
  assert.deepEqual(calls.map(plan => plan.id), ['xinyi-taipei-101', 'xinyi-city-hall-walk']);
  assert.equal(page.nextCursor, null);
  assert.deepEqual((await merchantWalkOptions({destination: 'not-a-walk'}, env, async plan => ready(plan))), {options: [], nextCursor: null});
});

test('an unavailable route is offered as unavailable while other stops stay linkable', async () => {
  const page = await merchantWalkOptions({limit: 5}, env, async plan =>
    plan.id === 'xinyi-taipei-101' ? {state: 'unavailable'} : ready(plan));
  const down = page.options.find(option => option.walkId === 'xinyi-taipei-101');
  assert.equal(down.unavailable, true);
  assert.deepEqual(down.stops, []);
  assert.equal(down.title, '從捷運走到台北 101');
  assert.ok(page.options.some(option => option.walkId === 'west-kowloon-waterfront' && option.stops.length === 3));
});

test('stored branch links stay readable, including legacy quoted stop keys', () => {
  const legacy = JSON.stringify(['guide', 'name', '舊站']);
  assert.deepEqual(branchLinks([{walkId: 'west-kowloon-waterfront', stopId: legacy}]), [{walkId: 'west-kowloon-waterfront', stopId: legacy}]);
  assert.deepEqual(branchLinks([]), []);
  assert.deepEqual(branchLinks(null), []);
  assert.equal(branchLinks([{walkId: 'Bad Walk', stopId: 'm-plus'}]), null);
  assert.equal(branchLinks([{walkId: 'west-kowloon-waterfront', stopId: 'x'.repeat(201)}]), null);
  assert.equal(branchLinks([{walkId: 'west-kowloon-waterfront', stopId: 'a\u0000b'}]), null);
  assert.equal(branchLinks(Array.from({length: 21}, () => ({walkId: 'west-kowloon-waterfront', stopId: 'm-plus'}))), null);
});

test('one branch note payload is validated without inventing values', () => {
  const links = [{walkId: 'west-kowloon-waterfront', stopId: 'm-plus'}];
  assert.deepEqual(branchNoteFields({revision: 2, note: '請使用側門。', expiresAt: '2030-05-01T04:00:00.000Z', links}),
    {revision: 2, note: '請使用側門。', expiresAt: '2030-05-01T04:00:00.000Z', links});
  assert.deepEqual(branchNoteFields({revision: 0, note: null, expiresAt: null, links: []}), {revision: 0, note: null, expiresAt: null, links: []});
  for (const bad of [null, {}, {revision: -1, note: null, expiresAt: null}, {revision: 1, note: '', expiresAt: null},
    {revision: 1, note: 'x', expiresAt: 'not-a-date'}, {revision: 1, links: 'nope'}]) {
    assert.equal(branchNoteFields(bad), null);
  }
});

const authoredRow = {walkId: 'creator-abcdef123456', destinationSlug: 'west-kowloon', locale: 'zh-hk',
  guideId: '11111111-1111-4111-8111-111111111111', guideVersion: 1, approvedAt: '2026-11-26T00:00:00Z'};
const authoredRead = async target => ({state: 'ready', walk: {id: target.id, locale: target.locale,
  title: target.id === 'creator-abcdef123456' ? '西九創作散步' : '創作路線',
  stops: [{id: 'stop:guide:a', name: '第一站', detail: 'Walk in.'}]}});

test('the picker offers approved creator walks for the destination without duplicating reviewed ids', async () => {
  const listCalls = [];
  const list = async (locale, destination) => {
    listCalls.push([locale, destination]);
    return locale === 'zh-hk'
      ? [authoredRow, {walkId: 'west-kowloon-waterfront'}]
      : [{...authoredRow, walkId: 'creator-tw-abcdef', locale: 'zh-tw', destinationSlug: 'west-kowloon'}];
  };
  const page = await merchantWalkOptions({destination: 'west-kowloon', limit: 10}, env, authoredRead, list);
  assert.deepEqual(listCalls, [['zh-hk', 'west-kowloon'], ['zh-tw', 'west-kowloon']]);
  assert.deepEqual(page.options.map(option => option.walkId),
    ['west-kowloon-waterfront', 'west-kowloon-sculpture-walk', 'creator-abcdef123456', 'creator-tw-abcdef']);
  const authored = page.options.find(option => option.walkId === 'creator-abcdef123456');
  assert.deepEqual(authored, {walkId: 'creator-abcdef123456', destinationSlug: 'west-kowloon', title: '西九創作散步',
    unavailable: false, stops: [{id: 'stop:guide:a', name: '第一站'}]});
});

test('an unavailable creator walk is offered as unavailable and a listing outage keeps reviewed routes', async () => {
  const down = await merchantWalkOptions({destination: 'west-kowloon', limit: 10}, env,
    async target => target.id.startsWith('creator-') ? {state: 'unavailable'} : authoredRead(target),
    async () => [authoredRow]);
  assert.equal(down.options.find(option => option.walkId === 'creator-abcdef123456').unavailable, true);
  assert.equal(down.options.find(option => option.walkId === 'creator-abcdef123456').title, 'creator-abcdef123456');

  const outage = await merchantWalkOptions({destination: 'west-kowloon', limit: 10}, env, authoredRead,
    async () => { throw Error('listing down'); });
  assert.deepEqual(outage.options.map(option => option.walkId), ['west-kowloon-waterfront', 'west-kowloon-sculpture-walk']);
});

test('pagination spans reviewed and creator walks and reads only the returned page', async () => {
  const calls = [];
  const read = async target => { calls.push(target.id); return authoredRead(target); };
  const list = async () => [authoredRow];
  const ids = [];
  let page = await merchantWalkOptions({destination: 'west-kowloon', limit: 2}, env, read, list);
  ids.push(...page.options.map(option => option.walkId));
  while (page.nextCursor) {
    page = await merchantWalkOptions({destination: 'west-kowloon', limit: 2, cursor: page.nextCursor}, env, read, list);
    ids.push(...page.options.map(option => option.walkId));
  }
  assert.deepEqual(ids, ['west-kowloon-waterfront', 'west-kowloon-sculpture-walk', 'creator-abcdef123456']);
  assert.equal(calls.length, ids.length);
});

test('a linked creator walk resolves its approval and stop position without a registry plan', async () => {
  const publicationCalls = [];
  const result = await linkedWalkPreviews([{walkId: 'creator-abcdef123456', stopId: 'stop:guide:b'}], env,
    async target => ({state: 'ready', walk: {id: target.id, locale: target.locale, title: '創作者路線',
      stops: [{id: 'stop:guide:a', name: '第一站', detail: 'A'}, {id: 'stop:guide:b', name: '第二站', detail: 'B'}]}}),
    async walk => { publicationCalls.push(walk.id); return {...authoredRow, walkId: walk.id, destinationSlug: 'west-kowloon'}; });
  assert.deepEqual(publicationCalls, ['creator-abcdef123456']);
  assert.deepEqual(result, {previews: [{walkId: 'creator-abcdef123456', stopId: 'stop:guide:b',
    destinationSlug: 'west-kowloon', title: '創作者路線', position: 2, name: '第二站', detail: 'B'}], unavailable: []});
});

test('a revoked creator link is skipped and an approval read failure is its own outage', async () => {
  assert.deepEqual(await linkedWalkPreviews([{walkId: 'creator-gone', stopId: 'stop:guide:a'}], env,
    async () => ({state: 'unavailable'}), async () => null), {previews: [], unavailable: []});
  assert.deepEqual(await linkedWalkPreviews([{walkId: 'creator-down', stopId: 'stop:guide:a'}], env,
    async () => ({state: 'unavailable'}), async () => { throw Error('down'); }),
    {previews: [], unavailable: ['creator-down']});
});
