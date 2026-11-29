import test from 'node:test';
import assert from 'node:assert/strict';
import { readDestinationWalk, readDestinationWalks } from '../lib/walks/destination-walks.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
const creatorId = '22222222-2222-4222-8222-222222222222';
const guideId = '11111111-1111-4111-8111-111111111111';
const slug = 'west-kowloon';
const backend = { KINNSO_ENVIRONMENT: 'local', KINNSO_SUPABASE_URL: 'https://synthetic.supabase.co',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://synthetic.supabase.co', KINNSO_LEGACY_AUTH_ORIGIN: 'https://synthetic.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic', KINNSO_DESTINATION_WALKS: 'true' };
const binding = (patch = {}) => ({ id:'44444444-4444-4444-8444-444444444444', walkId:'west-kowloon-waterfront', destinationSlug:slug, locale:'zh-hk', guideId, guideVersion:2,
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
  assert.equal(ready.walk.publicationId, binding().id);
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

const creator2 = '33333333-3333-4333-8333-333333333333';
const guide2 = '44444444-4444-4444-8444-444444444444';
const guideRecord2 = () => ({ ...guideRecord(), id: guide2, title: 'Sculpture walk', version: 1,
  creator: { id: creator2, name: 'Second author', handle: 'author2' },
  days: [{ id: 'day', offset: 0, title: 'Day', stops: ['North bank', 'Sculpture garden', 'Promenade'].map((title, position) => ({
    id: `sculpture-${position}`, title, description: `Walk to ${title}.`, placeId: null, position,
    startMinuteOfDay: null, durationMinutes: null, source: null })) }] });

/** Two approved walks for the same destination, each with its own creator and guide. */
function twoWalksTransport(overrides = {}) {
  return async (input, init) => {
    const url = new URL(input);
    const body = init?.body ? JSON.parse(init.body) : null;
    const path = url.pathname;
    if (overrides[path]) return overrides[path](body, url);
    if (path === '/rest/v1/rpc/get_kinnso_walk_publication') {
      return Response.json(body.p_walk_id === 'west-kowloon-sculpture-walk'
        ? binding({ walkId: 'west-kowloon-sculpture-walk', guideId: guide2, guideVersion: 1 })
        : binding());
    }
    if (path === '/rest/v1/rpc/kinnso_guide') {
      return Response.json(body.p_guide_id === guide2 ? guideRecord2() : guideRecord());
    }
    if (path === '/rest/v1/creators') {
      const wanted = (url.searchParams.get('id') ?? '').replace(/^in\.\((.*)\)$/, '$1').split(',');
      return Response.json([creatorId, creator2].filter(id => wanted.includes(id)).map(id => ({ id })));
    }
    if (path === '/rest/v1/guides') {
      const id = url.searchParams.get('id')?.replace('eq.', '');
      return Response.json([id === guide2
        ? { id: guide2, title: 'Sculpture walk', creator_name: 'Second author', creator_handle: 'author2',
          creator_id: creator2, published_at: '2026-11-22T00:00:00Z', cover_url: null }
        : { id: guideId, title: 'Harbour walk', creator_name: 'Test author', creator_handle: 'author',
          creator_id: creatorId, published_at: '2026-11-22T00:00:00Z', cover_url: null }]);
    }
    if (path === '/rest/v1/rpc/get_kinnso_walk_shop_notes') return Response.json([]);
    throw new Error('unexpected request ' + path);
  };
}

test('two approved routes on one destination are both discoverable, and one failing route does not hide the other', async () => {
  process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
  try {
    const both = await readDestinationWalks(slug, 'zh-HK', backend, twoWalksTransport());
    assert.equal(both.status, 'ready');
    assert.deepEqual(both.walks.map(walk => walk.id), ['west-kowloon-waterfront', 'west-kowloon-sculpture-walk']);
    assert.deepEqual(both.walks.map(walk => walk.credit?.guideId), [guideId, guide2]);
    assert.deepEqual(both.walks[1].stops.map(stop => stop.name), ['North bank', 'Sculpture garden', 'Promenade']);

    const partial = await readDestinationWalks(slug, 'zh-HK', backend, twoWalksTransport({
      '/rest/v1/rpc/get_kinnso_walk_publication': (body) => body.p_walk_id === 'west-kowloon-sculpture-walk'
        ? new Response(null, { status: 503 }) : Response.json(binding()),
    }));
    assert.equal(partial.status, 'ready');
    assert.deepEqual(partial.walks.map(walk => walk.id), ['west-kowloon-waterfront']);

    const down = await readDestinationWalks(slug, 'zh-HK', backend, twoWalksTransport({
      '/rest/v1/rpc/get_kinnso_walk_publication': () => new Response(null, { status: 503 }),
    }));
    assert.deepEqual(down, { status: 'unavailable' });

    // Only the first route is approved: the second stays absent instead of erroring.
    const single = await readDestinationWalks(slug, 'zh-HK', backend, twoWalksTransport({
      '/rest/v1/rpc/get_kinnso_walk_publication': (body) => body.p_walk_id === 'west-kowloon-sculpture-walk'
        ? Response.json(null) : Response.json(binding()),
    }));
    assert.deepEqual(single.walks.map(walk => walk.id), ['west-kowloon-waterfront']);
  } finally {
    delete process.env.KINNSO_WALK_NETWORK_DEMO;
  }
});

test('an approved creator walk appears beside the reviewed route', async () => {
  const authoredId = 'creator-abcdef123456';
  const mixed = async (input, init) => {
    const url = new URL(input);
    const path = url.pathname;
    const body = init?.body ? JSON.parse(init.body) : null;
    if (path === '/rest/v1/rpc/list_kinnso_public_walks') {
      return Response.json([{walkId: authoredId, destinationSlug: slug, locale: 'zh-hk', guideId, guideVersion: 2,
        approvedAt: '2026-11-25T00:00:00Z'}]);
    }
    if (path === '/rest/v1/rpc/get_kinnso_walk_publication') {
      return Response.json(body.p_walk_id === authoredId ? binding({walkId: authoredId}) : binding());
    }
    if (path === '/rest/v1/rpc/kinnso_guide') return Response.json(guideRecord());
    if (path === '/rest/v1/creators') return Response.json([{id: creatorId}]);
    if (path === '/rest/v1/guides') return Response.json([{ id: guideId, title: 'Harbour walk', creator_name: 'Test author',
      creator_handle: 'author', creator_id: creatorId, published_at: '2026-11-22T00:00:00Z', cover_url: null }]);
    if (path === '/rest/v1/rpc/get_kinnso_walk_shop_notes') return Response.json([]);
    throw new Error('unexpected request ' + path);
  };
  const section = await readDestinationWalks(slug, 'zh-HK', backend, mixed);
  assert.equal(section.status, 'ready');
  assert.deepEqual(section.walks.map(walk => walk.id), ['west-kowloon-waterfront', authoredId]);
  assert.equal(section.walks[1].credit?.guideId, guideId);

  // A listing outage never hides the reviewed route.
  const registryOnly = await readDestinationWalks(slug, 'zh-HK', backend, async (input) => {
    const path = new URL(input).pathname;
    if (path === '/rest/v1/rpc/list_kinnso_public_walks') return new Response(null, {status: 503});
    return transport()(input);
  });
  assert.deepEqual(registryOnly.walks.map(walk => walk.id), ['west-kowloon-waterfront']);
});
