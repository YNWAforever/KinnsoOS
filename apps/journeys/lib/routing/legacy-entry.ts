import {publicAccountLanguage, publicLanguage} from '../seo/public-language.ts';
import {isStudioRoute} from '../studio/navigation.ts';

type LegacyEntry = {pathname: string; campaignId?: string; search?: Record<string,string>; dropQuery?: true};
const retiredArticle = /^\/(?:([^/]+)\/)?(?:post\/old-ramen|articles\/dining\/ramen-guide)$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const accountPages = new Set([
  'sign-in', 'sign-up', 'forgot-password', 'reset-password',
  'trips', 'saved', 'bookmarks', 'requests', 'inbox', 'account/data', 'me', 'settings',
  'record', 'trip-planner', 'bookings', 'support', 'reports', 'assistant',
  'studio', 'studio/guides', 'studio/guides/new', 'studio/adventures', 'studio/adventures/new',
  'studio/inbox', 'studio/insights', 'studio/scan', 'studio/copilot', 'studio/earnings',
  'studio/offers', 'studio/missions', 'studio/opportunities', 'studio/outcomes', 'studio/perks',
  'studio/sessions', 'studio/sessions/new', 'studio/tier', 'studio/receipts',
  'merchant', 'merchant/invitation', 'ops', 'ops/accept-invite', 'ops/settlements',
  'ops/merchants', 'ops/reports', 'ops/support', 'ops/monitoring', 'ops/readiness',
]);

/** Match account routes explicitly. Unknown locales and public content never fall back by prefix. */
export function isAccountPath(path: string): boolean {
  if (accountPages.has(path) || isStudioRoute(path)) return true;
  if (/^(?:trips|bookings)\/[^/]+$/.test(path)) return true;
  if (/^(?:merchant|ops)\/(?:missions|redemption|content|conversions|payouts|reconciliation)$/.test(path)) return true;
  const editor = /^studio\/(?:guides|adventures|sessions)\/([^/]+)\/edit$/.exec(path);
  const detail = /^(?:studio\/missions|merchant\/campaigns|offers)\/([^/]+)$/.exec(path);
  if (editor || detail) return uuid.test((editor ?? detail)![1]);
  return /^experiences\/[^/]+\/booked$/.test(path);
}

const adminViews = new Map<string,string>([
  ['admin', 'overview'], ['admin/enquiries', 'enquiries'], ['admin/analytics', 'analytics'],
  ['admin/creators/payouts', 'payouts'], ['admin/missions/review', 'reviews'],
]);
for (const view of ['bookings','creators','merchants','missions','perks','sessions','team','testimonials','users']) {
  adminViews.set('admin/' + view, view);
}
for (const view of ['creators','merchants','team']) adminViews.set('admin/' + view + '/directory', view);

const merchantSections:Record<string,string>={
  'merchants/creators':'creators','merchants/insights':'insights','merchants/missions':'missions','merchants/post':'post',
  'merchants/dashboard/creators':'creators','merchants/dashboard/missions':'missions','merchants/dashboard/offers':'offers','merchants/dashboard/redeem':'redeem',
  'merchants/dashboard/insights':'insights','merchants/dashboard/profile':'profile','merchants/dashboard/post':'post',
  'merchants/dashboard/experiences':'experiences','merchants/dashboard/bookings':'bookings','merchants/dashboard/budget':'budget',
 };

