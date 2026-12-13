import {readReleases} from '../newsroom/visibility.ts';
import {backendTarget,type Environment} from '../contracts/capabilities.ts';

// Do not turn this into a general proxy. The caller cannot choose a URL, a table
// or arbitrary request headers. Service credentials never enter client state.
const allowed=new Set(['newsroom_public','newsroom_photo_live','newsroom_photo_sources','newsroom_photo_public','newsroom_photo_upload']);
export async function serviceRpc(name:string,args:Record<string,unknown>,env:Environment=process.env,transport:typeof fetch=fetch):Promise<unknown>{
  const enabled=name==='newsroom_photo_upload' ? env.KINNSO_NEWSROOM_ENABLED==='true' : readReleases(env);
  if(typeof window!=='undefined'||!enabled||!allowed.has(name))throw Error('UNAVAILABLE');
  const target=backendTarget(env);
  const secret=env.KINNSO_SUPABASE_SECRET_KEY||env.KINNSO_SUPABASE_SERVICE_ROLE_KEY;
  if(!target||!secret||secret===target.key||/\s/.test(secret))throw Error('UNAVAILABLE');
  const url=new URL('/rest/v1/rpc/'+name,target.origin);
  const local=env.KINNSO_ENVIRONMENT==='local' && url.hostname==='127.0.0.1' && url.protocol==='http:';
  if(!local&&(url.protocol!=='https:'||!/^([a-z0-9]+)\.supabase\.co$/.test(url.hostname)||url.port))throw Error('UNAVAILABLE');
  const headers=new Headers({'Content-Type':'application/json',apikey:secret});
  if(!/^sb_secret_[a-zA-Z0-9_-]+$/.test(secret)){
    const parts=secret.split('.');
    if(parts.length!==3||parts.some(p=>!p))throw Error('UNAVAILABLE');
    const claims=JSON.parse(Buffer.from(parts[1],'base64url').toString());
    if(claims.role!=='service_role'||(!local&&claims.ref!==url.hostname.split('.')[0]))throw Error('UNAVAILABLE');
    headers.set('Authorization','Bearer '+secret);
  }
  const res=await transport(url,{method:'POST',headers,cache:'no-store',credentials:'omit',
    redirect:'error',signal:AbortSignal.timeout(9000),body:JSON.stringify(args)});
  if(!res.ok){await res.body?.cancel();throw Error('UNAVAILABLE');}
  const reader=res.body?.getReader();
  if(!reader)return null;
  const parts:Uint8Array[]=[];let bytes=0;
  try {
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      bytes+=part.value.byteLength;
      if(bytes>3_500_000){await reader.cancel();throw Error('UNAVAILABLE');}
      parts.push(part.value);
    }
  }finally{reader.releaseLock();}
  const data=Buffer.concat(parts).toString('utf8');
  return data ? JSON.parse(data) : null;
}
