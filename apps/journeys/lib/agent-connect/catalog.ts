import sanitizeHtml from 'sanitize-html';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { articleCategories, readArticleListing, type ArticleCategory } from '../seo/article-listing.ts';
import { CONSOLIDATED_ORIGIN, publicUrl } from '../seo/migration-policy.ts';
import { articleRows } from '../seo/public-article.ts';
import { readPublicGuideSearch } from '../seo/public-guides.ts';
import { authoredLanguage, type PublicLanguage } from '../seo/public-language.ts';
import { heldArticle, isReferenceCurrent, referencesFor } from './references.ts';

export type CatalogKind = 'guides' | 'articles' | 'places';
export type CatalogQuery = { q: string; locale: PublicLanguage; limit: number };
export type CatalogItem = {
  id: string; title: string; city: string; url: string; sourceUrl: string;
  language: string; summary: string; attribution: string;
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
  const cards = await readPublicGuideSearch(query.q, 24, env, transport);
  return cards.flatMap(guide => {
    const title = plain(guide.title, 200);
    const city = plain(guide.city, 100);
    if (!title || !city) return [];
    // The guide source has no authored-language field. The link uses the original guide reader's English shell.
    const url = publicUrl(CONSOLIDATED_ORIGIN + '/en/g/' + guide.id);
    return [{
      id: guide.id, title, city, url, sourceUrl: url, language: 'und',
      summary: plain(guide.summary, 500), attribution: plain(guide.author, 120) || 'Kinnso Picks',
    }];
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function currentArticle(
  value: unknown, paths: ReadonlyMap<string, string>, category: ArticleCategory, language: string, now: string, references: ArticleReference[],
): { slug: string; item: CatalogItem } | null {
  const row = asRecord(value);
  if (!row || typeof row.url !== 'string' || typeof row.id !== 'string' || !uuid.test(row.id) ||
      row.category !== articleCategories[category]) return null;
  const href = paths.get(row.url);
  const id = typeof row.legacy_post_id === 'number' ? row.legacy_post_id
    : typeof row.legacy_post_id === 'string' && /^[1-9]\d*$/.test(row.legacy_post_id) ? Number(row.legacy_post_id) : NaN;
  if (!href || !Number.isSafeInteger(id) || id < 1 || id === heldArticle.id || row.url === heldArticle.slug ||
      row.is_coupon !== false || row.deleted_at !== null || typeof row.published_at !== 'string' ||
      !(Date.parse(row.published_at) <= Date.parse(now)) ||
      !(row.end_at === null || (typeof row.end_at === 'string' && Date.parse(row.end_at) >= Date.parse(now)))) return null;

  if (!Array.isArray(row.article_translations) || row.article_translations.length !== 1) return null;
  const translation = asRecord(row.article_translations[0]);
  if (translation?.locale !== language) return null;
  const title = plain(translation.title, 200);
  if (!title) return null;

  const reference = references.find(article =>
    (article.id === id || (category === 'destinations' && article.slug === row.url)));
  if (reference) {
    if (category !== 'destinations' || reference.id !== id || reference.slug !== row.url ||
        !isReferenceCurrent(id, language, Date.parse(now))) return null;
    return { slug: row.url, item: referenceItem(reference, 'article') };
  }

  const url = publicUrl(CONSOLIDATED_ORIGIN + href);
  return { slug: row.url, item: {
    id: 'article:' + id, title, city: '', language, url, sourceUrl: url,
    summary: plain(translation.summary, 500), attribution: 'Kinnso',
  } };
}

async function readArticleCandidates(
  category: ArticleCategory, language: string, paths: Map<string, string>, references: ArticleReference[],
  target: NonNullable<ReturnType<typeof backendTarget>>, transport: typeof fetch,
): Promise<CatalogItem[]> {
  if (!paths.size) return [];
  // Resolve listing candidates in one anonymous read per category. The listing's href uses
  // the public URL field. The mirror's internal slug and untrusted body stay out of the catalogue.
  const now = new Date().toISOString();
  const url = new URL('/rest/v1/articles', target.origin);
  url.search = new URLSearchParams({
    select: 'id,legacy_post_id,url,category,published_at,end_at,deleted_at,is_coupon,article_translations!inner(locale,title,summary)',
    url: 'in.(' + [...paths.keys()].map(slug => JSON.stringify(slug)).join(',') + ')',
    category: 'eq.' + articleCategories[category],
    'article_translations.locale': 'eq.' + language,
    published_at: 'lte.' + now,
    deleted_at: 'is.null',
    is_coupon: 'eq.false',
    or: '(end_at.is.null,end_at.gte.' + now + ')',
    limit: String(paths.size + 1),
  }).toString();
  const rows = await articleRows(url, target.key, transport);
  if (rows.length > paths.size) throw new Error('article_schema');
  const items = new Map<string, CatalogItem>();
  const ids = new Set<string>();
  for (const row of rows) {
    const article = currentArticle(row, paths, category, language, now, references);
    if (!article) continue;
    if (items.has(article.slug) || ids.has(article.item.id)) throw new Error('article_identity');
    items.set(article.slug, article.item);
    ids.add(article.item.id);
  }
  return [...paths.keys()].flatMap(slug => items.get(slug) ?? []);
}

function referencePaths(references: ArticleReference[], locale: PublicLanguage): Map<string, string> {
  return new Map(references.map(({ slug }) => [slug, '/' + locale + '/articles/destinations/' + slug]));
}

async function currentArticles(
  category: ArticleCategory, query: CatalogQuery, language: string, references: ArticleReference[],
  matches: ArticleReference[], target: NonNullable<ReturnType<typeof backendTarget>>, env: Environment, transport: typeof fetch,
) {
  const listing = await readArticleListing(query.locale, category, { page: 1, q: query.q, region: null, tag: null }, env, transport);
  if (!listing) throw new Error('article_unavailable');

  const paths = category === 'destinations' ? referencePaths(matches, query.locale) : new Map<string, string>();
  for (const row of listing.items) paths.set(row.slug, row.href);
  return readArticleCandidates(category, language, paths, references, target, transport);
}

/** Public catalogue projection for JSON and MCP transports. */
export async function searchCatalog(
  kind: CatalogKind, query: CatalogQuery, env: Record<string, string | undefined>, transport: typeof fetch = fetch,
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
  const active = articles.filter(reference => isReferenceCurrent(reference.id, language, now));
  const matchingArticles = active.filter(reference =>
    matches(needle, [reference.title, reference.city, reference.summary, reference.names]));
  const activeIds = new Set(active.map(reference => reference.id));
  const matchingPlaces = places.filter(reference =>
    isReferenceCurrent(reference.id, language, now) && activeIds.has(reference.articleId) &&
    matches(needle, [reference.title, reference.city, reference.names]));

  // Editorial references are authoritative at release. Switch to mirror only
  // after the reviewed translations are imported. Mirror reads never fall back.
  const mode = env.KINNSO_AGENT_REFERENCE_MODE ?? 'editorial';
  if (mode === 'editorial') {
    if (kind === 'places') return result(matchingPlaces.map(reference => referenceItem(reference, 'place')), 'ready');
    return result(matchingArticles.map(reference => referenceItem(reference, 'article')), 'ready');
  }
  if (mode !== 'mirror') return result([], 'unavailable');
  const target = backendTarget(env);
  if (!target) return result([], 'unavailable');
  if (kind === 'places') {
    const sourceIds = new Set(matchingPlaces.map(reference => reference.articleId));
    const paths = referencePaths(active.filter(reference => sourceIds.has(reference.id)), locale);
    try {
      const visible = await readArticleCandidates('destinations', language, paths, articles, target, transport);
      const visibleIds = new Set(visible.map(article => article.id));
      return result(matchingPlaces.filter(reference => visibleIds.has('article:' + reference.articleId))
        .map(reference => referenceItem(reference, 'place')), 'ready');
    } catch {
      return result([], 'unavailable');
    }
  }

  const live = await Promise.allSettled(categories.map(category =>
    currentArticles(category, { ...query, q }, language, articles, matchingArticles, target, env, transport)));
  const successful = live.flatMap(source => source.status === 'fulfilled' ? [source.value] : []);
  const items = new Map<string, CatalogItem>();
  const conflicts = new Set<string>();
  for (const item of successful.flat()) {
    if (items.has(item.id)) conflicts.add(item.id);
    items.set(item.id, item);
  }
  const status = successful.length === categories.length ? 'ready' : successful.length ? 'partial' : 'unavailable';
  return result([...items.values()].filter(item => !conflicts.has(item.id)), status);
}
