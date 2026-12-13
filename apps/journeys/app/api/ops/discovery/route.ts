import {apiContext, backendFailure, failure, reply} from '../../../../lib/api/server';
import {enrichReport} from '../../../../lib/discovery-metrics/enrich.server';
import {parseReport, parseWindow} from '../../../../lib/discovery-metrics/report';

async function read(request: Request) {
  const ctx = await apiContext(request, 'ops');
  if (ctx.response) return ctx.response;
  if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
  if (process.env.KINNSO_DISCOVERY_METRICS_ENABLED !== 'true') return failure('UNAVAILABLE', 503);

  const values = new URL(request.url).searchParams.getAll('days');
  const days = parseWindow(values[0] ?? '28');
  if (!days || values.length > 1) return failure('INVALID', 400);

  const {data, error} = await ctx.client.rpc('get_discovery_metrics', {p_days: days});
  if (error) return backendFailure(error);
  const report = parseReport(data, days);
  return report ? reply({ok: true, data: await enrichReport(report)}) : failure('UNAVAILABLE', 503);
}

export async function GET(request: Request) {
  const response = await read(request).catch(() => failure('UNAVAILABLE', 503));
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}
