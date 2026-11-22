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

export type MerchantStopRow = {branchName: string; title: string; stopName: string; state: StopNoteState; expiresAt: string | null};

export function stopsSummary(rows: readonly MerchantStopRow[]) {
  const count = (state: StopNoteState) => rows.filter(row => row.state === state).length;
  return {live: count('live'), expiring: count('expiring'), expired: count('expired'), none: count('none'),
    reminders: count('expiring') + count('expired')};
}
