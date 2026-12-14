import { uuid } from '../api/validation.ts';
import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { normalizePlannerText } from './localized-information-planner-match.ts';
import {
  isNonDemoGuide, projectPublicGuideCard, publicGuideCardFields, publicGuidePublicationFilters,
  publicGuideRecentFirst, readActiveCreatorIds, type PublicGuideCard,
} from './public-guides.ts';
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
    select: publicGuideCardFields + ',status,synthetic,destination_id,trip_match_visible',
    trip_match_visible: 'eq.true',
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
    for (const { card, creatorId } of candidates) {
      const id = card.id.toLowerCase();
      if (!active.has(creatorId) || seen.has(id)) continue;
      seen.add(id);
      items.push(card);
      if (items.length === shelfLimit) break;
    }

    const incomplete = malformed || (rows.length === candidateLimit && items.length < shelfLimit);
    if (items.length) return { status: incomplete ? 'partial' : 'ready', items };
    return { status: incomplete ? 'unavailable' : 'empty', items: [] };
  } catch {
    return { status: 'unavailable', items: [] };
  }
}
