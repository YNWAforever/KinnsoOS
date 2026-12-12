import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../../lib/api/server';
import { object, uuid } from '../../../../../lib/api/validation';
import { sameValue } from '../../../../../lib/studio/contracts';
import type { GuideDraft } from '../../../../../lib/creators/contracts';
import { canDiscard, isDestination, legacyPayload, readWalk } from '../guide-storage';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  const { id } = await context.params;
  if (!uuid(id)) return failure('INVALID', 400);
  try {
    const result = await ctx.client.rpc('get_kinnso_guide_draft', { p_draft_id: id });
    if (result.error) return backendFailure(result.error);
    const draft = result.data as GuideDraft;
    if (draft?.id !== id.toLowerCase() || !draft.payload) return failure('UNAVAILABLE', 503);
    const [walk, discard] = await Promise.all([
      readWalk(ctx.client, id), canDiscard(ctx.client, ctx.actor.id, draft).catch(() => false),
    ]);
    return reply({ ok: true, data: { ...draft, ...walk, canDiscard: discard } });
  } catch { return failure('UNAVAILABLE', 503); }
}

function parseCommand(input: unknown) {
  const { requestId, expectedRevision, payload } = object(input, ['expectedRevision', 'requestId', 'payload']);
  if (!uuid(requestId) || !Number.isSafeInteger(expectedRevision) || Number(expectedRevision) < 0) throw Error('INVALID');
  const { destinationSlug, ...draft } = object(payload, ['title', 'city', 'summary', 'content', 'destinationSlug']);
  if (destinationSlug != null && destinationSlug !== '' && !isDestination(destinationSlug)) throw Error('INVALID');
  return { requestId, revision: Number(expectedRevision), draft,
    // Omission preserves an existing intent. Only an explicit empty value clears it.
    destination: destinationSlug === undefined ? undefined : destinationSlug || null };
}

export async function PUT(request: Request, context: Context) {
  const ctx = await apiContext(request, 'creator', true);
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  const { id } = await context.params;
  if (!uuid(id)) return failure('INVALID', 400);
  let command: ReturnType<typeof parseCommand>;
  try { command = parseCommand(await boundedBody(request)); }
  catch { return failure('INVALID', 400); }

  const { requestId, revision, destination, draft } = command;
  const { client } = ctx;
  const read = () => client.rpc('get_kinnso_guide_draft', { p_draft_id: id });
  try {
    const before = await read();
    const creating = revision === 0 && before.error?.message === 'guide_not_found';
    if (before.error && !creating) return backendFailure(before.error);
    if (!creating && before.data?.id !== id.toLowerCase()) return failure('UNAVAILABLE', 503);
    const head = creating ? 0 : before.data.revision;
    if (head !== revision && head !== revision + 1) return failure('CONFLICT', 409);

    const walk = await readWalk(client, creating ? null : id);
    if (walk.walkSupport === 'unavailable') return failure('UNAVAILABLE', 503);
    let payload = draft;
    if (walk.walkSupport === 'legacy') {
      // A partially migrated database that already supplies lineage hints is
      // not the old schema. Refuse to downgrade its existing identities.
      if (before.data?.walkStopIds) return failure('UNAVAILABLE', 503);
      const days = (draft.content as { days?: unknown } | undefined)?.days;
      if (destination !== undefined || (Array.isArray(days) && days.some(day => day?.fieldDirections !== undefined)))
        return reply({ ok: false, code: 'INVALID', reason: 'walk_unsupported', retryable: false, requestId }, 422);
      try { payload = legacyPayload(draft); }
      catch { return failure('INVALID', 400); }
    }

    const changeDestination = destination !== undefined && destination !== walk.destinationSlug;
    if (changeDestination && head === revision) {
      // The deployed writer rejects a null aggregate before any mutation.
      // Check it independently in case only the reader was installed.
      const probe = await client.rpc('save_kinnso_walk_intent', { p_guide_id: null, p_destination_slug: null });
      if (probe.error?.message !== 'invalid_walk_intent') return failure('UNAVAILABLE', 503);
      if (destination) {
        const target = await client.from('destinations').select('slug')
          .eq('slug', destination).eq('status', 'published').maybeSingle();
        if (target.error) return backendFailure(target.error);
        if (target.data?.slug !== destination) return failure('INVALID', 400);
      }
    }

    // Keep the original creator receipt, ownership, attestation and Studio guards.
    // A read of matching text alone cannot prove that this request committed.
    const result = await client.rpc('save_kinnso_guide_draft', {
      p_draft_id: id, p_expected_revision: revision, p_request_id: requestId, p_payload: payload,
    });
    if (result.error) return backendFailure(result.error);
    const receipt = result.data as GuideDraft;
    if (receipt?.id !== id.toLowerCase() || receipt.revision !== revision + 1 || !sameValue(receipt.payload, payload))
      return failure('UNAVAILABLE', 503);

    const current = await read();
    if (current.error) return backendFailure(current.error);
    const persisted = current.data as GuideDraft;
    if (persisted?.id !== receipt.id || persisted.revision !== receipt.revision ||
        !sameValue(persisted.payload, receipt.payload)) return failure('CONFLICT', 409);

    if (changeDestination) {
      // The original intent RPC has no revision or request key. A replay must
      // never write a different hint over the one now attached to the guide.
      if (head === revision) {
        try {
          await client.rpc('save_kinnso_walk_intent', { p_guide_id: id, p_destination_slug: destination });
        } catch { /* A dropped reply may have followed a committed intent. Read it back. */ }
      }
      const [after, actual] = await Promise.all([read(), readWalk(client, id)]);
      if (after.error || actual.walkSupport !== 'available') return failure('UNAVAILABLE', 503);
      if (after.data?.id !== receipt.id || after.data.revision !== receipt.revision)
        return failure('CONFLICT', 409);
      if (actual.destinationSlug !== destination) {
        return reply({ ok: false, code: 'CONFLICT', reason: 'destination_unconfirmed', retryable: false,
          requestId, savedDraft: { ...persisted, ...actual } }, 409);
      }
      walk.destinationSlug = destination;
    }
    const discard = await canDiscard(client, ctx.actor.id, persisted).catch(() => false);
    return reply({ ok: true, data: { ...persisted, ...walk, canDiscard: discard } });
  } catch { return failure('UNAVAILABLE', 503); }
}
