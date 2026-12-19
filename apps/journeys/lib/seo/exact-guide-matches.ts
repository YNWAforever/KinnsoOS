import { parseGuideMatchPlaceIds } from '../trips/match-place-ids.ts';
import { uuid } from '../api/validation.ts';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import {
  isNonDemoGuide, projectPublicGuideCard, readActiveCreatorIds, type PublicGuideCard,
} from './public-guides.ts';
import { isValidPublicCreatorHandle } from './public-creator-handle.ts';
import { readPublicGuide, type PublicGuide } from './public-guide.ts';
import { readPublicRows } from './public-http.ts';

export type ExactPublicGuideMatch = PublicGuideCard & {
  match: { kind: 'saved_places'; matchedPlaceIds: string[] };
};

export type ExactPublicGuideRead = {
  status: 'ready' | 'partial' | 'empty' | 'unavailable';
  items: ExactPublicGuideMatch[];
  reservedIds: ReadonlySet<string>;
  fallbackAllowed: boolean;
  confirmedEmpty: boolean;
};

const candidateLimit = 25;

type RankedCandidate = { card: ExactPublicGuideMatch; creatorId: string; rankedVersion: number };

function currentMatch(
  { card, creatorId, rankedVersion }: RankedCandidate,
  guide: PublicGuide | null,
  requested: ReadonlySet<string>,
  now: Date,
): ExactPublicGuideMatch | 'future' | null {
  if (guide?.kind !== 'itinerary' || guide.version !== rankedVersion ||
      !uuid(guide.creator.id) || guide.creator.id.toLowerCase() !== creatorId.toLowerCase() ||
      !isValidPublicCreatorHandle(guide.creator.handle) || guide.title.length > 500 ||
      !isNonDemoGuide({
        synthetic: false, id: guide.id, creator_handle: guide.creator.handle,
        title: guide.title, city: card.city, summary: card.summary,
      })) return null;

  if (Date.parse(guide.publishedAt) > now.getTime()) return 'future';

  const intersection = new Set<string>();
  for (const day of guide.days) {
    for (const stop of day.stops) {
      const id = stop.placeId?.toLowerCase();
      if (id && requested.has(id)) intersection.add(id);
    }
  }
  const ranked = card.match.matchedPlaceIds;
  if (intersection.size !== ranked.length || !ranked.every(id => intersection.has(id))) return null;
  return { ...card, title: guide.title, creatorHandle: guide.creator.handle };
}

/** Read ranked exact matches and revalidate their current anonymous public itineraries. */
export async function readExactPublicGuides(
  placeIds: readonly string[],
  env: Environment,
  transport: typeof fetch = fetch,
  options: { limit?: number; now?: Date; strict?: boolean } = {},
): Promise<ExactPublicGuideRead> {
  const reservedIds = new Set<string>();
  const items: ExactPublicGuideMatch[] = [];
  const unavailable = (fallbackAllowed: boolean): ExactPublicGuideRead => ({
    status: 'unavailable', items: [], reservedIds, fallbackAllowed, confirmedEmpty: false,
  });

  try {
    const { strict = false, limit = strict ? 1 : 3, now = new Date() } = options;
    if (typeof strict !== 'boolean' || (strict && limit !== 1) ||
        !Number.isInteger(limit) || limit < 1 || limit > 3 ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new Error('guide_options');
    }
    const requested = new Set(parseGuideMatchPlaceIds(placeIds) ?? []);
    if (!requested.size) return { status: 'empty', items, reservedIds, fallbackAllowed: true, confirmedEmpty: false };

    const target = backendTarget(env);
    if (!target) throw new Error('guide_unconfigured');
    const rpc = new URL('/rest/v1/rpc/kinnso_trip_guides_by_places', target.origin);
    const rows = await readPublicRows(rpc, target.key, transport, {
      p_place_ids: [...requested], p_limit: candidateLimit,
    });
    if (rows.length > candidateLimit) throw new Error('guide_schema');

    const candidates: RankedCandidate[] = [];
    let malformed = false;
    for (const value of rows) {
      try {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('guide_schema');
        const row = value as Record<string, unknown>;
        // Reserve ranked IDs even when their metadata or current publication is invalid.
        if (uuid(row.id)) reservedIds.add(row.id.toLowerCase());
        if ((row.status !== 'draft' && row.status !== 'published') || typeof row.synthetic !== 'boolean' ||
            typeof row.trip_match_visible !== 'boolean') throw new Error('guide_schema');
        if (typeof row.version !== 'number' || !Number.isInteger(row.version) || row.version < 1 || row.version > 2_147_483_647) {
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
        if (strict) return unavailable(true);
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

    // Strict supply reads have one slot. Travellers can collect survivors in batches.
    for (let i = 0; i < eligible.length && items.length < limit;) {
      const batch = eligible.slice(i, i + limit - items.length);
      i += batch.length;
      const results = await Promise.allSettled(batch.map(({ card }) => readPublicGuide(card.id, env, transport)));
      for (const [index, result] of results.entries()) {
        const guide = result.status === 'fulfilled' ? result.value : null;
        const match = currentMatch(batch[index], guide, requested, now);
        if (match === null || match === 'future') {
          if (strict) return unavailable(true);
          if (match === null) malformed = true;
          continue;
        }
        items.push(match);
      }
    }

    if (items.length) {
      return { status: malformed ? 'partial' : 'ready', items, reservedIds, fallbackAllowed: true, confirmedEmpty: false };
    }
    if (malformed) return unavailable(true);
    // A full ranking can hide eligible guides beyond the candidate limit.
    return { status: 'empty', items, reservedIds, fallbackAllowed: true, confirmedEmpty: rows.length < candidateLimit };
  } catch {
    return unavailable(false);
  }
}
