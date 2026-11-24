import test from 'node:test';
import assert from 'node:assert/strict';
import { readDestinationWalk } from '../lib/walks/destination-walks.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
const creatorId = '22222222-2222-4222-8222-222222222222';
const guideId = '11111111-1111-4111-8111-111111111111';
const slug = 'west-kowloon';
const backend = { KINNSO_ENVIRONMENT: 'local', KINNSO_SUPABASE_URL: 'https://synthetic.supabase.co',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://synthetic.supabase.co', KINNSO_LEGACY_AUTH_ORIGIN: 'https://synthetic.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic', KINNSO_DESTINATION_WALKS: 'true' };
const binding = (patch = {}) => ({ walkId:'west-kowloon-waterfront', destinationSlug:slug, locale:'zh-hk', guideId, guideVersion:2,
  approvedAt:'2026-11-22T00:00:00Z', ...patch });
const guideRecord = () => ({ kind:'itinerary', id:guideId, title:'Harbour walk', destinationId:null, version:2,
  publishedAt:'2026-11-22T00:00:00Z', creator:{ id:creatorId, name:'Test author', handle:'author' },
  days:[{ id:'day', offset:0, title:'Day', stops:['Gallery','Park','Museum'].map((title,position)=>({ id:`stop-${position}`,
    title, description:`Walk to ${title}.`, placeId:null, position, startMinuteOfDay:null, durationMinutes:null, source:null })) }] });
function transport(overrides = {}) {
  return async (input, init) => {
    const path = new URL(input).pathname;
    if (overrides[path]) return overrides[path](init?.body ? JSON.parse(init.body) : null);
    if (path === '/rest/v1/rpc/get_kinnso_walk_publication') return Response.json(binding());
    if (path === '/rest/v1/rpc/kinnso_guide') return Response.json(guideRecord());
    if (path === '/rest/v1/creators') return Response.json([{ id:creatorId }]);
    if (path === '/rest/v1/guides') return Response.json([{ id:guideId, title:'Harbour walk', creator_name:'Test author',
      creator_handle:'author', creator_id:creatorId, published_at:'2026-11-22T00:00:00Z', cover_url:null }]);
    if (path === '/rest/v1/rpc/get_kinnso_walk_shop_notes') return Response.json([]);
    throw new Error('unexpected request ' + path);
  };
}

test('the destination page omits the walk while the pilot flag is off', async () => {
  const { KINNSO_DESTINATION_WALKS, ...off } = backend;
  void KINNSO_DESTINATION_WALKS;
  assert.deepEqual(await readDestinationWalk(slug, 'zh-HK', off, transport()), { status:'omitted' });
});

test('only an approval naming this destination composes its walk', async () => {
  const ready = await readDestinationWalk(slug, 'zh-HK', backend, transport());
  assert.equal(ready.status, 'ready');
  assert.equal(ready.walk.credit.guideId, guideId);
  assert.equal(ready.walk.credit.version, 2);
  assert.deepEqual(ready.walk.stops.map(stop => stop.name), ['Gallery','Park','Museum']);
  assert.deepEqual(await readDestinationWalk('another-destination', 'zh-HK', backend, transport()), { status:'omitted' });
  assert.deepEqual(await readDestinationWalk(slug, 'en', backend, transport()), { status:'omitted' });
  process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
  try {
    // An enabled plan with another destination still refuses a binding that names a different route.
    assert.deepEqual(await readDestinationWalk('dadaocheng', 'zh-tw', backend, transport()), { status:'empty' });
  } finally {
    delete process.env.KINNSO_WALK_NETWORK_DEMO;
  }
});

test('a stale approval, missing approval or failed read never renders the walk', async () => {
  assert.deepEqual(await readDestinationWalk(slug, 'zh-HK', backend,
    transport({ '/rest/v1/rpc/get_kinnso_walk_publication': () => Response.json(binding({ guideVersion:1 })) })), { status:'empty' });
  assert.deepEqual(await readDestinationWalk(slug, 'zh-HK', backend,
    transport({ '/rest/v1/rpc/get_kinnso_walk_publication': () => Response.json(null) })), { status:'empty' });
  assert.deepEqual(await readDestinationWalk(slug, 'zh-HK', backend,
    transport({ '/rest/v1/rpc/get_kinnso_walk_publication': () => new Response(null, { status:503 }) })), { status:'unavailable' });
  assert.deepEqual(await readDestinationWalk(slug, 'zh-tw', backend, transport()), { status:'omitted' });
  assert.deepEqual(await readDestinationWalk(slug, 'en', backend, transport()), { status:'omitted' });
});
