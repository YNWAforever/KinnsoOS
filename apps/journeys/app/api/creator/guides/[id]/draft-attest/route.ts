import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../../../lib/api/server';
import { uuid } from '../../../../../../lib/api/validation';
import { parseDraftAttestInput } from '../../../../../../lib/content-honesty/contracts';

export const dynamic = 'force-dynamic';

/** Creator-only rights attestation for the saved draft revision. The RPC
 * re-checks active-creator role, ownership, current revision, synthetic state
 * and the licensed-source rule. It never publishes or changes visibility. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
 const ctx = await apiContext(request, 'creator', true);
 if (ctx.response) return ctx.response;
 const { id } = await context.params;
 if (!uuid(id)) return failure('INVALID', 400);
 if (!ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
 let input: ReturnType<typeof parseDraftAttestInput>;
 try {
  input = parseDraftAttestInput(await boundedBody(request, 16384));
 } catch {
  return failure('INVALID', 400);
 }
 if (!input) return failure('INVALID', 400);
 try {
  const result = await ctx.client.rpc('attest_kinnso_guide_draft', {
   p_guide_id: id,
   p_expected_revision: input.expectedRevision,
   p_rights_basis: input.rightsBasis,
   p_statement: input.statement,
  });
  if (result.error) {
   switch (result.error.message) {
    case 'attestation_conflict':
    case 'revision_conflict':
    case 'CONFLICT': return failure('CONFLICT', 409);
    case 'source_required': return failure('SOURCE_REQUIRED', 422);
    case 'guide_not_found': return failure('NOT_FOUND', 404);
    case 'creator_required':
    case 'forbidden':
    case 'AUTH_REQUIRED': return failure('FORBIDDEN', 403);
    case 'invalid_attestation':
    case 'invalid_draft':
    case 'synthetic_guide':
    case 'INVALID': return failure('INVALID', 400);
    default: return backendFailure(result.error);
   }
  }
  return reply({ ok: true, data: result.data }, 201);
 } catch { return failure('UNAVAILABLE', 503); }
}
