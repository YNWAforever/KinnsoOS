import {readReleases} from '../newsroom/visibility.ts';
import sanitizeHtml from 'sanitize-html';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import type { readArchive } from '../editorial/archive.ts';
import { articleCategories, type ArticleCategory } from '../seo/article-listing.ts';
import { readingOf, readingsFor } from '../seo/catalogue-readings/server.ts';
import { CONSOLIDATED_ORIGIN, PUBLIC_ORIGIN, publicUrl } from '../seo/migration-policy.ts';
import { articleRows } from '../seo/public-article.ts';
import { nativePath } from '../editorial/copies.ts';
import { readPublicGuideSearch } from '../seo/public-guides.ts';
import { authoredLanguage, type PublicLanguage } from '../seo/public-language.ts';
import { draftSchema } from './draft.ts';
import { archiveHolds, heldArticle, isReferenceHeld, referencesFor, reviewExpiresAt, withdrawalHolds } from './references.ts';

export type CatalogKind = 'guides' | 'articles' | 'places' | 'starters';
export type CatalogQuery = { q: string; locale: PublicLanguage; limit: number };
export type CatalogItem = {
  id: string; title: string; city: string; url: string; sourceUrl: string;
  language: string; summary: string; attribution: string;
  planUrl?: string; studioUrl?: string;
};
export type CatalogResult = {
  kind: CatalogKind; locale: PublicLanguage; items: CatalogItem[];
  status: 'ready' | 'unavailable' | 'partial';
};

