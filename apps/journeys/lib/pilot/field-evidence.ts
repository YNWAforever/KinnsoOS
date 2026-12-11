import { object, uuid } from '../api/validation.ts';
import { walkMarkets, type WalkMarket } from './walk-field.ts';

export const arrivalKeys = ['observedUnaided','observedAssisted','observedDidNotReach','reportedUnaided','reportedAssisted','reportedDidNotReach'] as const;
export type EditionArrivals = Record<typeof arrivalKeys[number],number> & {editionId:string};
export type FieldPlan = {from:string;to:string;minimumUnaided:number;criteriaRef:string};
export type FieldSummary = {schemaVersion:1;runId:string;releaseSha:string;market:WalkMarket;from:string;to:string;editions:EditionArrivals[];missed:number;withdrawn:number;unresolved:number};
export type FieldReview = {summary:FieldSummary;openCritical:number;actionOwner:string};
export type FieldEvidence = FieldReview & {plan:FieldPlan};

export function fieldDay(value:unknown):string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value) throw Error('INVALID');
  return value;
}
export function fieldWindowEnd(first:string) {
  return new Date(Date.parse(fieldDay(first)) + 13 * 86400000).toISOString().slice(0,10);
}
export function fieldCount(value:unknown, max:number):number {
  if(typeof value!=='number' || !Number.isInteger(value) || value<0 || value>max) throw Error('INVALID');
  return value;
}
export function parseFieldSummary(input:unknown):FieldSummary {
  const s=object(input,['schemaVersion','runId','releaseSha','market','from','to','editions','missed','withdrawn','unresolved']);
  if (s.schemaVersion!==1 || !uuid(s.runId) || typeof s.releaseSha!=='string' || !/^[0-9a-f]{40}$/.test(s.releaseSha) ||
      !walkMarkets.some(m=>m===s.market) || !Array.isArray(s.editions) || s.editions.length>6) throw Error('INVALID');
  const from=fieldDay(s.from), to=fieldDay(s.to);
  if (to!==fieldWindowEnd(from)) throw Error('INVALID');
  const missed=fieldCount(s.missed,6),withdrawn=fieldCount(s.withdrawn,6),unresolved=fieldCount(s.unresolved,6);
  let total=missed+withdrawn+unresolved;
  const ids=new Set<string>();
  const editions=s.editions.map(value=>{
    const row=object(value,['editionId',...arrivalKeys]);
    if (!uuid(row.editionId) || row.editionId!==row.editionId.toLowerCase() || ids.has(row.editionId)) throw Error('INVALID');
    ids.add(row.editionId);
    const counts=Object.fromEntries(arrivalKeys.map(k=>[k,fieldCount(row[k],6)])) as Record<typeof arrivalKeys[number],number>;
    const attempts=Object.values(counts).reduce((a,b)=>a+b,0);
    if (!attempts) throw Error('INVALID');
    total+=attempts;
    return {editionId:row.editionId,...counts};
  });
  if (total!==6) throw Error('INVALID');
  return {schemaVersion:1,runId:s.runId,releaseSha:s.releaseSha,market:s.market as WalkMarket,from,to,missed,withdrawn,unresolved,editions};
}
