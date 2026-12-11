import {completeDirections} from './field-directions.ts';
import { createHash } from 'node:crypto';
import type { GuideStop } from '../contracts/trips';
import { readPublicRows } from '../seo/public-http.ts';
import {backendTarget, type Environment} from '../contracts/capabilities.ts';
import type {PublicGuide} from '../seo/public-guide.ts';
import {readPublicGuidePage} from '../seo/guide-publication.ts';
import {isGuideSlug, resolvePublishedGuideId} from '../seo/legacy-guide.ts';
import type {PilotPlan, Walk, WalkTarget} from './plans.ts';

type OriginStop = Pick<GuideStop, 'id' | 'placeId' | 'title' | 'description' | 'position' | 'walkStopId'>;
type Origin = { version: number; stops: OriginStop[] };

function legacyKey(guideId: string, origin: Origin, stop: OriginStop) {
  const name = (s: OriginStop) => s.title.trim().normalize('NFC');
  const note = (s: OriginStop) => s.description.trim().normalize('NFC');
  const peers = origin.stops.filter(s => stop.placeId ? s.placeId === stop.placeId : !s.placeId && name(s) === name(stop));
  let identity = stop.placeId ? ['place', stop.placeId] : ['name', name(stop)];
  if (peers.length > 1) {
    identity = peers.filter(s => note(s) === note(stop)).length === 1
      ? [...identity, 'note', note(stop)] : ['snapshot', String(origin.version), stop.id];
  }
  return JSON.stringify([guideId, ...identity]);
}

export function publishedWalk(target: WalkTarget, guide: PublicGuide | null, origins: Origin[] = []): Walk | null {
  if (guide?.kind !== 'itinerary' || guide.days.length !== 1 || !guide.creator.name.trim()) return null;
  const stops = [...guide.days[0].stops].sort((a, b) => a.position - b.position);
  if (stops.length !== 3 || new Set(stops.map(stop => stop.id)).size !== stops.length ||
      new Set(stops.map(stop => stop.walkStopId ?? stop.id)).size !== stops.length ||
      stops.some((stop, index) => stop.position !== index || !stop.id || !stop.title.trim() || !stop.description.trim())) return null;

  const current = { version: guide.version, stops };
  const keyedStops = stops.map(stop => {
    const origin = !stop.walkOriginVersion || stop.walkOriginVersion === guide.version
      ? current : origins.find(row => row.version === stop.walkOriginVersion);
    const first = origin?.stops.find(s => (s.walkStopId ?? s.id) === (stop.walkStopId ?? stop.id));
    const legacyId = origin && first && !first.walkStopId ? legacyKey(guide.id, origin, first) : undefined;
    // Only the original visit can claim its reviewed stop. Reusing a removed
    // stop's title later must never inherit its notes or its merchant link.
    const name = first?.title.trim().normalize('NFC');
    const seed = first && origin && (origin.version === 1 || !first.walkStopId) &&
      origin.stops.filter(s => s.title.trim().normalize('NFC') === name).length === 1
      ? (target.stops ?? []).find(s => s.name === name) : undefined;
    const id = seed?.id ?? (legacyId ? 'legacy:' + createHash('sha256').update(legacyId).digest('hex')
      : `stop:${guide.id}:${stop.walkStopId}`);
    return {id, legacyId, walkStopId:stop.walkStopId ?? stop.id, name:stop.title, detail:stop.description};
  });
  return { id: target.id, locale: target.locale, title: guide.title, stops: keyedStops,
    ...(guide.days[0].fieldDirections && completeDirections(guide.days[0].fieldDirections,stops) ? {fieldDirections:guide.days[0].fieldDirections} : {}),
    credit: { guideId: guide.id, name: guide.creator.name, version: guide.version } };
}

