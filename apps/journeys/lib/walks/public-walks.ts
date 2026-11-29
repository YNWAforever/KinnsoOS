import {backendTarget, type Environment} from '../contracts/capabilities.ts';

export type PublicWalkRow = {
  walkId: string;
  destinationSlug: string;
  locale: 'zh-hk' | 'zh-tw';
  guideId: string;
  guideVersion: number;
  approvedAt: string;
};

const walkIdPattern = /^[a-z0-9-]{1,80}$/;
const destinationPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxPublicWalks = 50;

/** Strictly validate the anonymous listing before it can create public walk links. */
export function publicWalkRows(value: unknown, locale?: 'zh-hk' | 'zh-tw', destinationSlug?: string | null): PublicWalkRow[] | null {
  if (!Array.isArray(value) || value.length > maxPublicWalks) return null;
  const rows: PublicWalkRow[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const row = entry as Record<string, unknown>;
    if (Object.keys(row).some(key => !['walkId', 'destinationSlug', 'locale', 'guideId', 'guideVersion', 'approvedAt'].includes(key))) return null;
    const {walkId, destinationSlug: destination, locale: rowLocale, guideId, guideVersion, approvedAt} = row;
    if (typeof walkId !== 'string' || !walkIdPattern.test(walkId) || seen.has(walkId)) return null;
    if (typeof destination !== 'string' || !destinationPattern.test(destination)) return null;
    if (rowLocale !== 'zh-hk' && rowLocale !== 'zh-tw') return null;
    if (typeof guideId !== 'string' || !uuidPattern.test(guideId)) return null;
    if (!Number.isSafeInteger(guideVersion) || Number(guideVersion) < 1) return null;
    if (typeof approvedAt !== 'string' || !Number.isFinite(Date.parse(approvedAt))) return null;
    if (locale && rowLocale !== locale) return null;
    if (destinationSlug && destination !== destinationSlug) return null;
    seen.add(walkId);
    rows.push({walkId, destinationSlug: destination, locale: rowLocale, guideId, guideVersion: Number(guideVersion), approvedAt});
  }
  return rows;
}

/**
 * Approved destination walks for one language, optionally limited to one destination.
 * A backend without the listing function serves no authored walks rather than failing.
 */
export async function readPublicWalks(
  locale: 'zh-hk' | 'zh-tw',
  destinationSlug: string | null,
  env: Environment,
  transport: typeof fetch = fetch,
): Promise<PublicWalkRow[]> {
  const target = backendTarget(env);
  if (!target) throw new Error('walk_list_unconfigured');
  const url = new URL('/rest/v1/rpc/list_kinnso_public_walks', target.origin);
  const response = await transport(url, {
    method: 'POST', headers: {apikey: target.key, 'Content-Type': 'application/json'},
    body: JSON.stringify({p_locale: locale, p_destination_slug: destinationSlug}),
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
  });
  if (response.status === 404) return []; // Feature not deployed here yet: no authored walks.
  if (!response.ok) throw new Error('walk_list_unavailable');
  const source = await response.text();
  if (source.length > 32_768) throw new Error('walk_list_schema');
  const rows = publicWalkRows(JSON.parse(source), locale, destinationSlug);
  if (!rows) throw new Error('walk_list_schema');
  return rows;
}
