import {apiContext, backendFailure, boundedBody, failure, reply} from '../../../../lib/api/server';
import {object} from '../../../../lib/api/validation';
import {accountWalkIds} from '../../../../lib/walks/account-saves';

export async function GET(request: Request) {
  const ctx = await apiContext(request, 'trips');
  if (ctx.response) return ctx.response;
  const result = await ctx.client.rpc('get_kinnso_saved_walks');
  if (result.error) return backendFailure(result.error);
  const walkIds = accountWalkIds(result.data);
  if (!walkIds) return failure('UNAVAILABLE', 503);
  return reply({ok: true, data: {walkIds}});
}

export async function POST(request: Request) {
  const ctx = await apiContext(request, 'trips', true);
  if (ctx.response) return ctx.response;
  try {
    const body = object(await boundedBody(request, 1024), ['walkId', 'saved']);
    if (typeof body.walkId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(body.walkId) || typeof body.saved !== 'boolean') {
      return failure('INVALID', 400);
    }
    const result = await ctx.client.rpc('set_kinnso_saved_walk', {p_walk_id: body.walkId, p_saved: body.saved});
    return result.error ? backendFailure(result.error) : reply({ok: true, data: result.data});
  } catch {
    return failure('INVALID', 400);
  }
}