async function resolvePublishedWalk(walk: WalkTarget, guide: PublicGuide | null, env: Environment, transport: typeof fetch) {
  if (guide?.kind !== 'itinerary' || guide.days.length !== 1 || guide.days[0].stops.length !== 3 ||
    !guide.days[0].stops.some(s => s.walkOriginVersion && s.walkOriginVersion < guide.version)) return publishedWalk(walk, guide);
  const target = backendTarget(env);
  if (!target) throw new Error('walk_publication_unavailable');
  const versions = [...new Set(guide.days[0].stops.flatMap(stop =>
    stop.walkOriginVersion && stop.walkOriginVersion < guide.version ? [stop.walkOriginVersion] : []))];
  const url = new URL('/rest/v1/guide_versions', target.origin);
  // RLS filters withdrawn or restricted revisions. Only an eligible three-stop
  // origin could have had a reviewed branch link or a traveller storage key.
  url.search = new URLSearchParams({select:'version,stops:content->days->0->stops', guide_id:`eq.${guide.id}`,
    version:`in.(${versions.join(',')})`, withdrawn_at:'is.null', 'content->days->1':'is.null',
    'content->days->0->stops->2':'not.is.null', 'content->days->0->stops->3':'is.null'}).toString();
  const rows = await readPublicRows(url, target.key, transport, undefined, {maxBytes:262144});
  const origins = rows.map(row => {
    const origin = row as Origin;
    if (!origin || !Number.isSafeInteger(origin.version) || !Array.isArray(origin.stops) || origin.stops.length !== 3 ||
      origin.stops.some(s => !s || typeof s.id !== 'string' || typeof s.title !== 'string' || typeof s.description !== 'string' ||
        (s.placeId !== null && typeof s.placeId !== 'string') || (s.walkStopId !== undefined && typeof s.walkStopId !== 'string')))
      throw new Error('walk_publication_schema');
    return origin;
  });
  return publishedWalk(walk, guide, origins);
}

/** A published walk names its source so a fallback never reads as an approved creator route. */
export type WalkSource = 'reviewed' | 'approved';
export type WalkResult =
  | { state: 'ready'; walk: Walk; source: WalkSource }
  | { state: 'missing' | 'unavailable' };

export type WalkPublication = { id: string; walkId: string; destinationSlug: string; locale: string; guideId: string; guideVersion: number };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function publication(value: unknown): WalkPublication | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('walk_publication_schema');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !['id','walkId','destinationSlug','locale','guideId','guideVersion','approvedAt'].includes(key)))
    throw new Error('walk_publication_schema');
  const { id, walkId, destinationSlug, locale, guideId, guideVersion } = row;
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('walk_publication_schema');
  if (typeof walkId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(walkId) ||
    typeof destinationSlug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(destinationSlug) ||
    typeof locale !== 'string' || !['zh-hk','zh-tw'].includes(locale) ||
    typeof guideId !== 'string' || !uuid.test(guideId) ||
    !Number.isSafeInteger(guideVersion) || (guideVersion as number) < 1) throw new Error('walk_publication_schema');
  return { id, walkId, destinationSlug, locale, guideId, guideVersion: guideVersion as number };
}

/** Anonymous approved-publication read. No actor, cookie or service key is involved. */
export async function readApprovedPublication(walk: Pick<WalkTarget, 'id'>, env: Environment, transport: typeof fetch): Promise<WalkPublication | null> {
  const target = backendTarget(env);
  if (!target) return null;
  const response = await transport(new URL('/rest/v1/rpc/get_kinnso_walk_publication', target.origin), {
    method: 'POST', headers: {apikey: target.key, 'Content-Type': 'application/json'},
    body: JSON.stringify({ p_walk_id: walk.id }), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
  });
  if (response.status === 404) return null; // Feature not deployed to this backend yet: no approved binding.
  if (!response.ok) throw new Error('walk_publication_unavailable');
  const source = await response.text();
  if (source.length > 4_096) throw new Error('walk_publication_schema');
  const value: unknown = JSON.parse(source);
  return publication(value);
}

