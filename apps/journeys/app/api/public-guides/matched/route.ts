import { apiContext, boundedBody, failure, reply } from '../../../../lib/api/server';
import { object, uuid } from '../../../../lib/api/validation';
import { readTravellerPilotDestinationAccess } from '../../../../lib/pilot/traveller-access';
import {
  approvedTravellerPilotDestination, travellerTripIntentMode,
} from '../../../../lib/pilot/traveller-request';
import type { RpcClient } from '../../../../lib/telemetry/repository';
import { resolveDestinationIdForCity } from '../../../../lib/seo/public-destinations';
import { readTripGuideMatches } from '../../../../lib/seo/trip-guide-matches';
import { parseGuideMatchPlaceIds } from '../../../../lib/trips/match-place-ids';

export function GET(request: Request) {
  return matched(request, false);
}

export function POST(request: Request) {
  return matched(request, true);
}

async function matched(request: Request, post: boolean) {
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
  let destinationId: unknown;
  let cityId: unknown;
  let placeIds: string[] | null = [];
  if (post) {
    if (searchParams.size) return failure('INVALID', 400);
    try {
      const body = object(await boundedBody(request, 16_384), ['destinationId', 'cityId', 'placeIds']);
      ({ destinationId, cityId } = body);
      placeIds = parseGuideMatchPlaceIds(body.placeIds);
    } catch {
      return failure('INVALID', 400);
    }
  } else {
    if (searchParams.size !== 2) return failure('INVALID', 400);
    destinationId = searchParams.get('destinationId');
    cityId = searchParams.get('cityId');
  }
  if (!placeIds || typeof cityId !== 'string' || !/^Q[1-9][0-9]{0,10}$/.test(cityId) || !uuid(destinationId)) {
    return failure('INVALID', 400);
  }
  if (process.env.KINNSO_TRIP_GUIDE_MATCHING_ENABLED !== 'true') {
    return reply({ok:true, data:{status:'unavailable',items:[]}});
  }
  let approved = destinationId;
  if (mode === 'pilot') {
    const access = await readTravellerPilotDestinationAccess(client, process.env);
    if (access.status === 'denied') return failure('FORBIDDEN', 403);
    if (access.unresolved.has(cityId)) return reply({ok:true, data:{status:'unavailable', items:[]}});
    const current = approvedTravellerPilotDestination(access.destinations, cityId, destinationId);
    if (!current) return reply({ok:true, data:{status:'unavailable',items:[]}});
    approved = current;
  } else if ((await resolveDestinationIdForCity(cityId, process.env))?.toLowerCase() !== destinationId.toLowerCase()) {
    return reply({ok:true, data:{status:'unavailable',items:[]}});
  }
  const data = await readTripGuideMatches(approved, null, process.env, fetch, placeIds);
  return reply({ ok: true, data });
}
