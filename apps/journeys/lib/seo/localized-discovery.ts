import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { readingOf, readingsFor } from './catalogue-readings/server.ts';
import { readDestinationListing, readPublicDestination, type PublicDestination } from './public-destinations.ts';
import { projectPublicGuideCard, type PublicGuideCard } from './public-guides.ts';
import { readPublicRows } from './public-http.ts';
import type { PublicLanguage } from './public-language.ts';
import { projectPublicMerchant, PUBLIC_MERCHANT_COLUMNS } from './public-merchants.ts';

export type DiscoveryPath = '' | 'explore' | 'creators' | 'merchants';
export type DiscoveryParams = Record<string, string | string[] | undefined>;
export type DiscoveryQuery = { q: string; city: string; destination: string; sort: 'newest' | 'most-saved'; page: number };
export type DiscoveryGuide = PublicGuideCard & { currentHandle: string | null };

const pageSize = 12;
const batchSize = 20;
// All destination, author eligibility and count reads share one request allowance.
const maxRequests = 24;
const maxRequestedRows = 1_024;
const deadlineMs = 8_000;

export class DiscoveryLimit extends Error {
  constructor() { super('discovery_limit'); }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const handle = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
const defaults: DiscoveryQuery = { q: '', city: '', destination: '', sort: 'newest', page: 1 };
const normalize = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

export function discoveryQuery(path: DiscoveryPath, params: DiscoveryParams): DiscoveryQuery | null {
  if (!path) return defaults;
  const { q = '', page = '1' } = params;
  const city = path === 'explore' ? params.city ?? '' : '';
  const destination = path === 'explore' ? params.destination ?? '' : '';
  const sort = path === 'explore' ? params.sort ?? 'newest' : 'newest';
  if (typeof q !== 'string' || q.length > 200 || /[\u0000-\u001f\u007f]/u.test(q) ||
      typeof city !== 'string' || city.length > 80 || /[\u0000-\u001f\u007f]/u.test(city) ||
      typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page) || Number(page) > 10_000 ||
      typeof destination !== 'string' || (destination && !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]{0,199}$/u.test(destination)) ||
      (sort !== 'newest' && sort !== 'most-saved')) return null;
  return { q: q.trim(), city: city.trim(), page: Number(page), destination, sort };
}

export function discoveryHref(locale: PublicLanguage, path: DiscoveryPath, query = defaults, page = query.page): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.city) params.set('city', query.city);
  if (query.destination) params.set('destination', query.destination);
  if (query.sort !== 'newest') params.set('sort', query.sort);
  if (page > 1) params.set('page', String(page));
  return '/' + locale + (path ? '/' + path : '') + (params.size ? '?' + params : '');
}

type Target = NonNullable<ReturnType<typeof backendTarget>>;
type Table = 'guides' | 'creators' | 'merchant_public_profiles';

function targetFor(env: Environment): Target {
  const target = backendTarget(env);
  if (!target) throw Error('discovery_unconfigured');
  return target;
}

async function withPublicBudget<T>(env: Environment, transport: typeof fetch, read: (target: Target, limited: typeof fetch) => Promise<T>) {
  const target = targetFor(env);
  const deadline = AbortSignal.timeout(deadlineMs);
  const expires = Date.now() + deadlineMs;
  let requests = 0;
  let requestedRows = 0;
  let exhausted = false;
  const limited: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const limit = Number(url.searchParams.get('limit'));
    if (!Number.isSafeInteger(limit) || limit < 1) throw Error('discovery_schema');
    requests++;
    requestedRows += limit;
    if (requests > maxRequests || requestedRows > maxRequestedRows || Date.now() >= expires) {
      exhausted = true;
      throw new DiscoveryLimit();
    }
    const signal = init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline;
    return transport(input, { ...init, signal });
  };
  try {
    const result = await read(target, limited);
    if (Date.now() >= expires) throw new DiscoveryLimit();
    return result;
  } catch (error) {
    // The shared transport converts fetch/abort failures to public_unavailable.
    if (exhausted || deadline.aborted || Date.now() >= expires) throw new DiscoveryLimit();
    throw error;
  }
}

function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('discovery_schema');
  return value as Record<string, unknown>;
}

function creatorId(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) throw Error('discovery_schema');
  return value;
}

