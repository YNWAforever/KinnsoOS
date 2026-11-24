import type { Environment } from '../contracts/capabilities.ts';
import { authoredLanguage } from '../seo/public-language.ts';
import { destinationPlan, type Walk } from './plans.ts';
import { readWalkForDestination } from './published-walk.ts';
import { withShopNotes } from './shop-notes.ts';
import { walkRouteEnabled } from './preview.ts';

export type DestinationWalkSection =
  | { status: 'ready'; walk: Walk }
  | { status: 'empty' | 'unavailable' | 'omitted' };

/** Destination walks stay behind the pilot flag until an approved binding exists. */
export function destinationWalksEnabled(env: Environment) {
  return env.KINNSO_DESTINATION_WALKS === 'true' && walkRouteEnabled(env);
}

/**
 * The destination page shows the walk only when operations approved a binding that
 * names this destination and the walk is available in the destination's language.
 */
export async function readDestinationWalk(
  destinationSlug: string,
  locale: string,
  env: Environment,
  transport: typeof fetch = fetch,
): Promise<DestinationWalkSection> {
  if (!destinationWalksEnabled(env)) return { status: 'omitted' };
  const language = authoredLanguage(locale);
  const plan = language ? destinationPlan(destinationSlug, language) : null;
  if (!plan) return { status: 'omitted' };
  const result = await readWalkForDestination(destinationSlug, plan, env, transport);
  if (result.status !== 'ready') return result;
  return { status: 'ready', walk: await withShopNotes(result.walk, env, transport) };
}
