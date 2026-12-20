import {parseWorldQuery,searchWorldPlaces} from '../../../lib/places/world.ts';
import {agentJson, isAllowedAgentOrigin} from '../../../lib/agent-connect/protocol.ts';
import {resolveDestinationIdForCityResult} from '../../../lib/seo/public-destinations.ts';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isAllowedAgentOrigin(request,process.env)) return agentJson({status:'invalid'},403);
  if (request.url.length>4096) return agentJson({status:'invalid'},414);
  const url=new URL(request.url);
  try { decodeURIComponent(url.search); } catch { return agentJson({status:'invalid'},400); }
  const query=parseWorldQuery(url.searchParams);
  if (!query) return agentJson({status:'invalid'},400);
  let data=await searchWorldPlaces(query,process.env);
  if(data.status==='ready' && url.searchParams.has('id') && data.items.length===1 && data.items[0].cityId){
    const mapping=await resolveDestinationIdForCityResult(data.items[0].cityId!,process.env);
    if(mapping.status==='mapped'){
      data={...data,items:[{...data.items[0],destinationId:mapping.destinationId.toLowerCase()}]};
    }
  }
  return agentJson(data,data.status==='ready'?200:data.status==='invalid'?400:503);
}
