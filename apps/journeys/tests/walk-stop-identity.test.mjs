import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { enabledPilotPlan } from '../lib/walks/plans.ts';
import { publishedWalk, readPilotWalk } from '../lib/walks/published-walk.ts';
import { savedWalkEntries, walkStorageKey } from '../lib/walks/device-walks.ts';
import { clearStopNote, noteCount, readStopNote, saveStopNote } from '../lib/walks/stop-notes.ts';
import { withShopNotes } from '../lib/walks/shop-notes.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK';
const plan = enabledPilotPlan('zh-hk');
const guideId = randomUUID(), creatorId = randomUUID();
const url = 'http://127.0.0.1:58421';
const env = { KINNSO_ENVIRONMENT:'local', KINNSO_SUPABASE_URL:url, KINNSO_APPROVED_SUPABASE_ORIGIN:url,
  KINNSO_LEGACY_AUTH_ORIGIN:url, KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test', KINNSO_WALK_SHOP_NOTES:'true', [plan.guideEnv]:guideId };
const stop = (title, description, position) => ({id:randomUUID(), title, description, position, placeId:null, source:null, startMinuteOfDay:null, durationMinutes:null});
const guide = (stops, version) => ({kind:'itinerary', id:guideId, title:'Creator walk', version, destinationId:null,
  publishedAt:'2026-11-22T00:00:00Z', creator:{id:creatorId,name:'Creator',handle:null}, days:[{id:randomUUID(),offset:0,title:'Day',stops}]});

for (const legacy of [true, false]) test(`saved visits, notes and merchant links follow a renamed stop from a ${legacy ? 'legacy' : 'keyed'} publication`, async () => {
  const original = [stop(plan.stops[0].name,'East door',0),stop('Gallery','First visit',1),stop('Gallery','Return visit',2)];
  if (!legacy) for (const s of original) Object.assign(s,{walkStopId:randomUUID(),walkOriginVersion:1});
  const old = publishedWalk(plan, guide(original,1));
  const revise = (i, title, position) => ({...original[i], id:randomUUID(), walkStopId:original[i].walkStopId ?? original[i].id, walkOriginVersion:1, title, description:'Changed directions',position});
  const revised = guide([revise(1,'Gallery',0), {...stop(plan.stops[0].name,'A new visit',1),walkStopId:randomUUID(),walkOriginVersion:2}, revise(0,'Gallery',2)],2);
  const transport = async input => {
    const request = new URL(input);
    switch (request.pathname) {
      case '/rest/v1/rpc/kinnso_guide': return Response.json(revised);
      case '/rest/v1/creators': return Response.json([{id:creatorId}]);
      case '/rest/v1/guides': return Response.json([{id:guideId,title:revised.title,published_at:revised.publishedAt,creator_name:'Creator',creator_handle:null,cover_url:null}]);
      case '/rest/v1/guide_versions':
        assert.equal(request.searchParams.get('version'),'in.(1)');
        assert.equal(request.searchParams.get('guide_id'),'eq.'+guideId);
        return Response.json([{version:1,stops:original}]);
      default: throw Error(request.pathname);
    }
  };
  const {walk} = await readPilotWalk(plan, env, transport);
  assert.deepEqual([walk.stops[0].id,walk.stops[2].id],[old.stops[1].id,plan.stops[0].id]);
  assert.ok(old.stops.every(s => s.id !== walk.stops[1].id));
  for (const s of walk.stops) assert.match(s.id,/^[a-zA-Z0-9:._-]{1,200}$/);

  const storage = new Map();
  const device = {getItem:k=>storage.get(k)??null, setItem:(k,v)=>storage.set(k,v), removeItem:k=>storage.delete(k)};
  const key = walkStorageKey(plan.id);
  device.setItem(key,'saved');
  const oldKey = legacy ? JSON.stringify([guideId,'name','Gallery','note','First visit']) : old.stops[1].id;
  device.setItem(`${key}:${oldKey}`,'saved');
  device.setItem(`kinnso:walk-note:v1:${plan.id}:${oldKey}`,'Meet here');
  assert.equal(savedWalkEntries([walk],device.getItem)[0].visited,1);
  assert.equal(readStopNote(device.getItem,plan.id,walk.stops[0]),'Meet here');
  assert.equal(readStopNote(device.getItem,plan.id,walk.stops[1]),'');
  assert.equal(noteCount([walk],device.getItem)[plan.id],1);
  saveStopNote(device,plan.id,walk.stops[0],'Revised note');
  clearStopNote(device,plan.id,walk.stops[0]);
  assert.equal(readStopNote(device.getItem,plan.id,walk.stops[0]),'');
  const decorated = await withShopNotes(walk,env,async()=>Response.json([{stop_id:plan.stops[0].id,branch_name:'Branch',note:'Side door',expires_at:'2099-01-01T00:00:00Z'}]));
  assert.deepEqual(decorated.stops.map(s=>s.shopNote?.note),[undefined,undefined,'Side door']);
});
