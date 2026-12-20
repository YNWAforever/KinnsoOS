import type { Environment } from '../contracts/capabilities.ts';
import { readExactPublicGuides } from '../seo/exact-guide-matches.ts';
import type { PublicLanguage } from '../seo/public-language.ts';
import { parseGuideMatchPlaceIds } from '../trips/match-place-ids.ts';
import { classifyStarterPublishedCoverage, type StarterPublishedCoverage } from './starter-supply.ts';

export type StarterSupplyInput = {
  key: string;
  locale: PublicLanguage;
  placeIds: readonly string[];
};

export type StarterSupplyLookup = (placeIds: readonly string[]) => Promise<StarterPublishedCoverage>;

export function starterSupplyId(key: string, locale: string): string {
  return key + ':' + locale;
}

export async function readStarterPublishedCoverage(
  routes: readonly StarterSupplyInput[],
  lookup: StarterSupplyLookup,
): Promise<ReadonlyMap<string, StarterPublishedCoverage>> {
  const uniqueSets = new Map<string, string[]>();
  const routeSets = new Map<string, string | null>();
  for (const route of routes) {
    const ids = parseGuideMatchPlaceIds(route.placeIds);
    const routeId = starterSupplyId(route.key, route.locale);
    if (!ids?.length) {
      routeSets.set(routeId, null);
      continue;
    }

    const setKey = ids.join(',');
    routeSets.set(routeId, setKey);
    if (!uniqueSets.has(setKey)) uniqueSets.set(setKey, ids);
  }

  const results = new Map<string, StarterPublishedCoverage>();
  const queue = uniqueSets.entries();
  async function worker() {
    for (const [setKey, ids] of queue) {
      try {
        results.set(setKey, await lookup(ids));
      } catch {
        results.set(setKey, { status: 'unavailable' });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, uniqueSets.size) }, () => worker()));
  return new Map([...routeSets].map(([routeId, setKey]) => [
    routeId, (setKey === null ? undefined : results.get(setKey)) ?? { status: 'unavailable' },
  ]));
}

export function publicGuideCoverageLookup(
  env: Environment = process.env,
  transport: typeof fetch = fetch,
  now: Date = new Date(),
): StarterSupplyLookup {
  return async placeIds => {
    const result = await readExactPublicGuides(placeIds, env, transport, { limit: 1, strict: true, now });
    if (result.status === 'empty' && result.confirmedEmpty) return classifyStarterPublishedCoverage(placeIds, null);
    if (result.status !== 'ready' || result.items.length !== 1) return { status: 'unavailable' };

    const item = result.items[0];
    if (!item.creatorHandle) return { status: 'unavailable' };
    return classifyStarterPublishedCoverage(placeIds, {
      id: item.id,
      title: item.title,
      creatorHandle: item.creatorHandle,
      matchedPlaceIds: item.match.matchedPlaceIds,
    });
  };
}
