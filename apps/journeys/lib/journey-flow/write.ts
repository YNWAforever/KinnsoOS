import {headers} from 'next/headers';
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

// Withdrawal remains available when new observations are disabled.
export async function delJourneyFlow(flowId: string): Promise<boolean> {
  try {
    if (typeof flowId !== 'string' || !uuid.test(flowId)) return false;
    const service = telemetryService();
    return !!service && await rpc<boolean>(service, 'delete_kinnso_journey_flow', {p_flow_id:flowId}) === true;
  } catch { return false; }
}
