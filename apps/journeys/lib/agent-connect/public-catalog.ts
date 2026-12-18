import { CONSOLIDATED_ORIGIN } from '../seo/migration-policy.ts';
import { publicLanguages, type PublicLanguage } from '../seo/public-language.ts';
import { searchCatalog, type CatalogKind, type CatalogQuery, type CatalogResult } from './catalog.ts';
import { hasOnlyKeys, InvalidToolArguments } from './protocol.ts';

type Environment = Record<string, string | undefined>;

export const catalogSiteUrl = CONSOLIDATED_ORIGIN;
export const catalogKinds = ['guides', 'articles', 'places', 'starters'] as const;
const defaultLocale = 'zh-HK';
const defaultLimit = 5;
const maxLimit = 10;
const maxQueryLength = 120;
const maxUrlQueryLength = 2048;
const unsafeQueryChars = '\\u0000-\\u001F\\u007F-\\u009F\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uD800-\\uDFFF';
const queryPattern = '^[^' + unsafeQueryChars + ']*(?![\\s\\S])';
const validQuery = new RegExp(queryPattern, 'u');

export const catalogInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', maxLength: maxQueryLength, pattern: queryPattern, default: '' },
    locale: { type: 'string', enum: publicLanguages, default: defaultLocale },
    limit: { type: 'integer', minimum: 1, maximum: maxLimit, default: defaultLimit },
  },
} as const;

const stringField = { type: 'string' } as const;
export const catalogOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'locale', 'items', 'status', 'siteUrl'],
  properties: {
    kind: { type: 'string', enum: catalogKinds },
    locale: { type: 'string', enum: publicLanguages },
    siteUrl: { type: 'string', format: 'uri' },
    status: { type: 'string', enum: ['ready', 'partial', 'unavailable'] },
    items: {
      type: 'array',
      maxItems: maxLimit,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'city', 'url', 'sourceUrl', 'language', 'summary', 'attribution'],
        properties: {
          id: stringField, title: stringField, city: stringField, language: stringField,
          summary: stringField, attribution: stringField,
          url: { type: 'string', format: 'uri' },
          sourceUrl: { type: 'string', format: 'uri' },
        },
      },
    },
    error: {
      type: 'object',
      additionalProperties: false,
      required: ['code', 'message'],
      properties: { code: { const: 'source_unavailable' }, message: stringField },
    },
  },
} as const;

export const starterCatalogOutputSchema = {
  ...catalogOutputSchema,
  properties: {
    ...catalogOutputSchema.properties,
    items: {
      ...catalogOutputSchema.properties.items,
      items: {
        ...catalogOutputSchema.properties.items.items,
        properties: {
          ...catalogOutputSchema.properties.items.items.properties,
          planUrl: { type: 'string', format: 'uri' },
          studioUrl: { type: 'string', format: 'uri' },
        },
      },
    },
  },
} as const;

type PublicCatalogResult = CatalogResult & {
  siteUrl: string;
  error?: { code: 'source_unavailable'; message: string };
};

export function parseCatalogArgs(args: Record<string, unknown>): CatalogQuery {
  const { q = '', locale = defaultLocale, limit = defaultLimit } = args;
  if (!hasOnlyKeys(args, Object.keys(catalogInputSchema.properties)) ||
      typeof q !== 'string' || [...q].length > maxQueryLength || !validQuery.test(q) ||
      typeof locale !== 'string' || !publicLanguages.some(language => language === locale) ||
      typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw new InvalidToolArguments();
  }
  return { q: q.trim(), locale: locale as PublicLanguage, limit };
}

export function parseCatalogUrl(url: URL): { kind: CatalogKind; query: CatalogQuery } {
  if (url.search.length > maxUrlQueryLength) throw new RangeError('query_too_large');
  // URLSearchParams otherwise accepts malformed escapes and replaces invalid UTF-8.
  decodeURIComponent(url.search);
  const keys = new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (keys.has(key)) throw new InvalidToolArguments();
    keys.add(key);
  }
  const { kind, limit, ...args } = Object.fromEntries(url.searchParams);
  if (!catalogKinds.some(value => value === kind) || (limit !== undefined && !/^(?:[1-9]|10)$/.test(limit))) {
    throw new InvalidToolArguments();
  }
  return {
    kind: kind as CatalogKind,
    query: parseCatalogArgs(limit === undefined ? args : { ...args, limit: Number(limit) }),
  };
}

export async function publicCatalogSearch(kind: CatalogKind, query: CatalogQuery, env: Environment): Promise<PublicCatalogResult> {
  let result: CatalogResult;
  try {
    result = await searchCatalog(kind, query, env);
  } catch {
    result = { kind, locale: query.locale, status: 'unavailable', items: [] };
  }
  if (result.status === 'unavailable') {
    return {
      ...result, items: [], siteUrl: catalogSiteUrl,
      error: { code: 'source_unavailable', message: 'The public catalogue source is temporarily unavailable.' },
    };
  }
  return { ...result, siteUrl: catalogSiteUrl };
}
