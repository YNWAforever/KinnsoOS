import {boundedBody, failure} from '../../../lib/api/server';
import {sameOrigin} from '../../../lib/api/validation';
import {journeyMeasurementEnabled} from '../../../lib/journey-flow/consent';
import {hasJourneyGrant, parseJourneyStage} from '../../../lib/journey-flow/server';
import {writeJourneyStage} from '../../../lib/journey-flow/write';

export async function POST(request: Request) {
  if (!journeyMeasurementEnabled(process.env)) return failure('NOT_FOUND', 404);
  if (!sameOrigin(request, process.env.KINNSO_SITE_URL) || !hasJourneyGrant(request.headers)) {
    return failure('FORBIDDEN', 403);
  }
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      new URL(request.url).search) return failure('INVALID', 400);

  let event;
  try { event = parseJourneyStage(await boundedBody(request, 1024), true); }
  catch { return failure('INVALID', 400); }

  if (!await writeJourneyStage(event)) return failure('UNAVAILABLE', 503);
  return new Response(null, {status:204, headers:{'Cache-Control':'private, no-store'}});
}
