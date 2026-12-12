import {publicAccountLanguage, publicLanguage} from '../seo/public-language.ts';
import {safeReturnPath} from './return-path.ts';

export function ambiguousCallback(params: URLSearchParams): boolean {
  return ['code','token_hash','type','flow','next','locale'].some(key => params.getAll(key).length > 1)
    || (params.has('code') && params.has('token_hash'));
}

/** Delegate internally. The authenticated callback alone may exchange a code or verify an OTP. */
export function prepareLegacyAuthCallback(request: Request, rawLocale: string): Request | null {
  const language = publicLanguage(rawLocale);
  if (request.method !== 'GET' || !language) return null;
  const url = new URL(request.url);
  const params = url.searchParams;
  if (ambiguousCallback(params)) return null;
  const target = new URL('/auth/callback',url.origin);
  for (const key of ['code','token_hash','type','flow']) {
    const value = params.get(key);
    if (value !== null) target.searchParams.set(key,value);
  }
  // The email may have been opened from a different language than the destination.
  target.searchParams.set('locale',publicAccountLanguage(language));
  const next = params.get('next') ?? '/' + language + '/studio';
  target.searchParams.set('next',safeReturnPath(next,language,true));
  return new Request(target,{method:'GET',headers:request.headers});
}
