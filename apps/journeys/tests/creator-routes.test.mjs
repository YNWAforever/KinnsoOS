import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const require = createRequire(import.meta.url), owner = '00000000-0000-4000-8000-000000000001', id = '00000000-0000-4000-8000-000000000002';
async function handler(path) {
 const r = await build({ entryPoints: [fileURLToPath(new URL(path, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'cjs', external:['next/server','next/headers'],plugins: [{ name: 'author-session', setup(b) {
  b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: 'fixture', namespace: 'test' }));
  b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ loader: 'js', contents: `export async function serverClient(){return globalThis.__creatorRouteClient}` }));
 } }] });
 const module = { exports: {} }; new Function('require', 'module', 'exports', r.outputFiles[0].text)(require, module, module.exports); return module.exports;
}
const scan = await handler('../app/api/creator/scan/route.ts');
const guide = await handler('../app/api/creator/guides/[id]/route.ts'), publish = await handler('../app/api/creator/guides/[id]/publish/route.ts'), profile = await handler('../app/api/creator/profile/route.ts'), price = await handler('../app/api/creator/guides/[id]/price/route.ts'), list = await handler('../app/api/creator/guides/route.ts'), unpublish = await handler('../app/api/creator/guides/[id]/unpublish/route.ts'), discard = await handler('../app/api/creator/guides/[id]/discard/route.ts'), draftAttest = await handler('../app/api/creator/guides/[id]/draft-attest/route.ts');
function setup(t, { enabled = true, revoked = false, error = null, roles = ['creator'] } = {}) {
 const env = { KINNSO_SUPABASE_URL: 'https://test.supabase.co', KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://test.supabase.co', KINNSO_LEGACY_AUTH_ORIGIN: 'https://test.supabase.co', KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', KINNSO_SITE_URL: 'https://journeys.example', KINNSO_ENABLED_CAPABILITIES: enabled ? 'creator' : '' };
 const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]])); Object.assign(process.env, env);
 const calls = [];
 globalThis.__creatorRouteClient = { auth: { getUser: async () => ({ data: { user: { id: owner } } }) }, rpc: async (name, args) => { calls.push({ name, args }); return name === 'kinnso_actor' ? { data: revoked ? null : { id: owner, roles }, error: revoked ? { message: 'unauthenticated' } : null } : { data: { id, revision: 2 }, error }; } };
 t.after(() => { delete globalThis.__creatorRouteClient; for (const [k, v] of Object.entries(previous)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }); return calls;
}
const stop = { title: 'Pier', description: 'North exit', placeId: null, startMinuteOfDay: 0, durationMinutes: 15 };
const routePayload = () => ({ title: 'A route', city: 'Kowloon', summary: 'Walk to the pier',
 content: { days: [{offset: 0, title: 'A day', stops: [{...stop, walkStopId: crypto.randomUUID()}]}] } });
const saved = (payload, revision = 1) => ({id, revision, payload, title: payload.title, city: payload.city,
 summary: payload.summary, status: 'draft', publishedVersion: 0, sourceChanged: false});
const missing = name => ({code:'PGRST202', message:'Could not find the function public.' + name + '(p_guide_id) in the schema cache'});