function profileText(value: unknown): string {
  if (value === null) return '';
  if (typeof value !== 'string') throw Error('discovery_schema');
  return value;
}

async function readRows(table: Table, params: Record<string, string>, target: Target, transport: typeof fetch) {
  const url = new URL('/rest/v1/' + table, target.origin);
  url.search = new URLSearchParams(params).toString();
  const rows = await readPublicRows(url, target.key, transport);
  if (rows.length > Number(params.limit)) throw Error('discovery_schema');
  return rows;
}

// Walk the same public projections as v1 in bounded batches. Filtering and visibility
// checks precede page boundaries, including when an entire source batch is ineligible.
async function* batches(table: Table, params: Record<string, string>, target: Target, transport: typeof fetch, size = batchSize) {
  const seen = new Set<string>();
  for (let offset = 0; ; offset += size) {
    const rows = await readRows(table, { ...params, limit: String(size), offset: String(offset) }, target, transport);
    for (const value of rows) {
      const id = row(value).id;
      if (typeof id !== 'string') throw Error('discovery_schema');
      if (seen.has(id)) throw new DiscoveryLimit();
      seen.add(id);
    }
    yield rows;
    if (rows.length < size) return;
  }
}

async function collectPage<T>(source: AsyncIterable<T>, page: number, size = pageSize) {
  const items: T[] = [];
  let skip = (page - 1) * size;
  for await (const item of source) {
    if (skip > 0) { skip--; continue; }
    if (items.length === size) return { items, hasNext: true };
    items.push(item);
  }
  return { items, hasNext: false };
}

type Destination = Pick<PublicDestination, 'slug' | 'name' | 'matchTerms'>;

async function guideDestinations(query: DiscoveryQuery, env: Environment, transport: typeof fetch) {
  const destinations: Destination[] = [];
  const seen = new Set<string>();
  for (let page = 1; ; page++) {
    const listing = await readDestinationListing(page, env, transport);
    for (const item of listing.items) {
      if (seen.has(item.slug)) throw new DiscoveryLimit();
      seen.add(item.slug);
      if (item.guideCount > 0) destinations.push({ slug: item.slug, name: item.name, matchTerms: item.matchTerms });
    }
    if (!listing.hasNext) return { destinations, more: false };
    // Browsing only needs choices for the form. Two pages cover the current index.
    // A saved destination outside those choices is resolved by its stable public slug.
    if (page === 2 && (!query.q || query.destination)) {
      if (query.destination && !destinations.some(item => item.slug === query.destination)) {
        const selected = await readPublicDestination(query.destination, env, transport);
        if (selected?.guideCount) destinations.push(selected);
        else if (query.q) continue; // Unfiltered text search needs the remaining aliases.
      }
      return { destinations, more: true };
    }
  }
}

// The public Explore dictionary promises title, creator and city search. Keep v1's
// phrase, OR and exclusion semantics and include the destination's authored aliases.
function matchesGuide(query: string, guide: DiscoveryGuide, readings: Record<string, string>, destination?: Destination) {
  if (!query || [guide.title, readingOf(guide.title, readings)].some(title => normalize(title).includes(query))) return true;
  const text = [guide.title, guide.summary, guide.city, destination?.name ?? '', ...(destination?.matchTerms ?? [])];
  const haystack = normalize([...text, ...text.map(value => readingOf(value, readings)), guide.creatorHandle, guide.currentHandle].join(' '));
  const terms = query.match(/"[^"]+"|[^\s]+/g) ?? [];
  let matches = true;
  let termCount = 0;
  for (const term of terms) {
    if (term === 'or') {
      if (termCount && matches) return true;
      termCount = 0;
      matches = true;
    } else {
      termCount++;
      const phrase = term.replace(/^"|"$/g, '');
      matches = matches && (phrase.startsWith('-') && phrase.length > 1
        ? !haystack.includes(phrase.slice(1)) : !!phrase && haystack.includes(phrase));
    }
  }
  return termCount > 0 && matches;
}