async function configuredWalk(target: WalkTarget, reference: string, env: Environment, transport: typeof fetch): Promise<WalkResult> {
  const id = isGuideSlug(reference) ? await resolvePublishedGuideId(reference, env, transport) : reference;
  const walk = id ? await resolvePublishedWalk(target, await readPublicGuidePage(id, env, transport), env, transport) : null;
  return walk ? { state: 'ready', walk, source: 'approved' } : { state: 'missing' };
}

const reviewed = (plan: PilotPlan): WalkResult => ({ state: 'ready', walk: plan, source: 'reviewed' });

export type DestinationWalkResult =
  | { status: 'ready'; walk: Walk }
  | { status: 'empty' | 'unavailable' };

/** A destination page only composes the walk whose approval names that destination. */
export async function readWalkForDestination(
  destinationSlug: string,
  target: WalkTarget,
  env: Environment,
  transport: typeof fetch = fetch,
): Promise<DestinationWalkResult> {
  if (typeof destinationSlug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(destinationSlug)) return { status: 'empty' };
  try {
    const approved = await readApprovedPublication(target, env, transport);
    if (!approved || approved.walkId !== target.id || approved.locale !== target.locale) return { status: 'empty' };
    if (approved.destinationSlug !== destinationSlug) return { status: 'empty' };
    const guide = await readPublicGuidePage(approved.guideId, env, transport);
    if (guide?.kind !== 'itinerary' || guide.version !== approved.guideVersion) return { status: 'empty' };
    const walk = await resolvePublishedWalk(target, guide, env, transport);
    return walk ? { status: 'ready', walk: { ...walk, publicationId: approved.id } } : { status: 'empty' };
  } catch {
    return { status: 'unavailable' };
  }
}

/**
 * Operations-approved binding first. An unapproved, stale or withdrawn binding falls
 * back to the reviewed pilot rather than presenting unreviewed creator content.
 * The configured guide reference is a local-development override only.
 */
export async function readPilotWalk(target: WalkTarget, env: Environment, transport: typeof fetch = fetch): Promise<WalkResult> {
  // Reviewed registry routes fall back to their seeded route; an authored walk has no
  // fallback content and is simply missing until Operations approves a guide.
  const registry = (target as PilotPlan).title ? target as PilotPlan : null;
  const localReference = env.KINNSO_ENVIRONMENT === 'local' && target.guideEnv ? env[target.guideEnv]?.trim() : '';
  try {
    if (localReference) return await configuredWalk(target, localReference, env, transport);
    const approved = await readApprovedPublication(target, env, transport);
    if (!approved || approved.walkId !== target.id || approved.locale !== target.locale) {
      return registry ? reviewed(registry) : { state: 'missing' };
    }
    const guide = await readPublicGuidePage(approved.guideId, env, transport);
    const walk = guide?.kind === 'itinerary' && guide.version === approved.guideVersion
      ? await resolvePublishedWalk(target, guide, env, transport) : null;
    return walk ? { state: 'ready', walk: { ...walk, publicationId: approved.id }, source: 'approved' } : registry ? reviewed(registry) : { state: 'missing' };
  } catch {
    return { state: 'unavailable' };
  }
}


export type AuthoredWalkTarget = { target: WalkTarget; destinationSlug: string };

/**
 * A public walk page whose only identity is an Operations approval. Registry walk ids are
 * routed through their reviewed plan instead; this read never falls back to seed content.
 */
export async function readAuthoredWalkTarget(
  walkId: string,
  language: string,
  env: Environment,
  transport: typeof fetch = fetch,
): Promise<AuthoredWalkTarget | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(walkId) || (language !== 'zh-hk' && language !== 'zh-tw')) return null;
  const approved = await readApprovedPublication({id: walkId}, env, transport);
  if (!approved || approved.walkId !== walkId || approved.locale !== language) return null;
  return {destinationSlug: approved.destinationSlug,
    target: {id: approved.walkId, locale: language, destinationSlug: approved.destinationSlug, stops: []}};
}
