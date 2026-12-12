import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createClient } from '@supabase/supabase-js';

const require = createRequire(import.meta.url);
const actor = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const guide = '00000000-0000-4000-8000-000000000003';
const booking = '00000000-0000-4000-8000-000000000004';
const origin = 'https://journeys.example';
async function handler(relative) {
  const result = await build({entryPoints:[fileURLToPath(new URL(relative,import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',external:['next/server','next/headers'],plugins:[{name:'booking-session-fixture',setup(b){
    b.onResolve({filter:/supabase\/server$/},()=>({path:'session',namespace:'booking-test'}));
    b.onLoad({filter:/.*/,namespace:'booking-test'},()=>({loader:'js',contents:'export async function serverClient(){return globalThis.__bookingClient}'}));
  }}]});
  const module={exports:{}};
  new Function('require','module','exports',result.outputFiles[0].text)(require,module,module.exports);
  return module.exports;
}
const traveller=await handler('../app/api/booking-requests/route.ts');
const creator=await handler('../app/api/creator/booking-requests/route.ts');
const withdrawal=await handler('../app/api/booking-requests/[id]/route.ts');
function setup(t,{guest=false,actorMismatch=false,roles=['traveller','creator'],error=null,result={id:booking,status:'requested'}}={}) {
  const env={KINNSO_SUPABASE_URL:'https://test.supabase.co',KINNSO_APPROVED_SUPABASE_ORIGIN:'https://test.supabase.co',KINNSO_LEGACY_AUTH_ORIGIN:'https://test.supabase.co',KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',KINNSO_SITE_URL:origin,KINNSO_ENABLED_CAPABILITIES:'trips,creator,notifications,bookmarks',KINNSO_ENVIRONMENT:'local'};
  const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
  const calls=[];
  globalThis.__bookingClient={auth:{getUser:async()=>guest?{data:{user:null},error:{status:401}}:{data:{user:{id:actor}},error:null}},rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='kinnso_actor')return{data:{id:actorMismatch?other:actor,roles},error:null};
    return error?{data:null,error}:{data:result,error:null};
  }};
  t.after(()=>{delete globalThis.__bookingClient;for(const[k,v]of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;});
  return calls;
}
const input=(patch={})=>({guideId:guide,startsOn:'2028-02-29',partySize:2,message:'A quiet walk',...patch});
const request=(url,method,body,headers={})=>new Request(origin+url,{method,headers:{Host:'journeys.example',Origin:origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
const business=calls=>calls.filter(c=>c.name!=='kinnso_actor');

test('valid leap-day request uses the authenticated actor and returns a private request-only result',async t=>{
  const calls=setup(t);const response=await traveller.POST(request('/api/booking-requests','POST',input({travelerUserId:other,creatorId:other})));
  assert.equal(response.status,201);assert.match(response.headers.get('cache-control'),/private, no-store/);assert.equal(response.headers.get('vary'),'Cookie');
  assert.deepEqual(business(calls),[{name:'kinnso_request_booking',args:{p_guide_id:guide,p_starts_on:'2028-02-29',p_ends_on:null,p_party_size:2,p_message:'A quiet walk'}}]);
  assert.equal((await response.json()).data.status,'requested');
});

for(const [label,patch]of [['non-leap February',{startsOn:'2027-02-29'}],['century non-leap February',{startsOn:'2100-02-29'}],['zero day',{startsOn:'2028-02-00'}],['non-padded date',{startsOn:'2028-2-29'}],['February overflow',{startsOn:'2028-02-30'}],['April overflow',{startsOn:'2028-04-31'}],['month overflow',{startsOn:'2028-13-01'}],['zero year',{startsOn:'0000-01-01'}],['invalid end date',{endsOn:'2028-02-30'}]]){
  test('invalid calendar input is rejected before a booking RPC: '+label,async t=>{
    const calls=setup(t,{error:{message:'date/time field value out of range',code:'22008'}});
    const response=await traveller.POST(request('/api/booking-requests','POST',input(patch)));
    assert.equal(response.status,400);assert.equal((await response.json()).code,'INVALID');assert.equal(business(calls).length,0);
  });
}

test('a leap century and valid date range retain their exact calendar dates at the RPC boundary',async t=>{
  const calls=setup(t);const response=await traveller.POST(request('/api/booking-requests','POST',input({startsOn:'2400-02-29',endsOn:'2400-03-01'})));
  assert.equal(response.status,201);assert.equal(business(calls)[0].args.p_starts_on,'2400-02-29');assert.equal(business(calls)[0].args.p_ends_on,'2400-03-01');
});

test('malformed JSON and oversized streaming bodies are rejected without a booking mutation',async t=>{
  const calls=setup(t);
  for(const body of ['{',JSON.stringify(input({message:'x'.repeat(9000)}))]){
    const response=await traveller.POST(new Request(origin+'/api/booking-requests',{method:'POST',headers:{Host:'journeys.example',Origin:origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json'},body}));
    assert.equal(response.status,400);assert.equal((await response.json()).code,'INVALID');
  }
  assert.equal(business(calls).length,0);
});

test('cross-origin, unauthenticated and mismatched-actor writes never reach booking mutations',async t=>{
  for(const options of [{headers:{Origin:'https://other.example'},status:403},{guest:true,status:401},{actorMismatch:true,status:401},{headers:{'X-Kinnso-Intent-Actor':other},status:401}]){
    await t.test(String(options.status)+' '+JSON.stringify(options),async child=>{const calls=setup(child,options);const response=await traveller.POST(request('/api/booking-requests','POST',input(),options.headers));assert.equal(response.status,options.status);assert.equal(business(calls).length,0);});
  }
});

for(const [message,status,code]of [['guide_not_found',404,'NOT_FOUND'],['dates_unavailable',400,'INVALID'],['creator_unavailable',400,'INVALID'],['self_request',400,'INVALID'],['rate_limited',429,'UNAVAILABLE']]){
  test('traveller backend rejection maps to the expected public response: '+message,async t=>{setup(t,{error:{message}});const response=await traveller.POST(request('/api/booking-requests','POST',input()));assert.equal(response.status,status);assert.equal((await response.json()).code,code);});
}

test('creator acceptance and completion use distinct actor-scoped RPCs',async t=>{
  const calls=setup(t,{result:{id:booking,status:'accepted'}});
  assert.equal((await creator.PATCH(request('/api/creator/booking-requests','PATCH',{id:booking,status:'accepted',note:'Meet at the entrance',travelerUserId:other}))).status,200);
  assert.equal((await creator.PATCH(request('/api/creator/booking-requests','PATCH',{id:booking,status:'completed'}))).status,200);
  assert.deepEqual(business(calls),[{name:'kinnso_respond_booking_request',args:{p_id:booking,p_status:'accepted',p_note:'Meet at the entrance'}},{name:'kinnso_creator_complete_booking',args:{p_id:booking}}]);
});

test('a repeated or already-decided creator response is a conflict without leaking database details',async t=>{
  setup(t,{error:{message:'request_not_found_or_decided'}});const response=await creator.PATCH(request('/api/creator/booking-requests','PATCH',{id:booking,status:'accepted'}));assert.equal(response.status,409);const body=await response.json();assert.equal(body.code,'CONFLICT');assert.equal(body.retryable,false);assert.equal(JSON.stringify(body).includes('request_not_found_or_decided'),false);
});

test('withdrawal sends only the path id and rejects an already-decided request as a conflict',async t=>{
  const calls=setup(t,{error:{message:'request_not_found_or_decided'}});const response=await withdrawal.PATCH(request('/api/booking-requests/'+booking,'PATCH',{travelerUserId:other}),{params:Promise.resolve({id:booking})});assert.equal(response.status,409);assert.deepEqual(business(calls),[{name:'kinnso_withdraw_booking_request',args:{p_id:booking}}]);
});

test('an unavailable backend remains retryable without exposing an internal message',async t=>{
  setup(t,{error:{message:'internal database failure: diagnostic text'}});const response=await traveller.POST(request('/api/booking-requests','POST',input()));assert.equal(response.status,503);const body=await response.json();assert.equal(body.code,'UNAVAILABLE');assert.equal(body.retryable,true);assert.equal(JSON.stringify(body).includes('diagnostic text'),false);
});

const mutes = await handler('../app/api/notifications/mutes/route.ts');
const history = await handler('../app/api/booking-requests/experiences/route.ts');
const { entityLink } = await handler('../lib/notifications/repository.ts');
const actorHeader = { 'X-Kinnso-Intent-Actor': actor };
const base = '/api/booking-requests/experiences';
const timestamp = '2026-08-10T09:34:11.678901+00:00';
const idAt = i => '00000000-0000-4000-9000-' + String(i).padStart(12, '0');

// Use the installed PostgREST query builder. No fetch leaves this process.
function tables(respond) {
  const calls = [];
  const client = createClient('https://fixture.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const { pathname, searchParams } = new URL(url);
      const call = { table: pathname.split('/').at(-1), method: init.method, ...Object.fromEntries(searchParams) };
      calls.push(call);
      return Response.json(respond(call));
    } },
  });
  globalThis.__bookingClient.from = client.from.bind(client);
  return calls;
}

test('both booking entity generations follow the event recipient and locale', () => {
  for (const locale of ['en', 'zh-HK']) for (const entityType of ['booking_request', 'booking_request_creator']) {
    const destination = type => entityLink({ type: 'booking.' + type, entityType, entityId: booking }, locale);
    for (const type of ['requested', 'withdrawn', 'payment_received', 'payment_window_expired'])
      assert.equal(destination(type), '/' + locale + '/studio');
    for (const type of ['accepted', 'declined', 'dates_blocked', 'paid', 'payment_expired', 'payment_deadline_soon'])
      assert.equal(destination(type), '/' + locale + '/requests');
  }
  assert.equal(entityLink({ type: 'booking.requested', entityType: 'booking_request', entityId: 'invalid' }, 'en'), null);
});

test('both expiry notices and the deadline reminder can be muted or unmuted, with no delivery or payment calls', async t => {
  const calls = setup(t);
  const path = '/api/notifications/mutes';
  for (const eventType of ['booking.payment_expired', 'booking.payment_window_expired', 'booking.payment_deadline_soon']) {
    for (const muted of [true, false]) {
      const response = await mutes.PUT(request(path, 'PUT', { eventType, muted }, actorHeader));
      assert.equal(response.status, 200);
      assert.deepEqual(calls.at(-1), { name: 'kinnso_set_notification_mute', args: { p_event_type: eventType, p_muted: muted } });
    }
  }
  assert.equal((await mutes.PUT(request(path, 'PUT', { eventType: 'booking.unknown', muted: true }))).status, 400);
  assert.equal(business(calls).length, 6);
});

for (const isCreator of [true, false]) for (const patched of [false, true]) {
  test(`${isCreator ? 'creator' : 'traveller'} history traverses hundreds of exact ties once with ${patched ? 'corrected' : 'deployed'} SQL`, async t => {
    setup(t);
    const role = isCreator ? creator : traveller;
    const rows = Array.from({ length: 318 }, (_, i) => ({
      id: idAt(i), status: i % 2 ? 'requested' : i === 102 ? 'paid' : 'declined',
      createdAt: i < 291 ? timestamp : '2026-08-10T09:34:11.678900+00:00',
      guideId: guide, guideTitle: 'Guide', message: String(i), amountMinor: i === 102 ? 2200 : null,
    }));
    const pending = row => isCreator && row.status !== 'requested' ? 1 : 0;
    rows.sort((a, b) => pending(a) - pending(b) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    const session = globalThis.__bookingClient;
    const original = session.rpc;
    session.rpc = async (name, args) => {
      if (name === 'kinnso_actor') return original(name, args);
      if (name === 'kinnso_traveller_payment' && !isCreator) {
        assert.equal(args.p_booking_request_id, idAt(102));
        return { data: { bookingRequestId: idAt(102), paymentStatus: 'paid', amountMinor: 2200, currency: 'HKD', checkoutUrl: 'private', enabled: false } };
      }
      assert.equal(name, isCreator ? 'kinnso_creator_booking_requests' : 'kinnso_my_booking_requests');
      const { p_cursor_created_at: date, p_cursor_id: id, p_cursor_pending: group = 0, p_limit: limit } = args;
      const matches = rows.filter(row => !date || pending(row) > group || (pending(row) === group &&
        (row.createdAt < date || (row.createdAt === date && (patched ? row.id > id : row.id < id)))));
      return { data: { items: matches.slice(0, limit), hasMore: matches.length > limit, ...(patched ? { cursorOrder: 'id-asc' } : {}) } };
    };
    const calls = tables(q => rows.filter(row => 'eq.' + row.createdAt === q.created_at && row.id > q.id.slice(3) &&
      (!q.status || (row.status === 'requested') === (q.status === 'eq.requested')))
      .slice(0, Number(q.limit)).map(({ id, status, createdAt, guideId, message }) =>
        ({ id, status, createdAt, guideId, message, guide: null })));
    const seen = [];
    let cursor = '';
    do {
      const response = await role.GET(request('/api/booking-requests' + (cursor ? '?cursor=' + cursor : ''), 'GET', undefined, actorHeader));
      assert.equal(response.status, 200);
      const { data } = await response.json();
      assert.equal(data.actorId, actor);
      assert.equal(data.hasMore, !!data.nextCursor);
      assert.ok(data.items.length <= 50 && data.items.length > 0);
      seen.push(...data.items);
      assert.ok(seen.length <= rows.length);
      cursor = data.nextCursor;
    } while (cursor);
    assert.deepEqual(seen.map(row => row.id), rows.map(row => row.id));
    assert.equal(seen.find(row => row.status === 'paid').amountMinor, 2200);
    assert.doesNotMatch(JSON.stringify(seen), /checkoutUrl/);
    assert.equal(calls.length > 0, !patched);
    for (const q of calls) {
      assert.equal(q.table, 'booking_requests');
      assert.equal(q[isCreator ? 'creator_id' : 'traveler_user_id'], 'eq.' + actor);
      assert.equal(q.order, 'id.asc');
      assert.equal(q.limit, '51');
      assert.match(q.id, /^gt\./);
      assert.doesNotMatch(q.select, /payment|traveler_user_id/);
    }
  });
}

test('malformed cursors fail closed and inactive creators cannot reach the owner table reader', async t => {
  const rpc = setup(t, { error: { message: 'creator_required' } });
  const calls = tables(() => []);
  const page = (payload, route = creator) => route.GET(request('/api/booking-requests?cursor=' +
    Buffer.from(JSON.stringify(payload)).toString('base64url'), 'GET'));
  assert.equal((await page({ i: booking, c: timestamp, p: 2 })).status, 400);
  assert.equal((await page({ i: booking, c: timestamp, p: 0 }, traveller)).status, 400);
  assert.equal((await page({ i: booking, c: timestamp + ',id.neq.any' }, traveller)).status, 400);
  assert.equal(business(rpc).length, 0);
  assert.equal((await page({ i: booking, c: timestamp, p: 0 })).status, 403);
  assert.equal(calls.length, 0);
});

test('experience history projects only owned records and public listings, retaining unavailable bookings and saves', async t => {
  setup(t);
  const experience = { title: 'Walk', status: 'published', published_at: timestamp, slug: '小店', city: 'Hong Kong', merchant_profile_id: guide };
  const row = { id: booking, created_at: timestamp, experiences: experience, status: 'completed', total_amount: 125.75, currency: 'HKD',
    qty: 2, experience_availability: null, guest_email: 'private', stripe_checkout_session_id: 'private' };
  const calls = tables(q => q.table === 'merchant_public_profiles' ? [{ id: guide, company_name: 'Shop' }] :
    [row, { ...row, id: other, experiences: null }, { ...row, id: guide, experiences: { ...experience, status: 'draft', title: 'private' } }]);
  for (const list of ['bookings', 'saved']) {
    const response = await history.GET(request(base + '?list=' + list + '&traveler_user_id=' + other, 'GET', undefined, actorHeader));
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /private, no-store/);
    const { data } = await response.json();
    assert.equal(data.actorId, actor);
    assert.equal(data.items.length, 3);
    assert.equal(data.items[0].experience.merchant, 'Shop');
    assert.equal(data.items[1].experience, null);
    assert.equal(data.items[2].experience, null);
    assert.doesNotMatch(JSON.stringify(data), /private|stripe|guest_email/);
    if (list === 'bookings') assert.deepEqual(data.items[1].booking, { status: 'completed', quantity: 2, date: null, totalAmount: 125.75, currency: 'HKD' });
    else assert.equal(data.items[0].booking, null);
  }
  for (const q of calls.filter(q => q.table !== 'merchant_public_profiles')) {
    assert.equal(q.traveler_user_id, 'eq.' + actor);
    assert.equal(q.order, 'created_at.desc,id.asc');
    assert.doesNotMatch(q.select, /!inner|stripe|guest_email|\*/);
  }
});

test('saved experience pages keep database precision and validate both cursor fields before querying', async t => {
  setup(t);
  const calls = tables(() => Array.from({ length: 26 }, (_, i) => ({ id: idAt(i), created_at: timestamp, experiences: null })));
  const url = base + '?list=saved';
  const { data } = await (await history.GET(request(url, 'GET'))).json();
  assert.equal(data.items.length, 25);
  assert.equal(data.nextCursor, timestamp + ',' + idAt(24));
  const more = after => history.GET(request(url + '&after=' + encodeURIComponent(after), 'GET'));
  assert.equal((await more(data.nextCursor + ',id.neq.any')).status, 400);
  assert.equal((await more(data.nextCursor)).status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].or, `(created_at.lt.${timestamp},and(created_at.eq.${timestamp},id.gt.${idAt(24)}))`);
});

test('only the matching actor can delete one specific save, never a booking or a replacement save', async t => {
  setup(t);
  const calls = tables(q => q.id === 'eq.' + booking ? [{ id: booking }] : []);
  const remove = (id, headers = actorHeader) => history.DELETE(request(base + '?id=' + id, 'DELETE', undefined, headers));
  assert.equal((await remove(booking, {})).status, 400);
  assert.equal((await remove(booking, { 'X-Kinnso-Intent-Actor': other })).status, 401);
  assert.equal((await remove(booking, { ...actorHeader, Origin: 'https://other.example' })).status, 403);
  assert.equal((await remove('bad')).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await remove(booking)).status, 200);
  assert.equal((await remove(other)).status, 404);
  assert.deepEqual(calls.map(q => [q.table, q.method, q.traveler_user_id, q.id]),
    [booking, other].map(id => ['experience_saves', 'DELETE', 'eq.' + actor, 'eq.' + id]));
});

test('signed-out users cannot read or remove experience records', async t => {
  setup(t, { guest: true });
  const calls = tables(() => []);
  for (const list of ['saved', 'bookings']) assert.equal((await history.GET(request(base + '?list=' + list, 'GET'))).status, 401);
  assert.equal((await history.DELETE(request(base + '?id=' + booking, 'DELETE', undefined, actorHeader))).status, 401);
  assert.equal(calls.length, 0);
});

test('the Studio list, decisions, trip completion and upcoming dates require the active creator role', async t => {
  const upcoming = await handler('../app/api/creator/booking-requests/upcoming/route.ts');
  const calls = setup(t, { roles: ['traveller', 'merchant'] });
  const path = '/api/creator/booking-requests';
  assert.equal((await creator.GET(request(path, 'GET'))).status, 403);
  assert.equal((await upcoming.GET(request(path + '/upcoming', 'GET'))).status, 403);
  for (const status of ['accepted', 'declined', 'completed']) {
    assert.equal((await creator.PATCH(request(path, 'PATCH', { id: booking, status }, actorHeader))).status, 403);
  }
  assert.equal(business(calls).length, 0);
});
