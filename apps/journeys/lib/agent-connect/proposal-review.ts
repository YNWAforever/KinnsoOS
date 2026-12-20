import type {DraftPayload} from '../creators/contracts';
import {uuid} from '../api/validation.ts';
import {tripScheduleIssue} from '../trips/input-validation.ts';
import type {GuestTrip} from '../trips/guest-drafts.ts';
import {draftSchema, parseAgentDraft, type AgentDraft} from './draft.ts';

export type ProposalPlaceChoice = {
  stopIndex: number;
  placeId: string;
  title: string;
  city: string;
  country: string;
  cityId: string;
  timezone?: string;
  destinationId?: string;
};

export type ProposalReview = {
  draft: AgentDraft;
  associations: ProposalPlaceChoice[];
  revision: number;
};

function invalidAssociation(): never {
  throw new Error('invalid_proposal_association');
}

function reviewedAssociations(draft: AgentDraft, associations: readonly ProposalPlaceChoice[]) {
  const byIndex = new Map<number, ProposalPlaceChoice>();
  for (const choice of associations) {
    if (!choice || !Number.isInteger(choice.stopIndex) || choice.stopIndex < 0 || choice.stopIndex >= draft.stops.length) {
      invalidAssociation();
    }
    if (byIndex.has(choice.stopIndex) || !uuid(choice.placeId)) invalidAssociation();
    byIndex.set(choice.stopIndex, {...choice, placeId: choice.placeId.toLowerCase()});
  }
  return byIndex;
}

function proposalTimezone(associations: readonly ProposalPlaceChoice[], fallbackTimezone: string) {
  if (tripScheduleIssue(fallbackTimezone, null)) throw new Error('TIMEZONE');
  if (!associations.length) return fallbackTimezone;
  const cityId = associations[0]?.cityId;
  if (typeof cityId !== 'string' || !associations.every(choice => choice.cityId === cityId)) return fallbackTimezone;
  const timezone = associations[0]?.timezone;
  if (typeof timezone !== 'string' || !associations.every(choice => choice.timezone === timezone) ||
      tripScheduleIssue(timezone, null) !== null) return fallbackTimezone;
  return timezone;
}

function proposalGuideContext(associations: readonly ProposalPlaceChoice[]): GuestTrip['guideContext'] {
  if (!associations.length) return undefined;
  const cityId = associations[0]?.cityId;
  if (typeof cityId !== 'string' || !/^Q[1-9][0-9]{0,10}$/.test(cityId) ||
      !associations.every(choice => choice.cityId === cityId)) return undefined;
  const destinationIds = associations.map(choice =>
    typeof choice.destinationId === 'string' && uuid(choice.destinationId) ? choice.destinationId.toLowerCase() : null);
  const destinationId = destinationIds[0];
  if (!destinationId || !destinationIds.every(value => value === destinationId)) return undefined;
  return {cityId, destinationId};
}

function parsedProposal(draft: AgentDraft, kind: AgentDraft['kind']) {
  const parsed = parseAgentDraft(draft);
  if (parsed.kind !== kind) throw new Error('invalid_agent_draft');
  return parsed;
}

export function proposalReviewDigest(review: {draft: AgentDraft; associations: readonly ProposalPlaceChoice[]}): string {
  const associations = [...review.associations]
    .sort((left, right) => left.stopIndex - right.stopIndex)
    .map(choice => ({
      stopIndex: choice.stopIndex,
      placeId: choice.placeId,
      title: choice.title,
      city: choice.city,
      country: choice.country,
      cityId: choice.cityId,
      timezone: choice.timezone,
      destinationId: choice.destinationId,
    }));
  return JSON.stringify({
    draft: {
      version: review.draft.version,
      kind: review.draft.kind,
      title: review.draft.title,
      city: review.draft.city,
      summary: review.draft.summary,
      stops: review.draft.stops.map(stop => stop.sourceUrl
        ? {name: stop.name, note: stop.note, sourceUrl: stop.sourceUrl}
        : {name: stop.name, note: stop.note}),
    },
    associations,
  });
}

export function guestTripFromProposal(
  draft: AgentDraft,
  associations: readonly ProposalPlaceChoice[],
  identity: {id: string; ownerId: string},
  locale: 'en' | 'zh-HK',
  fallbackTimezone: string,
): GuestTrip {
  if (!identity || typeof identity.id !== 'string' || typeof identity.ownerId !== 'string' ||
      !/^[\w-]{1,100}$/.test(identity.id) || !/^guest-[\w-]{1,94}$/.test(identity.ownerId)) {
    throw new Error('IDENTITY');
  }
  const parsed = parsedProposal(draft, 'trip');
  const choices = reviewedAssociations(parsed, associations);
  const guideContext = proposalGuideContext([...choices.values()]);
  return {
    id: identity.id,
    ownerId: identity.ownerId,
    origin: 'manual',
    purpose: 'personal',
    title: parsed.title,
    timezone: proposalTimezone([...choices.values()], fallbackTimezone),
    startDate: null,
    pendingPhotos: [],
    proposal: {origin: 'assistant-proposal', summary: parsed.summary, city: parsed.city},
    ...(guideContext ? {guideContext} : {}),
    days: [{
      offset: 0,
      title: locale === 'zh-HK' ? '第 1 天' : 'Day 1',
      stops: parsed.stops.map((stop, stopIndex) => {
        const choice = choices.get(stopIndex);
        return {
          title: stop.name,
          ...(choice ? {placeId: choice.placeId} : {}),
          travellerNote: stop.note,
          startMinuteOfDay: null,
          durationMinutes: null,
          ...(stop.sourceUrl ? {proposalSourceUrl: stop.sourceUrl} : {}),
        };
      }),
    }],
  };
}

export function proposalStopIds(guideId: string, stopCount: number): string[] {
  const {minItems, maxItems} = draftSchema.properties.stops;
  if (!uuid(guideId) || !Number.isInteger(stopCount) || stopCount < minItems || stopCount > maxItems) {
    throw Error('INVALID');
  }
  const prefix = guideId.toLowerCase().slice(0, -4);
  return Array.from({length: stopCount}, (_, index) => prefix + (index + 1).toString(16).padStart(4, '0'));
}

export function guideDraftFromProposal(
  draft: AgentDraft,
  associations: readonly ProposalPlaceChoice[],
  guideId: string,
  expectedStopIds?: readonly string[],
) {
  const parsed = parsedProposal(draft, 'guide');
  const choices = reviewedAssociations(parsed, associations);
  const stopIds = proposalStopIds(guideId, parsed.stops.length);
  if (expectedStopIds !== undefined && (expectedStopIds.length !== stopIds.length ||
      stopIds.some((id, index) => id !== expectedStopIds[index]))) {
    throw Error('INVALID');
  }
  return {
    title: parsed.title,
    city: parsed.city,
    summary: parsed.summary,
    content: {
      days: [{
        offset: 0,
        title: '',
        stops: parsed.stops.map((stop, stopIndex) => ({
          walkStopId: stopIds[stopIndex],
          title: stop.name,
          description: stop.note,
          placeId: choices.get(stopIndex)?.placeId ?? null,
          startMinuteOfDay: null,
          durationMinutes: null,
        })),
      }],
    },
  } satisfies DraftPayload;
}
