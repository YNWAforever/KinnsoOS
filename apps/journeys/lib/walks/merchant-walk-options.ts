import type {Environment} from '../contracts/capabilities.ts';
import {enabledPilotPlans, reviewedPlan, type WalkTarget} from './plans.ts';
import {readApprovedPublication, readPilotWalk, type WalkPublication, type WalkResult} from './published-walk.ts';
import {readPublicWalks, type PublicWalkRow} from './public-walks.ts';

export type WalkReader = (target: WalkTarget, env: Environment) => Promise<WalkResult>;
export type PublicationReader = (walk: {id: string}, env: Environment) => Promise<WalkPublication | null>;
export type AuthoredWalkLister = (locale: 'zh-hk' | 'zh-tw', destination: string | null, env: Environment) => Promise<PublicWalkRow[]>;
export type StopLink = {walkId: string; stopId: string};
export type WalkStopPreview = {walkId: string; stopId: string; destinationSlug: string; title: string; position: number; name: string; detail: string};
export type WalkOption = {walkId: string; destinationSlug: string; title: string; unavailable: boolean; stops: {id: string; name: string}[]};

/** Bound every walk list so one request can never be sized by the whole catalogue. */
export const maxLinkedWalks = 20;
export const maxOptionPage = 10;
const maxAuthoredOptions = 20;
const authoredLocales = ['zh-hk', 'zh-tw'] as const;

const planFor = (walkId: string) => enabledPilotPlans().find(plan => plan.id === walkId) ?? null;
const defaultPublication: PublicationReader = (walk, env) => readApprovedPublication(walk, env, fetch);
const defaultList: AuthoredWalkLister = (locale, destination, env) => readPublicWalks(locale, destination, env);

/**
 * A branch's stored links, bounded and shape-checked. The stop id may be a JSON-quoted
 * legacy key from before stop identities were canonicalised, so only control characters
 * and length are rejected; a key that no longer resolves simply yields no preview.
 */
export function branchLinks(value: unknown): StopLink[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 20) return null;
  const links: StopLink[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const {walkId, stopId} = entry as {walkId?: unknown; stopId?: unknown};
    if (typeof walkId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(walkId)) return null;
    if (typeof stopId !== 'string' || stopId.length < 1 || stopId.length > 200 || /[\u0000-\u001f\u007f]/.test(stopId)) return null;
    links.push({walkId, stopId});
  }
  return links;
}

export type BranchNoteFields = {revision: number; note: string | null; expiresAt: string | null; links: StopLink[]};

/** Validate one branch RPC payload; a malformed row fails the read, never the whole page. */
export function branchNoteFields(value: unknown): BranchNoteFields | null {
  const data = (value ?? {}) as {revision?: unknown; note?: unknown; expiresAt?: unknown; links?: unknown};
  const links = branchLinks(data.links);
  if (!links || !Number.isSafeInteger(data.revision) || Number(data.revision) < 0) return null;
  if (data.note !== null && (typeof data.note !== 'string' || !data.note.length || data.note.length > 240)) return null;
  if (data.expiresAt !== null && (typeof data.expiresAt !== 'string' || !Number.isFinite(Date.parse(data.expiresAt)))) return null;
  return {revision: Number(data.revision), note: data.note as string | null, expiresAt: data.expiresAt as string | null, links};
}

async function resolve(target: WalkTarget, env: Environment, read: WalkReader): Promise<WalkResult> {
  try { return await read(target, env); } catch { return {state: 'unavailable'}; }
}

/**
 * Resolve only the walks a branch links, once per walk. Registry routes follow their market
 * gates; an unknown id is read through its Operations approval, so an approved creator walk
 * shows its stop too. A route outage marks its own walk unavailable; the branch's note,
 * history and every other link stay readable.
 */