const categories = Object.keys(articleCategories) as ArticleCategory[];
const normal = (value: string) => value.normalize('NFKC').toLocaleLowerCase('en').trim();
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function plain(value: unknown, limit: number) {
  if (typeof value !== 'string') return '';
  const stripped = sanitizeHtml(value.slice(0, 20_000), { allowedTags: [], allowedAttributes: {} })
    .replaceAll('&amp;', '&')
    .replace(/&(?:lt|gt);|[\p{Cc}\p{Bidi_Control}]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
  return Array.from(stripped).slice(0, limit).join('').trimEnd();
}

type ArticleReference = ReturnType<typeof referencesFor>['articles'][number];
type PlaceReference = ReturnType<typeof referencesFor>['places'][number];

function referenceItem(reference: ArticleReference | PlaceReference, kind: 'article' | 'place'): CatalogItem {
  return {
    id: kind + ':' + reference.id, title: reference.title, city: reference.city, language: reference.language,
    sourceUrl: reference.sourceUrl, url: reference.sourceUrl, summary: reference.summary, attribution: 'Kinnso',
  };
}

function matches(query: string, values: string[]) {
  return !query || values.some(value => normal(value).includes(query));
}

async function guides(query: CatalogQuery, env: Environment, transport: typeof fetch): Promise<CatalogItem[]> {
  const cards = await readPublicGuideSearch(query.q, 24, env, transport, query.locale);
  const readings = await readingsFor(query.locale, cards.map(({ title, city, summary }) => [title, city, summary]));
  return cards.flatMap(guide => {
    const localizedTitle = readingOf(guide.title, readings);
    const localizedSummary = readingOf(guide.summary, readings);
    const title = plain(localizedTitle, 200);
    const city = plain(readingOf(guide.city, readings), 100);
    if (!title || !city) return [];
    const sourceUrl = publicUrl(CONSOLIDATED_ORIGIN + '/en/g/' + guide.id);
    const url = publicUrl(CONSOLIDATED_ORIGIN + '/' + query.locale + '/g/' + guide.id);
    const translated = localizedTitle !== guide.title && (!guide.summary || localizedSummary !== guide.summary);
    return [{
      id: guide.id, title, city, url, sourceUrl, language: translated ? authoredLanguage(query.locale)! : 'und',
      summary: plain(localizedSummary, 500), attribution: plain(guide.author, 120) || 'Kinnso Picks',
    }];
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

type ArticleSource = {
  id: number;
  category: ArticleCategory;
  slug: string;
  sourceUrl: string;
  reference?: ArticleReference;
};

function verifiedArticleSources(value: string | undefined, language: string, now: number): ArticleSource[] {
  const sources: ArticleSource[] = [];
  if (value === undefined) return sources;
  if (value.length > 100_000) throw new Error('invalid_verified_sources');
  const snapshot = asRecord(JSON.parse(value));
  const expires = typeof snapshot?.expiresAt === 'string' ? Date.parse(snapshot.expiresAt) : NaN;
  if (!snapshot || !Number.isFinite(expires) ||
      new Date(expires).toISOString().replace('.000Z', 'Z') !== snapshot.expiresAt ||
      expires - now > 31 * 24 * 60 * 60 * 1000 ||
      !Array.isArray(snapshot.sources) || snapshot.sources.length > 500) throw new Error('invalid_verified_sources');
  if (expires <= now) return sources;

  const keys = new Set<string>();
  for (const entry of snapshot.sources) {
    const source = asRecord(entry);
    if (!source || typeof source.id !== 'number' || !Number.isSafeInteger(source.id) || source.id < 1 ||
        typeof source.locale !== 'string' || authoredLanguage(source.locale) !== source.locale ||
        typeof source.url !== 'string') throw new Error('invalid_verified_sources');
    const url = new URL(publicUrl(source.url));
    const [, locale, section, category, encodedSlug, extra] = url.pathname.split('/');
    const slug = decodeURIComponent(encodedSlug ?? '');
    const key = source.id + ':' + source.locale;
    if (url.origin !== PUBLIC_ORIGIN || url.href !== source.url || locale !== source.locale ||
        section !== 'articles' || !Object.hasOwn(articleCategories, category) || extra !== undefined ||
        !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]{0,199}$/u.test(slug) || encodeURIComponent(slug) !== encodedSlug ||
        keys.has(key)) throw new Error('invalid_verified_sources');
    keys.add(key);
    if (locale === language) sources.push({ id: source.id, category: category as ArticleCategory, slug, sourceUrl: url.href });
  }
  return sources;
}

function currentArticle(
  value: unknown, sources: ReadonlyMap<number, ArticleSource>, category: ArticleCategory,
  locale: PublicLanguage, language: string, now: number,
): CatalogItem | null {
  const row = asRecord(value);
  if (!row || typeof row.id !== 'string' || !uuid.test(row.id) || row.category !== articleCategories[category]) return null;
  const id = typeof row.legacy_post_id === 'number' ? row.legacy_post_id
    : typeof row.legacy_post_id === 'string' && /^[1-9]\d*$/.test(row.legacy_post_id) ? Number(row.legacy_post_id) : NaN;
  const source = sources.get(id);
  if (!source || row.url !== source.slug || row.is_coupon !== false ||
      row.deleted_at !== null || typeof row.published_at !== 'string' || !(Date.parse(row.published_at) <= now) ||
      !(row.end_at === null || (typeof row.end_at === 'string' && Date.parse(row.end_at) >= now))) return null;
  if (!Array.isArray(row.article_translations) || row.article_translations.length !== 1) return null;
  const translation = asRecord(row.article_translations[0]);
  if (translation?.locale !== language) return null;
  const title = plain(translation.title, 200);
  if (!title) return null;

  if (source.reference) return referenceItem(source.reference, 'article');
  const url = publicUrl(CONSOLIDATED_ORIGIN + '/' + locale + '/articles/' + category + '/' + encodeURIComponent(source.slug));
  return { id: 'article:' + id, title, city: '', language, url, sourceUrl: source.sourceUrl,
    summary: plain(translation.summary, 500), attribution: 'Kinnso' };
}

async function readArticleCandidates(
  category: ArticleCategory, sources: ArticleSource[], locale: PublicLanguage, language: string,
  target: NonNullable<ReturnType<typeof backendTarget>>, transport: typeof fetch, now: number,
): Promise<CatalogItem[]> {
  const byId = new Map(sources.map(source => [source.id, source]));
  const timestamp = new Date(now).toISOString();
  const url = new URL('/rest/v1/articles', target.origin);
  url.search = new URLSearchParams({
    select: 'id,legacy_post_id,url,category,published_at,end_at,deleted_at,is_coupon,article_translations!inner(locale,title,summary)',
    legacy_post_id: 'in.(' + [...byId.keys()].join(',') + ')',
    category: 'eq.' + articleCategories[category],
    'article_translations.locale': 'eq.' + language,
    published_at: 'lte.' + timestamp,
    deleted_at: 'is.null',
    is_coupon: 'eq.false',
    or: '(end_at.is.null,end_at.gte.' + timestamp + ')',
    limit: String(byId.size + 1),
  }).toString();
  const rows = await articleRows(url, target.key, transport);
  if (rows.length > byId.size) throw new Error('article_schema');
  const items = new Map<string, CatalogItem>();
  for (const row of rows) {
    const item = currentArticle(row, byId, category, locale, language, now);
    if (!item) continue;
    if (items.has(item.id)) throw new Error('article_identity');
    items.set(item.id, item);
  }
  return sources.flatMap(source => items.get('article:' + source.id) ?? []);
}

async function readMirrorArticles(
  sources: ArticleSource[], locale: PublicLanguage, language: string, now: number,
  target: NonNullable<ReturnType<typeof backendTarget>>, transport: typeof fetch,
): Promise<{ items: CatalogItem[]; status: CatalogResult['status'] }> {
  // The configured snapshot is bounded to 500 rows. Numeric ID batches bound URL size
  // and three concurrent requests keep the maximum fanout independent of snapshot size.
  const batchSize = 50;
  const concurrency = 3;
  const batches = categories.flatMap(category => {
    const candidates = sources.filter(source => source.category === category);
    const group = [];
    for (let index = 0; index < candidates.length; index += batchSize) {
      group.push({ category, sources: candidates.slice(index, index + batchSize) });
    }
    return group;
  });
  const items: CatalogItem[] = [];
  let completed = 0;
  for (let index = 0; index < batches.length; index += concurrency) {
    const reads = await Promise.allSettled(batches.slice(index, index + concurrency).map(batch =>
      readArticleCandidates(batch.category, batch.sources, locale, language, target, transport, now)));
    for (const read of reads) {
      if (read.status === 'rejected') continue;
      completed++;
      items.push(...read.value);
    }
  }
  const status = completed === batches.length ? 'ready' : completed ? 'partial' : 'unavailable';
  return { items, status };
}

type Archive = Awaited<ReturnType<typeof readArchive>>;

async function editorialArticles(
  query: CatalogQuery, env: Environment, language: string, pilot: ArticleReference[], matched: ArticleReference[],
  snapshot: Archive | undefined,
): Promise<CatalogItem[]> {
  const items = matched.map(reference => referenceItem(reference, 'article'));
  const exactSlug = query.q.trim().toLowerCase();
  let exactMatches = 0;
  if (env.KINNSO_PUBLIC_DISCOVERY_ENABLED !== 'true' || (!exactSlug && items.length >= query.limit)) return items;

  // Only the server's enabled article search needs the archive and its city labels.
  const [archive, { default: world }] = await Promise.all([
    snapshot ?? import('../editorial/archive.ts').then(module => module.readArchive(query.locale, env)),
    import('../places/world-data.json', { with: { type: 'json' } }),
  ]);
  const cities = world.cities as Record<string, { names: Partial<Record<PublicLanguage, string>> }>;
  // Reserve every pilot slug, including held, expired and non-matching references.
  const reserved = new Set<string>([heldArticle.slug, ...pilot.map(article => article.slug)]);
  const seen = new Set(items.map(item => item.sourceUrl));
  const maxLength = draftSchema.properties.stops.items.properties.sourceUrl.maxLength;
  for (const reading of archive.search(query.q)) {
    const { id, category, url, date, cityIds } = reading;
    const slug = id.split('/')[1];
    if (reading.locale !== query.locale || !Object.hasOwn(articleCategories, category) ||
        !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(slug) || id !== category + '/' + slug ||
        url !== (reading.newsroom==='original' ? CONSOLIDATED_ORIGIN+'/'+query.locale : PUBLIC_ORIGIN+'/'+language) + '/articles/' + id || url.length > maxLength ||
        reserved.has(slug.toLowerCase()) || seen.has(url)) continue;
    const title = plain(reading.title, 200);
    if (!title) continue;
    const labels = cityIds.map(cityId => cities[cityId]?.names[query.locale] ?? cities[cityId]?.names.en);
    const city = [...new Set(labels.filter(Boolean))].join(', ');
    const summary = [date, category, city].filter(Boolean).join(' · ');
    const local = nativePath(reading, env);
    const item = { id: 'article:' + id, title, city, language,
      url: local ? CONSOLIDATED_ORIGIN + local : url, sourceUrl: url, summary, attribution: 'Kinnso' };
    if (slug.toLowerCase() === exactSlug) items.splice(exactMatches++, 0, item);
    else items.push(item);
    seen.add(url);
    if (items.length >= query.limit) break;
  }
  return items;
}

async function combinedPlaces(query:CatalogQuery, env:Record<string,string|undefined>, transport:typeof fetch):Promise<CatalogResult> {
  const { searchWorldPlaces } = await import('../places/world.ts');
  const [editorial, world] = await Promise.all([
    searchEditorial('places',query,env,transport),
    searchWorldPlaces({locale:query.locale,q:query.q,limit:query.limit}, env, transport),
  ]);
  if (world.status !== 'ready') {
    return {...editorial, status:editorial.status==='unavailable' ? 'unavailable' : 'partial'};
  }
  const places = world.items.map(p=>({
    id:'place:'+p.id, title:p.title, city:p.city, language:p.language,
    url:CONSOLIDATED_ORIGIN+p.url, sourceUrl:p.sourceUrl,
    summary:p.city+' · '+p.country+' · '+p.timezone, attribution:'Wikidata · CC0',
  }));
  // Preserve existing editorial matches. Interleave to make both sources
  // discoverable on the first page and never infer a commercial offer.
  const items = [];
  for (let index=0; index<query.limit; index++) {
    if (editorial.items[index]) items.push(editorial.items[index]);
    if (places[index]) items.push(places[index]);
  }
  return {kind:'places',locale:query.locale,items:items.slice(0,query.limit),
    status:editorial.status==='ready'?'ready':'partial'};
}

async function searchStarters(query: CatalogQuery, env: Environment, transport: typeof fetch): Promise<CatalogResult> {
  const { locale } = query;
  const language = authoredLanguage(locale);
  const unavailable: CatalogResult = { kind: 'starters', locale, items: [], status: 'unavailable' };
  if (!language) return unavailable;
  try {
    // The archive suppresses malformed holds as an empty index. Distinguish that
    // configuration failure from an eligible inventory with no matches.
    withdrawalHolds(env.KINNSO_AGENT_WITHDRAWALS);
    archiveHolds(env.KINNSO_ARCHIVE_WITHDRAWALS);
  } catch {
    return unavailable;
  }

  const { readStarterInventory } = await import('../editorial/starters.ts');
  const inventory = await readStarterInventory(locale, {}, env, transport);
  if (inventory.status === 'unavailable') return unavailable;

  const { starterTripHref } = await import('../studio/starter-trip.ts');
  const needle = normal(query.q);
  const items = inventory.items.filter(plan => matches(needle, [
    plan.route, ...plan.stops.map(stop => stop.title), plan.stops[0].city,
    plan.original, plan.title, locale,
  ])).slice(0, query.limit).map(plan => {
    const studioUrl = new URL(plan.href, CONSOLIDATED_ORIGIN).href;
    const planUrl = new URL(starterTripHref(plan.key, plan.locale as PublicLanguage), CONSOLIDATED_ORIGIN).href;
    return {
      id: 'starter:' + plan.key + ':' + locale,
      title: plan.route,
      city: plan.stops[0].city,
      url: studioUrl,
      planUrl,
      studioUrl,
      sourceUrl: plan.article.url,
      language,
      summary: plan.stops.map(stop => stop.title).join(' → '),
      attribution: 'Kinnso',
    };
  });
  return { kind: 'starters', locale, items, status: 'ready' };
}

/** Public catalogue projection for JSON and MCP transports. */
export async function searchCatalog(kind:CatalogKind, query:CatalogQuery, env:Record<string,string|undefined>, transport:typeof fetch=fetch):Promise<CatalogResult> {
  if (kind==='starters') return searchStarters(query,env,transport);
  if (kind==='places' && env.KINNSO_WORLD_PLACES_ENABLED==='true') return combinedPlaces(query,env,transport);
  return searchEditorial(kind,query,env,transport);
}

async function searchEditorial(
  kind: Exclude<CatalogKind, 'starters'>, query: CatalogQuery, env: Record<string, string | undefined>, transport: typeof fetch = fetch,
): Promise<CatalogResult> {
  const { locale } = query;
  const language = authoredLanguage(locale);
  if (!language) return { kind, locale, items: [], status: 'unavailable' };

  const limit = Number.isSafeInteger(query.limit) ? Math.max(0, Math.min(query.limit, 24)) : 0;
  const q = query.q.trim().slice(0, 200);
  const result = (items: CatalogItem[], status: CatalogResult['status']): CatalogResult =>
    ({ kind, locale, items: items.slice(0, limit), status });

  if (kind === 'guides') {
    try {
      return result(await guides({ ...query, q }, env, transport), 'ready');
    } catch {
      return result([], 'unavailable');
    }
  }

  const needle = normal(q);
  const { articles, places } = referencesFor(language);
  const now = Date.now();
  const reviewCurrent = now < Date.parse(reviewExpiresAt);
  let holds: ReadonlySet<string>, archive: ReadonlySet<string>;
  try {
    holds = withdrawalHolds(env.KINNSO_AGENT_WITHDRAWALS);
    archive = archiveHolds(env.KINNSO_ARCHIVE_WITHDRAWALS);
  } catch {
    return result([], 'unavailable');
  }
  // The pilot and its dependent places are also public article references. Check
  // membership before matching or limiting results, including in mirror mode.
  const snapshot = env.KINNSO_EDITORIAL_SYNC_ENABLED === 'true' || readReleases(env)
    ? await (await import('../editorial/archive.ts')).readArchive(locale, env) : undefined;
  if (snapshot?.source === 'unavailable') return result([], 'unavailable');
  const published = snapshot && (snapshot.source === 'feed' || readReleases(env)) ? new Map(snapshot.search('').map(row => [row.url, row.title])) : undefined;
  const active = reviewCurrent ? articles.filter(reference =>
    (!published || published.has(reference.sourceUrl)) && !isReferenceHeld(holds, reference.id, language) &&
    !isReferenceHeld(archive, 'destinations/' + reference.slug, language))
    .map(reference => ({
      ...reference, reviewedTitle: reference.title,
      title: published ? plain(published.get(reference.sourceUrl), 200) : reference.title,
    })) : [];
  const matchingArticles = active.filter(reference =>
    matches(needle, [reference.title, reference.reviewedTitle, reference.city, reference.summary, reference.names, reference.slug]));
  const activeIds = new Set(active.map(reference => reference.id));
  const matchingPlaces = places.filter(reference =>
    !isReferenceHeld(holds, reference.id, language) && activeIds.has(reference.articleId) &&
    matches(needle, [reference.title, reference.city, reference.names]));

  // Editorial references are authoritative at release. Switch to mirror only
  // after the reviewed translations are imported. Mirror reads never fall back.
  const mode = env.KINNSO_AGENT_REFERENCE_MODE ?? 'editorial';
  if (mode === 'editorial') {
    if (!reviewCurrent && (kind === 'places' || env.KINNSO_PUBLIC_DISCOVERY_ENABLED !== 'true')) {
      return result([], 'unavailable');
    }
    if (kind === 'places') return result(matchingPlaces.map(reference => referenceItem(reference, 'place')), 'ready');
    return result(await editorialArticles({ locale, q, limit }, env, language, articles, matchingArticles, snapshot), 'ready');
  }
  if (mode !== 'mirror') return result([], 'unavailable');
  const target = backendTarget(env);
  if (!target) return result([], 'unavailable');
  let verified: ArticleSource[];
  try {
    verified = verifiedArticleSources(env.KINNSO_AGENT_VERIFIED_ARTICLE_SOURCES, language, now);
  } catch {
    return result([], 'unavailable');
  }
  const curated = active.map(reference => ({
    id: reference.id, category: 'destinations' as const, slug: reference.slug, sourceUrl: reference.sourceUrl, reference,
  }));
  if (kind === 'places') {
    const sourceIds = new Set(matchingPlaces.map(reference => reference.articleId));
    const visible = await readMirrorArticles(curated.filter(source => sourceIds.has(source.id)), locale, language, now, target, transport);
    const visibleIds = new Set(visible.items.map(article => article.id));
    return result(matchingPlaces.filter(reference => visibleIds.has('article:' + reference.articleId))
      .map(reference => referenceItem(reference, 'place')), visible.status);
  }

  const curatedIds = new Set<number>(articles.map(article => article.id));
  const curatedSlugs = new Set<string>(articles.map(article => article.slug));
  const additional = verified.filter(source =>
    (!published || published.has(source.sourceUrl)) &&
    !isReferenceHeld(holds, source.id, language) && !isReferenceHeld(archive, source.category + '/' + source.slug, language) &&
    source.slug !== heldArticle.slug && !curatedIds.has(source.id) &&
    !(source.category === 'destinations' && curatedSlugs.has(source.slug)));
  const live = await readMirrorArticles([...curated, ...additional], locale, language, now, target, transport);
  const aliases = new Map(curated.map(source => ['article:' + source.id, source.reference.names + ' ' + source.reference.reviewedTitle]));
  return result(live.items.filter(item => matches(needle, [item.title, item.city, item.summary, aliases.get(item.id) ?? ''])), live.status);
}
