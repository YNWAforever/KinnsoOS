import type { Environment } from '../contracts/capabilities.ts';
import type { PublicGuide } from '../seo/public-guide.ts';
import { readPublicGuidePage } from '../seo/guide-publication.ts';
import { isGuideSlug, resolvePublishedGuideId } from '../seo/legacy-guide.ts';
import type { PilotPlan, Walk } from './plans.ts';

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

export type WalkResult = { state: 'ready'; walk: Walk } | { state: 'missing' | 'unavailable' };

export async function readPilotWalk(plan: PilotPlan, env: Environment, transport: typeof fetch = fetch): Promise<WalkResult> {
  const reference = env[plan.guideEnv]?.trim();
  if (!reference) return { state: 'ready', walk: plan };
  try {
    const id = isGuideSlug(reference) ? await resolvePublishedGuideId(reference, env, transport) : reference;
    const walk = id ? publishedWalk(plan, await readPublicGuidePage(id, env, transport)) : null;
    return walk ? { state: 'ready', walk } : { state: 'missing' };
  } catch {
    return { state: 'unavailable' };
  }
}
