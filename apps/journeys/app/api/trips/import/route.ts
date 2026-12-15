import {confirmedJourney,confirmedTripId} from '../../../../lib/journey-flow/write';
import {successEvent,timedRpc} from '../../../../lib/telemetry/server';
import {apiContext,backendFailure,boundedBody,failure,reply} from '../../../../lib/api/server';
import {object,uuid} from '../../../../lib/api/validation';
import {readTripIntentContext} from '../../../../lib/journey-flow/contracts';
export async function POST(request:Request) {
 const ctx=await apiContext(request,'trips',true);if(ctx.response)return ctx.response;
 try{
  const body=object(await boundedBody(request),['requestId','sourceId','payload']);
  if(!uuid(body.requestId)||typeof body.sourceId!=='string')return failure('INVALID',400);
  const {tripIntent,...payload}=object(body.payload,['title','timezone','startDate','days','pendingPhotos','tripIntent']);
  const context=readTripIntentContext(tripIntent);
  if(tripIntent!==undefined){
   if(!context)return failure('INVALID',400);
   const {reviewedTripIntentSelection}=await import('../../../../lib/journey-flow/studio-context');
   const reviewed=reviewedTripIntentSelection(context);
   if(!reviewed)return failure('INVALID',400);
   // The RPC resolves the current mapping when it creates the trip.
   payload.destinationSelection={cityId:context.cityId,...reviewed.place?{place:reviewed.place}:{}};
  }
  const result=await timedRpc(ctx.client,'import_local_trip',{p_request_id:body.requestId,p_source_id:body.sourceId,p_payload:payload},ctx.actor);
  if(result.error)return backendFailure(result.error);
  try{await successEvent(ctx.actor,'trip_imported',body.requestId)}catch{/* Import already succeeded. */}
  const raw=result.data && typeof result.data==='object' && !Array.isArray(result.data)
   ? result.data as Record<string,unknown> : null;
  const journeyProof=raw && typeof raw.journeyProof==='string' && /^[0-9a-f]{64}$/.test(raw.journeyProof)
   ? raw.journeyProof : undefined;
  let receipt=result.data;
  if(raw && Object.hasOwn(raw,'journeyProof')){
   const {journeyProof:_,...data}=raw;
   receipt=data as typeof result.data;
  }
  const measurement=context && journeyProof
   ? await confirmedJourney(request,'account_trip_saved',confirmedTripId(receipt),{selection:context,importProof:journeyProof})
   : {};
  return reply({ok:true,data:receipt,...measurement});
 }catch{return failure('INVALID',400)}
}
