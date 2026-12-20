import {parseAgentDraft} from '../agent-connect/draft.ts';
import type {ProposalPlaceChoice} from '../agent-connect/proposal-review.ts';
import {object, uuid} from '../api/validation.ts';
import {sameValue} from '../studio/contracts.ts';
import {parseCompletionSheet, parseCompletionWrite, type GuideCompletionSheet} from './contracts.ts';

export type CompletionWrite = NonNullable<ReturnType<typeof parseCompletionWrite>>;
type Result<Value> = {kind: 'ready'; data: Value} | {kind: 'unavailable' | 'conflict' | 'invalid' | 'denied' | 'missing'};

function parseSheet(value: unknown, guideId: string) {
  const {guideId: returnedId, ...fields} = object(value, ['guideId', 'revision', 'items', 'dismissedImportStops']);
  const sheet = parseCompletionSheet(fields);
  if (returnedId !== guideId.toLowerCase() || !sheet ||
      (sheet.revision === 0 && (sheet.items.length || sheet.dismissedImportStops.length))) throw Error('INVALID');
  return sheet;
}

function label(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 240) throw Error('INVALID');
  return value;
}

function parseImport(value: unknown) {
  if (value === null) return null;
  const record = object(value, ['origin', 'proposal', 'associations', 'stopIds']);
  const proposal = parseAgentDraft(record.proposal);
  const {stopIds, associations} = record;
  if (record.origin !== 'assistant-proposal' || proposal.kind !== 'guide' ||
      !Array.isArray(stopIds) || (stopIds.length !== 0 && stopIds.length !== proposal.stops.length) ||
      !stopIds.every((id): id is string => uuid(id) && id === id.toLowerCase()) ||
      new Set(stopIds).size !== stopIds.length || !Array.isArray(associations) ||
      associations.length > proposal.stops.length) throw Error('INVALID');

  const positions = new Set<number>();
  const places = associations.map((value): ProposalPlaceChoice => {
    const row = object(value, ['stopIndex', 'placeId', 'title', 'city', 'cityId', 'country']);
    const {stopIndex, placeId} = row;
    if (typeof stopIndex !== 'number' || !Number.isInteger(stopIndex) || stopIndex < 0 ||
        stopIndex >= proposal.stops.length || positions.has(stopIndex) || !uuid(placeId)) throw Error('INVALID');
    positions.add(stopIndex);
    return {stopIndex, placeId, title: label(row.title), city: label(row.city), cityId: label(row.cityId),
      country: label(row.country)};
  });
  return {origin: record.origin, proposal, associations: places, stopIds};
}

export type ProposalImport = NonNullable<ReturnType<typeof parseImport>>;

async function ownerRequest<Value>(
  guideId: string, actorId: string, resource: 'completion' | 'proposal-import' | 'honesty',
  parse: (value: unknown) => Value, write?: CompletionWrite,
): Promise<Result<Value>> {
  if (!uuid(guideId) || !uuid(actorId)) return {kind: 'denied'};
  try {
    const response = await fetch(`/api/creator/guides/${guideId}/${resource}`, {
      method: write ? 'PUT' : 'GET', cache: 'no-store', mode: 'same-origin', redirect: 'error',
      headers: {'X-Kinnso-Intent-Actor': actorId, ...(write && {'Content-Type': 'application/json'})},
      body: write ? JSON.stringify(write) : undefined, signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401 || response.status === 403) return {kind: 'denied'};
    if (response.status === 404 && resource === 'completion') return {kind: 'missing'};
    if (write && response.status === 409) return {kind: 'conflict'};
    if (write && response.status === 400) return {kind: 'invalid'};
    if (response.status !== 200) return {kind: 'unavailable'};
    const body = object(await response.json(), ['ok', 'data']);
    if (body.ok !== true) return {kind: 'unavailable'};
    return {kind: 'ready', data: parse(body.data)};
  } catch {
    return {kind: 'unavailable'};
  }
}

export function readDraftAttestation(guideId: string, actorId: string, revision: number) {
  return ownerRequest(guideId, actorId, 'honesty', value => {
    if (!value || typeof value !== 'object' || !('id' in value) || value.id !== guideId.toLowerCase() ||
        !('draftRevision' in value) || value.draftRevision !== revision || !('draftAttestation' in value)) {
      throw Error('INVALID');
    }
    if (value.draftAttestation === null) return false;
    const {draftRevision, rightsBasis, attestedAt} = object(value.draftAttestation, ['draftRevision', 'rightsBasis', 'attestedAt']);
    if (typeof draftRevision !== 'number' || !Number.isSafeInteger(draftRevision) || draftRevision < 1 ||
        draftRevision > revision || (rightsBasis !== 'original' && rightsBasis !== 'licensed') ||
        typeof attestedAt !== 'string' || !Number.isFinite(Date.parse(attestedAt))) throw Error('INVALID');
    return draftRevision === revision;
  });
}

export function readCompletion(guideId: string, actorId: string) {
  return ownerRequest(guideId, actorId, 'completion', value => parseSheet(value, guideId));
}

export function readProposalImport(guideId: string, actorId: string) {
  return ownerRequest(guideId, actorId, 'proposal-import', parseImport);
}

export async function saveCompletion(
  guideId: string, actorId: string, intent: CompletionWrite,
): Promise<Result<GuideCompletionSheet>> {
  const write = parseCompletionWrite(intent);
  if (!write) return {kind: 'invalid'};
  const result = await ownerRequest(guideId, actorId, 'completion', value => parseSheet(value, guideId), write);
  const intended = {revision: write.expectedRevision + 1, items: write.items, dismissedImportStops: write.dismissedImportStops};
  if (result.kind === 'ready' && !sameValue(result.data, intended)) return {kind: 'unavailable'};
  return result;
}
