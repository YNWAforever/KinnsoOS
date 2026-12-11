export type StopNoteState = 'none' | 'live' | 'expiring' | 'expired';
export const expiringWindowDays = 7;

/** A note is live until its expiry, and expiring once it is inside the reminder window. */
export function stopNoteState(note: string | null, expiresAt: string | null, now = Date.now()): StopNoteState {
  if (!note || !expiresAt) return 'none';
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry)) return 'none';
  if (expiry <= now) return 'expired';
  if (expiry - now <= expiringWindowDays * 24 * 3600 * 1000) return 'expiring';
  return 'live';
}

export type MerchantStopRow = {branchName: string; title: string; stopName: string; state: StopNoteState; expiresAt: string | null;
  /** The linked route could not be read; the branch note itself is still current. */
  unavailable?: boolean};

export function stopsSummary(rows: readonly MerchantStopRow[]) {
  const count = (state: StopNoteState) => rows.filter(row => row.state === state).length;
  return {live: count('live'), expiring: count('expiring'), expired: count('expired'), none: count('none'),
    reminders: count('expiring') + count('expired')};
}

export type WalkNoteAction = 'linkWalkStop' | 'unlinkWalkStop' | 'updateVisitorNote';
export type WalkNoteHistoryRow = {action: WalkNoteAction; reason: string | null; at: string};

export function walkNoteAction(value: unknown): WalkNoteAction | null {
  return value === 'linkWalkStop' || value === 'unlinkWalkStop' || value === 'updateVisitorNote' ? value : null;
}

/** Validates the branch history payload; an unknown action is dropped rather than shown. */
export function noteHistoryRows(value: unknown): WalkNoteHistoryRow[] | null {  if (!Array.isArray(value) || value.length > 20) return null;
  const rows: WalkNoteHistoryRow[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const action = walkNoteAction((entry as {action?: unknown}).action);
    const reason = (entry as {reason?: unknown}).reason;
    const at = (entry as {at?: unknown}).at;
    if (!action || (reason !== null && typeof reason !== 'string')) return null;
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return null;
    rows.push({action, reason: typeof reason === 'string' ? reason.slice(0, 240) : null, at});
  }
  return rows;
}

/** Minutes from linking a stop to the first note published for it, if both happened. */
export function noteTiming(rows: readonly WalkNoteHistoryRow[]): {minutes: number; firstLinkAt: string; firstNoteAt: string} | null {
  const links = rows.filter(row => row.action === 'linkWalkStop')
    .map(row => row.at).filter(at => Number.isFinite(Date.parse(at))).sort((a, b) => Date.parse(a) - Date.parse(b));
  const firstLinkAt = links[0];
  if (!firstLinkAt) return null;
  const notes = rows.filter(row => row.action === 'updateVisitorNote' && Date.parse(row.at) >= Date.parse(firstLinkAt))
    .map(row => row.at).sort((a, b) => Date.parse(a) - Date.parse(b));
  const firstNoteAt = notes[0];
  if (!firstNoteAt) return null;
  const minutes = Math.max(0, Math.round((Date.parse(firstNoteAt) - Date.parse(firstLinkAt)) / 60000));
  return {minutes, firstLinkAt, firstNoteAt};
}
