import { apiContext, backendFailure, failure, reply } from '../../../../../lib/api/server';
import { uuid } from '../../../../../lib/api/validation';
import { readTripGuideMatches } from '../../../../../lib/seo/trip-guide-matches';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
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

    // Account snapshots have no trusted city label for trips without a destination.
    const data = await readTripGuideMatches(trip.destinationId, null, process.env);
    return reply({ ok: true, data });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
