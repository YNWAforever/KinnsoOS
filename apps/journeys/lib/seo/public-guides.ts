import { postgrestValue } from '../catalog.ts';
import { catalogFieldReadings } from './catalogue-readings/server.ts';
import { normalizePlannerText } from './localized-information-planner-match.ts';
import type { PublicLanguage } from './public-language.ts';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { readPublicRows } from './public-http.ts';
import { sanitizePublicTerms } from './public-terms.ts';

export type PublicGuideCard = {
  id: string;
  title: string;
  summary: string;
  city: string;
  coverUrl: string | null;
  creatorHandle: string | null;
  savesCount: number;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const handle = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;

export function isValidPublicCreatorHandle(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && handle.test(value);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('guide_schema');
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) throw new Error('guide_schema');
  return value;
}

function nullableText(value: unknown, max: number): string | null {
  if (value === null) return null;
  return text(value, max);
}

function image(value: unknown): string | null {
  if (value === null) return null;
  try {
    const url = new URL(text(value, 2_048));
    return url.origin === 'https://cdn.kinnso.ai' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('guide_schema');
  }
  return value;
}

export function projectPublicGuideCard(value: unknown): PublicGuideCard {
  const row = record(value);
  const id = text(row.id, 64);
  const title = text(row.title, 500);
  const city = text(row.city, 500);
  const publishedAt = text(row.published_at, 100);
  const creatorHandle = nullableText(row.creator_handle, 80);
  if (
    !uuid.test(id) ||
    !title.trim() ||
    !city.trim() ||
    !Number.isFinite(Date.parse(publishedAt)) ||
    (creatorHandle !== null && !isValidPublicCreatorHandle(creatorHandle))
  ) {
    throw new Error('guide_schema');
  }
  return {
    id,
    title,
    summary: nullableText(row.summary, 50_000) ?? '',
    city,
    coverUrl: image(row.cover_url),
    creatorHandle,
    savesCount: integer(row.saves_count),
  };
}

export async function readActiveCreatorIds(ids: readonly string[],target:{origin:string;key:string},transport:typeof fetch):Promise<Set<string>>{
 const checked=[...new Set(ids.filter(id=>uuid.test(id)))];
 if(!checked.length)return new Set();
 const url=new URL('/rest/v1/creators',target.origin);
 url.search=new URLSearchParams({select:'id',id:`in.(${checked.join(',')})`,status:'eq.active',public_profile:'not.is.null',limit:String(checked.length+1)}).toString();
 const rows=await readPublicRows(url,target.key,transport,undefined,{unavailableCode:'guide_unavailable',schemaCode:'guide_schema'});
 if(rows.length>checked.length)throw new Error('guide_schema');
 const active=new Set<string>();
 for(const value of rows){
  const row=record(value),id=text(row.id,64);
  if(!uuid.test(id)||!checked.includes(id))throw new Error('guide_schema');
  active.add(id);
 }
 return active;
}

async function readGuideCards(
  params: URLSearchParams,
  limit: number,
  env: Environment,
  transport: typeof fetch,
  includeInCatalogue?: (row: Record<string, unknown>) => boolean,
): Promise<{ guide: PublicGuideCard; author: string | null }[]> {
  const target = backendTarget(env);
  if (!target) throw new Error('guide_unconfigured');
  const url = new URL('/rest/v1/guides', target.origin);
  url.search = params.toString();
  const rows = await readPublicRows(url, target.key, transport, undefined, {
    unavailableCode: 'guide_unavailable',
    schemaCode: 'guide_schema',
  });
  if (rows.length > limit) throw new Error('guide_schema');
  const seen = new Set<string>();
  const cards = [];
  for (const value of rows) {
    try {
      const row = record(value);
      if (includeInCatalogue && !includeInCatalogue(row)) continue;
      const creatorId = text(row.creator_id, 64);
      if (!uuid.test(creatorId)) continue;
      const guide = projectPublicGuideCard(value);
      if (seen.has(guide.id)) continue;
      seen.add(guide.id);
      const author = includeInCatalogue ? nullableText(row.creator_name, 500) : null;
      cards.push({ guide, creatorId, author });
    } catch {
      continue;
    }
  }
  const active = await readActiveCreatorIds(cards.map(value => value.creatorId), target, transport);
  return cards.filter(value => active.has(value.creatorId));
}

