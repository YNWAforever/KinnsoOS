const prefix = 'kinnso:walk-version:v1:';

export const walkVersionKey = (walkId: string) => prefix + walkId;

/** The last creator version this device has acknowledged, or null when it has never seen one. */
export function seenWalkVersion(get: (key: string) => string | null, walkId: string): number | null {
  try {
    const value = Number(get(walkVersionKey(walkId)));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Remembers the approved version, so a later republication can be noticed. */
export function rememberWalkVersion(storage: Pick<Storage, 'setItem'>, walkId: string, version: number) {
  if (!Number.isSafeInteger(version) || version < 1) return;
  storage.setItem(walkVersionKey(walkId), String(version));
}

export type WalkUpdateState = 'first-seen' | 'current' | 'updated';

/** Only an approved publication produces an update signal; a reviewed pilot never does. */
export function walkUpdateState(seen: number | null, approved: number): WalkUpdateState {
  if (!Number.isSafeInteger(approved) || approved < 1) return 'current';
  if (seen === null) return 'first-seen';
  return approved > seen ? 'updated' : 'current';
}
