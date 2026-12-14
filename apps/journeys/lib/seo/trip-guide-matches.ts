import { uuid } from '../api/validation.ts';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { normalizePlannerText } from './localized-information-planner-match.ts';
import {
  isNonDemoGuide, projectPublicGuideCard, publicGuideCardFields, publicGuidePublicationFilters,
  publicGuideRecentFirst, readActiveCreatorIds, type PublicGuideCard,
} from './public-guides.ts';
import { readPublicGuide } from './public-guide.ts';
import { readPublicRows } from './public-http.ts';

export type TripGuideShelf =
  | { status: 'ready' | 'partial'; items: PublicGuideCard[] }
  | { status: 'empty' | 'unavailable'; items: [] };

const shelfLimit = 3;
const candidateLimit = 25;

export async function readTripGuideMatches(
  destinationId: string | null,
  cityLabel: string | null,
  env: Environment,
  transport: typeof fetch = fetch,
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

  try {
    const rows = await readPublicRows(url, target.key, transport);
    if (rows.length > candidateLimit) return { status: 'unavailable', items: [] };
    const candidates: { card: PublicGuideCard; creatorId: string; publishedAt: number; subMillisecond: number }[] = [];
    let malformed = false;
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
        candidates.push({ card, creatorId: row.creator_id, publishedAt, subMillisecond });
      } catch {
        malformed = true;
      }
    }

    const active = await readActiveCreatorIds(candidates.map(candidate => candidate.creatorId), target, transport);
    candidates.sort((left, right) => right.publishedAt - left.publishedAt ||
      right.subMillisecond - left.subMillisecond || left.card.id.localeCompare(right.card.id));
    const seen = new Set<string>();
    const items: PublicGuideCard[] = [];
    // Check the actual anonymous reader in small batches. Never return its
    // itinerary payload or let a malformed version crowd out a valid card.
    const eligible = candidates.filter(({card,creatorId}) => {
      const id = card.id.toLowerCase();
      if (!active.has(creatorId) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    for (let i = 0; i < eligible.length && items.length < shelfLimit; i += shelfLimit) {
      const batch = eligible.slice(i, i + shelfLimit);
      const results = await Promise.allSettled(batch.map(({card}) => readPublicGuide(card.id,env,transport)));
      for (const [index,result] of results.entries()) {
        if (result.status === 'rejected') { malformed = true; continue; }
        if (!result.value) continue;
        if (result.value.kind === 'itinerary' && Date.parse(result.value.publishedAt) > now.getTime()) continue;
        items.push(batch[index].card);
        if (items.length === shelfLimit) break;
      }
    }

    if (items.length) return { status: malformed ? 'partial' : 'ready', items };
    return { status: malformed ? 'unavailable' : 'empty', items: [] };
  } catch {
    return { status: 'unavailable', items: [] };
  }
}
