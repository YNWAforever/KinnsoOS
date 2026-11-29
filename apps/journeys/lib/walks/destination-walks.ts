import type { Environment } from '../contracts/capabilities.ts';
import { authoredLanguage } from '../seo/public-language.ts';
import { destinationPlans, type Walk } from './plans.ts';
import { readPilotWalk, readWalkForDestination } from './published-walk.ts';
import { readPublicWalks } from './public-walks.ts';
import { withShopNotes } from './shop-notes.ts';
import { walkRouteEnabled } from './preview.ts';

export type DestinationWalkSection =
  | { status: 'ready'; walk: Walk; walks: Walk[] }
  | { status: 'empty' | 'unavailable' | 'omitted' };

/** Destination walks stay behind the pilot flag until an approved binding exists. */
export function destinationWalksEnabled(env: Environment) {
  return env.KINNSO_DESTINATION_WALKS === 'true' && walkRouteEnabled(env);
}

/** Bound one destination page so its reads cannot grow with the whole route catalogue. */
export const maxDestinationWalks = 3;

/**
 * Every public walk for one destination: reviewed registry routes first, then creator-authored
 * walks that Operations approved. Each walk composes independently, so a broken route is left
 * out instead of hiding the others; only when every candidate fails is the section unavailable.
 */
export async function readDestinationWalks(
  destinationSlug: string,
  locale: string,
  env: Environment,
  transport: typeof fetch = fetch,
): Promise<DestinationWalkSection> {
  if (!destinationWalksEnabled(env)) return { status: 'omitted' };
  const language = authoredLanguage(locale);
  if (!language || (language !== 'zh-hk' && language !== 'zh-tw')) return { status: 'omitted' };
  const plans = destinationPlans(destinationSlug, language).slice(0, maxDestinationWalks);
  let listed: Awaited<ReturnType<typeof readPublicWalks>> = [];
  try { listed = await readPublicWalks(language, destinationSlug, env, transport); } catch { listed = []; }

  const reviewed = await Promise.all(plans.map(async plan => {
    try {
      return { plan, result: await readWalkForDestination(destinationSlug, plan, env, transport) };
    } catch {
      return { plan, result: { status: 'unavailable' as const } };
    }
  }));
  const walks: Walk[] = [];
  const resolved = new Set<string>();
  let unavailable = 0;
  for (const { plan, result } of reviewed) {
    if (result.status === 'ready') {
      walks.push(await withShopNotes(result.walk, env, transport));
      resolved.add(plan.id);
    } else if (result.status === 'unavailable') unavailable++;
  }

  // Reviewed fallbacks already cover their own walk ids; authored walks fill the remaining slots.
  const authoredRows = listed
    .filter(row => !resolved.has(row.walkId) && !plans.some(plan => plan.id === row.walkId))
    .slice(0, Math.max(0, maxDestinationWalks - walks.length));
  const authored = await Promise.all(authoredRows.map(async row => {
    try {
      const result = await readPilotWalk({ id: row.walkId, locale: row.locale, destinationSlug: row.destinationSlug }, env, transport);
      return result.state === 'ready' ? await withShopNotes(result.walk, env, transport) : null;
    } catch {
      return null;
    }
  }));
  for (const walk of authored) if (walk && !resolved.has(walk.id)) { walks.push(walk); resolved.add(walk.id); }

  if (walks.length) return { status: 'ready', walk: walks[0], walks };
  // No reviewed route in this language and no authored approval: the section does not apply.
  if (!plans.length) return { status: 'omitted' };
  return unavailable === plans.length ? { status: 'unavailable' } : { status: 'empty' };
}

/** The first approved walk for a destination, kept for callers that render a single route. */
export async function readDestinationWalk(
  destinationSlug: string,
  locale: string,
  env: Environment,
  transport: typeof fetch = fetch,
): Promise<DestinationWalkSection> {
  const section = await readDestinationWalks(destinationSlug, locale, env, transport);
  return section.status === 'ready' ? { status: 'ready', walk: section.walk, walks: [section.walk] } : section;
}
