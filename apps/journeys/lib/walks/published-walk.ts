import {backendTarget, type Environment} from '../contracts/capabilities.ts';
import type {PublicGuide} from '../seo/public-guide.ts';
import {readPublicGuidePage} from '../seo/guide-publication.ts';
import {isGuideSlug, resolvePublishedGuideId} from '../seo/legacy-guide.ts';
import type {PilotPlan, Walk} from './plans.ts';

export function publishedWalk(plan: PilotPlan, guide: PublicGuide | null): Walk | null {
  if (guide?.kind !== 'itinerary' || guide.days.length !== 1 || !guide.creator.name.trim()) return null;
  const stops = [...guide.days[0].stops].sort((a, b) => a.position - b.position);
  if (stops.length !== 3 || new Set(stops.map(stop => stop.id)).size !== stops.length ||
      stops.some((stop, index) => stop.position !== index || !stop.id || !stop.title.trim() || !stop.description.trim())) return null;

  // Publishing assigns fresh snapshot IDs. Prefer a place for recurring stops, then a
  // unique authored name. Identical visits without a distinguishing note stay version-specific.
  const names = stops.map(stop => stop.title.trim().normalize('NFC'));
  const identities = stops.map((stop, i) => stop.placeId ? ['place', stop.placeId] : ['name', names[i]]);
  const keys = identities.map(identity => JSON.stringify(identity));
  const keyedStops = stops.map((stop, i) => {
    const peers = stops.filter((_, j) => keys[j] === keys[i]);
    let identity = identities[i];
    if (peers.length > 1) {
      const note = stop.description.trim().normalize('NFC');
      identity = peers.filter(peer => peer.description.trim().normalize('NFC') === note).length === 1
        ? [...identity, 'note', note] : ['snapshot', String(guide.version), stop.id];
    }
    // Preserve a visit mark from the reviewed pilot when the creator uses that same named stop.
    const reviewed = names.filter(name => name === names[i]).length === 1
      ? plan.stops.find(candidate => candidate.name === names[i]) : undefined;
    return { id: JSON.stringify([guide.id, ...identity]), reviewedId: reviewed?.id, name: stop.title, detail: stop.description };
  });
  return { id: plan.id, locale: plan.locale, title: guide.title, stops: keyedStops,
    credit: { guideId: guide.id, name: guide.creator.name, version: guide.version } };
}

/** A published walk names its source so a fallback never reads as an approved creator route. */
export type WalkSource = 'reviewed' | 'approved';
export type WalkResult =
  | { state: 'ready'; walk: Walk; source: WalkSource }
  | { state: 'missing' | 'unavailable' };

export type WalkPublication = { walkId: string; destinationSlug: string; locale: string; guideId: string; guideVersion: number };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function publication(value: unknown): WalkPublication | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('walk_publication_schema');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !['walkId','destinationSlug','locale','guideId','guideVersion','approvedAt'].includes(key)))
    throw new Error('walk_publication_schema');
  const { walkId, destinationSlug, locale, guideId, guideVersion } = row;
  if (typeof walkId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(walkId) ||
    typeof destinationSlug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(destinationSlug) ||
    typeof locale !== 'string' || !['zh-hk','zh-tw'].includes(locale) ||
    typeof guideId !== 'string' || !uuid.test(guideId) ||
    !Number.isSafeInteger(guideVersion) || (guideVersion as number) < 1) throw new Error('walk_publication_schema');
  return { walkId, destinationSlug, locale, guideId, guideVersion: guideVersion as number };
}

/** Anonymous approved-publication read. No actor, cookie or service key is involved. */
export async function readApprovedPublication(plan: PilotPlan, env: Environment, transport: typeof fetch): Promise<WalkPublication | null> {
  const target = backendTarget(env);
  if (!target) return null;
  const response = await transport(new URL('/rest/v1/rpc/get_kinnso_walk_publication', target.origin), {
    method: 'POST', headers: {apikey: target.key, 'Content-Type': 'application/json'},
    body: JSON.stringify({ p_walk_id: plan.id }), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
  });
  if (response.status === 404) return null; // Feature not deployed to this backend yet: no approved binding.
  if (!response.ok) throw new Error('walk_publication_unavailable');
  const source = await response.text();
  if (source.length > 4_096) throw new Error('walk_publication_schema');
  const value: unknown = JSON.parse(source);
  return publication(value);
}

async function configuredWalk(plan: PilotPlan, reference: string, env: Environment, transport: typeof fetch): Promise<WalkResult> {
  const id = isGuideSlug(reference) ? await resolvePublishedGuideId(reference, env, transport) : reference;
  const walk = id ? publishedWalk(plan, await readPublicGuidePage(id, env, transport)) : null;
  return walk ? { state: 'ready', walk, source: 'approved' } : { state: 'missing' };
}

const reviewed = (plan: PilotPlan): WalkResult => ({ state: 'ready', walk: plan, source: 'reviewed' });

export type DestinationWalkResult =
  | { status: 'ready'; walk: Walk }
  | { status: 'empty' | 'unavailable' };

/** A destination page only composes the walk whose approval names that destination. */
export async function readWalkForDestination(
  destinationSlug: string,
  plan: PilotPlan,
  env: Environment,
  transport: typeof fetch = fetch,
): Promise<DestinationWalkResult> {
  if (typeof destinationSlug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(destinationSlug)) return { status: 'empty' };
  try {
    const approved = await readApprovedPublication(plan, env, transport);
    if (!approved || approved.walkId !== plan.id || approved.locale !== plan.locale) return { status: 'empty' };
    if (approved.destinationSlug !== destinationSlug) return { status: 'empty' };
    const guide = await readPublicGuidePage(approved.guideId, env, transport);
    if (guide?.kind !== 'itinerary' || guide.version !== approved.guideVersion) return { status: 'empty' };
    const walk = publishedWalk(plan, guide);
    return walk ? { status: 'ready', walk } : { status: 'empty' };
  } catch {
    return { status: 'unavailable' };
  }
}

/**
 * Operations-approved binding first. An unapproved, stale or withdrawn binding falls
 * back to the reviewed pilot rather than presenting unreviewed creator content.
 * The configured guide reference is a local-development override only.
 */
export async function readPilotWalk(plan: PilotPlan, env: Environment, transport: typeof fetch = fetch): Promise<WalkResult> {
  const localReference = env.KINNSO_ENVIRONMENT === 'local' ? env[plan.guideEnv]?.trim() : '';
  try {
    if (localReference) return await configuredWalk(plan, localReference, env, transport);
    const approved = await readApprovedPublication(plan, env, transport);
    if (!approved || approved.walkId !== plan.id || approved.locale !== plan.locale) return reviewed(plan);
    const guide = await readPublicGuidePage(approved.guideId, env, transport);
    const walk = guide?.kind === 'itinerary' && guide.version === approved.guideVersion ? publishedWalk(plan, guide) : null;
    return walk ? { state: 'ready', walk, source: 'approved' } : reviewed(plan);
  } catch {
    return { state: 'unavailable' };
  }
}
