import {apiContext, backendFailure, failure, reply} from '../../../../../lib/api/server';
import {journeyMeasurementEnabled} from '../../../../../lib/journey-flow/consent';
import {isJourneyReportDay, journeyFlowWindowMatches, parseJourneyFlowReport} from '../../../../../lib/journey-flow/report';

async function read(request: Request) {
  const ctx = await apiContext(request, 'ops');
  if (ctx.response) return ctx.response;
  if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('ops')) return failure('FORBIDDEN',403);
  if (!journeyMeasurementEnabled(process.env)) return failure('UNAVAILABLE',503);

  const query = new URL(request.url).searchParams;
  const days = query.get('days') ?? '7';
  const day = query.get('day');
  if ((days !== '7' && days !== '28') || (day !== null && !isJourneyReportDay(day)) ||
      [...query.keys()].some(key => (key !== 'days' && key !== 'day') || query.getAll(key).length !== 1)) {
    return failure('INVALID',400);
  }

  const windowDays = days === '7' ? 7 : 28;
  const {data,error} = await ctx.client.rpc('get_kinnso_journey_flow_report', {p_days:windowDays,p_day:day});
  if (error) return backendFailure(error);
  const report = parseJourneyFlowReport(data);
  return report && journeyFlowWindowMatches(report,windowDays,day ?? undefined)
    ? reply({ok:true,data:report}) : failure('UNAVAILABLE',503);
}

export async function GET(request: Request) {
  const response = await read(request).catch(() => failure('UNAVAILABLE',503));
  response.headers.set('X-Robots-Tag','noindex, nofollow');
  return response;
}