function accountAlias(path: string, root: string): LegacyEntry | null {
  if (path === 'auth/reset-password') return {pathname:root + '/reset-password'};
  if (path === 'creator' || path === 'creators/apply') return {pathname:root + '/studio'};
  if (path === 'merchants/apply' || path === 'merchants/dashboard') return {pathname:root + '/merchant'};

  const campaign = /^merchants\/(?:dashboard\/)?missions\/([^/]+)$/.exec(path);
  if (campaign && uuid.test(campaign[1])) {
    return {pathname:root + '/merchant/campaigns/' + campaign[1], campaignId:campaign[1]};
  }
  if (path === 'admin/merchants/applications') return {pathname:root + '/ops/merchants'};
  const resource = /^admin\/(creators|merchants|missions)\/([^/]+)$/.exec(path);
  if (resource && uuid.test(resource[2])) {
    const [,view,id] = resource;
    return {pathname:root + '/ops', search:view === 'missions' ? {missionId:id} : {view,id}};
  }
  const view = adminViews.get(path);
  if (view) return {pathname:root + '/ops', search:{view}};

  if (path === 'merchants/dashboard/experiences/new') {
    return {pathname:root + '/merchant', search:{section:'experiences', mode:'new'}};
  }
  const experience = /^merchants\/dashboard\/experiences\/([^/]+)\/(edit|availability)$/.exec(path);
  if (experience && uuid.test(experience[1])) {
    return {pathname:root + '/merchant', search:{section:'experiences', mode:experience[2], experience:experience[1]}};
  }
  if (Object.hasOwn(merchantSections,path)) return {pathname:root + '/merchant', search:{section:merchantSections[path]}};
  return null;
}

/** Only known same-app page aliases. Never forward a mutation or intercept an auth handler. */
export function legacyEntry(pathname: string, method: string): LegacyEntry | null {
  if ((method !== 'GET' && method !== 'HEAD') || !pathname.startsWith('/')) return null;
  const article = retiredArticle.exec(pathname);
  if (article) {
    const language = publicLanguage(article[1] ?? 'en');
    if (!language) return null;
    return {pathname:'/' + language + '/explore', search:{legacy:'old-ramen'}, dropQuery:true};
  }
  const [,raw,...parts] = pathname.split('/');
  const language = publicLanguage(raw);
  if (!language) return null;
  const path = parts.join('/');
  try {
    for (const part of parts) {
      const decoded = decodeURIComponent(part);
      if (decoded === '.' || decoded === '..' || !/^[\p{L}\p{M}\p{N}_.-]+$/u.test(decoded)) return null;
    }
    if (path !== 'auth/reset-password' && ['auth','callback'].includes(decodeURIComponent(parts[0] ?? ''))) return null;
  } catch { return null; }

  if (path === 'feed') return {pathname:'/' + language + '/explore'};
  if (path === 'for-merchants') return {pathname:'/' + language + '/for-business'};

  const account = publicAccountLanguage(language);
  const entry = accountAlias(path, '/' + account);
  if (language !== account) {
    if (!entry && !isAccountPath(path)) return null;
    return {
      ...(entry ?? {pathname:'/' + account + '/' + path}),
      search:{...entry?.search, fromLocale:language},
    };
  }
  if (entry) return entry;
  return raw === language ? null : {pathname:'/' + language + (path ? '/' + path : '')};
}

/** Path-derived selectors take precedence over stale or conflicting query values. */
export function applyLegacyEntry(url: URL, entry: LegacyEntry): void {
  url.pathname = entry.pathname;
  if (entry.dropQuery) {
    url.search = '';
    url.hash = '';
  }
  if (entry.search?.missionId) url.searchParams.delete('view');
  for (const [key,value] of Object.entries(entry.search ?? {})) url.searchParams.set(key,value);
}

/** Support links already issued with the previous directory selector, without replacing a native id. */
export function normalizeOpsSelector(url: URL): void {
  if (!/^\/(en|zh-HK)\/ops$/.test(url.pathname)) return;
  const params = url.searchParams;
  const view = params.get('view');
  if (view !== 'creators' && view !== 'merchants') return;
  const key = view === 'creators' ? 'creator' : 'merchant';
  const values = params.getAll(key);
  if (values.length !== 1 || !uuid.test(values[0])) return;
  if (!params.has('id')) params.set('id',values[0]);
  params.delete(key);
}
