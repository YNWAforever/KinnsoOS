import { parseGuideMatchPlaceIds } from '../trips/match-place-ids.ts';
import { uuid } from '../api/validation.ts';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { normalizePlannerText } from './localized-information-planner-match.ts';
import {
  isNonDemoGuide, projectPublicGuideCard, publicGuideCardFields, publicGuidePublicationFilters,
  publicGuideRecentFirst, readActiveCreatorIds, type PublicGuideCard,
} from './public-guides.ts';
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

  const requested = new Set(parseGuideMatchPlaceIds(savedPlaceIds) ?? []);
  const items: MatchedCard[] = [];
  const exactIds = new Set<string>();
  let malformed = false;

  const append = async (rows: unknown[], exact: boolean) => {
    if (rows.length > candidateLimit) throw new Error('guide_schema');
    const candidates: {
      card: MatchedCard; creatorId: string; publishedAt: number; subMillisecond: number; rankedVersion: number | null;
    }[] = [];
    for (const value of rows) {
      try {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('guide_schema');
        const row = value as Record<string, unknown>;
        // Reserve every exact-result ID before row validation so a malformed or racing row
        // cannot reappear as a destination fallback card.
        if (exact && typeof row.id === 'string' && uuid(row.id)) exactIds.add(row.id.toLowerCase());
        if (typeof row.status !== 'string' || typeof row.synthetic !== 'boolean' ||
            typeof row.trip_match_visible !== 'boolean') throw new Error('guide_schema');
        let rankedVersion: number | null = null;
        if (exact) {
          if (typeof row.version !== 'number' || !Number.isInteger(row.version) || row.version < 1) {
            throw new Error('guide_schema');
          }
          rankedVersion = row.version;
        }
        if (row.status !== 'published' || !row.trip_match_visible || !isNonDemoGuide(row)) continue;
        if (row.destination_id !== null && !uuid(row.destination_id)) throw new Error('guide_schema');
        if (!exact && destination !== null && row.destination_id?.toLowerCase() !== destination) continue;

        const card = projectPublicGuideCard(row);
        if (!card.creatorHandle) throw new Error('guide_schema');
        if (!exact && destination === null && normalizePlannerText(card.city) !== city) continue;
        if (!uuid(row.creator_id)) throw new Error('guide_schema');
        const timestamp = row.published_at as string;
        const publishedAt = Date.parse(timestamp);
        if (publishedAt > now.getTime()) continue;
        const subMillisecond = Number('0.' + (/\.\d{3}(\d+)/.exec(timestamp)?.[1] ?? '0'));
        let match: TripGuideMatch = { kind: 'destination', matchedPlaceIds: [] };
        if (exact) {
          const ids = parseGuideMatchPlaceIds(row.matched_place_ids);
          if (!ids?.length || ids.some(id => !requested.has(id))) throw new Error('guide_schema');
          match = { kind: 'saved_places', matchedPlaceIds: ids };
        }
        candidates.push({ card: { ...card, match }, creatorId: row.creator_id, publishedAt, subMillisecond, rankedVersion });
      } catch {
        malformed = true;
      }
    }

    const active = await readActiveCreatorIds(candidates.map(candidate => candidate.creatorId), target, transport);
    if (!exact) candidates.sort((left, right) => right.publishedAt - left.publishedAt ||
      right.subMillisecond - left.subMillisecond || left.card.id.localeCompare(right.card.id));
    const seen = new Set(items.map(item => item.id.toLowerCase()));
    // Check the actual anonymous reader in small batches. Never return its
    // itinerary payload or let a malformed version crowd out a valid card.
    const eligible = candidates.filter(({card,creatorId}) => {
      const id = card.id.toLowerCase();
      if (!active.has(creatorId) || seen.has(id) || (!exact && exactIds.has(id))) return false;
      seen.add(id);
      return true;
    });
    for (let i = 0; i < eligible.length && items.length < shelfLimit; i += shelfLimit) {
      const batch = eligible.slice(i, i + shelfLimit);
      const results = await Promise.allSettled(batch.map(({card}) => readPublicGuide(card.id,env,transport)));
      for (const [index,result] of results.entries()) {
        if (result.status === 'rejected') { malformed = true; continue; }
        const candidate = batch[index];
        const { card } = candidate;
        const publicGuide = result.value;
        if (!publicGuide) {
          if (card.match.kind === 'saved_places') malformed = true;
          continue;
        }
        if (card.match.kind === 'saved_places') {
          if (publicGuide.kind !== 'itinerary' || publicGuide.version !== candidate.rankedVersion) {
            malformed = true;
            continue;
          }
          if (Date.parse(publicGuide.publishedAt) > now.getTime()) continue;
          // Publication can change between the ranking RPC and the anonymous read.
          const current = new Set(publicGuide.days.flatMap(day => day.stops.map(stop => stop.placeId?.toLowerCase())));
          if (!card.match.matchedPlaceIds.every(id => current.has(id))) {
            malformed = true;
            continue;
          }
        } else if (publicGuide.kind === 'itinerary' && Date.parse(publicGuide.publishedAt) > now.getTime()) {
          continue;
        }
        items.push(card);
        if (items.length === shelfLimit) break;
      }
    }
  };

  try {
    if (requested.size) {
      const rpc = new URL('/rest/v1/rpc/kinnso_trip_guides_by_places', target.origin);
      await append(await readPublicRows(rpc, target.key, transport, {
        p_place_ids: [...requested], p_limit: candidateLimit,
      }), true);
    }
    if (items.length < shelfLimit) {
      await append(await readPublicRows(url, target.key, transport), false);
    }
    if (items.length) return { status: malformed ? 'partial' : 'ready', items };
    return { status: malformed ? 'unavailable' : 'empty', items: [] };
  } catch {
    if (items.length) return { status: 'partial', items };
    return { status: 'unavailable', items: [] };
  }
}
