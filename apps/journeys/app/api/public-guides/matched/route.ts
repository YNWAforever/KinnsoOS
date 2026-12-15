import { apiContext, failure, reply } from '../../../../lib/api/server';
import { uuid } from '../../../../lib/api/validation';
import { readTravellerPilotDestinationAccess } from '../../../../lib/pilot/traveller-access';
import {
  approvedTravellerPilotDestination, travellerTripIntentMode,
} from '../../../../lib/pilot/traveller-request';
import type { RpcClient } from '../../../../lib/telemetry/repository';
import { resolveDestinationIdForCity } from '../../../../lib/seo/public-destinations';
import { readTripGuideMatches } from '../../../../lib/seo/trip-guide-matches';

export async function GET(request: Request) {
  const mode = travellerTripIntentMode(process.env);
  if (mode === 'closed') return failure('FORBIDDEN', 403);
  let client: RpcClient | null = null;
  if (mode === 'pilot') {
    const site = request.headers.get('sec-fetch-site');
    if (site !== null && site !== 'same-origin') return failure('FORBIDDEN', 403);
    const ctx = await apiContext(request, 'trips');
    if (ctx.response) return ctx.response;
    client = ctx.client;
  }
  const { searchParams } = new URL(request.url);
  const destinationId = searchParams.get('destinationId');
  const cityId = searchParams.get('cityId');
  if (searchParams.size !== 2 || !cityId || !/^Q[1-9][0-9]{0,10}$/.test(cityId) || destinationId?.length !== 36 || !uuid(destinationId)) {
    return failure('INVALID', 400);
  }
  if (process.env.KINNSO_TRIP_GUIDE_MATCHING_ENABLED !== 'true') {
    return reply({ok:true, data:{status:'unavailable',items:[]}});
  }
  let approved = destinationId;
  if (mode === 'pilot') {
    const access = await readTravellerPilotDestinationAccess(client, process.env);
    if (access.status === 'denied') return failure('FORBIDDEN', 403);
    if (access.status === 'unavailable') return reply({ok:true, data:{status:'unavailable', items:[]}});
    const current = approvedTravellerPilotDestination(access.destinations, cityId, destinationId);
    if (!current) return reply({ok:true, data:{status:'unavailable',items:[]}});
    approved = current;
  } else if ((await resolveDestinationIdForCity(cityId, process.env))?.toLowerCase() !== destinationId.toLowerCase()) {
    return reply({ok:true, data:{status:'unavailable',items:[]}});
  }
  const data = await readTripGuideMatches(approved, null, process.env);
  return reply({ ok: true, data });
}
