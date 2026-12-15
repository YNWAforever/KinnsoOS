import {object} from '../api/validation';
import {sources, type Source} from '../discovery-metrics/contracts';
import {uuid} from '../telemetry/events';
import {analyticsConsentCookie, readConsent} from './consent';
import {JOURNEY_STAGES, readTripIntentContext, type JourneyStage, type TripIntentContext} from './contracts';
import {reviewedTripIntentSelection} from './studio-context';

export type WriteJourneyStage = {
  flowId: string;
  stage: JourneyStage | 'shelf_observed';
  outcome?: 'ready' | 'empty';
  context: TripIntentContext;
  source?: Source;
  subjectId?: string;
  guideId?: string;
};

export function hasJourneyGrant(headers: Headers): boolean {
  const prefix = analyticsConsentCookie + '=';
  const matches = (headers.get('cookie') ?? '').split(';').map(pair => pair.trim()).filter(pair => pair.startsWith(prefix));
  if (matches.length !== 1) return false;
  try { return readConsent(decodeURIComponent(matches[0].slice(prefix.length))); }
  catch { return false; }
}

const browserStages: JourneyStage[] = ['plan_started','planner_opened','device_trip_saved','matched_guide_opened'];
const guideStages: JourneyStage[] = ['matched_guide_opened','matched_guide_bookmarked','booking_interest'];
const validId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);

export function parseJourneyStage(value: unknown, browser: boolean): WriteJourneyStage {
  const body = object(value, ['flowId','stage','context','source','subjectId','guideId','outcome']);
  const {flowId, subjectId, guideId} = body;
  const context = readTripIntentContext(body.context);
  const stage = body.stage === 'shelf_observed' ? body.stage : JOURNEY_STAGES.find(item => item === body.stage);
  const source = sources.find(item => item === body.source);
  if (!stage || !validId(flowId) || !context || !reviewedTripIntentSelection(context) ||
      (browser && ((stage !== 'shelf_observed' && !browserStages.includes(stage)) || !source)) ||
      (body.source !== undefined && !source)) throw Error('INVALID');

  if (stage === 'shelf_observed') {
    const {outcome} = body;
    if ((outcome !== 'empty' && outcome !== 'ready') || guideId !== undefined ||
        !validId(subjectId) || subjectId.toLowerCase() === flowId.toLowerCase()) throw Error('INVALID');
    return {flowId,stage,context,source,subjectId,outcome};
  }
  if (body.outcome !== undefined) throw Error('INVALID');
  const event = {flowId, stage, context, source};
  if (stage === 'plan_started' || stage === 'planner_opened') {
    if (subjectId !== undefined || guideId !== undefined) throw Error('INVALID');
    return event;
  }
  if (stage === 'booking_interest') {
    if (!validId(subjectId) || !validId(guideId) ||
        new Set([flowId,subjectId,guideId].map(id=>id.toLowerCase())).size !== 3) throw Error('INVALID');
    return {...event,guideId,subjectId};
  }
  if (guideStages.includes(stage)) {
    if (!validId(guideId) || guideId.toLowerCase() === flowId.toLowerCase() ||
        (subjectId !== undefined && subjectId !== guideId)) throw Error('INVALID');
    return {...event, guideId, subjectId:guideId};
  }
  if (!validId(subjectId) || guideId !== undefined || subjectId.toLowerCase() === flowId.toLowerCase()) throw Error('INVALID');
  return {...event, subjectId};
}
