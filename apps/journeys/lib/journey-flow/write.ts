import {allowsReferral} from '../discovery-metrics/referral';
import {headers} from 'next/headers';
import type {SupabaseClient} from '@supabase/supabase-js';
import {readTripIntentContext, sameTripIntentSelection, type TripIntentContext} from './contracts';
import {uuid} from '../telemetry/events';
import {rpc} from '../telemetry/repository';
import {telemetryService} from '../telemetry/server';
import {journeyMeasurementEnabled} from './consent';
import {hasJourneyGrant, parseJourneyStage, type WriteJourneyStage} from './server';

export type {WriteJourneyStage} from './server';

export async function writeJourneyStage(
  input: WriteJourneyStage, deadline?: AbortSignal, importProof?: string,
): Promise<boolean> {
  try {
    const requestHeaders = await headers();
    if (!journeyMeasurementEnabled(process.env) || !hasJourneyGrant(requestHeaders)) return false;
    const {flowId, stage, context, source, subjectId, guideId, outcome} = parseJourneyStage(input, false);
    const service = telemetryService(process.env,deadline);
    if (!service || deadline?.aborted) return false;
    const referralAllowed = allowsReferral(requestHeaders);
    const result = await rpc<{accepted:boolean}>(service, 'record_kinnso_journey_flow', {
      p_flow_id:flowId, p_stage:stage, p_city_id:context.cityId,
      p_source:stage === 'plan_started' ? (referralAllowed ? source ?? 'unknown' : 'unknown') :
        referralAllowed ? null : 'unknown',
      p_surface:context.planSource, p_locale:context.locale,
      p_content:context.placeId ?? context.topic ?? context.cityId,
      ...(outcome ? {p_outcome:outcome} : {}),
      p_subject_id:subjectId ?? null, p_guide_id:guideId ?? null,
      ...(importProof ? {p_import_proof:importProof} : {}),
    });
    return result?.accepted === true;
  } catch { return false; }
}

// Bound receipt latency even when a transport ignores cancellation.
async function boundedMeasurement<T>(work: (signal: AbortSignal) => PromiseLike<T>): Promise<T | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work(controller.signal), new Promise<undefined>(resolve => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(undefined);
      }, 150);
    })]);
  } finally { clearTimeout(timer); }
}

type ConfirmedStage = 'account_trip_saved' | 'trip_returned' | 'matched_guide_bookmarked' | 'booking_interest';

export function confirmedTripId(data: {id?:unknown; revision?:unknown} | null): string | undefined {
  if (typeof data?.id === 'string' && uuid.test(data.id) && Number.isSafeInteger(data.revision) && Number(data.revision) > 0) return data.id;
}

// Authenticated routes supply only the acknowledged subject. The ledger checks
// the bounded dimensions against the initial observation and deduplicates replays.
export async function confirmedJourney(request: Request, stage: ConfirmedStage, subjectId?: string,
  details: {selection?: TripIntentContext; bookingGuideId?: string; importProof?: unknown} = {},
) {
  const {selection,bookingGuideId} = details;
  try {
    const flowId = request.headers.get('X-Kinnso-Journey-Flow');
    const raw = request.headers.get('X-Kinnso-Journey-Context');
    if (!journeyMeasurementEnabled(process.env) || !hasJourneyGrant(request.headers) ||
        !request.headers.has('X-Kinnso-Intent-Actor') || !subjectId || !uuid.test(subjectId) ||
        !flowId || !uuid.test(flowId) || !raw || raw.length > 512) return {};
    const context = readTripIntentContext(JSON.parse(raw));
    if (stage === 'account_trip_saved' && !selection) return {};
    if (!context || (selection && !sameTripIntentSelection(selection, context))) return {};
    const importProof = stage === 'account_trip_saved' ? details.importProof : undefined;
    if (stage === 'account_trip_saved' &&
        (typeof importProof !== 'string' || !/^[0-9a-f]{64}$/.test(importProof))) return {};
    const guideId = stage === 'booking_interest' ? bookingGuideId :
      stage === 'matched_guide_bookmarked' ? subjectId : undefined;
    const accepted = await boundedMeasurement(signal =>
      writeJourneyStage({flowId,stage,context,subjectId,guideId},signal,
        typeof importProof === 'string' ? importProof : undefined));
    if (accepted) return {};
  } catch { /* A bad measurement header or writer cannot undo a committed command. */ }
  return {measurementUnavailable:true};
}

// The snapshot RPC omits creation time. Only expose it for a consented owner.
export async function journeyTripCreatedAt(request: Request, client: SupabaseClient, owner: string, tripId: string) {
  try {
    if (!journeyMeasurementEnabled(process.env) || !hasJourneyGrant(request.headers) || !uuid.test(tripId)) return;
    const result = await boundedMeasurement(signal => client.from('trips').select('created_at').eq('id',tripId)
      .eq('owner_user_id',owner).abortSignal(signal).maybeSingle());
    if (!result) return;
    const {data,error} = result;
    if (!error && typeof data?.created_at === 'string' && Number.isFinite(Date.parse(data.created_at))) return data.created_at as string;
  } catch { /* A failed optional lookup leaves the trip usable. */ }
}

// Withdrawal remains available when new observations are disabled.
export async function delJourneyFlow(flowId: string): Promise<boolean> {
  try {
    if (typeof flowId !== 'string' || !uuid.test(flowId)) return false;
    const service = telemetryService();
    return !!service && await rpc<boolean>(service, 'delete_kinnso_journey_flow', {p_flow_id:flowId}) === true;
  } catch { return false; }
}
