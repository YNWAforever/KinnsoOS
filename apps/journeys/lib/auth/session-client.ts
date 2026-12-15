import {uuid} from '../api/validation.ts';

export type ConfirmedSession =
  | {status:'actor';actorId:string}
  | {status:'anonymous'}
  | {status:'unavailable'};

export async function readConfirmedSession(fetcher: typeof fetch = fetch): Promise<ConfirmedSession> {
  try {
    const response = await fetcher('/api/session', {cache:'no-store'});
    if (!response.ok) return {status:'unavailable'};
    const payload = await response.json() as {ok?:unknown;data?:unknown}|null;
    if (!payload || payload.ok !== true) return {status:'unavailable'};
    if (payload.data === null) return {status:'anonymous'};
    const actorId = payload.data && typeof payload.data === 'object'
      ? (payload.data as {id?:unknown}).id : null;
    return typeof actorId === 'string' && uuid(actorId)
      ? {status:'actor',actorId} : {status:'unavailable'};
  } catch {
    return {status:'unavailable'};
  }
}
