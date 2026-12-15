import {boundedBody} from '../../../../lib/api/server';
import {allowsReferral, discoveryEnabled, excludedHeaders, expiresAt, parseReferral, preference, preferenceCookie, referralConsentVersion} from '../../../../lib/discovery-metrics/referral';
import {observeDiscovery} from '../../../../lib/discovery-metrics/observe.server';

function reply(status: number, cookie?: string) {
  const headers = new Headers({'Cache-Control':'private, no-store'});
  if (cookie) headers.set('Set-Cookie', cookie);
  return new Response(null, {status,headers});
}

export async function POST(request: Request) {
  const {headers} = request;
  if (!discoveryEnabled(process.env, headers)) return reply(404);
  const url = new URL(request.url);
  if (request.method !== 'POST' || url.protocol !== 'https:' || url.search ||
      headers.get('host') !== url.host || headers.get('origin') !== url.origin ||
      headers.get('sec-fetch-site') !== 'same-origin' || headers.get('content-type') !== 'application/json') return reply(403);

  let body: unknown;
  try { body = await boundedBody(request, 160); }
  catch { return reply(400); }

  const now = Date.now();
  const decision = preference(headers, now);
  const blocked = excludedHeaders(headers) || decision === 'denied';
  if (headers.get('x-kinnso-discovery') === 'consent') {
    if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 ||
        !('accepted' in body) || typeof body.accepted !== 'boolean') return reply(400);
    if (body.accepted && blocked) return reply(403);
    const expiry = expiresAt(now);
    const age = Math.floor((expiry - now)/1000);
    const value = referralConsentVersion + (body.accepted ? ':accepted:' + expiry : ':denied');
    return reply(204, preferenceCookie+'='+value+'; Path=/; Max-Age='+age+'; Secure; HttpOnly; SameSite=Lax');
  }

  if (!allowsReferral(headers) || headers.get('x-kinnso-analytics-consent') !== 'accepted') return reply(403);
  const event = parseReferral(body);
  if (!event) return reply(400);
  observeDiscovery(request, [event]);
  return reply(204);
}
