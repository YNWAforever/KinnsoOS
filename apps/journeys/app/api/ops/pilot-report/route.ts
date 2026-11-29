import {apiContext,backendFailure,failure,reply} from '../../../../lib/api/server';
import {pilotReport} from '../../../../lib/ops/pilot-report';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const day = (value: string | null) => {
  if (!value || !datePattern.test(value)) return null;
  const [year, month, date] = value.split('-').map(Number);
  const time = Date.UTC(year, month - 1, date);
  return new Date(time).toISOString().slice(0, 10) === value ? time : null;
};
const span = 366 * 86_400_000;

/** Aggregated pilot cohort report for Operations; no traveller identifier is returned. */
export async function GET(request: Request) {
  const ctx = await apiContext(request, 'ops');
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
  const url = new URL(request.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const start = day(from);
  const end = day(to);
  if ((from && start === null) || (to && end === null) ||
      (start !== null && end !== null && (start > end || end - start > span))) return failure('INVALID', 400);
  const {data, error} = await ctx.client.rpc('get_kinnso_pilot_report' as never, {p_from: from, p_to: to} as never);
  if (error) return backendFailure(error);
  const report = pilotReport(data);
  return report ? reply({ok: true, data: report}) : failure('UNAVAILABLE', 502);
}
