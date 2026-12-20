import type {AgentDraft} from '../agent-connect/draft.ts';
import {isValidEvidenceUrl, type GuideCompletionSheet} from './contracts.ts';

export type CompletionStop = {
  stopId: string | null;
  dayIndex: number;
  stopIndex: number;
  title: string;
  description: string;
  placeId: string | null;
};

type PreparedStop = CompletionStop & {
  evidenceIds: string[];
  importedReference?: {
    stopIndex: number;
    state: 'unreviewed' | 'reviewed' | 'not-using';
    url: string;
  };
};

export type PrivatePreparation = {
  stops: PreparedStop[];
  unreviewedImportedStopIndexes: number[];
  unattachedEvidenceIds: string[];
  referenceOnlyItemIds: string[];
};

export function buildPrivatePreparation(input: {
  stops: CompletionStop[];
  sheet: GuideCompletionSheet;
  imported: {proposal: AgentDraft; stopIds: string[]} | null;
}): PrivatePreparation {
  const {sheet, imported} = input;
  const stops: PreparedStop[] = [];
  const savedStops = new Map<string, PreparedStop>();
  for (const {stopId, dayIndex, stopIndex, title, description, placeId} of input.stops) {
    const stop: PreparedStop = {stopId, dayIndex, stopIndex, title, description, placeId, evidenceIds: []};
    stops.push(stop);
    if (stopId !== null) savedStops.set(stopId, stop);
  }

  const reviewed = new Set<number>();
  const unattachedEvidenceIds: string[] = [];
  const referenceOnlyItemIds: string[] = [];
  for (const item of sheet.items) {
    if (item.basis === 'reference') referenceOnlyItemIds.push(item.id);
    if (item.importedStopIndex !== undefined) reviewed.add(item.importedStopIndex);
    let missingStop = false;
    for (const id of item.stopIds) {
      const stop = savedStops.get(id);
      if (stop) stop.evidenceIds.push(item.id);
      else missingStop = true;
    }
    if (missingStop) unattachedEvidenceIds.push(item.id);
  }

  const unreviewedImportedStopIndexes: number[] = [];
  if (imported) {
    for (const [stopIndex, {sourceUrl}] of imported.proposal.stops.entries()) {
      if (!sourceUrl || !isValidEvidenceUrl(sourceUrl)) continue;
      const state = reviewed.has(stopIndex) ? 'reviewed'
        : sheet.dismissedImportStops.includes(stopIndex) ? 'not-using' : 'unreviewed';
      if (state === 'unreviewed') unreviewedImportedStopIndexes.push(stopIndex);
      const stop = savedStops.get(imported.stopIds[stopIndex]);
      if (stop) stop.importedReference = {stopIndex, state, url: sourceUrl};
    }
  }
  return {stops, unreviewedImportedStopIndexes, unattachedEvidenceIds, referenceOnlyItemIds};
}
