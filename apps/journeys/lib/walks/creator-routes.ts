import {reviewedPlan} from './plans.ts';
import {previewWalk, walkRouteEnabled} from './preview.ts';

export type CreatorWalkRow = {
  walkId: string;
  destinationSlug: string;
  locale: 'zh-hk' | 'zh-tw';
  status: 'approved' | 'revoked';
  guideId: string;
  guideVersion: number;
  currentVersion: number | null;
  guideStatus: string;
  guideTitle: string;
  destinationPublished: boolean;
  approvedAt: string;
  stale: boolean;
};

export type CreatorWalkMetric = {
  walkId: string;
  views: number;
  sessions: number;
  saves: number;
  firstStops: number;
  completed: number;
  tripCopies: number;
};

export type CreatorWalkItem = CreatorWalkRow & {
  title: string;
  /** `disabled` means the public page for this route would not load right now. */
  state: 'live' | 'fallsBack' | 'revoked' | 'disabled';
  href: string | null;
  /** Events recorded while this creator's approved revision was served. */
  metrics: CreatorWalkMetric | null;
  /** Route-wide events from before revision attribution existed; never credited here. */
  routeMetrics: CreatorWalkMetric | null;
};

const rowShape = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Validates the RPC payload before the studio renders any creator-facing route state. */
export function creatorWalkRows(value: unknown): CreatorWalkRow[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const rows: CreatorWalkRow[] = [];
  for (const entry of value) {
    if (!rowShape(entry)) return null;
    const guideVersion = entry.guideVersion, currentVersion = entry.currentVersion;
    if (typeof entry.walkId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(entry.walkId)) return null;
    if (typeof entry.destinationSlug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(entry.destinationSlug)) return null;
    if (entry.locale !== 'zh-hk' && entry.locale !== 'zh-tw') return null;
    if (entry.status !== 'approved' && entry.status !== 'revoked') return null;
    if (typeof entry.guideId !== 'string' || !/^[0-9a-f-]{36}$/i.test(entry.guideId)) return null;
    if (!integer(guideVersion)) return null;
    if (currentVersion !== null && !integer(currentVersion)) return null;
    if (typeof entry.guideStatus !== 'string' || typeof entry.approvedAt !== 'string' || !Number.isFinite(Date.parse(entry.approvedAt))) return null;
    if (typeof entry.guideTitle !== 'string' || entry.guideTitle.length > 500) return null;
    if (typeof entry.destinationPublished !== 'boolean') return null;
    if (typeof entry.stale !== 'boolean') return null;
    rows.push({walkId: entry.walkId, destinationSlug: entry.destinationSlug, locale: entry.locale, status: entry.status,
      guideId: entry.guideId, guideVersion, currentVersion, guideStatus: entry.guideStatus,
      guideTitle: entry.guideTitle, destinationPublished: entry.destinationPublished,
      approvedAt: entry.approvedAt, stale: entry.stale});
  }
  return rows;
}

/**
 * One plain state per row so the studio never claims a route is live while it falls back
 * or while the public page would not load. The link only appears when that page exists.
 */
export function creatorWalkItems(
  rows: CreatorWalkRow[],
  metrics: CreatorWalkMetric[] = [],
  routeMetrics: CreatorWalkMetric[] = [],
): CreatorWalkItem[] {
  const byWalk = new Map(metrics.map(metric => [metric.walkId, metric]));
  const routeByWalk = new Map(routeMetrics.map(metric => [metric.walkId, metric]));
  return rows.map(row => {
    const plan = reviewedPlan(row.walkId);
    // A registry walk follows the market/demo gates; an authored walk is public while its
    // destination, approval and guide are current and walk routes are enabled here.
    const available = plan
      ? Boolean(previewWalk(row.locale, row.walkId))
      : row.destinationPublished && !row.stale && walkRouteEnabled(process.env);
    const state = row.status === 'revoked' ? 'revoked' : !available ? 'disabled' : row.stale ? 'fallsBack' : 'live';
    return {...row, title: plan?.locale === row.locale ? plan.title : row.guideTitle, state,
      href: available ? `/${row.locale}/walks/${row.walkId}` : null,
      metrics: byWalk.get(row.walkId) ?? null, routeMetrics: routeByWalk.get(row.walkId) ?? null};
  });
}

/** Validates the metrics array; a malformed entry drops the whole payload rather than mixing days. */
export function creatorWalkMetrics(value: unknown): CreatorWalkMetric[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const rows: CreatorWalkMetric[] = [];
  for (const entry of value) {
    if (!rowShape(entry)) return null;
    const counts = ['views', 'sessions', 'saves', 'firstStops', 'completed', 'tripCopies'].map(name => entry[name]);
    if (typeof entry.walkId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(entry.walkId)) return null;
    if (!counts.every(count => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0)) return null;
    rows.push({walkId: entry.walkId, views: counts[0] as number, sessions: counts[1] as number, saves: counts[2] as number,
      firstStops: counts[3] as number, completed: counts[4] as number, tripCopies: counts[5] as number});
  }
  return rows;
}
