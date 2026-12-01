import {apiContext,backendFailure,failure,reply} from '../../../../lib/api/server';
import {pilotReport, pilotWindowDays} from '../../../../lib/ops/pilot-report';

/** Aggregated pilot cohort report for Operations; no traveller identifier is returned. */
export async function GET(request: Request) {
  const ctx = await apiContext(request, 'ops');
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
  const url = new URL(request.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to') ?? new Date().toISOString().slice(0, 10);
  if (pilotWindowDays(from ?? to, to) === null) return failure('INVALID', 400);
  const runId = url.searchParams.get('runId');
  if (runId !== null) {
    if (!from || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(runId)) return failure('INVALID',400);
    const {data,error} = await ctx.client.rpc('get_kinnso_walk_run_report' as never, {p_run_id:runId,p_from:from,p_to:to} as never);
    if (error?.message === 'NOT_FOUND') return failure('NOT_FOUND',404);
    if (error?.message === 'FORBIDDEN') return failure('FORBIDDEN',403);
    return error ? backendFailure(error) : reply({ok:true,data});
  }
  const {data, error} = await ctx.client.rpc('get_kinnso_pilot_report' as never, {p_from: from, p_to: to} as never);
  if (error) return backendFailure(error);
  const report = pilotReport(data);
  return report ? reply({ok: true, data: report}) : failure('UNAVAILABLE', 502);
}
