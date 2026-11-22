const prefix = 'kinnso:walk:v1:';
export const walkChangeEvent = 'kinnso-pilot-walk-changed';

type Stop = { id: string; reviewedId?: string; name: string };
type Plan = { id: string; title: string; stops: readonly Stop[] };

export const walkStorageKey = (walkId: string) => prefix + walkId;

/** Device storage is read defensively; a blocked or partial store simply hides progress. */
export function walkProgress(plan: Plan, get: (key: string) => string | null) {
  const key = walkStorageKey(plan.id);
  let generation: string | null = null;
  try {
    generation = get(key);
  } catch {
    return { saved: false, visited: 0, total: plan.stops.length, complete: false };
  }
  if (!generation) return { saved: false, visited: 0, total: plan.stops.length, complete: false };
  let visited = 0;
  for (const stop of plan.stops) {
    try {
      if (get(`${key}:${stop.id}`) === generation ||
        (stop.reviewedId && get(`${key}:${stop.reviewedId}`) === generation)) visited++;
    } catch {
      return { saved: true, visited, total: plan.stops.length, complete: false };
    }
  }
  return { saved: true, visited, total: plan.stops.length, complete: visited === plan.stops.length };
}

export function savedWalkEntries(plans: readonly Plan[], get: (key: string) => string | null) {
  return plans.flatMap(plan => {
    const progress = walkProgress(plan, get);
    return progress.saved ? [{ plan, ...progress }] : [];
  });
}

/** Removes the generation and every stop key, including stops from earlier publications. */
export function removeSavedWalk(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>, walkId: string) {
  const key = walkStorageKey(walkId);
  const doomed: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (name && (name === key || name.startsWith(`${key}:`))) doomed.push(name);
  }
  for (const name of doomed) storage.removeItem(name);
}
