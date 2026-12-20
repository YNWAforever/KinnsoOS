import {backendTarget,type Environment} from '../contracts/capabilities.ts';
import {eventNames,locales,outcomes,sources,surfaces,starterSearchOutcomes,type DiscoveryEvent} from './contracts.ts';

export function safeEvents(events:DiscoveryEvent[]):DiscoveryEvent[]|null {
  if(!Array.isArray(events)||events.length<1||events.length>11)return null;
  const rows:DiscoveryEvent[]=[];
  for(const e of events){
    if(!e||Object.keys(e).length!==6||!eventNames.includes(e.event)||!sources.includes(e.source)||
      !surfaces.includes(e.surface)||!locales.includes(e.locale)||!outcomes.includes(e.outcome)||
      typeof e.content!=='string')return null;
    const {event,source,locale,surface,content,outcome}=e;
    if(surface==='starters'&&((event!=='mcp_search'&&event!=='api_search')||locale==='none'||content!==''||
      !starterSearchOutcomes.includes(outcome)))return null;
    if(content && !(
      (['city','place','places'].includes(surface)&&/^q[1-9]\d{0,10}$/.test(content))||
      (surface==='articles'&&/^(destinations|dining|shopping)\/[A-Za-z0-9][A-Za-z0-9_-]{0,115}$/.test(content))
    ))return null;
    rows.push({event,source,locale,surface,content,outcome});
  }
  return rows;
}

let places:Set<string>|undefined,cities:Set<string>|undefined;
export async function knownPage(e:DiscoveryEvent) {
  if(!e.content||!['place','city'].includes(e.surface))return true;
  if(!cities||!places){
    const {default:world}=await import('../places/world-data.json',{with:{type:'json'}});
    cities=new Set(Object.keys(world.cities).map(id=>id.toLowerCase()));
    places=new Set(world.places.map(p=>p.qid.toLowerCase()));
  }
  return (e.surface==='city'?cities:places).has(e.content);
}

// Only the server adapter calls this writer. Never forward browser headers or cookies.
export async function sendCounters(events:DiscoveryEvent[],env:Environment,transport=fetch) {
  try{
    const rows=safeEvents(events);
    if(!rows||env.KINNSO_DISCOVERY_METRICS_ENABLED!=='true')return;
    const target=backendTarget(env);
    const key=env.KINNSO_SUPABASE_SECRET_KEY||env.KINNSO_SUPABASE_SERVICE_ROLE_KEY;
    if(!target||!key||key===target.key||/\s/.test(key))return;
    const host=new URL(target.origin).hostname;
    if(!/^[a-z0-9]+\.supabase\.co$/.test(host))return;
    const headers:Record<string,string>={'Content-Type':'application/json',apikey:key};
    if(!/^sb_secret_[A-Za-z0-9_-]+$/.test(key)){
      const parts=key.split('.');
      if(parts.length!==3)return;
      const claims=JSON.parse(Buffer.from(parts[1],'base64url').toString());
      if(claims.role!=='service_role'||claims.ref!==host.split('.')[0])return;
      headers.Authorization='Bearer '+key;
    }
    for(const row of rows)if(!await knownPage(row))return;
    const r=await transport(new URL('/rest/v1/rpc/record_discovery_metrics',target.origin),{
      method:'POST',cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(3000),
      headers,body:JSON.stringify({p_events:rows}),
    });
    await r.body?.cancel();
    return r.ok;
  }catch{return false;}
}
