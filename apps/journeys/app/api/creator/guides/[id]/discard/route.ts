import { canDiscard } from '../../guide-storage';
import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../../../lib/api/server';
import { object, uuid } from '../../../../../../lib/api/validation';
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
 const ctx = await apiContext(request, 'creator', true); if (ctx.response) return ctx.response;
 const { id } = await context.params; if (!uuid(id)) return failure('INVALID', 400);
 let requestId: string;
 let expectedRevision: number;
 try {
  const body = object(await boundedBody(request), ['expectedRevision', 'requestId']);
  if (!uuid(body.requestId) || !Number.isSafeInteger(body.expectedRevision) || Number(body.expectedRevision) < 1) return failure('INVALID', 400);
  requestId = body.requestId;
  expectedRevision = Number(body.expectedRevision);
 } catch { return failure('INVALID', 400); }
 try {
  if (!ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  const read = await ctx.client.rpc('get_kinnso_guide_draft', { p_draft_id: id });
  // A completed discard removes the draft. Only the actor-scoped command
  // can tell a retry with a stored receipt from a genuinely missing guide.
  if (read.error) {
    if (read.error.message !== 'guide_not_found') return backendFailure(read.error);
  } else if (read.data?.id !== id || read.data.revision !== expectedRevision ||
      !await canDiscard(ctx.client, ctx.actor.id, read.data)) return failure('CONFLICT', 409);
  const result = await ctx.client.rpc('discard_kinnso_guide_draft', { p_guide_id: id, p_expected_revision: expectedRevision, p_request_id: requestId });
  if (result.error) {
   switch (result.error.message) {
    case 'revision_conflict':
    case 'idempotency_conflict':
    case 'guide_published':
    case 'guide_in_use':
    case 'CONFLICT': return failure('CONFLICT', 409);
    case 'guide_not_found': return failure('NOT_FOUND', 404);
    case 'creator_required':
    case 'forbidden':
    case 'AUTH_REQUIRED': return failure('FORBIDDEN', 403);
    case 'invalid_draft':
    case 'INVALID': return failure('INVALID', 400);
    default: return backendFailure(result.error);
   }
  }
  return reply({ ok: true, data: result.data });
 } catch { return failure('UNAVAILABLE', 503); }
}