// Run the real handlers against the two distinct RPC contracts. Keep the
// idempotency receipts separate from the mutable head, as in creator_requests.
function storage(t, legacy, initial = saved(routePayload())) {
 const calls = setup(t);
 const receipts = new Map();
 const state = { calls, draft: initial, slug: null, publishedAt: null, writerError: null, readError: null,
   destinationExists: true, failIntent: false, lostIntentResponse: false, legacy, receipts };
 const client = globalThis.__creatorRouteClient;
 const session = client.rpc;
 client.from = name => {
  const filters = {};
  const builder = {
   select: () => builder, eq(key, value) { filters[key] = value; return builder; },
   async maybeSingle() {
    if (name === 'destinations') {
      assert.equal(filters.status, 'published');
      return { data: state.destinationExists ? {slug:filters.slug} : null, error: null };
    }
    assert.equal(name,'guides'); assert.deepEqual(filters,{id, creator_id:owner});
    return {data:state.draft && {id,status:state.draft.status,published_at:state.publishedAt},error:null};
   },
  };
  return builder;
 };
 client.rpc = async (name,args) => {
  if(name === 'kinnso_actor') return session(name,args);
  calls.push({name,args:structuredClone(args)});
  const ok = data => ({data: structuredClone(data), error:null});
  const fail = message => ({error:{code:'P0001',message},data:null});
  if(name === 'get_kinnso_guide_draft') return state.draft ? ok(state.draft) : fail('guide_not_found');
  if(name === 'get_kinnso_walk_intent') {
   if(state.readError) return {error:state.readError};
   if(legacy) return {error:missing(name)};
   if(args.p_guide_id && !state.draft) return fail('forbidden');
   return ok({destinationSlug:args.p_guide_id ? state.slug : null});
  }
  if(name === 'save_kinnso_walk_intent') {
   if(legacy || state.writerError) return {error:state.writerError ?? missing(name)};
   if(args.p_guide_id === null) return fail('invalid_walk_intent');
   if(state.failIntent) return fail('invalid_walk_intent');
   state.slug = args.p_destination_slug;
   if(state.lostIntentResponse) throw Error('reply dropped after commit');
   return ok({destinationSlug:state.slug});
  }
  if(name === 'save_kinnso_guide_draft') {
   const {p_request_id:key,p_payload:payload,p_expected_revision:revision} = args;
   if(legacy && /walkStopId|fieldDirections/.test(JSON.stringify(payload))) return fail('invalid_draft');
   if('destinationSlug' in payload) return fail('invalid_draft');
   const prior = receipts.get(key);
   if(prior) return JSON.stringify(prior.args) === JSON.stringify(args) ? ok(prior.result) : fail('idempotency_conflict');
   if((state.draft?.revision ?? 0) !== revision) return fail('revision_conflict');
   const next = saved(payload,revision + 1);
   if(state.draft?.status === 'published') Object.assign(next,{status:'published',title:state.draft.title,
     city:state.draft.city,summary:state.draft.summary,publishedVersion:state.draft.publishedVersion});
   state.draft = next;
   receipts.set(key,structuredClone({args,result:next}));
   return ok(next);
  }
  if(name === 'discard_kinnso_guide_draft') {
   const prior = receipts.get(args.p_request_id);
   if (prior) return JSON.stringify(prior.args) === JSON.stringify(args) ? ok(prior.result) : fail('idempotency_conflict');
   if (!state.draft) return fail('guide_not_found');
   const result = {discarded:true,id};
   receipts.set(args.p_request_id,structuredClone({args,result}));
   state.draft = null;
   return ok(result);
  }
  if(name === 'publish_kinnso_pilot_guide_draft') return state.publish(args);
  if(name === 'kinnso_guide') return ok(state.live);
  if(name === 'kinnso_creator_guide_honesty') return ok(state.honesty);
  throw Error('Unexpected RPC '+name);
 };
 return state;
}
const getDraft=()=>guide.GET(request(undefined,undefined,'GET'),context);
const put=(payload,expectedRevision=1,requestId=id)=>guide.PUT(request({payload,expectedRevision,requestId}),context);
const writes=state=>state.calls.filter(c=>c.name.startsWith('save_')||c.name.startsWith('discard_'));

