export type ReadinessKey = 'approved' | 'destination' | 'version' | 'coverage' | 'notes' | 'funnel';

export type ReadinessInput = {
  status: 'approved' | 'revoked';
  stale: boolean;
  destinationPublished: boolean;
  linkedBranches: number;
  liveNotes: number;
  stops: number;
  views: number;
};

/** One ordered checklist for an approved route; every item is true or still missing. */
export function walkReadiness(input: ReadinessInput): {key: ReadinessKey; ok: boolean}[] {
  const stops = Number.isFinite(input.stops) && input.stops > 0 ? input.stops : 3;
  const linked = Number.isFinite(input.linkedBranches) && input.linkedBranches > 0 ? input.linkedBranches : 0;
  const live = Number.isFinite(input.liveNotes) && input.liveNotes > 0 ? input.liveNotes : 0;
  return [
    {key: 'approved', ok: input.status === 'approved'},
    {key: 'destination', ok: input.destinationPublished},
    {key: 'version', ok: !input.stale},
    {key: 'coverage', ok: linked >= stops},
    {key: 'notes', ok: live > 0},
    {key: 'funnel', ok: input.views > 0},
  ];
}

export function readinessSummary(items: readonly {ok: boolean}[]) {
  const ready = items.filter(item => item.ok).length;
  return {ready, total: items.length};
}
