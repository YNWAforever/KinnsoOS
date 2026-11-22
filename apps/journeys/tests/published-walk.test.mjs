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
test('unbound review content stays usable and an unavailable bound guide has no fallback card',async()=>{
  assert.deepEqual(await readPilotWalk(plan,{}),{state:'ready',walk:plan});
  assert.deepEqual(await readPilotWalk(plan,{[plan.guideEnv]:'approved-walk'}),{state:'unavailable'});
});
