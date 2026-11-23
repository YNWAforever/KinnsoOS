import {apiContext, backendFailure, failure, reply} from '../../../../lib/api/server';
import {creatorWalkItems, creatorWalkRows} from '../../../../lib/walks/creator-routes';

export async function GET(request: Request) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  const result = await ctx.client.rpc('get_kinnso_creator_walks');
  if (result.error) return backendFailure(result.error);
  const rows = creatorWalkRows((result.data as {walks?: unknown} | null)?.walks);
  if (!rows) return failure('UNAVAILABLE', 503);
  return reply({ok: true, data: {walks: creatorWalkItems(rows)}});
}
