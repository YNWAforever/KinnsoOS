import 'server-only';
import {object, uuid} from '../api/validation';
import {searchWorldPlaces} from '../places/world';
import {parseAgentDraft} from './draft';
import {guideDraftFromProposal, proposalStopIds, type ProposalPlaceChoice} from './proposal-review';

const choiceFields = ['stopIndex', 'placeId', 'title', 'city', 'cityId', 'country'];

function guideProposal(value: unknown) {
  const draft = parseAgentDraft(value);
  if (draft.kind !== 'guide') throw Error('INVALID');
  return draft;
}

function placeChoices(value: unknown, stopCount: number) {
  if (!Array.isArray(value) || value.length > stopCount) throw Error('INVALID');
  const positions = new Set<number>();
  return value.map(item => {
    const choice = object(item, choiceFields);
    const {stopIndex, placeId} = choice;
    if (typeof stopIndex !== 'number' || !Number.isInteger(stopIndex) || stopIndex < 0 ||
        stopIndex >= stopCount || positions.has(stopIndex) || !uuid(placeId)) throw Error('INVALID');
    positions.add(stopIndex);
    return {stopIndex, placeId: placeId.toLowerCase(), choice};
  }).sort((left, right) => left.stopIndex - right.stopIndex);
}

export function parseGuideRequest(value: unknown) {
  const body = object(value, ['requestId', 'guideId', 'draft', 'associations']);
  if (!uuid(body.requestId) || !uuid(body.guideId)) throw Error('INVALID');
  const draft = guideProposal(body.draft);
  const associations = placeChoices(body.associations, draft.stops.length)
    .map(({stopIndex, placeId}) => ({stopIndex, placeId}));
  const guideId = body.guideId.toLowerCase();
  return {requestId: body.requestId, guideId, draft, associations, stopIds: proposalStopIds(guideId, draft.stops.length)};
}

export async function prepareGuideRequest(input: ReturnType<typeof parseGuideRequest>, locale: 'en' | 'zh-HK') {
  const ids = [...new Set(input.associations.map(choice => choice.placeId))];
  const confirmed: ProposalPlaceChoice[] = [];
  if (ids.length) {
    const result = await searchWorldPlaces({locale, ids}, process.env);
    if (result.status !== 'ready') return {status: result.status} as const;
    const places = new Map(result.items.map(place => [place.id, place]));
    for (const {stopIndex, placeId} of input.associations) {
      const place = places.get(placeId);
      if (!place?.cityId) return {status: 'invalid'} as const;
      confirmed.push({stopIndex, placeId, title: place.title, city: place.city, cityId: place.cityId, country: place.country});
    }
  }
  const payload = guideDraftFromProposal(input.draft, confirmed, input.guideId, input.stopIds);
  return {
    status: 'ready',
    args: {
      p_guide_id: input.guideId,
      p_request_id: input.requestId,
      p_payload: payload,
      p_stop_ids: payload.content.days[0].stops.map(stop => stop.walkStopId),
      p_proposal: input.draft,
      p_associations: confirmed,
    },
  } as const;
}

function label(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 240) throw Error('INVALID');
  return value;
}

export function readGuideImport(value: unknown, guideId: string, actorId: string) {
  if (value === null) return null;
  const record = object(value, ['guideId', 'ownerId', 'origin', 'proposal', 'associations', 'stopIds']);
  if (record.guideId !== guideId || record.ownerId !== actorId || record.origin !== 'assistant-proposal') {
    throw Error('INVALID');
  }
  const proposal = guideProposal(record.proposal);
  const {stopIds = []} = record;
  if (!Array.isArray(stopIds) || (stopIds.length !== 0 && stopIds.length !== proposal.stops.length) ||
      !stopIds.every((id): id is string => uuid(id) && id === id.toLowerCase()) ||
      new Set(stopIds).size !== stopIds.length) {
    throw Error('INVALID');
  }
  const associations = placeChoices(record.associations, proposal.stops.length).map(({stopIndex, placeId, choice}) => ({
    stopIndex, placeId, title: label(choice.title), city: label(choice.city),
    cityId: label(choice.cityId), country: label(choice.country),
  }));
  return {origin: record.origin, proposal, associations, stopIds};
}
