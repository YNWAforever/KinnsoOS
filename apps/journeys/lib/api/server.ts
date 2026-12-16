import { serverClient } from '../supabase/server';
import { capabilities } from '../contracts/capabilities';
import type { ErrorCode as SharedErrorCode } from '../contracts/capabilities';
import { sameOrigin, uuid } from './validation';
import {observeRequest} from '../telemetry/server';

type ErrorCode = SharedErrorCode | 'NOTICE_CHANGED';

export function reply(data: unknown, status = 200) {
  return Response.json(data, {status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
}
export function failure(code: ErrorCode, status: number) {
  return reply({ok:false,code,retryable:code === 'UNAVAILABLE',requestId:crypto.randomUUID()}, status);
}
export function backendFailure(error: {message?:string; code?:string} | null) {
  const message = error?.message ?? '';
  if (message === 'notice_changed') return failure('NOTICE_CHANGED',409);
  if (message === 'PILOT_REVIEW_REQUIRED') return failure('PILOT_REVIEW_REQUIRED',409);
 if (message === 'attestation_required') return failure('ATTESTATION_REQUIRED',409);
 if (message === 'source_required') return failure('SOURCE_REQUIRED',422);
  if (/trip_not_found|guide_not_found|media_not_found|share_not_found|job_not_found|claim_not_found|merchant_not_found|mission_not_found|notification_not_found|support_not_found|report_not_found|submission_not_found|preset_not_found|creator_not_found/.test(message)) return failure('NOT_FOUND',404);
  if (/revision_conflict|idempotency_conflict|immutable_campaign_terms|already_participant|stop_already_linked/.test(message)) return failure('CONFLICT',409);
 if (/handle_taken|reserved_handle|profile_already_published|profile_incomplete|setup_incomplete/.test(message)) return failure('CONFLICT',409);
  if (/unauthenticated/.test(message)) return failure('AUTH_REQUIRED',401);
  if (/studio_restricted|source_stale|studio_confirmation_required|forbidden|creator_required|not_authorized/.test(message)) return failure('FORBIDDEN',403);
  if (/invalid_|preset_limit|stale_status|source_unavailable|guide_summary|amount_spent_required|invite_quota_exceeded|merchant_not_public/.test(message) || error?.code?.startsWith('22') || error?.code === '23514') return failure('INVALID',400);
  return failure('UNAVAILABLE',503);
}
export async function apiContext(request: Request, capability: string, write = false, { observe = true } = {}) {
  const started=performance.now();
  const correlation = request.headers.get('X-Kinnso-Local-Correlation');
  const trace = (stage: string, status?: number) => {
    if (observe && (capability === 'pilot' || capability === 'ops' || capability === 'merchant') && process.env.KINNSO_ENVIRONMENT === 'local' &&
      process.env.KINNSO_LOCAL_BUILD_IDENTITY && uuid(correlation))
      console.warn('connected-auth', correlation, stage, status ?? 0);
  };
  if (write && !sameOrigin(request,process.env.KINNSO_SITE_URL)) return {response:failure('FORBIDDEN',403)} as const;
  if (capabilities(process.env)[capability]?.mode !== 'connected') return {response:failure('UNAVAILABLE',503)} as const;
  const client = await serverClient();
  if (!client) return {response:failure('UNAVAILABLE',503)} as const;
  const {data:{user},error} = await client.auth.getUser();
  if (error || !user) { trace('auth-user', error?.status); return {response:failure('AUTH_REQUIRED',401)} as const; }
  const intentActor = request.headers.get('X-Kinnso-Intent-Actor');
  if (intentActor !== null && (!uuid(intentActor) || intentActor.toLowerCase() !== user.id.toLowerCase()))
    return {response:failure('AUTH_REQUIRED',401)} as const;
  // The RPC also verifies the current auth.sessions row and authoritative roles.
  const actor = await client.rpc('kinnso_actor');
  if (actor.error || actor.data?.id !== user.id) { trace('actor-rpc', actor.status); return {response:failure('AUTH_REQUIRED',401)} as const; }
  trace('authorized', actor.status);
  if (observe) observeRequest(actor.data,started);
  return {client,actor:actor.data,authenticatedEmail:user.email ?? null} as const;
}
export async function boundedBody(request: Request, max = 262144): Promise<unknown> {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > max) throw new Error('INVALID');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('INVALID');
  const chunks: Uint8Array[] = []; let total = 0;
  try {
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; total += chunk.value.byteLength;
      if (total > max) { await reader.cancel(); throw new Error('INVALID'); } chunks.push(chunk.value); }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
