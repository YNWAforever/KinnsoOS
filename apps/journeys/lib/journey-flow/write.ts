import {headers} from 'next/headers';
import type {SupabaseClient} from '@supabase/supabase-js';
import {readTripIntentContext, sameTripIntentSelection, type TripIntentContext} from './contracts';
import {uuid} from '../telemetry/events';
import {rpc} from '../telemetry/repository';
import {telemetryService} from '../telemetry/server';
import {hasJourneyGrant, parseJourneyStage, type WriteJourneyStage} from './server';

export type {WriteJourneyStage} from './server';

export async function writeJourneyStage(input: WriteJourneyStage): Promise<boolean> {
  try {
    if (process.env.KINNSO_JOURNEY_FLOW_ENABLED !== 'true' || !hasJourneyGrant(await headers())) return false;
    const {flowId, stage, context, source, subjectId, guideId} = parseJourneyStage(input, false);
    const service = telemetryService();
    if (!service) return false;
    const result = await rpc<{accepted:boolean}>(service, 'record_kinnso_journey_flow', {
      p_flow_id:flowId, p_stage:stage, p_source:source ?? (stage === 'plan_started' ? 'unknown' : null),
      p_surface:context.planSource, p_locale:context.locale,
      p_content:context.placeId ?? context.topic ?? context.cityId,
      p_subject_id:subjectId ?? null, p_guide_id:guideId ?? null,
    });
    return result?.accepted === true;
  } catch { return false; }
}

type ConfirmedStage = 'account_trip_saved' | 'trip_returned' | 'matched_guide_bookmarked' | 'booking_interest';

export function confirmedTripId(data: {id?:unknown; revision?:unknown} | null): string | undefined {
  if (typeof data?.id === 'string' && uuid.test(data.id) && Number.isSafeInteger(data.revision) && Number(data.revision) > 0) return data.id;
}

// Authenticated routes supply only the acknowledged subject. The ledger checks
// the bounded dimensions against the initial observation and deduplicates replays.
export async function confirmedJourney(request: Request, stage: ConfirmedStage, subjectId?: string, selection?: TripIntentContext) {
  try {
    const flowId = request.headers.get('X-Kinnso-Journey-Flow');
    const raw = request.headers.get('X-Kinnso-Journey-Context');
    if (process.env.KINNSO_JOURNEY_FLOW_ENABLED !== 'true' || !hasJourneyGrant(request.headers) ||
        !request.headers.has('X-Kinnso-Intent-Actor') || !subjectId || !uuid.test(subjectId) ||
        !flowId || !uuid.test(flowId) || !raw || raw.length > 512) return {};
    const context = readTripIntentContext(JSON.parse(raw));
    if (!context || (selection && !sameTripIntentSelection(selection, context))) return {};
    const guide = stage === 'matched_guide_bookmarked' || stage === 'booking_interest';
    const accepted = await writeJourneyStage({flowId,stage,context,subjectId,...(guide ? {guideId:subjectId} : {})});
    if (accepted) return {};
  } catch { /* A bad measurement header or writer cannot undo a committed command. */ }
  return {measurementUnavailable:true};
}

// The snapshot RPC omits creation time. Only expose it for a consented owner.
export async function journeyTripCreatedAt(request: Request, client: SupabaseClient, owner: string, tripId: string) {
  try {
    if (process.env.KINNSO_JOURNEY_FLOW_ENABLED !== 'true' || !hasJourneyGrant(request.headers) || !uuid.test(tripId)) return;
    const {data,error} = await client.from('trips').select('created_at').eq('id',tripId)
      .eq('owner_user_id',owner).maybeSingle();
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
