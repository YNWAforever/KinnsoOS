import type {FieldEvidence,FieldPlan} from './field-evidence.ts';
export const walkMarkets = ['west-kowloon', 'xinyi'] as const;
export type WalkMarket = typeof walkMarkets[number];
export type WalkDecision = 'continue' | 'revise' | 'stop';
export type WalkMarketStatus = {
  market: WalkMarket; creatorSlots: number; merchantSlots: number; travellerSlots: number;
  invited: number; consented: number; currentWalks: number; linkedBranches: number; currentNotes: number;
  pendingReviews: number; expiredBranchIds: string[];
};
export type WalkWindow = {from:string; to:string; savedSessions:number; firstStopAfterSaveSessions:number;
  districtDaySaves?:number; districtSecondWalkStarts?:number; districtSecondWalkStartRate?:number|null};
export type WalkRunReport = {
  fieldEvidence?:FieldEvidence;
  runId:string; reportDigest:string; candidateReleaseSha:string; classification:'synthetic'|'real'; generatedAt:string;
  markets:Array<Omit<WalkMarketStatus,'expiredBranchIds'> & {window:WalkWindow;comparison:WalkWindow;fieldCheckedWalks?:number;openRouteProblems?:number;openConnectorProblems?:number}>;
};
export type WalkFieldView = {
  fieldPlan?:FieldPlan|null;
  ready:boolean; complete:boolean; markets:WalkMarketStatus[];
  assignments:Array<{participantId:string;market:WalkMarket;branchId:string|null}>;
  approvals:Array<{participantId:string;market:WalkMarket;publicationId:string;walkId:string;version:number;bound:boolean}>;
  decisions:Array<{market:WalkMarket;decision:WalkDecision;reason:string;decidedAt:string;snapshot:WalkRunReport}>;
};
export type WalkSelfAssignment = {market:WalkMarket;branchId:string|null;walks:Array<{walkId:string;title:string;locale:string}>};
