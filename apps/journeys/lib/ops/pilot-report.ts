export type PilotApprovalLatency = {sample: number; medianHours: number | null};
export type PilotMarket = {
  destinationSlug: string;
  destinationName: string;
  firstApprovedAt: string;
  publishedWalks: number;
  approvedInWindow: number;
  approvalLatency: PilotApprovalLatency;
  creatorsInWindow: number;
  branchesWithCurrentNote: number;
  savedSessions: number;
  firstStopAfterSaveSessions: number;
  unattributedSavedSessions: number;
};
export type PilotReport = {from: string; to: string; windowDays: number; generatedAt: string; markets: PilotMarket[]};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = 86_400_000;

function utcDay(value: string): number {
  if (!datePattern.test(value) || value.startsWith('0000')) return NaN;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

export function pilotWindowDays(from: string, to: string): number | null {
  const days = (utcDay(to) - utcDay(from)) / dayMs + 1;
  return days >= 1 && days <= 366 ? days : null;
}

const slugPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
const slack = 50;

const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const stamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));

/** Strictly validate the ops report before it can be shown or cached anywhere else. */
export function pilotReport(value: unknown): PilotReport | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !['from', 'to', 'windowDays', 'generatedAt', 'markets'].includes(key))) return null;
  if (typeof row.from !== 'string' || typeof row.to !== 'string') return null;
  const windowDays = pilotWindowDays(row.from, row.to);
  if (windowDays === null || row.windowDays !== windowDays) return null;
  if (!stamp(row.generatedAt)) return null;
  if (!Array.isArray(row.markets) || row.markets.length > slack) return null;
  const markets: PilotMarket[] = [];
  for (const entry of row.markets) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const market = entry as Record<string, unknown>;
    if (Object.keys(market).some(key => !['destinationSlug', 'destinationName', 'firstApprovedAt', 'publishedWalks',
      'approvedInWindow', 'approvalLatency', 'creatorsInWindow', 'branchesWithCurrentNote', 'savedSessions',
      'firstStopAfterSaveSessions', 'unattributedSavedSessions'].includes(key))) return null;
    const {destinationSlug, destinationName, firstApprovedAt, publishedWalks, approvedInWindow, branchesWithCurrentNote,
      savedSessions, firstStopAfterSaveSessions, creatorsInWindow, unattributedSavedSessions, approvalLatency} = market;
    if (typeof destinationSlug !== 'string' || !slugPattern.test(destinationSlug)) return null;
    if (typeof destinationName !== 'string' || !destinationName.length || destinationName.length > 200) return null;
    if (!stamp(firstApprovedAt)) return null;
    if (!count(publishedWalks) || !count(approvedInWindow) || !count(creatorsInWindow) || !count(branchesWithCurrentNote) ||
      !count(savedSessions) || !count(firstStopAfterSaveSessions) || !count(unattributedSavedSessions)) return null;
    if (Number(firstStopAfterSaveSessions) > Number(savedSessions)) return null;
    if (!approvalLatency || typeof approvalLatency !== 'object' || Array.isArray(approvalLatency)) return null;
    const latency = approvalLatency as Record<string, unknown>;
    if (Object.keys(latency).some(key => !['sample', 'medianHours'].includes(key))) return null;
    if (!count(latency.sample)) return null;
    if (latency.medianHours !== null && (typeof latency.medianHours !== 'number' || !Number.isFinite(latency.medianHours) || latency.medianHours < 0)) return null;
    if (latency.sample === 0 && latency.medianHours !== null) return null;
    markets.push({destinationSlug, destinationName, firstApprovedAt: firstApprovedAt as string,
      publishedWalks: Number(publishedWalks), approvedInWindow: Number(approvedInWindow),
      approvalLatency: {sample: Number(latency.sample), medianHours: latency.medianHours as number | null},
      creatorsInWindow: Number(creatorsInWindow), branchesWithCurrentNote: Number(branchesWithCurrentNote),
      savedSessions: Number(savedSessions), firstStopAfterSaveSessions: Number(firstStopAfterSaveSessions),
      unattributedSavedSessions: Number(unattributedSavedSessions)});
  }
  return {from: row.from, to: row.to, windowDays: Number(row.windowDays), generatedAt: row.generatedAt as string, markets};
}