const context = { params: Promise.resolve({ id }) };
const request = (body, origin = 'https://journeys.example', method = 'PUT') => new Request('https://journeys.example/api/creator/guides/' + id, { method, headers: { Host: 'journeys.example', Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const body = () => ({ requestId: id, expectedRevision: 1, payload: { title: 'Own authored route' } });
test('creator write rechecks authoritative session and delegates its bounded payload to the atomic draft command', async t => {
 const {calls} = storage(t,false), r = await guide.PUT(request({...body(),payload:routePayload()}), context); assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /private, no-store/);
 assert.deepEqual(calls.map(c => c.name), ['kinnso_actor', 'get_kinnso_guide_draft','get_kinnso_walk_intent','save_kinnso_guide_draft','get_kinnso_guide_draft']);
 assert.equal(calls[3].args.p_draft_id,id);assert.equal(calls[3].args.p_expected_revision,1);assert.equal(calls[3].args.p_request_id,id);
});

for(const empty of [false,true]) test('production revision-zero save, replay and reload with '+(empty?'no stops':'an identified stop'),async t=>{
 const state=storage(t,true,saved({...routePayload(),content:null},0));
 const payload=routePayload();
 if(empty) payload.content.days=[];
 const first=await put(payload,0);
 assert.equal(first.status,200);
 const response=await first.json();
 assert.equal(response.data.revision,1);
 assert.equal(response.data.walkSupport,'legacy');
 assert.deepEqual(response.data.payload.content.days,empty?[]:[{offset:0,title:'A day',stops:[stop]}]);
 assert.deepEqual(await (await put(payload,0)).json(),response);
 assert.deepEqual(await (await getDraft()).json(),response);
 assert.equal(state.receipts.size,1);
 assert.equal(state.draft.revision,1);
 assert.deepEqual(writes(state).map(c=>c.name),['save_kinnso_guide_draft','save_kinnso_guide_draft']);
 assert.deepEqual(writes(state)[0].args,{p_draft_id:id,p_expected_revision:0,p_request_id:id,p_payload:response.data.payload});
 assert.equal((await put({...payload,title:'Changed command'},0)).status,409);
});
test('legacy published summaries retain public metadata and cannot be discarded, including after unpublish',async t=>{
 const metadata={...saved({...routePayload(),content:null},0),status:'published',title:'Original title'};
 const state=storage(t,true,metadata);
 state.publishedAt='2026-01-01T00:00:00Z';
 const update=await (await put({...routePayload(), title:'Private changes'},0)).json();
 assert.equal(update.data.status,'published');
 assert.equal(update.data.title,'Original title');
 assert.equal(update.data.payload.title,'Private changes');
 assert.equal(update.data.canDiscard,false);
 for(const status of ['published','draft']){
  state.draft.status=status;
  assert.equal((await (await getDraft()).json()).data.canDiscard,false);
  assert.equal((await discard.POST(request({requestId:id,expectedRevision:1},undefined,'POST'),context)).status,409);
 }
 assert.equal(writes(state).some(c=>c.name.startsWith('discard_')),false);
});
test('legacy storage rejects a requested hint, field directions or unknown keys before writing',async t=>{
 const state=storage(t,true);
 const directions=routePayload(),unknown=routePayload();
 directions.content.days[0].fieldDirections={meeting:'Retain this'};
 unknown.content.days[0].stops[0].secretKey='never accepted';
 for(const payload of [directions,{...routePayload(),destinationSlug:'kowloon'}]){
  const response=await put(payload);
  assert.equal(response.status,422);
  assert.equal((await response.json()).reason,'walk_unsupported');
 }
 assert.equal((await put(unknown)).status,400);
 assert.deepEqual(writes(state),[]);
});
test('transient failures, permission denials, unrelated schema errors and mixed schemas never downgrade writes',async t=>{
 const state=storage(t,false);
 for(const error of [{code:'42501',message:'forbidden'},{code:'PGRST202',message:'another function'},{code:'',message:'offline'}]){
  state.readError=error;
  const data=(await (await getDraft()).json()).data;
  assert.equal(data.walkSupport,'unavailable');
  assert.equal('destinationSlug' in data,false);
  assert.equal((await put(routePayload())).status,503);
 }
 state.readError=missing('get_kinnso_walk_intent');
 state.draft.walkStopIds={};
 assert.equal((await put(routePayload())).status,503);
 assert.deepEqual(writes(state),[]);
});
test('new-guide capability and target checks run before any change',async t=>{
 const state=storage(t,false,null);
 const options=await list.GET(new Request('https://journeys.example/api/creator/guides?capabilities=walk'));
 assert.equal((await options.json()).data.walkSupport,'available');
 const payload={...routePayload(),destinationSlug:'kowloon'};
 state.writerError=missing('save_kinnso_walk_intent');
 assert.equal((await put(payload,0)).status,503);
 state.writerError=null;state.destinationExists=false;
 assert.equal((await put(payload,0)).status,400);
 assert.equal(state.draft,null);
 assert.ok(writes(state).every(c=>c.args.p_guide_id===null));
});
test('full schema keeps field directions and IDs, preserves omitted destinations and honors an explicit clear',async t=>{
 const state=storage(t,false,null);
 const payload=routePayload(),day=payload.content.days[0];
 day.stops.push({...stop,walkStopId:crypto.randomUUID()},{...stop,walkStopId:crypto.randomUUID()});
 day.fieldDirections={meeting:'Pier',checkedOn:'',legs:day.stops.slice(1).map((s,i)=>({
   from:day.stops[i].walkStopId,to:s.walkStopId,directions:'Go north',arrival:'',minutes:null,access:'unchecked',accessNote:''}))};
 const targeted={...payload,destinationSlug:'kowloon'};
 const response=await put(targeted,0);
 assert.equal(response.status,200);
 const ack=await response.json();
 assert.deepEqual(ack.data.payload,payload);
 assert.equal(ack.data.destinationSlug,'kowloon');
 assert.deepEqual(await (await getDraft()).json(),ack);
 assert.deepEqual(await (await put(targeted,0)).json(),ack);
 assert.equal((await put(payload,1,crypto.randomUUID())).status,200);
 assert.equal(state.slug,'kowloon');
 assert.equal((await put({...payload,destinationSlug:''},2,crypto.randomUUID())).status,200);
 assert.equal(state.slug,null);
 assert.equal((await put(targeted,0)).status,409);
 assert.equal(state.slug,null);
 assert.equal(writes(state).filter(c=>c.name==='save_kinnso_walk_intent'&&c.args.p_guide_id).length,2);
});
test('a dropped intent reply is reconciled, while an uncommitted intent is explicit and never rewritten by a replay',async t=>{
 const state=storage(t,false);
 const payload={...routePayload(),destinationSlug:'kowloon'};
 state.lostIntentResponse=true;
 assert.equal((await put(payload)).status,200);
 state.failIntent=true;
 const command={...payload,destinationSlug:'another'};
 const next=crypto.randomUUID();
 const partial=await put(command,2,next);
 assert.equal(partial.status,409);
 const body=await partial.json();
 assert.equal(body.reason,'destination_unconfirmed');
 assert.equal(body.savedDraft.revision,3);
 assert.equal(body.savedDraft.destinationSlug,'kowloon');
 assert.equal((await put(command,2,next)).status,409);
 assert.equal(state.draft.revision,3);
 assert.equal(state.slug,'kowloon');
});
test('a suspended actor or a stale account cannot read, discard or save a guide',async t=>{
 const calls=setup(t,{roles:['traveller']});
 assert.equal((await getDraft()).status,403);
 assert.equal((await put(routePayload())).status,403);
 const altered=request(body());altered.headers.set('X-Kinnso-Intent-Actor',id);
 assert.equal((await guide.PUT(altered,context)).status,401);
 assert.equal((await discard.POST(request({requestId:id,expectedRevision:1},undefined,'POST'),context)).status,403);
 assert.ok(calls.every(c=>c.name==='kinnso_actor'));
});


function publicationFixture(state, legacyPublisher) {
 const payload=routePayload();
 if(legacyPublisher) delete payload.content.days[0].stops[0].walkStopId;
 state.draft=saved(payload,1);
 let receipt;
 state.publish=({p_expected_revision:revision,p_request_id:key})=>{
  const conflict={data:null,error:{message:'revision_conflict'}};
  if(legacyPublisher && revision!==state.draft.revision) return conflict;
  if(receipt&&key===id) return {error:null,data:structuredClone(receipt)};
  if(revision!==state.draft.revision) return conflict;
  state.draft={...state.draft,revision:2,publishedVersion:1,status:'published'};
  state.live={kind:'itinerary',id,version:1,title:payload.title,creator:{id:owner},days:structuredClone(payload.content.days)};
  state.honesty={id,status:'attested',attestedAt:'2026-12-01T01:00:00Z',published:true,draftRevision:2,latestAttestedVersion:1};
  receipt=structuredClone({draft:state.draft,snapshot:state.live});
  return {data:receipt,error:null};
 };
}
const publishDraft=(key=id,previousVersion=0)=>publish.POST(request({requestId:key,expectedRevision:1,previousVersion},undefined,'POST'),context);

for(const legacyPublisher of [true,false]) test('manual publish and exact retry on '+(legacyPublisher?'deployed':'current')+' publisher',async t=>{
 const state=storage(t,legacyPublisher);
 publicationFixture(state,legacyPublisher);
 const response=await publishDraft();
 assert.equal(response.status,200);
 const receipt=(await response.json()).data;
 assert.equal(receipt.draft.revision,2);
 assert.equal(receipt.snapshot.version,1);
 const retry=await publishDraft();
 const result=await retry.json();
 if(legacyPublisher){
  assert.equal(retry.status,409);
  assert.equal(result.ok,false,'a matching version must not impersonate a missing receipt');
  assert.deepEqual(result.verifiedPublication,receipt);
 } else {
  assert.equal(retry.status,200);
  assert.deepEqual(result.data,receipt);
 }
 assert.equal(state.draft.revision,2);
 assert.equal((await publishDraft(crypto.randomUUID())).status,409);
 state.draft.revision=3;
 state.draft.payload={...state.draft.payload,title:'Newer private change'};
 const later=await (await publishDraft()).json();
 assert.equal(later.ok,false);
 assert.equal(later.verifiedPublication,undefined);
 assert.equal(state.draft.payload.title,'Newer private change');
});
test('revision conflicts never infer publication from legacy metadata, a mismatched route or stale attestation',async t=>{
 const state=storage(t,true);
 publicationFixture(state,true);
 assert.equal((await publishDraft()).status,200);
 assert.equal((await (await publishDraft(id,1)).json()).verifiedPublication,undefined);
 const original=structuredClone({draft:state.draft,live:state.live,honesty:state.honesty});
 for(const mutate of [
  ()=>{state.draft.publishedVersion=0;state.live.kind='summary';},
  ()=>{state.live.days[0].stops[0].title='Other route';},
  ()=>{state.honesty.latestAttestedVersion=null;},
  ()=>{state.draft.revision=0;},
  ()=>{state.draft.status='draft';},
  ()=>{state.live.creator.id=id;},
 ]){
  Object.assign(state,structuredClone(original));mutate();
  const retry=await publishDraft();
  assert.equal(retry.status,409);
  assert.equal((await retry.json()).verifiedPublication,undefined);
 }
});
test('a late owner-payload change invalidates an otherwise attested legacy retry',async t=>{
 const state=storage(t,true);
 publicationFixture(state,true);
 assert.equal((await publishDraft()).status,200);
 const client=globalThis.__creatorRouteClient,rpc=client.rpc;
 let reads=0;
 client.rpc=(name,args)=>{
  if(name==='get_kinnso_guide_draft' && ++reads===2) state.draft.payload.summary='Changed during the readback';
  return rpc(name,args);
 };
 const reply=await publishDraft();
 assert.equal(reply.status,409);
 assert.equal((await reply.json()).verifiedPublication,undefined);
 assert.equal(reads,2);
});
test('manual publication still enforces attestation and licensed-source errors',async t=>{
 const state=storage(t,true);
 for(const [message,status] of [['attestation_required',409],['source_required',422],['creator_required',403]]){
  state.publish=()=>({error:{message}});
  assert.equal((await publishDraft()).status,status);
 }
 assert.ok(!state.calls.some(c=>c.name==='kinnso_guide'));
});

test('creator origin and capability gates deny writes before contacting the backend', async t => {
 let calls = setup(t); assert.equal((await guide.PUT(request(body(), 'https://foreign.example'), context)).status, 403); assert.equal(calls.length, 0);
 process.env.KINNSO_ENABLED_CAPABILITIES = ''; assert.equal((await guide.PUT(request(body()), context)).status, 503); assert.equal(calls.length, 0);
});
test('revoked server session cannot replay a previously successful creator request', async t => {
 const calls = setup(t, { revoked: true }); assert.equal((await publish.POST(request({ requestId: id, expectedRevision: 1 }, undefined, 'POST'), context)).status, 401); assert.deepEqual(calls.map(c => c.name), ['kinnso_actor']);
});
test('draft revision conflict stays a conflict and does not expose backend metadata', async t => {
 setup(t, { error: { message: 'revision_conflict private audit detail', code: 'P0001' } }); const r = await guide.PUT(request(body()), context); assert.equal(r.status, 409); const text = await r.text(); assert.match(text, /CONFLICT/); assert.doesNotMatch(text, /private audit/);
});
test('guide list rejects a malformed cursor and uses the recency command for a valid one', async t => {
 const calls = setup(t);
 assert.equal((await list.GET(new Request('https://journeys.example/api/creator/guides?after=not-a-cursor'))).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
 const cursor = Buffer.from(JSON.stringify({ updatedAt: '2026-11-17T02:00:00.000Z', id })).toString('base64url');
 assert.equal((await list.GET(new Request('https://journeys.example/api/creator/guides?after=' + cursor))).status, 200);
 assert.deepEqual(calls.filter(c => c.name === 'list_kinnso_creator_guides')[0].args, { p_after_at: '2026-11-17T02:00:00.000Z', p_after_id: id });
});
test('unpublish validates its revision and delegates to the explicit lifecycle command', async t => {
 const calls = setup(t);
 assert.equal((await unpublish.POST(request({ requestId: id, expectedRevision: 0 }, undefined, 'POST'), context)).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
 const r = await unpublish.POST(request({ requestId: id, expectedRevision: 2 }, undefined, 'POST'), context);
 assert.equal(r.status, 200);
 assert.deepEqual(calls.filter(c => c.name === 'unpublish_kinnso_guide')[0].args, { p_guide_id: id, p_expected_revision: 2, p_request_id: id });
});
test('draft attestation validates its revision and delegates to the saved-revision command', async t => {
 const calls = setup(t);
 const bodyValue = { expectedRevision: 2, rightsBasis: 'original', statement: 'x'.repeat(40) };
 assert.equal((await draftAttest.POST(request({ ...bodyValue, expectedRevision: 0 }, undefined, 'POST'), context)).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
 const r = await draftAttest.POST(request(bodyValue, undefined, 'POST'), context);
 assert.equal(r.status, 201);
 assert.deepEqual(calls.filter(c => c.name === 'attest_kinnso_guide_draft')[0].args, { p_guide_id: id, p_expected_revision: 2, p_rights_basis: 'original', p_statement: 'x'.repeat(40) });
});
test('draft attestation reports licensed content without a source', async t => {
 setup(t, { error: { message: 'source_required' } });
 const r = await draftAttest.POST(request({ expectedRevision: 2, rightsBasis: 'licensed', statement: 'x'.repeat(40) }, undefined, 'POST'), context);
 assert.equal(r.status, 422);
 assert.match(await r.text(), /SOURCE_REQUIRED/);
});
test('discard validates its revision and delegates to the never-published-only command', async t => {
 const {calls} = storage(t,false,saved(routePayload(),2));
 assert.equal((await discard.POST(request({ requestId: id, expectedRevision: 0 }, undefined, 'POST'), context)).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
 const r = await discard.POST(request({ requestId: id, expectedRevision: 2 }, undefined, 'POST'), context);
 assert.equal(r.status, 200);
 assert.deepEqual(calls.filter(c => c.name === 'discard_kinnso_guide_draft')[0].args, { p_guide_id: id, p_expected_revision: 2, p_request_id: id });
});
test('discard replays its stored receipt after a lost reply and rejects unrelated missing guides',async t=>{
 const state=storage(t,false);
 const attempt=(requestId,expectedRevision=1)=>discard.POST(request({requestId,expectedRevision},undefined,'POST'),context);
 const requestId=crypto.randomUUID();
 const first=await attempt(requestId);
 assert.equal(first.status,200);
 assert.equal(state.draft,null);
 const retry=await attempt(requestId);
 assert.equal(retry.status,200);
 assert.deepEqual(await retry.json(),await first.json());
 assert.equal((await attempt(requestId,2)).status,409);
 assert.equal((await attempt(crypto.randomUUID())).status,404);
 assert.equal(state.receipts.size,1);
});

test('discard refuses a guide with published history', async t => {
 const state=storage(t,false,saved(routePayload(),2)); state.draft.publishedVersion=1;
 const r = await discard.POST(request({ requestId: id, expectedRevision: 2 }, undefined, 'POST'), context);
 assert.equal(r.status, 409);
 assert.match(await r.text(), /CONFLICT/);
});
test('creator identity injection and oversized chunked payloads never reach a write command', async t => {
 const calls = setup(t); assert.equal((await guide.PUT(request({ ...body(), actorId: owner }), context)).status, 400);
 assert.equal((await guide.PUT(request({ ...body(), payload: { title: 'x'.repeat(262145) } }), context)).status, 400); assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
});
test('legacy scan requests and retries stay behind the paid gate without dispatching',async t=>{
 for(const jobId of [null,id]){
  const calls=setup(t);
  const lookups=[];
  globalThis.__creatorRouteClient.from=table=>{
   const where={};lookups.push({table,where});
   const builder={select:()=>builder,eq:(key,value)=>{where[key]=value;return builder;},
    maybeSingle:async()=>({data:table==='creators'?{status:'active'}:{id,status:'failed'},error:null})};
   return builder;
  };
  const response=await scan.POST(request({jobId},undefined,'POST'));
  const data=await response.json();
  assert.equal(response.status,503);assert.equal(data.reason,'scan_budget_transport_unconfigured');assert.equal(data.retryable,false);
  assert.deepEqual(calls.map(row=>row.name),['kinnso_actor']);
  assert.deepEqual(lookups,[{table:'creators',where:{id:owner}},...(jobId?[{table:'creator_scan_jobs',where:{id,creator_id:owner}}]:[])]);
 }
});

test('manual profile submission requires an explicit confirmation and never auto-publishes an AI draft', async t => {
 const calls = setup(t); assert.equal((await profile.POST(request({ requestId: id, profile: {}, confirmed: false }, undefined, 'POST'))).status, 400); assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
});
test('manual profile submission requires a request id before the confirm command', async t => {
 const calls = setup(t);
 assert.equal((await profile.POST(request({ profile: {}, confirmed: true }, undefined, 'POST'))).status, 400);
 assert.equal((await profile.POST(request({ requestId: 'active', profile: {}, confirmed: true }, undefined, 'POST'))).status, 400);
 assert.equal((await profile.POST(request({ requestId: null, profile: {}, confirmed: true }, undefined, 'POST'))).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
});
test('creator price read returns the guide price plus the payments flag without caching it', async t => {
 const calls = setup(t); const r = await price.GET(request(undefined, undefined, 'GET'), context);
 assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /private, no-store/);
 assert.deepEqual(calls.map(c => c.name), ['kinnso_actor', 'kinnso_creator_guide_price']);
 assert.equal(calls[1].args.p_guide_id, id);
});
test('an actor without the creator role can neither read nor write a price', async t => {
 const calls = setup(t, { roles: [] });
 assert.equal((await price.GET(request(undefined, undefined, 'GET'), context)).status, 403);
 assert.equal((await price.PUT(request({ priceMinor: 50000 }), context)).status, 403);
 assert.deepEqual(calls.map(c => c.name), ['kinnso_actor', 'kinnso_actor']);
});
test('creator price writes validate the bounded payload before the RPC', async t => {
 const calls = setup(t);
 for (const body of [{}, { priceMinor: 1.5 }, { priceMinor: '50000' }, { priceMinor: 50 }, { priceMinor: 50000, currency: 'HKD' }, { other: 1 }])
  assert.equal((await price.PUT(request(body), context)).status, 400, JSON.stringify(body));
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
});
test('creator price writes pass an absolute minor-unit amount and can clear it', async t => {
 const calls = setup(t);
 assert.equal((await price.PUT(request({ priceMinor: 50000 }), context)).status, 200);
 assert.equal((await price.PUT(request({ priceMinor: null }), context)).status, 200);
 assert.deepEqual(calls.filter(c => c.name === 'kinnso_creator_set_guide_price').map(c => c.args.p_price_minor), [50000, null]);
});
test('a disabled payments flag refuses a direct price write and never claims success', async t => {
 setup(t, { error: { message: 'payments_disabled', code: 'P0001' } });
 const r = await price.PUT(request({ priceMinor: 50000 }), context); assert.equal(r.status, 403);
 const text = await r.text(); assert.match(text, /FORBIDDEN/); assert.doesNotMatch(text, /payments_disabled/);
});
