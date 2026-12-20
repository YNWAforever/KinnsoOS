import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { backendTarget } from './lib/contracts/capabilities';
import { applyLegacyEntry, legacyEntry, normalizeOpsSelector } from './lib/routing/legacy-entry';
import { cleanPageQuery } from './lib/auth/return-path';
import {crawlerEvent, measurable} from './lib/discovery-metrics/sources';
import {observeDiscovery} from './lib/discovery-metrics/observe.server';
import {publicLanguage} from './lib/seo/public-language';

export async function proxy(request: NextRequest) {
  // Compose locale normalization with safe page aliases after refreshing cookies.
  const path=request.nextUrl.pathname;
  if (path==='/api/telemetry/discovery' || path==='/api/telemetry/discovery/') {
    // This endpoint needs preference cookies only. Never refresh a session or
    // forward account credentials to a measurement handler.
    const headers=new Headers(request.headers);
    const consent=(headers.get('cookie')??'').split(';').map(c=>c.trim())
      .filter(c=>/^(?:__Host-kinnso-discovery|kinnso-analytics-consent)=/.test(c));
    headers.delete('cookie');
    headers.delete('authorization');
    if(consent.length)headers.set('cookie',consent.join('; '));
    return NextResponse.next({request:{headers}});
  }
  if (/^\/(?:mcp(?:\/inbox)?|api\/(?:agent-catalog|places|partners\/smeassistant))\/?$/.test(path)) {
    return NextResponse.next();
  }
  const locale = publicLanguage(path.split('/')[1]);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete('x-kinnso-crawl-page');
  if(measurable(request,process.env)){
    const event=crawlerEvent(request);
    if(event){
      if(event.surface==='sitemap'||event.surface==='robots')observeDiscovery(request,[event]);
      // Carry only a classified public path into the server layout. The
      // source classifier excludes ambiguous non-document requests.
      else requestHeaders.set('x-kinnso-crawl-page',path);
    }
  }
  requestHeaders.set('x-kinnso-locale', locale ?? 'zh-HK');
  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const target = backendTarget(process.env);
  // The public starter recheck does not use an account session.
  if (target && !/^\/api\/starter-trip\/?$/.test(path)) {
    const client = createServerClient(target.origin, target.key, { cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (values) => {
        for (const { name, value } of values) request.cookies.set(name, value);
        requestHeaders.set('cookie', request.cookies.toString());
        response = NextResponse.next({ request: { headers: requestHeaders } });
        for (const { name, value, options } of values) response.cookies.set(name, value, options);
      },
    } });
    await client.auth.getUser();
  }
  const read = request.method === 'GET' || request.method === 'HEAD';
  const entry = legacyEntry(path, request.method);
  const ops = locale && /^\/[^/]+\/ops$/.test(path);
  const invitation = locale && /^\/[^/]+\/(?:ops\/accept-invite|merchant\/invitation)$/.test(path);
  if (read && (entry || ops || invitation)) {
    // Use only the server-visible request target. Never build Location from a fragment.
    const destination = new URL(request.nextUrl.href);
    destination.hash = '';
    const original = destination.href;
    if (entry) applyLegacyEntry(destination, entry);
    normalizeOpsSelector(destination);
    cleanPageQuery(destination, locale ?? 'en');
    if (destination.href !== original) {
      let handoff: NextResponse;
      if (invitation && request.nextUrl.searchParams.has('token')) {
        // Remix sent an Ops proof in the original URL. Keep it out of Location, server
        // page props and navigation links. The recipient scrubs the address in place.
        requestHeaders.set('x-kinnso-locale', destination.pathname.split('/')[1]);
        handoff = NextResponse.rewrite(destination, {request:{headers:requestHeaders}});
      } else {
        // Legacy implicit reset tokens live in the fragment. NextURL drops a bare
        // '#', so replace it with a harmless anchor to prevent inheritance.
        const reset = destination.pathname.endsWith('/reset-password');
        handoff = NextResponse.redirect(reset ? destination.href + '#recovery' : destination, 307);
      }
      for (const cookie of response.cookies.getAll()) handoff.cookies.set(cookie);
      response = handoff;
    }
  }
  if (entry || ops || invitation || /\/(?:auth\/callback|callback|sign-in|sign-up|forgot-password|reset-password)$/.test(path)) {
    // A form POST still needs a same-origin Origin header for the existing CSRF check.
    response.headers.set('Referrer-Policy',response.headers.has('location') ? 'no-referrer' : 'strict-origin');
  }
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
export const config = { matcher: ['/((?!_next/|favicon.svg|photos|source|licenses).*)'] };
