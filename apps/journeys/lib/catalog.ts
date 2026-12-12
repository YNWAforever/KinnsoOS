/** Server-side catalog boundary. Public/published records only; never an identity adapter. */
import { backendTarget } from './contracts/capabilities.ts';
import { destinationAlias } from './catalog/destinations.ts';
import { catalogFieldReadings, readingsFor, translatedFields } from './seo/catalogue-readings/server.ts';
import { readPublicRows } from './seo/public-http.ts';
import type { PublicLanguage } from './seo/public-language.ts';
export type CatalogItem = {
  id: string;
  slug: string;
  title: string;
  city: string;
  summary: string;
  cover: string | null;
  creator: string;
  creatorHandle: string;
  publishedAt: string | null;
};
export type CatalogQuery = {
  page: number;
  pageSize: 12;
  q: string;
  city: string;
};
export type CatalogResult =
  | {
      status: "ready";
      items: CatalogItem[];
      hasMore: boolean;
      query: CatalogQuery;
    }
  | { status: "unconfigured"; code: string }
  | { status: "error"; code: string };
type Environment = {
  KINNSO_SUPABASE_URL?: string;
  KINNSO_SUPABASE_PUBLISHABLE_KEY?: string;
  [key:string]:string|undefined;
};
const searchText = (value: string) => value
  .normalize("NFKC")
  .replace(/[^\p{L}\p{N}\s-]/gu, " ")
  .replace(/\s+/g, " ")
  .trim();

const clean = (value: unknown, max: number) =>
  typeof value === "string" ? searchText(value).slice(0, max) : "";

/** Quote PostgREST filter syntax and escape literal quotes and backslashes. */
export function postgrestValue(value: string): string {
  if (!/[\s,.:()"\\]/.test(value)) return value;
  return JSON.stringify(value);
}

const SEARCH_STOPWORDS = new Set([
  'the','and','for','with','which','what','who','that','this','guide','guides','covers','cover',
  'about','good','best','near','from','have','can','you','your','find','show','are','was','were',
  'will','would','should','could','does','did','but','not','any','all','out','our','their','there',
  'here','trip','travel','traveller','traveler','help','need','want','looking','look','tell','give',
  'some','why','how','when','where','it','its','be','been','if','of','on','at','by','or','as','to',
  'in','is','an','a',
]);

/** The catalogue filter matches substrings, so a multi-word query as one phrase
 * misses most real searches. Split meaningful words and match any of them across
 * title, city and summary; a single word keeps the original behaviour. */
export function searchTokens(value: string): string[] {
  const words = value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1 && !SEARCH_STOPWORDS.has(word));
  return [...new Set(words)].slice(0, 5);
}

export function parseCatalogQuery(params: URLSearchParams): CatalogQuery {
  const raw = params.get("page") ?? "1";
  const page = /^[1-9]\d*$/.test(raw) ? Math.min(Number(raw), 100) : 1;
  return {
    page,
    pageSize: 12,
    q: clean(params.get("q"), 120),
    city: clean(params.get("city"), 80),
  };
}
export function safeCover(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "cdn.kinnso.ai" &&
      !url.username &&
      !url.password &&
      !url.port
      ? url.href
      : null;
  } catch {
    return null;
  }
}
function endpoint(env: Environment): { url: URL; key: string } | null {
  const approved = backendTarget(env);
  return approved ? {url:new URL('/rest/v1/guides',approved.origin),key:approved.key} : null;
}
function mapRow(value: unknown): CatalogItem {
  if (!value || typeof value !== "object") throw new Error("schema");
  const r = value as Record<string, unknown>;
  if (
    typeof r.id !== "string" ||
    !r.id ||
    typeof r.slug !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(r.slug) ||
    typeof r.title !== "string" ||
    !r.title.trim() ||
    typeof r.city !== "string"
  )
    throw new Error("schema");
  return {
    id: r.id,
    slug: r.slug,
    title: r.title.slice(0, 200),
    city: r.city.slice(0, 100),
    summary: typeof r.summary === "string" ? r.summary.slice(0, 2000) : "",
    cover: safeCover(r.cover_url),
    creator: typeof r.creator_name === "string" ? r.creator_name : "",
    creatorHandle: typeof r.creator_handle === "string" ? r.creator_handle : "",
    publishedAt: typeof r.published_at === "string" ? r.published_at : null,
  };
}
function textClauses(terms: string[], includeCreator = false): string[] {
  const columns = includeCreator ? ['title', 'city', 'summary', 'creator_name'] : ['title', 'city', 'summary'];
  return terms.flatMap(term => {
    const pattern = postgrestValue('*' + term + '*');
    return columns.map(column => column + '.ilike.' + pattern);
  });
}