// A positive city predicate narrows a selected destination before fetching guide rows.
// Each source alias must contribute a safe literal, otherwise keep the full public query.
function destinationFilter(destination?: Destination): Record<string, string> {
  if (!destination) return {};
  const terms = [destination.name, ...destination.matchTerms].filter(value => value.trim());
  const tokens = terms.map(term => term.normalize('NFC').match(/[a-z0-9]+|\p{Unified_Ideograph}/iu)?.[0]);
  if (tokens.some(token => !token) || tokens.length > 32) return {};
  const clauses = [...new Set(tokens)].map(token => 'city.ilike.*' + token!.slice(0, 32) + '*');
  return clauses.length ? { or: '(' + clauses.join(',') + ')' } : {};
}

async function* guideCards(locale: PublicLanguage, query: DiscoveryQuery, destinations: Destination[], target: Target, transport: typeof fetch) {
  const selected = destinations.find(item => item.slug === query.destination);
  const byCity = new Map<string, Destination>();
  for (const destination of selected ? [selected] : destinations) {
    for (const term of [destination.name, ...destination.matchTerms]) {
      const key = normalize(term);
      if (!byCity.has(key)) byCity.set(key, destination);
    }
  }
  const search = normalize(query.q);
  const city = normalize(query.city);
  const order = (query.sort === 'most-saved' ? 'saves_count.desc,' : '') + 'published_at.desc.nullslast,id.asc';
  const fields = 'id,title,summary,city,cover_url,creator_handle,saves_count,published_at,creator_id';
  const filter = destinationFilter(selected);
  for await (const values of batches('guides', { select: fields, status: 'eq.published', order, ...filter }, target, transport)) {
    const candidates = values.map(value => ({ guide: projectPublicGuideCard(value), author: creatorId(row(value).creator_id) }));
    if (!candidates.length) return;
    const ids = new Set(candidates.map(candidate => candidate.author));
    // Same active/public creator projection as public session hosts. The byline
    // on the guide is a snapshot; a profile link needs the author's current handle.
    const profiles = await readRows('creators', {
      select: 'id,handle,display_name', status: 'eq.active', public_profile: 'not.is.null',
      id: 'in.(' + [...ids].join(',') + ')', limit: String(ids.size + 1),
    }, target, transport);
    const active = new Map<string, string | null>();
    for (const value of profiles) {
      const profile = row(value);
      const id = creatorId(profile.id);
      if (!ids.has(id) || active.has(id)) throw Error('discovery_schema');
      const current = profileText(profile.handle);
      active.set(id, handle.test(current) ? current : null);
    }
    const visible = candidates.flatMap(({ guide, author }) =>
      active.has(author) ? [{ ...guide, currentHandle: active.get(author) ?? null }] : []);
    const readings = search || city ? await readingsFor(locale, [visible, destinations]) : {};
    for (const guide of visible) {
      const destination = byCity.get(normalize(guide.city));
      if (query.destination && query.destination !== destination?.slug) continue;
      if (city && ![guide.city, readingOf(guide.city, readings)].some(value => normalize(value) === city)) continue;
      if (matchesGuide(search, guide, readings, destination)) yield guide;
    }
  }
}

export async function readDiscoveryGuides(locale: PublicLanguage, path: '' | 'explore', query: DiscoveryQuery, env: Environment, transport: typeof fetch = fetch) {
  return withPublicBudget(env, transport, async (target, limited) => {
    const { destinations, more } = path === 'explore' ? await guideDestinations(query, env, limited) : { destinations: [], more: false };
    // A saved link may refer to a destination that has since left the index. v1 then shows all destinations.
    const selected = query.destination && !destinations.some(item => item.slug === query.destination)
      ? { ...query, destination: '' } : query;
    const page = await collectPage(guideCards(locale, selected, destinations, target, limited), selected.page, path === '' ? 6 : pageSize);
    return { ...page, destinations, moreDestinations: more, query: selected };
  });
}

