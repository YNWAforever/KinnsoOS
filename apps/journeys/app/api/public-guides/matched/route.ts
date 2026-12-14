import { failure, reply } from '../../../../lib/api/server';
import { uuid } from '../../../../lib/api/validation';
import { resolveDestinationIdForCity } from '../../../../lib/seo/public-destinations';
import { readTripGuideMatches } from '../../../../lib/seo/trip-guide-matches';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const destinationId = searchParams.get('destinationId');
  const cityId = searchParams.get('cityId');
  if (searchParams.size !== 2 || !cityId || !/^Q[1-9][0-9]{0,10}$/.test(cityId) || destinationId?.length !== 36 || !uuid(destinationId)) {
    return failure('INVALID', 400);
  }
  if (process.env.KINNSO_TRIP_GUIDE_MATCHING_ENABLED !== 'true' ||
      (await resolveDestinationIdForCity(cityId, process.env))?.toLowerCase() !== destinationId.toLowerCase()) {
    return reply({ok:true, data:{status:'unavailable',items:[]}});
  }
  const data = await readTripGuideMatches(destinationId, null, process.env);
  return reply({ ok: true, data });
}
