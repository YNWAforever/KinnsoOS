import {NextResponse} from 'next/server';
import {sameOrigin, object} from '../../../../lib/api/validation';
import {boundedBody, failure} from '../../../../lib/api/server';
import {delJourneyFlow} from '../../../../lib/journey-flow/write';
import {uuid} from '../../../../lib/telemetry/events';
import {capabilities} from '../../../../lib/contracts/capabilities';
import {
  analyticsConsentCookie, analyticsConsentMaxAge, journeyConsentVersion, journeyMeasurementEnabled, journeyTrackingKeys,
} from '../../../../lib/journey-flow/consent';

export async function POST(request: Request) {
  if (!sameOrigin(request, process.env.KINNSO_SITE_URL)) return failure('FORBIDDEN', 403);
  if (capabilities(process.env).telemetry.mode !== 'connected') return failure('UNAVAILABLE', 503);
  try {
    const {accepted, version, flowId} = object(await boundedBody(request, 1024), ['accepted', 'version', 'flowId']);
    if (flowId !== undefined && (accepted !== false || version !== journeyConsentVersion ||
        typeof flowId !== 'string' || !uuid.test(flowId))) return failure('INVALID', 400);
    if (typeof accepted !== 'boolean' || (version !== undefined && version !== journeyConsentVersion)) {
      return failure('INVALID', 400);
    }

    const response = NextResponse.json({ok:true}, {headers:{'Cache-Control':'private, no-store'}});
    const cookieOptions = {httpOnly:true, secure:new URL(request.url).protocol === 'https:', sameSite:'strict', path:'/'} as const;
    // Cached clients without the new notice can still grant aggregate consent.
    if (accepted && version === undefined) {
      response.cookies.set(analyticsConsentCookie, 'v1:accepted', {
        ...cookieOptions, maxAge:analyticsConsentMaxAge,
      });
    } else if (accepted) {
      if (journeyMeasurementEnabled(process.env)) {
        response.cookies.set(analyticsConsentCookie, journeyConsentVersion + ':accepted', {
          ...cookieOptions, maxAge:analyticsConsentMaxAge,
        });
      }
    } else {
      response.cookies.set(analyticsConsentCookie, journeyConsentVersion + ':denied', {
        ...cookieOptions, maxAge:analyticsConsentMaxAge,
      });
      if (typeof flowId === 'string') await delJourneyFlow(flowId);
      for (const key of journeyTrackingKeys) response.cookies.set(key, '', {...cookieOptions, maxAge:0});
    }
    return response;
  } catch { return failure('INVALID', 400); }
}
