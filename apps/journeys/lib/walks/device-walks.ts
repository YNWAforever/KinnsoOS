const prefix = 'kinnso:walk:v1:';
const donePrefix = 'kinnso:walk-done:v1:';
export const walkChangeEvent = 'kinnso-pilot-walk-changed';

type Stop = { id: string; reviewedId?: string; name: string };
type Plan = { id: string; title: string; stops: readonly Stop[] };

export const walkStorageKey = (walkId: string) => prefix + walkId;
export const walkDoneKey = (walkId: string) => donePrefix + walkId;

/** Saved completion date, or null when absent, malformed or unreadable. */
export function readCompletionDate(get: (key: string) => string | null, walkId: string): string | null {
  try {
    const value = get(walkDoneKey(walkId));
    if (!value || !Number.isFinite(Date.parse(value))) return null;
    return value;
  } catch {
    return null;
  }
}

export function markWalkComplete(storage: Pick<Storage, 'setItem'>, walkId: string, at = new Date().toISOString()) {
  storage.setItem(walkDoneKey(walkId), at);
}

export function clearWalkCompletion(storage: Pick<Storage, 'removeItem'>, walkId: string) {
  storage.removeItem(walkDoneKey(walkId));
}

export type WalkProgress = { saved: boolean; visited: number; total: number; complete: boolean; nextStop: string | null };

/** Device storage is read defensively; a blocked or partial store simply hides progress. */
export function walkProgress(plan: Plan, get: (key: string) => string | null): WalkProgress {
  const key = walkStorageKey(plan.id);
  const total = plan.stops.length;
  const empty: WalkProgress = { saved: false, visited: 0, total, complete: false, nextStop: null };
  let generation: string | null = null;
  try {
    generation = get(key);
  } catch {
    return empty;
  }
  if (!generation) return empty;
  let visited = 0;
  let nextStop: string | null = null;
  for (const stop of plan.stops) {
    let marked = false;
    try {
      marked = get(`${key}:${stop.id}`) === generation ||
        Boolean(stop.reviewedId && get(`${key}:${stop.reviewedId}`) === generation);
    } catch {
      marked = false;
    }
    if (marked) visited++;
    else if (nextStop === null) nextStop = stop.name;
  }
  const complete = visited === total;
  return { saved: true, visited, total, complete, nextStop: complete ? null : nextStop };
}

export function savedWalkEntries(plans: readonly Plan[], get: (key: string) => string | null) {
  return plans.flatMap(plan => {
    const progress = walkProgress(plan, get);
    return progress.saved ? [{ plan, ...progress }] : [];
  });
}

/** Removes the generation and every stop key, including stops from earlier publications. */
export function removeSavedWalk(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>, walkId: string) {
  clearStopKeys(storage, walkId);
  try { storage.removeItem(walkStorageKey(walkId)); } catch { /* A blocked store keeps whatever it hides. */ }
}

/** Keeps the saved walk but clears its visits, so a traveller can walk the route again. */
export function resetSavedWalk(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>, walkId: string) {
  clearStopKeys(storage, walkId);
}

function clearStopKeys(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>, walkId: string) {
  const prefix = `${walkStorageKey(walkId)}:`;
  const doomed: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (name?.startsWith(prefix)) doomed.push(name);
  }
  for (const name of doomed) storage.removeItem(name);
}
