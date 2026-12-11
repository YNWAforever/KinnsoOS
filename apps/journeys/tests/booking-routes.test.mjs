import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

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
function setup(t,{guest=false,actorMismatch=false,error=null,result={id:booking,status:'requested'}}={}) {
  const env={KINNSO_SUPABASE_URL:'https://test.supabase.co',KINNSO_APPROVED_SUPABASE_ORIGIN:'https://test.supabase.co',KINNSO_LEGACY_AUTH_ORIGIN:'https://test.supabase.co',KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',KINNSO_SITE_URL:origin,KINNSO_ENABLED_CAPABILITIES:'trips,creator',KINNSO_ENVIRONMENT:'local'};
  const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
  const calls=[];
  globalThis.__bookingClient={auth:{getUser:async()=>guest?{data:{user:null},error:{status:401}}:{data:{user:{id:actor}},error:null}},rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='kinnso_actor')return{data:{id:actorMismatch?other:actor,roles:['trips','creator']},error:null};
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