async function localizedCatalogUrl(
  original: URL, query: CatalogQuery, terms: string[], language: PublicLanguage, key: string, transport: typeof fetch,
): Promise<URL | null> {
  const needles = terms.map(term => term.toLowerCase());
  const city = query.city.toLowerCase();
  const exact: string[] = [];
  const cities: string[] = [];
  for (const {column, source, reading} of await catalogFieldReadings(language)) {
    const display = searchText(reading).toLowerCase();
    if (column === 'city' && city && city === display && source !== query.city) cities.push(source);
    if (needles.some(term => display.includes(term)) && !needles.some(term => source.toLowerCase().includes(term))) {
      exact.push(column + '.eq.' + postgrestValue(source));
    }
  }
  if (!exact.length && !cities.length) return null;

  const url = new URL(original);
  const author = ',creators!inner()';
  url.searchParams.set('select', url.searchParams.get('select') + author);
  url.searchParams.set('creators.status', 'eq.active');
  url.searchParams.set('creators.public_profile', 'not.is.null');
  if (cities.length) url.searchParams.set('city', 'in.(' + [query.city, ...cities].map(postgrestValue).join(',') + ')');
  if (terms.length) {
    const clauses = [...textClauses(terms, terms.length > 1), ...exact];
    url.searchParams.set('or', '(' + clauses.join(',') + ')');
  }

  // An unpublished or edited source must not displace the native ranked reader.
  // Probe the same public filters before pagination, requiring a translated match.
  const probe = new URL(url);
  probe.searchParams.set('select', 'id' + author);
  probe.searchParams.set('limit', '1');
  probe.searchParams.delete('offset');
  probe.searchParams.delete('order');
  if (cities.length) {
    const translated = [...exact, ...cities.map(value => 'city.eq.' + postgrestValue(value))];
    probe.searchParams.set('and', '(or(' + translated.join(',') + '))');
  } else {
    probe.searchParams.set('or', '(' + exact.join(',') + ')');
  }
  const rows = await readPublicRows(probe, key, transport);
  if (rows.length > 1) throw new Error('catalog_invalid_response');
  return rows.length ? url : null;
}

/** The initial Explore view and subsequent API reads use the same public fields and language. */
export async function localizedCatalog(params: URLSearchParams, env: Environment, language: PublicLanguage | null): Promise<CatalogResult> {
  const result = await queryCatalog(parseCatalogQuery(params), env, fetch, language);
  if (!language || result.status !== 'ready') return result;
  const readings = await readingsFor(language, result.items);
  if (!Object.keys(readings).length) return result;
  return {...result, items: result.items.map(item => translatedFields(item, ['title', 'summary', 'city', 'creator'], readings))};
}

export async function queryCatalog(
  input: Partial<CatalogQuery>,
  env: Environment,
  transport: typeof fetch = fetch,
  language: PublicLanguage | null = null,
): Promise<CatalogResult> {
  const target = endpoint(env);
  if (!target)
    return { status: "unconfigured", code: "catalog_not_configured" };
  const query = parseCatalogQuery(
    new URLSearchParams({
      page: String(input.page ?? 1),
      q: input.q ?? "",
      city: input.city ?? "",
    }),
  );
  const { url, key } = target;
  url.searchParams.set(
    "select",
    "id,slug,title,city,summary,cover_url,creator_handle,creator_name,published_at",
  );
  url.searchParams.set("status", "eq.published");
  url.searchParams.set("order", "published_at.desc.nullslast,id.asc");
  url.searchParams.set("limit", String(query.pageSize + 1));
  url.searchParams.set("offset", String((query.page - 1) * query.pageSize));
  const destination = query.city ? null : destinationAlias(query.q);
  const tokens = searchTokens(query.q);
  const terms = !query.q || destination ? [] : tokens.length > 1 ? tokens : [query.q];
  if (query.city) url.searchParams.set("city", "eq." + postgrestValue(query.city));
  else if (destination) url.searchParams.set('city', destination === 'Kyoto' ? 'in.(Kyoto,京都)' : 'in.("Hong Kong",香港)');
  if (terms.length) url.searchParams.set("or", '(' + textClauses(terms).join(',') + ')');

  let localized: URL | null = null;
  if (language && (terms.length || query.city)) {
    try {
      localized = await localizedCatalogUrl(url, query, terms, language, key, transport);
    } catch {
      return { status: "error", code: "catalog_unavailable" };
    }
  }
  // Keep the native ranking and REST fallback when no translated match participates.
  if (!localized && terms.length > 1) {
    try {
      const rpcUrl = new URL("/rest/v1/rpc/search_kinnso_catalog", url.origin);
      const response = await transport(rpcUrl, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ p_query: query.q, p_city: query.city, p_limit: query.pageSize + 1, p_offset: (query.page - 1) * query.pageSize }),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      if (response.ok) {
        const data: unknown = await response.json();
        if (Array.isArray(data) && data.length <= 13) {
          const ranked = data.map(mapRow);
          return { status: "ready", items: ranked.slice(0, 12), hasMore: ranked.length > 12 && query.page < 100, query };
        }
      }
    } catch {
      // Fall through to the REST search below; ranking is an improvement, not a precondition.
    }
  }
  try {
    const response = await transport(localized ?? url, {
      headers: { apikey: key, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (!response.ok) return { status: "error", code: "catalog_unavailable" };
    const data: unknown = await response.json();
    if (!Array.isArray(data) || data.length > 13)
      return { status: "error", code: "catalog_invalid_response" };
    const items = data.map(mapRow);
    return {
      status: "ready",
      items: items.slice(0, 12),
      hasMore: items.length > 12 && query.page < 100,
      query,
    };
  } catch {
    return { status: "error", code: "catalog_unavailable" };
  }
}