async function publishedGuideCounts(ids: string[], target: Target, transport: typeof fetch) {
  const counts = new Map(ids.map(id => [id, 0]));
  const params = { select: 'creator_id', status: 'eq.published' };
  const rows = await readRows('guides', { ...params, creator_id: 'in.(' + ids.join(',') + ')', limit: '129' }, target, transport);
  if (rows.length < 129) {
    for (const value of rows) {
      const id = creatorId(row(value).creator_id);
      const count = counts.get(id);
      if (count === undefined) throw Error('discovery_schema');
      counts.set(id, count + 1);
    }
    return counts;
  }
  // High-volume authors: let PostgREST count each indexed, published-only projection.
  // Only one row per author crosses the wire, and these requests consume the same budget.
  for (const id of ids) {
    let range: string | null = null;
    const first = await readRows('guides', { ...params, creator_id: 'eq.' + id, limit: '1' }, target, async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('Prefer', 'count=exact');
      const response = await transport(input, { ...init, headers });
      range = response.headers.get('content-range');
      return response;
    });
    const match = /^(?:0-0|\*)\/(\d+)$/.exec(range ?? '');
    const count = match ? Number(match[1]) : NaN;
    if (!Number.isSafeInteger(count) || (count > 0) !== (first.length === 1) ||
        (first.length && row(first[0]).creator_id !== id)) throw Error('discovery_schema');
    counts.set(id, count);
  }
  return counts;
}

async function* creatorCards(locale: PublicLanguage, q: string, target: Target, transport: typeof fetch) {
  const search = normalize(q);
  const params = {
    select: 'id,is_listed,handle,display_name,bio', status: 'eq.active',
    handle: /^@[a-z0-9][a-z0-9_.-]{0,79}$/i.test(q) ? 'ilike.' + q.slice(1) + '*' : 'not.is.null',
    public_profile: 'not.is.null', order: 'created_at.desc,handle.asc',
  };
  for await (const values of batches('creators', params, target, transport)) {
    const candidates = values.map(value => {
      const profile = row(value);
      const name = profileText(profile.display_name);
      const current = profileText(profile.handle);
      if (typeof profile.is_listed !== 'boolean') throw Error('discovery_schema');
      return { id: creatorId(profile.id), handle: current, name: name.trim() ? name : current,
        bio: profileText(profile.bio), isListed: profile.is_listed };
    }).filter(profile => handle.test(profile.handle));
    const readings = search ? await readingsFor(locale, candidates.map(profile => profile.name)) : {};
    const profiles = candidates.filter(profile => normalize([profile.name, readingOf(profile.name, readings), '@' + profile.handle].join(' ')).includes(search));
    if (!profiles.length) continue;
    // v1's directory and sitemap admit an explicit listing or at least one published guide.
    const counts = await publishedGuideCounts(profiles.map(profile => profile.id), target, transport);
    for (const profile of profiles) {
      const guideCount = counts.get(profile.id)!;
      if (guideCount || profile.isListed) yield { name: profile.name, handle: profile.handle, bio: profile.bio, guideCount };
    }
  }
}

export function readDiscoveryCreators(locale: PublicLanguage, query: DiscoveryQuery, env: Environment, transport: typeof fetch = fetch) {
  return withPublicBudget(env, transport, (target, limited) =>
    collectPage(creatorCards(locale, query.q, target, limited), query.page));
}

async function* merchantCards(locale: PublicLanguage, q: string, target: Target, transport: typeof fetch) {
  const search = normalize(q);
  const params = { select: PUBLIC_MERCHANT_COLUMNS, order: 'created_at.desc,slug.asc' };
  for await (const values of batches('merchant_public_profiles', params, target, transport)) {
    const merchants = values.map(value => projectPublicMerchant(value));
    const readings = search ? await readingsFor(locale, merchants.map(merchant => merchant.companyName)) : {};
    for (const merchant of merchants) {
      if ([merchant.companyName, readingOf(merchant.companyName, readings)].some(name => normalize(name).includes(search))) yield merchant;
    }
  }
}

export function readDiscoveryMerchants(locale: PublicLanguage, query: DiscoveryQuery, env: Environment, transport: typeof fetch = fetch) {
  return withPublicBudget(env, transport, async (target, limited) => {
    if (query.q) return collectPage(merchantCards(locale, query.q, target, limited), query.page);
    // Every row of the public view is eligible. Let the database seek to this page.
    const rows = await readRows('merchant_public_profiles', {
      select: PUBLIC_MERCHANT_COLUMNS, order: 'created_at.desc,slug.asc',
      offset: String((query.page - 1) * pageSize), limit: String(pageSize + 1),
    }, target, limited);
    const items = rows.map(value => projectPublicMerchant(value));
    if (new Set(items.map(item => item.id)).size !== items.length) throw Error('discovery_schema');
    return { items: items.slice(0, pageSize), hasNext: items.length > pageSize };
  });
}
