import {resolveDestinationIdForCityResult} from '../../../lib/seo/public-destinations.ts';
import {publicLanguage} from '../../../lib/seo/public-language.ts';
import {readStarterTrip} from '../../../lib/studio/starter-trip.ts';
import type {GuideContext} from '../../../lib/trips/guest-drafts.ts';

type FailureCode = 'invalid' | 'route_needs_review' | 'unavailable';

function reply(status: number, result: FailureCode | GuideContext | null) {
  const body = typeof result === 'string' ? {ok:false, code:result} : {ok:true, guideContext:result};
  return Response.json(body, {
    status,
    headers: {'cache-control':'no-store', 'x-robots-tag':'noindex, nofollow'}
  });
}

// JSON.parse alone discards duplicate keys. Require exactly three string members
// in the original text, then check the decoded property names.
const jsonString = '"(?:[^"\\\\]|\\\\.)*"';
const member = jsonString+'\\s*:\\s*'+jsonString;
const confirmationShape = new RegExp('^\\s*\\{\\s*(?:'+member+'\\s*,\\s*){2}'+member+'\\s*\\}\\s*$');

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (!confirmationShape.test(raw)) return reply(400, 'invalid');
    body = JSON.parse(raw);
  } catch {
    return reply(400, 'invalid');
  }

  const {starter, lang, digest} = body;
  if (Object.keys(body).length !== 3 || typeof starter !== 'string' ||
      typeof lang !== 'string' || typeof digest !== 'string') return reply(400, 'invalid');
  const locale = publicLanguage(lang);
  if (!locale) return reply(400, 'invalid');

  const result = await readStarterTrip(starter, locale, process.env, fetch);
  if (result.status === 'unavailable') return reply(503, 'unavailable');
  if (result.status === 'absent' || result.preview.digest !== digest) return reply(409, 'route_needs_review');

  let guideContext: GuideContext | null;
  try {
    const mapping = await resolveDestinationIdForCityResult(result.preview.cityId, process.env, fetch);
    guideContext = mapping.status === 'mapped'
      ? {cityId:result.preview.cityId, destinationId:mapping.destinationId.toLowerCase()}
      : null;
  } catch {
    guideContext = null;
  }
  return reply(200, guideContext);
}
