import {readGuideImport} from '../../../../../../lib/agent-connect/guide-proposal.server';
import {apiContext, backendFailure, failure, reply} from '../../../../../../lib/api/server';
import {uuid} from '../../../../../../lib/api/validation';

export async function GET(request: Request, context: {params: Promise<{id: string}>}) {
  const ctx = await apiContext(request, 'creator', false, {observe: false});
  if (ctx.response) return ctx.response;
  if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  const {id} = await context.params;
  if (!uuid(id)) return failure('INVALID', 400);
  try {
    const result = await ctx.client.rpc('get_kinnso_agent_guide_import', {p_guide_id: id});
    if (result.error) return backendFailure(result.error);
    return reply({ok: true, data: readGuideImport(result.data, id.toLowerCase(), ctx.actor.id)});
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
