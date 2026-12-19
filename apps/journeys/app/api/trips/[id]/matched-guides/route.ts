import { tripGuideMatchPlaceIds } from '../../../../../lib/trips/match-place-ids';
import { apiContext, backendFailure, failure, reply } from '../../../../../lib/api/server';
import { uuid } from '../../../../../lib/api/validation';
import { readTravellerPilotDestinationAccess } from '../../../../../lib/pilot/traveller-access';
import {
  approvedTravellerPilotTripDestination, travellerTripIntentMode,
} from '../../../../../lib/pilot/traveller-request';
import { readTripGuideMatches } from '../../../../../lib/seo/trip-guide-matches';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const mode = travellerTripIntentMode(process.env);
  if (mode === 'closed') return failure('FORBIDDEN', 403);
  if (mode === 'pilot') {
    const site = request.headers.get('sec-fetch-site');
    if (site !== null && site !== 'same-origin') return failure('FORBIDDEN', 403);
  }
  const ctx = await apiContext(request, 'trips');
  if (ctx.response) return ctx.response;
  const { id } = await params;
  if (!uuid(id)) return failure('NOT_FOUND', 404);

  try {
    // The RPC enforces the same owner boundary as the saved trip page.
    const { data: trip, error } = await ctx.client.rpc('get_trip_snapshot', { p_trip_id: id });
    if (error) return backendFailure(error);
    if (!uuid(trip?.id) || trip.id.toLowerCase() !== id.toLowerCase() ||
        (trip.destinationId !== null && !uuid(trip.destinationId))) return failure('UNAVAILABLE', 503);

    if (process.env.KINNSO_TRIP_GUIDE_MATCHING_ENABLED !== 'true') {
      return reply({ ok: true, data: { status: 'unavailable', items: [] } });
    }
    let destinationId = trip.destinationId;
    if (mode === 'pilot') {
      const access = await readTravellerPilotDestinationAccess(ctx.client, process.env);
      if (access.status === 'denied') return failure('FORBIDDEN', 403);
      const current = approvedTravellerPilotTripDestination(access.destinations, destinationId);
      if (!current) return reply({ ok: true, data: { status: 'unavailable', items: [] } });
      destinationId = current;
    }
    // Account snapshots have no trusted city label for trips without a destination.
    const data = await readTripGuideMatches(destinationId, null, process.env, fetch, tripGuideMatchPlaceIds(trip));
    return reply({ ok: true, data });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