export const publicGuideCardFields = 'id,title,summary,city,cover_url,creator_handle,saves_count,published_at,creator_id';
export const publicGuideRecentFirst = 'published_at.desc.nullslast,id.asc';

export async function readPublicGuidesForTerms(
  terms: readonly string[],
  limit: number,
  env: Environment,
  transport: typeof fetch = fetch,
): Promise<PublicGuideCard[]> {
  const clean = sanitizePublicTerms(terms);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 6 || !clean.length) return [];
  const params = new URLSearchParams({
    select: publicGuideCardFields,
    status: 'eq.published',
    or: '(' + clean.map(term => 'city.ilike.%' + term + '%').join(',') + ')',
    order: publicGuideRecentFirst,
    limit: String(limit),
  });
  return (await readGuideCards(params, limit, env, transport)).map(({ guide }) => guide);
}

const pilotIds = new Set([
  '9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a',
  'b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
  '7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e',
  '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f',
  '4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f80',
]);
const pilotHandles = new Set(['pilot-centralmidlevels', 'pilot-dadaocheng', 'pilot-marinabay', 'pilot-zhhk', 'pilot-zhtw']);
const sampleGuide = /\bsynthetic (?:network demo|pilot) route\b|合成示範|合成示范/iu;

export function publicGuidePublicationFilters(now: Date): Record<string, string> {
  return {
    status: 'eq.published',
    synthetic: 'eq.false',
    id: 'not.in.(' + [...pilotIds].join(',') + ')',
    and: '(or(creator_handle.is.null,creator_handle.not.in.(' + [...pilotHandles].join(',') + ')))',
    published_at: 'lte.' + now.toISOString(),
  };
}

export function isNonDemoGuide(row: Record<string, unknown>): boolean {
  return row.synthetic === false &&
    !pilotIds.has(String(row.id).toLowerCase()) && !pilotHandles.has(String(row.creator_handle).toLowerCase()) &&
    !sampleGuide.test([row.city, row.title, row.summary].join(' '));
}

/** The agent catalogue offers only current, non-synthetic cards from the anonymous guide reader. */
export async function readPublicGuideSearch(
  query: string, limit: number, env: Environment, transport: typeof fetch = fetch,
  locale: PublicLanguage = 'en',
): Promise<(PublicGuideCard & { author: string | null })[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 24) throw new Error('guide_query');
  const key = normalizePlannerText(query).slice(0, 120);
  const withoutPunctuation = (value: string) => value.replace(/\p{P}/gu, '').replace(/\s+/g, ' ').trim();
  const fallback = withoutPunctuation(key);
  const term = key.replace(/[^\p{L}\p{M}\p{N}\s-]/gu, '').replace(/\s+/g, ' ').trim();
  const now = new Date();
  const params = new URLSearchParams({
    select: publicGuideCardFields + ',status,synthetic,creator_name',
    ...publicGuidePublicationFilters(now),
    order: publicGuideRecentFirst,
    limit: String(limit),
  });
  if (query && !term) {
    if (!backendTarget(env)) throw new Error('guide_unconfigured');
    return [];
  }
  if (term) {
    const columns = new Set(['city', 'title', 'summary']);
    const clauses = [...columns].map(column => column + '.ilike.%' + term + '%');
    if (term !== key) clauses.push('title.eq.' + postgrestValue(query.trim().slice(0, 200)));
    for (const { column, source, reading } of await catalogFieldReadings(locale)) {
      const text = normalizePlannerText(reading);
      const localizedMatch = text.includes(key) || (!!fallback && withoutPunctuation(text).includes(fallback));
      if (columns.has(column) && localizedMatch &&
          !source.toLowerCase().includes(term)) clauses.push(column + '.eq.' + JSON.stringify(source));
    }
    params.set('or', '(' + clauses.join(',') + ')');
  }
  const cards = await readGuideCards(params, limit, env, transport, row =>
    row.status === 'published' && isNonDemoGuide(row) &&
    typeof row.published_at === 'string' && Date.parse(row.published_at) <= now.getTime());
  return cards.map(({ guide, author }) => ({ ...guide, author }));
}
