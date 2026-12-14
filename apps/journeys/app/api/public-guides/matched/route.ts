import { failure, reply } from '../../../../lib/api/server';
import { uuid } from '../../../../lib/api/validation';
import { readTripGuideMatches } from '../../../../lib/seo/trip-guide-matches';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const destinationId = searchParams.get('destinationId');
  if (searchParams.size !== 1 || destinationId?.length !== 36 || !uuid(destinationId)) {
    return failure('INVALID', 400);
  }
  const data = await readTripGuideMatches(destinationId, null, process.env);
  return reply({ ok: true, data });
}
