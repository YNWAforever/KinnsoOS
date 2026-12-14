import type {DiscoveryEvent, Source, Surface} from './contracts';
import {analyticsConsentCookie, readAggregateConsent} from '../journey-flow/consent.ts';
import {publicLanguage, publicLanguages} from '../seo/public-language.ts';
import {CONSOLIDATED_ORIGIN, PUBLIC_ORIGIN} from '../seo/migration-policy.ts';

// Match complete hostnames. In particular, hosted sites, mail and social networks
// on the same provider's other subdomains are not search referrals.
const providers = new Map<string, Source>();
function register(source: Source, hosts: string) {
  for (const host of hosts.split(' ')) providers.set(host, source);
}
for (const suffix of ['com','com.hk','com.tw','cn','co.jp','co.kr','co.th','com.sg','com.my',
  'com.au','co.nz','co.in','co.uk','ca','de','fr','es','it','nl','com.br','com.vn','co.id','com.ph']) {
  register('google', 'google.'+suffix+' www.google.'+suffix);
}
register('bing','bing.com www.bing.com cn.bing.com');
register('yahoo','search.yahoo.com hk.search.yahoo.com tw.search.yahoo.com search.yahoo.co.jp');
register('baidu','baidu.com www.baidu.com m.baidu.com');
register('duckduckgo','duckduckgo.com www.duckduckgo.com html.duckduckgo.com');
register('yandex','yandex.ru www.yandex.ru yandex.com www.yandex.com');
register('naver','naver.com www.naver.com search.naver.com m.search.naver.com');
register('chatgpt','chatgpt.com www.chatgpt.com chat.openai.com');
register('perplexity','perplexity.ai www.perplexity.ai');
register('claude','claude.ai www.claude.ai');
register('gemini','gemini.google.com bard.google.com');
register('copilot','copilot.microsoft.com');
register('grok','grok.com www.grok.com');
register('deepseek','chat.deepseek.com');
register('meta','meta.ai www.meta.ai');

export function excludedQuery(search: string) {
  for (const [raw, value] of new URLSearchParams(search)) {
    const key = raw.toLowerCase();
    if (/^(gclid|dclid|gbraid|wbraid|gad_source|gad_campaignid|msclkid|fbclid|ttclid|twclid|yclid|li_fat_id|ad_id|adgroupid|_rsc|qa|synthetic|kinnso[_-](qa|synthetic)|preview|token|access_token|code|draft|demo)$/.test(key)) return true;
    if (/^utm_(source|medium|campaign)$/.test(key) &&
        /paid|cpc|ppc|cpm|cpa|display|sponsor|retarget|affiliate|social|googleads|adwords|bingads|cpl|cpa|paidsearch|(^|[\s_-])ads?($|[\s_-])/i.test(value)) return true;
  }
  return false;
}

export function referralSource(referrer: string) {
  try {
    const url = new URL(referrer);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        /^\/(?:aclk|pagead|ads|aclick)(?:\/|$)/i.test(url.pathname) || excludedQuery(url.search)) return null;
    return providers.get(url.hostname) ?? null;
  } catch { return null; }
}

const entries = [
  [/^$/, 'home'], [/^places$/, 'places'], [/^places\/cities\/q[1-9]\d{0,10}$/, 'city'],
  [/^places\/q[1-9]\d{0,10}$/, 'place'], [/^readings$/, 'readings'], [/^explore$/, 'explore'],
  [/^g\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i, 'guide'], [/^connect-ai$/, 'connect'],
] as const satisfies ReadonlyArray<readonly [RegExp,Surface]>;

function supported(surface: string, locale: string) {
  return surface !== 'connect' || locale === 'en' || locale === 'zh-HK';
}

export function publicEntry(pathname: string) {
  const path = /^\/([^/]+)(?:\/(.+))?$/.exec(pathname);
  const locale = path && publicLanguage(path[1]);
  if (!locale) return null;
  const surface = entries.find(([pattern]) => pattern.test(path[2] ?? ''))?.[1];
  return surface && supported(surface, locale) ? {surface,locale} : null;
}

const allowedSources = [...new Set(providers.values())];
const actions = ['landing','open_article','start_guide','plan_studio','booking_entry'] as const;
// Only public calls to action. The home page's new-guide link is creator-only.
export function allowsAction({surface,locale}: NonNullable<ReturnType<typeof publicEntry>>, event: typeof actions[number]) {
  switch (event) {
    case 'landing': return true;
    case 'open_article': return surface === 'readings' || surface === 'city' || surface === 'place';
    case 'start_guide': return surface === 'place';
    case 'plan_studio': return surface === 'readings' || surface === 'city' || surface === 'place' || surface === 'home' && (locale === 'en' || locale === 'zh-HK');
    case 'booking_entry': return surface === 'guide';
  }
}

