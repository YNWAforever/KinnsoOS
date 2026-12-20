import {subscribeAccountInvalidation} from '../trips/local-drafts.ts';
import type {ProposalReview} from './proposal-review.ts';

type ProposalHandoffScope = {actorId: string | null; kind: 'trip'};
type StagedProposalHandoff = ProposalHandoffScope & {review: ProposalReview};

let staged: StagedProposalHandoff | null = null;
let consumed: StagedProposalHandoff | null = null;
let unsubscribe: (() => void) | undefined;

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
  unsubscribe?.();
  unsubscribe = undefined;
}

export function stageProposalHandoff(review: ProposalReview, scope: ProposalHandoffScope) {
  clearProposalHandoff();
  if (scope.kind !== 'trip' || review.draft.kind !== 'trip') return;
  staged = {actorId: scope.actorId, kind: 'trip', review: cloneReview(review)};
  if (typeof window !== 'undefined') {
    unsubscribe = subscribeAccountInvalidation(next => {
      const owner = staged?.actorId ?? consumed?.actorId ?? null;
      if (next !== owner) clearProposalHandoff();
    });
  }
}

export function consumeProposalHandoff(scope: ProposalHandoffScope): ProposalReview | null {
  if (!matches(staged, scope)) return null;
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
  if (current.actorId !== actorId || (path !== 'connect-ai' && path !== 'workroom/plan')) clearProposalHandoff();
}
