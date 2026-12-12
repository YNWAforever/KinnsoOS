import {applyLegacyEntry, isAccountPath, legacyEntry, normalizeOpsSelector} from '../routing/legacy-entry.ts';

const nativePrefix = /^\/(en|zh-HK)(?:\/|$)/;
const localePrefix = /^\/(en|zh-HK|zh-tw|zh-cn|ja|ko|th)(?:\/|$)/;
const authSegment = /\/(?:sign-in|sign-out|sign-up|forgot-password|reset-password|auth|callback)(?:\/|$)/i;
const proofName = /token|invite|proof|secret|signature|session[_-]?id|verifier|credential|authorization|password|api[_-]?key|^(?:.*[_-])?(?:code|otp|session|confirmation|state|email|error_description|redirect_?to|return_?to)$/i;

function carriesProof(value: string): boolean {
  // Nested redirect parameters can themselves contain an encoded provider URL or fragment.
  for (let depth = 0; depth < 4; depth++) {
    if (value.split(/[?&#]/).some(part => part.includes('=') && proofName.test(part.split('=',1)[0]))) return true;
    if (!/%[0-9a-f]{2}/i.test(value)) return false;
    try { value = decodeURIComponent(value); } catch { return true; }
  }
  return true;
}

/** Keep repeatable filters and local intent, never copy private proof fields into another URL. */
export function cleanPageQuery(url: URL, locale: string, depth = 0): void {
  const query = url.searchParams;
  for (const key of new Set(query.keys())) {
    if (key === 'next') {
      const values = query.getAll(key);
      if (depth >= 2 || values.length !== 1) query.delete(key);
      else {
        const next = returnPath(values[0],locale,true,depth + 1);
        if (!next) query.delete(key);
        else if (next !== values[0]) query.set(key,next);
      }
    } else if (proofName.test(key) || /[%=&?#]/.test(key) || query.getAll(key).some(carriesProof)) {
      query.delete(key);
    }
  }
}

function returnPath(value: unknown, locale: string, resolveAliases: boolean, depth = 0): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('/') || value.startsWith('//')) return null;
  try {
    const decoded = decodeURIComponent(value);
    const path = decoded.split(/[?#]/)[0];
    if (/[\\\x00-\x1f\x7f-\x9f]/.test(decoded) || decoded.includes('//') || path.includes(' ') ||
        path.split('/').some(part => part === '.' || part === '..') || authSegment.test(path) ||
        /%(?:25|2f|5c|3f|23)/i.test(value.split(/[?#]/)[0])) return null;
    const url = new URL(value,'https://return.invalid');
    if (url.origin !== 'https://return.invalid') return null;
    url.pathname = url.pathname.replace(/^\/zh-hk(?=\/|$)/, '/zh-HK');
    const unlocalized = !localePrefix.test(url.pathname);
    if (unlocalized) {
      const direct = legacyEntry(url.pathname,'GET');
      if (direct?.dropQuery) {
        applyLegacyEntry(url,direct);
        return url.pathname + url.search;
      }
      const root = locale === 'zh-hk' ? 'zh-HK' : locale;
      if (!localePrefix.test('/' + root) || root.includes('/')) return null;
      const relative = url.pathname.slice(1);
      const localized = '/' + root + url.pathname;
      if (!isAccountPath(relative) && !legacyEntry(localized,'GET') &&
          !/^(?:explore|(?:g|c|m|sessions|destinations|experiences)\/[^/]+)$/.test(relative)) return null;
      url.pathname = localized;
    }
    if (unlocalized || resolveAliases || !nativePrefix.test(url.pathname)) {
      const entry = legacyEntry(url.pathname,'GET');
      if (entry) applyLegacyEntry(url,entry);
    }
    if (/^\/(en|zh-HK)\/ops$/.test(url.pathname) && (url.searchParams.has('creator') || url.searchParams.has('merchant'))) {
      normalizeOpsSelector(url);
    }
    cleanPageQuery(url,url.pathname.split('/')[1],depth);
    if (url.hash && !/^#[\p{L}\p{M}\p{N}_.-]{1,100}$/u.test(decodeURIComponent(url.hash))) url.hash = '';
    const result = url.pathname + url.search + url.hash;
    return result.length <= 2048 ? result : null;
  } catch { return null; }
}

export function safeReturnPath(value: unknown, locale = 'en', resolveAliases = false): string {
  const language = locale === 'zh-HK' || locale === 'zh-hk' ? 'zh-HK' : 'en';
  return returnPath(value,locale,resolveAliases) ?? '/' + language + '/trips';
}
