import {subscribeAccountInvalidation} from '../trips/local-drafts.ts';
import type {ProposalReview} from './proposal-review.ts';

type ProposalHandoffScope = {actorId: string | null; kind: 'trip'};
type StagedProposalHandoff = ProposalHandoffScope & {review: ProposalReview};
export type ProposalPlanEntry =
  | {kind: 'studio'}
  | {kind: 'missing'}
  | {kind: 'review'; review: ProposalReview};

export const PROPOSAL_PLAN_SEARCH = '?proposal=1';
export const PROPOSAL_HANDOFF_TTL_MS = 30_000;

let staged: StagedProposalHandoff | null = null;
let consumed: StagedProposalHandoff | null = null;
let unsubscribe: (() => void) | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;

function clearExpiry() {
  if (expiry === undefined) return;
  clearTimeout(expiry);
  expiry = undefined;
}

function stopListening() {
  unsubscribe?.();
  unsubscribe = undefined;
}

function cloneReview(review: ProposalReview): ProposalReview {
  return {
    draft: structuredClone(review.draft),
    associations: review.associations.map(choice => ({...choice})),
    revision: review.revision,
  };
}

function matches(entry: StagedProposalHandoff | null, scope: ProposalHandoffScope) {
  return !!entry && entry.kind === scope.kind && entry.actorId === scope.actorId && scope.kind === 'trip';
}

export function clearProposalHandoff() {
  staged = null;
  consumed = null;
  clearExpiry();
  stopListening();
}

export function clearConsumedProposalHandoff() {
  consumed = null;
  if (!staged) stopListening();
}

export function proposalPlanHref(locale: string) {
  return '/' + locale + '/workroom/plan' + PROPOSAL_PLAN_SEARCH;
}

export function isProposalPlanRequest(search: string) {
  return new URLSearchParams(search).get('proposal') === '1';
}

export function stageProposalHandoff(review: ProposalReview, scope: ProposalHandoffScope) {
  clearProposalHandoff();
  if (scope.kind !== 'trip' || review.draft.kind !== 'trip') return;
  staged = {actorId: scope.actorId, kind: 'trip', review: cloneReview(review)};
  const current = staged;
  const timer = setTimeout(() => {
    if (staged !== current) return;
    staged = null;
    expiry = undefined;
    if (!consumed) stopListening();
  }, PROPOSAL_HANDOFF_TTL_MS);
  expiry = timer;
  (timer as ReturnType<typeof setTimeout> & {unref?: () => void}).unref?.();
  if (typeof window !== 'undefined') {
    unsubscribe = subscribeAccountInvalidation(next => {
      const owner = staged?.actorId ?? consumed?.actorId ?? null;
      if (next !== owner) clearProposalHandoff();
    });
  }
}

export function consumeProposalHandoff(scope: ProposalHandoffScope): ProposalReview | null {
  if (!matches(staged, scope)) {
    if (staged) clearProposalHandoff();
    return null;
  }
  clearExpiry();
  consumed = staged;
  staged = null;
  return cloneReview(consumed!.review);
}

export function readConsumedProposalHandoff(scope: ProposalHandoffScope): ProposalReview | null {
  return matches(consumed, scope) ? cloneReview(consumed!.review) : null;
}

export function retainProposalHandoffForRoute(path: string, actorId: string | null) {
  const current = staged ?? consumed;
  if (!current) return;
  if (current.actorId !== actorId || (path !== 'connect-ai' && path !== 'workroom/plan') || (consumed && path !== 'workroom/plan')) clearProposalHandoff();
}

export function enterProposalPlanRoute(input: {path: string; actorId: string | null; search: string}): ProposalPlanEntry {
  if (input.path !== 'workroom/plan') {
    clearProposalHandoff();
    return {kind: 'studio'};
  }
  if (!isProposalPlanRequest(input.search)) {
    clearProposalHandoff();
    return {kind: 'studio'};
  }
  const scope = {actorId: input.actorId, kind: 'trip' as const};
  const review = consumeProposalHandoff(scope) ?? readConsumedProposalHandoff(scope);
  if (!review) {
    clearProposalHandoff();
    return {kind: 'missing'};
  }
  return {kind: 'review', review};
}
