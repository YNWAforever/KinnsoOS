import {apiContext, backendFailure, failure, reply} from '../../../../lib/api/server';
import {creatorWalkItems, creatorWalkMetrics, creatorWalkRows} from '../../../../lib/walks/creator-routes';

export async function GET(request: Request) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  const result = await ctx.client.rpc('get_kinnso_creator_walks');
  if (result.error) return backendFailure(result.error);
  const payload = (result.data ?? {}) as {walks?: unknown; metrics?: unknown; day?: unknown; windowDays?: unknown};
  const rows = creatorWalkRows(payload.walks);
  const metrics = creatorWalkMetrics(payload.metrics ?? []);
  if (!rows || !metrics) return failure('UNAVAILABLE', 503);
  const day = typeof payload.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.day) ? payload.day : null;
  const windowDays = typeof payload.windowDays === 'number' && Number.isSafeInteger(payload.windowDays) &&
    payload.windowDays > 0 && payload.windowDays <= 30 ? payload.windowDays : 7;
  return reply({ok: true, data: {walks: creatorWalkItems(rows, metrics), day, windowDays}});
}
