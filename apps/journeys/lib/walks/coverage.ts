export type WalkCoverageInput = { stops: number; linkedBranches: number; liveNotes: number };
export type WalkCoverage = {
  total: number;
  linked: number;
  live: number;
  gaps: number;
  linkedWithoutLive: number;
  complete: boolean;
};

const bounded = (value: number, maximum: number) => Math.max(0, Math.min(maximum, Number.isFinite(value) ? Math.floor(value) : 0));

/** Coverage is counted per route stop: a linked branch without a live note is still a gap. */
export function walkCoverage({stops, linkedBranches, liveNotes}: WalkCoverageInput): WalkCoverage {
  const total = bounded(stops, Number.MAX_SAFE_INTEGER);
  const linked = bounded(linkedBranches, total);
  const live = bounded(liveNotes, linked);
  return {
    total,
    linked,
    live,
    gaps: total - linked,
    linkedWithoutLive: linked - live,
    complete: total > 0 && linked === total && live === total,
  };
}
