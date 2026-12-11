import {apiContext,backendFailure,boundedBody,failure,reply} from '../../../../lib/api/server';
import {object,uuid} from '../../../../lib/api/validation';
import {successEvent,timedRpc} from '../../../../lib/telemetry/server';

/** Save the live district-day edition as one editable trip.
 *  One request id mints at most one trip; retries replay the recorded result. */
export async function POST(request: Request) {
  const ctx = await apiContext(request,'trips',true); if (ctx.response) return ctx.response;
  let command:{requestId:string;editionId:string};
  try {
    const body = object(await boundedBody(request),['requestId','editionId']);
    if (!uuid(body.requestId) || !uuid(body.editionId)) return failure('INVALID',400);
    command = {requestId:String(body.requestId),editionId:String(body.editionId)};
  } catch { return failure('INVALID',400); }
  let result:Awaited<ReturnType<typeof timedRpc>>;
  try {
    result = await timedRpc(ctx.client,'create_district_day_trip',
      {p_request_id:command.requestId,p_edition_id:command.editionId},ctx.actor);
  } catch {
    // A transport exception may follow a commit. Never call it a validation failure.
    return failure('UNAVAILABLE',503);
  }
  if (result.error) {
    const response = backendFailure(result.error),code = result.error.code ?? '';
    if (response.status === 400 && code !== 'P0001' && code !== '23514' && !code.startsWith('22'))
      return failure('UNAVAILABLE',503);
    return response;
  }
  const tripId:unknown = result.data?.id;
  if (!uuid(tripId)) return failure('UNAVAILABLE',503);
  try { await successEvent(ctx.actor,'trip_created',command.requestId); } catch {
    // Optional measurement cannot discard a known durable acknowledgement.
  }
  return reply({ok:true,data:{tripId,revision:result.data?.revision}},201);
}

/** Adjacency data for the private editor: the reviewed connecting leg and the
 *  two stop positions it joins. Null for a trip saved without a district day. */
export async function GET(request: Request) {
  const ctx = await apiContext(request,'trips'); if (ctx.response) return ctx.response;
  const url = new URL(request.url);
  const tripId = url.searchParams.get('tripId');
  if (url.search.length > 128 || url.searchParams.size !== 1 || !uuid(tripId))
    return failure('INVALID',400);
  const result = await ctx.client.rpc('get_trip_district_day',{p_trip_id:tripId});
  if (result.error) return backendFailure(result.error);
  return reply({ok:true,data:result.data ?? null});
}
