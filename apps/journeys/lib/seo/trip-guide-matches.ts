import { parseGuideMatchPlaceIds } from '../trips/match-place-ids.ts';
import { uuid } from '../api/validation.ts';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { normalizePlannerText } from './localized-information-planner-match.ts';
import {
  isNonDemoGuide, projectPublicGuideCard, publicGuideCardFields, publicGuidePublicationFilters,
  publicGuideRecentFirst, readActiveCreatorIds, type PublicGuideCard,
} from './public-guides.ts';
import { readExactPublicGuides } from './exact-guide-matches.ts';
import { readPublicGuide } from './public-guide.ts';
import { readPublicRows } from './public-http.ts';

export type TripGuideMatch =
  | { kind: 'saved_places'; matchedPlaceIds: string[] }
  | { kind: 'destination'; matchedPlaceIds: [] };
type MatchedCard = PublicGuideCard & { match: TripGuideMatch };

export type TripGuideShelf =
  | { status: 'ready' | 'partial'; items: MatchedCard[] }
  | { status: 'empty' | 'unavailable'; items: [] };

const shelfLimit = 3;
const candidateLimit = 25;

export async function readTripGuideMatches(
  destinationId: string | null,
  cityLabel: string | null,
  env: Environment,
  transport: typeof fetch = fetch,
  savedPlaceIds: readonly string[] = [],
): Promise<TripGuideShelf> {
  if (env.KINNSO_TRIP_GUIDE_MATCHING_ENABLED !== 'true') return { status: 'unavailable', items: [] };
  if (destinationId !== null && !uuid(destinationId)) return { status: 'empty', items: [] };
  const destination = destinationId?.toLowerCase() ?? null;
  const city = destination === null && cityLabel !== null && cityLabel.length <= 500
    ? normalizePlannerText(cityLabel) : '';
  if (destination === null && (!city || city.length > 500 || city.includes('\0'))) {
    return { status: 'empty', items: [] };
  }

  const target = backendTarget(env);
  if (!target) return { status: 'unavailable', items: [] };
  const now = new Date();
  const url = new URL('/rest/v1/guides', target.origin);
  url.search = new URLSearchParams({
    ...publicGuidePublicationFilters(now),
    select: publicGuideCardFields + ',status,synthetic,destination_id,trip_match_visible,creators!inner()',
    trip_match_visible: 'eq.true',
    'creators.status': 'eq.active',
    'creators.public_profile': 'not.is.null',
    order: publicGuideRecentFirst,
    limit: String(candidateLimit),
  }).toString();
  if (destination !== null) {
    url.searchParams.append('destination_id', 'eq.' + destination);
    url.searchParams.append('destination_id', 'not.is.null');
  } else {
    url.searchParams.set('trip_match_city', 'eq.' + city);
  }

  const requested = parseGuideMatchPlaceIds(savedPlaceIds) ?? [];
  const items: MatchedCard[] = [];
  let malformed = false;

  const appendFallback = async (rows: unknown[], reservedIds: ReadonlySet<string>) => {
    if (rows.length > candidateLimit) throw new Error('guide_schema');
    const candidates: {
      card: MatchedCard; creatorId: string; publishedAt: number; subMillisecond: number;
    }[] = [];
    for (const value of rows) {
      try {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('guide_schema');
        const row = value as Record<string, unknown>;
        if (typeof row.status !== 'string' || typeof row.synthetic !== 'boolean' ||
            typeof row.trip_match_visible !== 'boolean') throw new Error('guide_schema');
        if (row.status !== 'published' || !row.trip_match_visible || !isNonDemoGuide(row)) continue;
        if (row.destination_id !== null && !uuid(row.destination_id)) throw new Error('guide_schema');
        if (destination !== null && row.destination_id?.toLowerCase() !== destination) continue;

        const card = projectPublicGuideCard(row);
        if (!card.creatorHandle) throw new Error('guide_schema');
        if (destination === null && normalizePlannerText(card.city) !== city) continue;
        if (!uuid(row.creator_id)) throw new Error('guide_schema');
        const timestamp = row.published_at as string;
        const publishedAt = Date.parse(timestamp);
        if (publishedAt > now.getTime()) continue;
        const subMillisecond = Number('0.' + (/\.\d{3}(\d+)/.exec(timestamp)?.[1] ?? '0'));
        const match: TripGuideMatch = { kind: 'destination', matchedPlaceIds: [] };
        candidates.push({ card: { ...card, match }, creatorId: row.creator_id, publishedAt, subMillisecond });
      } catch {
        malformed = true;
      }
    }

    const active = await readActiveCreatorIds(candidates.map(candidate => candidate.creatorId), target, transport);
    candidates.sort((left, right) => right.publishedAt - left.publishedAt ||
      right.subMillisecond - left.subMillisecond || left.card.id.localeCompare(right.card.id));
    const seen = new Set(items.map(item => item.id.toLowerCase()));
    // Check the actual anonymous reader in small batches. Never return its
    // itinerary payload or let a malformed version crowd out a valid card.
    const eligible = candidates.filter(({ card, creatorId }) => {
      const id = card.id.toLowerCase();
      if (!active.has(creatorId) || seen.has(id) || reservedIds.has(id)) return false;
      seen.add(id);
      return true;
    });
    for (let i = 0; i < eligible.length && items.length < shelfLimit; i += shelfLimit) {
      const batch = eligible.slice(i, i + shelfLimit);
      const results = await Promise.allSettled(batch.map(({ card }) => readPublicGuide(card.id, env, transport)));
      for (const [index, result] of results.entries()) {
        if (result.status === 'rejected') { malformed = true; continue; }
        const { card } = batch[index];
        const publicGuide = result.value;
        if (!publicGuide) continue;
        if (publicGuide.kind === 'itinerary' && Date.parse(publicGuide.publishedAt) > now.getTime()) continue;
        items.push(card);
        if (items.length === shelfLimit) break;
      }
    }
  };

  try {
    let reservedIds: ReadonlySet<string> = new Set();
    if (requested.length) {
      const exact = await readExactPublicGuides(requested, env, transport, { limit: shelfLimit, now });
      if (exact.status === 'unavailable' && !exact.fallbackAllowed) return { status: 'unavailable', items: [] };
      items.push(...exact.items);
      malformed = exact.status === 'partial' || exact.status === 'unavailable';
      reservedIds = exact.reservedIds;
    }
    if (items.length < shelfLimit) {
      await appendFallback(await readPublicRows(url, target.key, transport), reservedIds);
    }
    if (items.length) return { status: malformed ? 'partial' : 'ready', items };
    return { status: malformed ? 'unavailable' : 'empty', items: [] };
  } catch {
    if (items.length) return { status: 'partial', items };
    return { status: 'unavailable', items: [] };
  }
}