export async function linkedWalkPreviews(
  links: readonly StopLink[],
  env: Environment,
  read: WalkReader = readPilotWalk,
  publication: PublicationReader = defaultPublication,
): Promise<{previews: WalkStopPreview[]; unavailable: string[]}> {
  const walkIds = [...new Set(links.map(link => link.walkId))].slice(0, maxLinkedWalks);
  const targets = new Map<string, WalkTarget>();
  const results = new Map<string, WalkResult>();
  const failed = new Set<string>();
  await Promise.all(walkIds.map(async walkId => {
    const plan = planFor(walkId);
    if (plan) { targets.set(walkId, plan); results.set(walkId, await resolve(plan, env, read)); return; }
    // A reviewed route that this deployment disables stays hidden even if a binding exists.
    if (reviewedPlan(walkId)) return;
    try {
      const approved = await publication({id: walkId}, env);
      if (!approved || (approved.locale !== 'zh-hk' && approved.locale !== 'zh-tw')) return;
      const target: WalkTarget = {id: walkId, locale: approved.locale, destinationSlug: approved.destinationSlug, stops: []};
      targets.set(walkId, target);
      results.set(walkId, await resolve(target, env, read));
    } catch { failed.add(walkId); }
  }));
  const previews: WalkStopPreview[] = [];
  const unavailable: string[] = [];
  for (const walkId of walkIds) {
    const target = targets.get(walkId);
    if (!target) { if (failed.has(walkId)) unavailable.push(walkId); continue; }
    const result = results.get(walkId);
    if (!result || result.state === 'unavailable') { unavailable.push(walkId); continue; }
    if (result.state !== 'ready') continue;
    for (const link of links) {
      if (link.walkId !== walkId) continue;
      const position = result.walk.stops.findIndex(stop => stop.id === link.stopId);
      if (position < 0) continue;
      const stop = result.walk.stops[position];
      previews.push({walkId, stopId: stop.id, destinationSlug: target.destinationSlug ?? '', title: result.walk.title,
        position: position + 1, name: stop.name, detail: stop.detail});
    }
  }
  return {previews, unavailable};
}

/**
 * One bounded page of linkable walks, loaded only while a branch is choosing a stop.
 * Reviewed routes come first, then Operations-approved creator walks for the destination.
 * An unavailable walk is returned as an unavailable entry instead of failing the page.
 */
export async function merchantWalkOptions(
  input: {destination?: string | null; cursor?: string | null; limit?: number},
  env: Environment,
  read: WalkReader = readPilotWalk,
  list: AuthoredWalkLister = defaultList,
): Promise<{options: WalkOption[]; nextCursor: string | null}> {
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 5), 1), maxOptionPage);
  const destination = input.destination ?? null;
  const plans = enabledPilotPlans().filter(plan => !destination || plan.destinationSlug === destination);
  const authored: {key: string; target: WalkTarget; title: string}[] = [];
  const seen = new Set(plans.map(plan => plan.id));
  const perLocale = await Promise.all(authoredLocales.map(async locale => {
    let rows: PublicWalkRow[] = [];
    try { rows = await list(locale, destination, env); } catch { rows = []; }
    return rows;
  }));
  for (const rows of perLocale) {
    for (const row of rows) {
      if (seen.has(row.walkId) || reviewedPlan(row.walkId)) continue;
      seen.add(row.walkId);
      authored.push({key: row.walkId, title: row.walkId,
        target: {id: row.walkId, locale: row.locale, destinationSlug: row.destinationSlug, stops: []}});
    }
  }
  const candidates = [
    ...plans.map(plan => ({key: plan.id, target: plan as WalkTarget, title: plan.title})),
    ...authored.slice(0, maxAuthoredOptions),
  ];
  const start = input.cursor ? Math.max(candidates.findIndex(candidate => candidate.key === input.cursor) + 1, 0) : 0;
  const page = candidates.slice(start, start + limit);
  const options = await Promise.all(page.map(async candidate => {
    const result = await resolve(candidate.target, env, read);
    return result.state === 'ready'
      ? {walkId: candidate.key, destinationSlug: candidate.target.destinationSlug ?? '', title: result.walk.title, unavailable: false,
        stops: result.walk.stops.map(stop => ({id: stop.id, name: stop.name}))}
      : {walkId: candidate.key, destinationSlug: candidate.target.destinationSlug ?? '', title: candidate.title, unavailable: true, stops: []};
  }));
  const next = start + page.length;
  return {options, nextCursor: next < candidates.length ? page.at(-1)?.key ?? null : null};
}
