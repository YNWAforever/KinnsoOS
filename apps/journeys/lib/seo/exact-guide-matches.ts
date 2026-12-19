import { parseGuideMatchPlaceIds } from '../trips/match-place-ids.ts';
import { uuid } from '../api/validation.ts';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import {
  isNonDemoGuide, isValidPublicCreatorHandle, projectPublicGuideCard, readActiveCreatorIds, type PublicGuideCard,
} from './public-guides.ts';
import { readPublicGuide } from './public-guide.ts';
import { readPublicRows } from './public-http.ts';

export type ExactPublicGuideMatch = PublicGuideCard & {
  match: { kind: 'saved_places'; matchedPlaceIds: string[] };
};

export type ExactPublicGuideRead = {
  status: 'ready' | 'partial' | 'empty' | 'unavailable';
  items: ExactPublicGuideMatch[];
  reservedIds: ReadonlySet<string>;
  fallbackAllowed: boolean;
};

const candidateLimit = 25;

/** Read ranked exact matches and revalidate their current anonymous public itineraries. */
export async function readExactPublicGuides(
  placeIds: readonly string[],
  env: Environment,
  transport: typeof fetch = fetch,
  options: { limit?: number; now?: Date } = {},
): Promise<ExactPublicGuideRead> {
  const reservedIds = new Set<string>();
  const items: ExactPublicGuideMatch[] = [];

  try {
    const { limit = 3, now = new Date() } = options;
    if (!Number.isInteger(limit) || limit < 1 || limit > 3 ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new Error('guide_options');
    }
    const requested = new Set(parseGuideMatchPlaceIds(placeIds) ?? []);
    if (!requested.size) return { status: 'empty', items, reservedIds, fallbackAllowed: true };

    const target = backendTarget(env);
    if (!target) throw new Error('guide_unconfigured');
    const rpc = new URL('/rest/v1/rpc/kinnso_trip_guides_by_places', target.origin);
    const rows = await readPublicRows(rpc, target.key, transport, {
      p_place_ids: [...requested], p_limit: candidateLimit,
    });
    if (rows.length > candidateLimit) throw new Error('guide_schema');

    const candidates: { card: ExactPublicGuideMatch; creatorId: string; rankedVersion: number }[] = [];
    let malformed = false;
    for (const value of rows) {
      try {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('guide_schema');
        const row = value as Record<string, unknown>;
        // Reserve ranked IDs even when their metadata or current publication is invalid.
        if (uuid(row.id)) reservedIds.add(row.id.toLowerCase());
        if (typeof row.status !== 'string' || typeof row.synthetic !== 'boolean' ||
            typeof row.trip_match_visible !== 'boolean') throw new Error('guide_schema');
        if (typeof row.version !== 'number' || !Number.isInteger(row.version) || row.version < 1) {
          throw new Error('guide_schema');
        }
        if (row.status !== 'published' || !row.trip_match_visible || !isNonDemoGuide(row)) continue;
        if (row.destination_id !== null && !uuid(row.destination_id)) throw new Error('guide_schema');

        const card = projectPublicGuideCard(row);
        if (!card.creatorHandle || !uuid(row.creator_id)) throw new Error('guide_schema');
        if (Date.parse(row.published_at as string) > now.getTime()) continue;
        const ids = parseGuideMatchPlaceIds(row.matched_place_ids);
        if (!ids?.length || ids.some(id => !requested.has(id))) throw new Error('guide_schema');

        candidates.push({
          card: { ...card, match: { kind: 'saved_places', matchedPlaceIds: ids } },
          creatorId: row.creator_id, rankedVersion: row.version,
        });
      } catch {
        malformed = true;
      }
    }

    const active = await readActiveCreatorIds(candidates.map(candidate => candidate.creatorId), target, transport);
    const seen = new Set<string>();
    const eligible = candidates.filter(({ card, creatorId }) => {
      const id = card.id.toLowerCase();
      if (!active.has(creatorId) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });

    // Preserve database rank. Revalidate only as many candidates at a time as
    // there are remaining slots, continuing past malformed or racing versions.
    for (let i = 0; i < eligible.length && items.length < limit;) {
      const batch = eligible.slice(i, i + limit - items.length);
      i += batch.length;
      const results = await Promise.allSettled(batch.map(({ card }) => readPublicGuide(card.id, env, transport)));
      for (const [index, result] of results.entries()) {
        const { card, rankedVersion } = batch[index];
        if (result.status === 'rejected' || result.value?.kind !== 'itinerary' ||
            result.value.version !== rankedVersion || !isValidPublicCreatorHandle(result.value.creator.handle)) {
          malformed = true;
          continue;
        }
        const publicGuide = result.value;
        if (Date.parse(publicGuide.publishedAt) > now.getTime()) continue;
        // Publication can change between the ranking RPC and the anonymous read.
        const current = new Set(publicGuide.days.flatMap(day => day.stops.map(stop => stop.placeId?.toLowerCase())));
        if (!card.match.matchedPlaceIds.every(id => current.has(id))) {
          malformed = true;
          continue;
        }
        items.push(card);
      }
    }

    if (items.length) return { status: malformed ? 'partial' : 'ready', items, reservedIds, fallbackAllowed: true };
    return { status: malformed ? 'unavailable' : 'empty', items, reservedIds, fallbackAllowed: true };
  } catch {
    return { status: 'unavailable', items: [], reservedIds, fallbackAllowed: false };
  }
}