export function clickAction(link: HTMLAnchorElement): Exclude<typeof actions[number],'landing'> | null {
  if (link.closest('form,[contenteditable],[role="form"]')) return null;
  let url: URL;
  try { url = new URL(link.href); } catch { return null; }
  if (url.username || url.password) return null;
  const [, language, ...parts] = url.pathname.split('/');
  if (!publicLanguage(language)) return null;
  const path = parts.join('/');
  if ((url.origin === PUBLIC_ORIGIN || url.origin === CONSOLIDATED_ORIGIN) &&
      /^articles\/(?:destinations|dining|shopping)\/[A-Za-z0-9][A-Za-z0-9_-]{0,115}$/.test(path)) return 'open_article';
  if (url.origin !== CONSOLIDATED_ORIGIN || !['en','zh-HK'].includes(language)) return null;
  if (path === 'studio/guides/new') return 'start_guide';
  if (path === 'workroom/plan') return 'plan_studio';
  if ((path === 'sign-in' || path === 'requests') && link.closest('[data-testid="booking-request-panel"]')) return 'booking_entry';
  return null;
}

// The browser sends exactly four enums. Outcome and empty content belong to the server.
export function parseReferral(value: unknown): DiscoveryEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 4) return null;
  const data = value as Record<string,unknown>;
  const event = actions.find(action => data.event === action);
  const source = allowedSources.find(item => item === data.source);
  const surface = entries.find(([,item]) => item === data.surface)?.[1];
  const locale = publicLanguages.find(item => item === data.locale);
  if (!event || !source || !surface || !locale || !supported(surface,locale)) return null;
  if (!allowsAction({surface,locale}, event)) return null;
  return {event, source, surface, locale, outcome:'ok', content:''};
}

export function discoveryEnabled(env: Record<string, string | undefined>, headers: Headers) {
  const host = headers.get('host');
  return env.KINNSO_DISCOVERY_METRICS_ENABLED === 'true' && env.NODE_ENV === 'production' &&
    env.VERCEL_ENV === 'production' && (!env.VERCEL_TARGET_ENV || env.VERCEL_TARGET_ENV === 'production') &&
    env.KINNSO_ENVIRONMENT !== 'local' && env.KINNSO_SYNTHETIC_RUN !== 'true' &&
    host === 'kinnso-os.vercel.app' && (!headers.has('x-forwarded-host') || headers.get('x-forwarded-host') === host);
}

export function excludedHeaders(headers: Headers) {
  return headers.get('dnt') === '1' || headers.get('sec-gpc') === '1' ||
    ['rsc','next-router-prefetch','next-router-segment-prefetch','x-middleware-prefetch',
      'x-kinnso-qa','x-kinnso-synthetic','x-kinnso-synthetic-run','x-vercel-screenshot'].some(key => headers.has(key)) ||
    ['purpose','sec-purpose','x-purpose'].some(key => /prefetch|prerender/i.test(headers.get(key) ?? '')) ||
    /bot|spider|crawl|slurp|headless|lighthouse|playwright|puppeteer|synthetic|chatgpt-user|claude-user|perplexity-user|googleother|google-inspectiontool|kinnso-acceptance|kinnsoos-discovery|meta-external|anthropic-ai|curl\/|wget\//i.test(headers.get('user-agent') ?? '');
}

export const referralConsentVersion = 'v1';
export const preferenceCookie = '__Host-kinnso-discovery';
const hour = 3600000;
// Share an expiry hour across all choices in that hour. No session or visitor key.
export const expiresAt = (now = Date.now()) => (Math.floor(now/hour) + 168) * hour;

export function preference(headers: Headers, now = Date.now()) {
  let result: 'unknown' | 'denied' | number = 'unknown';
  for (const pair of (headers.get('cookie') ?? '').split(';')) {
    const [name, ...rest] = pair.trim().split('=');
    if (name !== preferenceCookie && name !== analyticsConsentCookie) continue;
    const value = rest.join('=').replace(/%3a/gi,':');
    if (name === analyticsConsentCookie) {
      if (!readAggregateConsent(value)) return 'denied';
      continue;
    }
    if (result !== 'unknown' || value === referralConsentVersion + ':denied') return 'denied';
    const prefix = referralConsentVersion + ':accepted:';
    if (!value.startsWith(prefix)) return 'denied';
    const stamp = value.slice(prefix.length);
    const expiry = /^\d{13}$/.test(stamp) ? Number(stamp) : NaN;
    if (!(expiry > now && expiry <= expiresAt(now) && expiry % hour === 0)) return 'denied';
    result = expiry;
  }
  return result;
}

// The landing component owns the HttpOnly-backed decision. Recheck local
// denials, privacy signals and visit eligibility at the instant of a Plan click.
let currentVisit: (() => Source | null) | undefined;
export function registerReferralVisit(read: () => Source | null) {
  currentVisit = read;
  return () => { if (currentVisit === read) currentVisit = undefined; };
}

export function planningSource(): Source {
  try { return currentVisit?.() ?? 'unknown'; }
  catch { return 'unknown'; }
}

export function allowsReferral(headers: Headers) {
  return !excludedHeaders(headers) && typeof preference(headers) === 'number';
}
