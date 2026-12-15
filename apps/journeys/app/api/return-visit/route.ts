import {createHash} from 'node:crypto';
import {apiContext,backendFailure,boundedBody,failure,reply} from '../../../lib/api/server';
import {object,uuid} from '../../../lib/api/validation';
import {confirmedJourney,journeyTripCreatedAt} from '../../../lib/journey-flow/write';
import {successEvent} from '../../../lib/telemetry/server';

export async function POST(request: Request) {
  const ctx=await apiContext(request,'trips',true);
  if(ctx.response)return ctx.response;
  // Preserve the original bodyless aggregate endpoint.
  let tripId: string | undefined;
  if(request.body) {
    try {
      const body=object(await boundedBody(request,128),['tripId']);
      if(!uuid(body.tripId))return failure('INVALID',400);
      tripId=body.tripId;
    } catch { return failure('INVALID',400); }
    const created=await journeyTripCreatedAt(request,ctx.client,ctx.actor.id,tripId);
    if(!created || Date.parse(created)>Date.now()-86400000)return reply({ok:true,data:{accepted:false}});
  }
  let result;
  try { result=await ctx.client.rpc('record_kinnso_return_visit'); }
  catch { return failure('UNAVAILABLE',503); }
  if(result.error)return backendFailure(result.error);
  if(result.data?.accepted!==true)return reply({ok:true,data:result.data});
  try {
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    const h=createHash('sha256').update(ctx.actor.id+':return_visit:'+day).digest('hex');
    const id=h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);
    await successEvent(ctx.actor,'return_visit',id);
  } catch { /* The return RPC already accepted this visit. */ }
  const measurement=await confirmedJourney(request,'trip_returned',tripId);
  return reply({ok:true,data:result.data,...measurement});
}
