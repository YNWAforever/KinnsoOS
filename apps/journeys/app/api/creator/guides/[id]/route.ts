import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../../lib/api/server';
import { object, uuid } from '../../../../../lib/api/validation';

type Context = { params: Promise<{ id: string }> };
const destinationPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
const intentSlug = (value: unknown): string | null => {
  const row = value as { destinationSlug?: unknown } | null;
  return row && typeof row.destinationSlug === 'string' ? row.destinationSlug : null;
};

export async function GET(request: Request, context: Context) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  const { id } = await context.params;
  if (!uuid(id)) return failure('INVALID', 400);
  const result = await ctx.client.rpc('get_kinnso_guide_draft', { p_draft_id: id });
  if (result.error) return backendFailure(result.error);
  // Destination intent is guidance for Operations; a failed intent read never hides the draft.
  const intent = await ctx.client.rpc('get_kinnso_walk_intent' as never, { p_guide_id: id } as never);
  return reply({ ok: true, data: { ...(result.data as Record<string, unknown>), destinationSlug: intent.error ? null : intentSlug(intent.data) } });
}

export async function PUT(request: Request, context: Context) {
  const ctx = await apiContext(request, 'creator', true);
  if (ctx.response) return ctx.response;
  const { id } = await context.params;
  if (!uuid(id)) return failure('INVALID', 400);
  try {
    const body = object(await boundedBody(request), ['expectedRevision', 'requestId', 'payload']);
    if (!uuid(body.requestId) || !Number.isSafeInteger(body.expectedRevision) || Number(body.expectedRevision) < 0) return failure('INVALID', 400);
    if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) return failure('INVALID', 400);
    // The destination is stored beside the guide, not inside its authored payload, so the
    // existing draft validation and studio handoffs are unchanged.
    const { destinationSlug, ...draftPayload } = body.payload as Record<string, unknown>;
    if (destinationSlug !== undefined && destinationSlug !== null &&
      (typeof destinationSlug !== 'string' || (destinationSlug !== '' && !destinationPattern.test(destinationSlug)))) return failure('INVALID', 400);
    const result = await ctx.client.rpc('save_kinnso_guide_draft', {
      p_draft_id: id, p_expected_revision: body.expectedRevision, p_request_id: body.requestId, p_payload: draftPayload,
    });
    if (result.error) return backendFailure(result.error);
    // Draft first, intent second; both are idempotent so the client can retry the same command.
    const intent = await ctx.client.rpc('save_kinnso_walk_intent' as never, {
      p_guide_id: id, p_destination_slug: typeof destinationSlug === 'string' && destinationSlug ? destinationSlug : null,
    } as never);
    if (intent.error) return backendFailure(intent.error);
    return reply({ ok: true, data: { ...(result.data as Record<string, unknown>), destinationSlug: intentSlug(intent.data) } });
  } catch { return failure('INVALID', 400); }
}
