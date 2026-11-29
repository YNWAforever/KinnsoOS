import { walkStopKeys, type WalkStop } from './plans.ts';

const prefix = 'kinnso:walk-note:v1:';
export const stopNoteLimit = 500;

export type NoteStop = WalkStop;
type Reader = (key: string) => string | null;

const baseKey = (walkId: string, stopId: string) => `${prefix}${walkId}:${stopId}`;

/** Prefer the current note if an old device also retains a legacy copy. */
export function readStopNote(get: Reader, walkId: string, stop: NoteStop): string {
  try {
    for (const id of walkStopKeys(stop)) {
      const text = get(baseKey(walkId, id));
      if (text?.trim()) return text;
    }
    return '';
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
  for (const id of walkStopKeys(stop)) {
    if (id !== stop.id) storage.removeItem(baseKey(walkId, id));
  }
  return trimmed;
}

export function clearStopNote(storage: Pick<Storage, 'removeItem'>, walkId: string, stop: NoteStop) {
  for (const id of walkStopKeys(stop)) storage.removeItem(baseKey(walkId, id));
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
