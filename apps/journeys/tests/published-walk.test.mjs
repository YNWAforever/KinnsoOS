import test from 'node:test';
import assert from 'node:assert/strict';
import { enabledPilotPlan } from '../lib/walks/plans.ts';
import { publishedWalk, readPilotWalk } from '../lib/walks/published-walk.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
const plan = enabledPilotPlan('zh-hk');
const guide = (version, stops) => ({kind:'itinerary', id:'11111111-1111-4111-8111-111111111111', title:'Harbour walk', version,
  creator:{name:'Test author'}, days:[{stops:stops.map((s,position)=>({id:`${version}-${position}`,position,placeId:null,...s}))}]});
const a = { title:'Gallery', description:'Use the east entrance.' };
const b = { title:'Gallery', description:'Use the south entrance.' };
const c = { title:'Park', description:'Follow the promenade.', placeId:'park' };

test('named and linked places keep their marks across fresh publication IDs and reordered stops',()=>{
  const before = publishedWalk(plan, guide(1,[a,b,c]));
  const next = publishedWalk(plan, guide(2,[{...c,title:'Waterfront park',description:'Use the upper promenade.'},b,a]));
  assert.deepEqual(next.stops.map(s=>s.id),before.stops.map(s=>s.id).reverse());
  assert.equal(new Set(next.stops.map(s=>s.id)).size,3);
});
test('indistinguishable visits have separate keys for this version and fresh keys on republication',()=>{
  const before = publishedWalk(plan, guide(1,[a,a,c]));
  const next = publishedWalk(plan, guide(2,[a,c,a]));
  const marked = before.stops[0].id;
  assert.notEqual(before.stops[1].id,marked);
  assert.ok(next.stops.every(s=>s.id!==marked));
});
test('a configured guide must have one day, three distinct positions and directions at each stop',()=>{
  const complete = guide(1,[a,b,c]);
  for(const value of [null,{kind:'summary'},{...complete,days:[...complete.days,...complete.days]},guide(1,[a,b]),guide(1,[a,{...b,description:' '},c]),guide(1,[a,b,{...c,position:0}])]){
    assert.equal(publishedWalk(plan,value),null);
  }
});

const creatorId = '22222222-2222-4222-8222-222222222222';
const guideId = '11111111-1111-4111-8111-111111111111';
const backend = { KINNSO_ENVIRONMENT: 'staging', KINNSO_SUPABASE_URL: 'https://synthetic.supabase.co',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://synthetic.supabase.co', KINNSO_LEGACY_AUTH_ORIGIN: 'https://synthetic.supabase.co',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic' };
const binding = (patch={}) => ({id:'33333333-3333-4333-8333-333333333333',walkId:plan.id,destinationSlug:'west-kowloon',locale:'zh-hk',guideId,guideVersion:2,
  approvedAt:'2026-11-22T00:00:00Z',...patch});
const guideRecord = (version, id=guideId) => ({kind:'itinerary',id,title:'Harbour walk',destinationId:null,version,
  publishedAt:'2026-11-22T00:00:00Z',creator:{id:creatorId,name:'Test author',handle:'author'},
  days:[{id:'day',offset:0,title:'Day',stops:[a,b,c].map((stop,position)=>({id:`${version}-${position}`,title:stop.title,
    description:stop.description,placeId:stop.placeId??null,position,startMinuteOfDay:null,durationMinutes:null,source:null}))}]});
function transportFor(events) {
  return async (input, init) => {
    const path = new URL(input).pathname;
    const handle = events[path];
    if (!handle) throw new Error('unexpected request '+path);
    return handle(init?.body ? JSON.parse(init.body) : null);
  };
}
for (const [label, version, expected] of [['a matching approved version',2,'approved'],['a stale approved version',1,'reviewed']]) test(`an approved binding with ${label} resolves the ${expected} walk`, async () => {
  const events = {
    '/rest/v1/rpc/get_kinnso_walk_publication': () => Response.json(binding()),
    '/rest/v1/rpc/kinnso_guide': () => Response.json(guideRecord(version)),
    '/rest/v1/creators': () => Response.json([{id:creatorId}]),
    '/rest/v1/guides': () => Response.json([{id:guideId,title:'Harbour walk',creator_name:'Test author',creator_handle:'author',
      creator_id:creatorId,published_at:'2026-11-22T00:00:00Z',cover_url:null}]),
  };
  const result = await readPilotWalk(plan, backend, transportFor(events));
  assert.equal(result.state, 'ready');
  assert.equal(result.source, expected);
  if (expected === 'approved') {
    assert.equal(result.walk.credit.guideId, guideId);
    assert.equal(result.walk.credit.version, version);
    assert.equal(result.walk.credit.name, 'Test author');
    assert.equal(result.walk.publicationId, binding().id);
    assert.deepEqual(result.walk.stops.map(stop => stop.name), ['Gallery','Gallery','Park']);
  } else {
    assert.deepEqual(result.walk, plan);
  }
});

test('a binding for another market or with no approval never presents a creator walk', async () => {
  for (const value of [null, binding({locale:'zh-tw'}), binding({walkId:'xinyi-taipei-101'})]) {
    const events = { '/rest/v1/rpc/get_kinnso_walk_publication': () => Response.json(value) };
    assert.deepEqual(await readPilotWalk(plan, backend, transportFor(events)), {state:'ready',walk:plan,source:'reviewed'});
  }
});

test('a failed or malformed publication read is unavailable rather than a silent fallback', async () => {
  const scenarios = [
    () => new Response(null,{status:503}),
    () => new Response(null,{status:400}),
    () => Response.json({walkId:plan.id}),
    () => Response.json({...binding(),guideVersion:0}),
    () => Response.json([binding()]),
  ];
  for (const respond of scenarios) {
    const events = { '/rest/v1/rpc/get_kinnso_walk_publication': respond };
    assert.deepEqual(await readPilotWalk(plan, backend, transportFor(events)), {state:'unavailable'});
  }
});

test('a backend without the publication function still serves the reviewed pilot', async () => {
  const events = { '/rest/v1/rpc/get_kinnso_walk_publication': () => new Response(null,{status:404}) };
  assert.deepEqual(await readPilotWalk(plan, backend, transportFor(events)), {state:'ready',walk:plan,source:'reviewed'});
});

test('unbound review content stays usable and an unreachable configured guide has no fallback card',async()=>{
  assert.deepEqual(await readPilotWalk(plan,{}),{state:'ready',walk:plan,source:'reviewed'});
  assert.deepEqual(await readPilotWalk(plan,{KINNSO_ENVIRONMENT:'local',[plan.guideEnv]:'approved-walk'}),{state:'unavailable'});
});

test('the configured reference is a local override that outranks an approved binding', async () => {
  const requested = '33333333-3333-4333-8333-333333333333';
  const events = {
    '/rest/v1/rpc/get_kinnso_walk_publication': () => Response.json(binding()),
    '/rest/v1/rpc/kinnso_guide': body => Response.json(guideRecord(2, body.p_guide_id)),
    '/rest/v1/creators': () => Response.json([{id:creatorId}]),
    '/rest/v1/guides': () => Response.json([{id:requested,title:'Harbour walk',creator_name:'Test author',creator_handle:'author',
      creator_id:creatorId,published_at:'2026-11-22T00:00:00Z',cover_url:null}]),
  };
  const local = { ...backend, KINNSO_ENVIRONMENT: 'local', [plan.guideEnv]: requested };
  const result = await readPilotWalk(plan, local, transportFor(events));
  assert.equal(result.state, 'ready');
  assert.equal(result.source, 'approved');
  assert.equal(result.walk.credit.guideId, requested);
});
