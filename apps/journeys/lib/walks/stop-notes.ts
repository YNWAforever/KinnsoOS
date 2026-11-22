const prefix = 'kinnso:walk-note:v1:';
export const stopNoteLimit = 500;

export type NoteStop = { id: string; name: string; reviewedId?: string };
type Reader = (key: string) => string | null;

const baseKey = (walkId: string, stopId: string) => `${prefix}${walkId}:${stopId}`;

/** A note follows the stop's own id, with the reviewed name as a fallback after republication. */
export function readStopNote(get: Reader, walkId: string, stop: NoteStop): string {
  try {
    const own = get(baseKey(walkId, stop.id));
    if (own && own.trim()) return own;
    const reviewed = stop.reviewedId ? get(baseKey(walkId, stop.reviewedId)) : null;
    return reviewed && reviewed.trim() ? reviewed : '';
  } catch {
    return '';
  }
}

export function noteCount(plans: readonly { id: string; stops: readonly NoteStop[] }[], get: Reader): Record<string, number> {
  const counts: Record<string, number> = {};
  try {
    for (const plan of plans) {
      const count = plan.stops.filter(stop => readStopNote(get, plan.id, stop).trim() !== '').length;
      if (count > 0) counts[plan.id] = count;
    }
  } catch {
    return {};
  }
  return counts;
}

/** Saves a trimmed note; an empty note clears the key. Returns the stored text, or '' when cleared. */
export function saveStopNote(storage: Pick<Storage, 'setItem' | 'removeItem'>, walkId: string, stop: NoteStop, text: string): string {
  const trimmed = String(text).replace(/\s+/g, ' ').trim().slice(0, stopNoteLimit);
  if (!trimmed) {
    clearStopNote(storage, walkId, stop);
    return '';
  }
  storage.setItem(baseKey(walkId, stop.id), trimmed);
  if (stop.reviewedId) storage.removeItem(baseKey(walkId, stop.reviewedId));
  return trimmed;
}

export function clearStopNote(storage: Pick<Storage, 'removeItem'>, walkId: string, stop: NoteStop) {
  storage.removeItem(baseKey(walkId, stop.id));
  if (stop.reviewedId) storage.removeItem(baseKey(walkId, stop.reviewedId));
}

/** Removes every note belonging to a walk, including stops from earlier publications. */
export function clearWalkNotes(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>, walkId: string) {
  const walkPrefix = `${prefix}${walkId}:`;
  const doomed: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (name?.startsWith(walkPrefix)) doomed.push(name);
  }
  for (const name of doomed) storage.removeItem(name);
}
