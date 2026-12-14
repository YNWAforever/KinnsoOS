import {build} from 'esbuild';
import {createRequire} from 'node:module';

export const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const tripId = '11111111-1111-4111-8111-111111111111';
export const guideId = '22222222-2222-4222-8222-222222222222';
export const requestId = '33333333-3333-4333-8333-333333333333';
export const flowId = '44444444-4444-4444-8444-444444444444';
export const context = {planSource:'city', cityId:'Q1490', locale:'en', destinationId:null};
const origin = 'https://journeys.example', backend = 'https://backend.example';
const require = createRequire(import.meta.url);

// Exercise the real authentication gate, stage parser and writer. Only the two Supabase transports are local.
export async function route(path, data) {
  const bundle = await build({entryPoints:['app/api/'+path+'/route.ts'], bundle:true, write:false,
    platform:'node', format:'cjs', packages:'external', external:['*/supabase/server']});
  const env = {
    KINNSO_SITE_URL:origin, KINNSO_SUPABASE_URL:backend, KINNSO_APPROVED_SUPABASE_ORIGIN:backend,
    KINNSO_LEGACY_AUTH_ORIGIN:backend, KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
    KINNSO_SUPABASE_SECRET_KEY:'sb_secret_fixture', KINNSO_ENABLED_CAPABILITIES:'trips,bookmarks,telemetry',
    KINNSO_JOURNEY_FLOW_ENABLED:'true', KINNSO_ENVIRONMENT:'local',
  };
  const calls = [], events = [], state = {data, owner:actor};
  const client = {
    auth:{getUser:async () => ({data:{user:{id:actor}}})},
    rpc:async name => {
      if (name === 'kinnso_actor') return {data:{id:actor,roles:['traveller']}};
      calls.push(name);
      if (state.lost) throw Error('lost response');
      return {data:state.data, error:state.error ?? null};
    },
    from:() => {
      const filters = {};
      return {select(){return this},abortSignal(){return this}, eq(key,value){filters[key]=value;return this}, async maybeSingle(){
        return {data:filters.id===tripId && filters.owner_user_id===state.owner
          ? {id:tripId,created_at:state.createdAt ?? '2020-01-01T00:00:00.000Z'} : null};
      }};
    },
  };
  let headers;
  const module = {exports:{}};
  const dependency = name => name.endsWith('/supabase/server') ? {serverClient:async()=>client}
    : name==='next/headers' ? {headers:async()=>headers} : require(name);
  const transport = async (url, options) => {
    calls.push(new URL(url).pathname.split('/').pop());
    events.push(JSON.parse(options.body));
    if(state.stall){state.signal=options.signal;return new Promise(()=>{});}
    return state.down ? Response.json({}, {status:503}) : Response.json({accepted:true});
  };
  new Function('require','module','exports','process','fetch',bundle.outputFiles[0].text)(
    dependency,module,module.exports,{env},transport);
  async function post(body, extra={}, query) {
    headers = new Headers({host:'journeys.example',origin,'Content-Type':'application/json',
      cookie:['kinnso-analytics-consent','v2:accepted'].join('='),'X-Kinnso-Intent-Actor':actor,
      'X-Kinnso-Journey-Flow':flowId,'X-Kinnso-Journey-Context':JSON.stringify(context),...extra});
    if(query)return module.exports.GET(new Request(origin+'/api/'+path+query,{headers}));
    return module.exports.POST(new Request(origin+'/api/'+path,{method:'POST',headers,body:JSON.stringify(body)}));
  }
  return {post,events,calls,state,env};
}
