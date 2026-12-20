import {parseGuideRequest, prepareGuideRequest} from '../../../../lib/agent-connect/guide-proposal.server';
import {apiContext, backendFailure, boundedBody, failure, reply} from '../../../../lib/api/server';
import {sameValue} from '../../../../lib/studio/contracts';

export async function POST(request: Request) {
  const ctx = await apiContext(request, 'creator', true, {observe: false});
  if (ctx.response) return ctx.response;
  if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);

  let input: ReturnType<typeof parseGuideRequest>;
  try {
    input = parseGuideRequest(await boundedBody(request, 65536));
  } catch {
    return failure('INVALID', 400);
  }

  try {
    // A committed creation is confirmed by request identity, never by repeating
    // a live Place lookup that can fail or return a renamed translated label.
    const resolved = await ctx.client.rpc('resolve_kinnso_agent_guide_proposal_receipt', {
      p_guide_id: input.guideId, p_request_id: input.requestId,
      p_proposal: input.draft, p_associations: input.associations, p_stop_ids: input.stopIds,
    });
    if (resolved.error) return backendFailure(resolved.error);
    if (resolved.data === undefined) return failure('UNAVAILABLE', 503);
    let receipt = resolved.data;
    let expectedPayload: unknown;
    if (receipt === null) {
      const locale = request.headers.get('Accept-Language') === 'zh-HK' ? 'zh-HK' : 'en';
      const prepared = await prepareGuideRequest(input, locale);
      if (prepared.status === 'invalid') return failure('INVALID', 400);
      if (prepared.status !== 'ready') return failure('UNAVAILABLE', 503);
      const result = await ctx.client.rpc('create_kinnso_agent_guide_draft', prepared.args);
      if (result.error) return backendFailure(result.error);
      receipt = result.data;
      expectedPayload = prepared.args.p_payload;
    }
    const days = receipt?.payload?.content?.days;
    const stops = days?.[0]?.stops;
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || receipt.id !== input.guideId ||
        receipt.revision !== 1 || receipt.status !== 'draft' || !receipt.payload ||
        typeof receipt.payload !== 'object' || Array.isArray(receipt.payload) ||
        !Array.isArray(days) || days.length !== 1 || !Array.isArray(stops) || stops.length !== input.stopIds.length ||
        input.stopIds.some((id, index) => stops[index]?.walkStopId !== id) ||
        (expectedPayload !== undefined && !sameValue(receipt.payload, expectedPayload)))
      return failure('UNAVAILABLE', 503);

    const current = await ctx.client.rpc('get_kinnso_guide_draft', {p_draft_id: input.guideId});
    if (current.error) return backendFailure(current.error);
    const draft = current.data;
    if (draft?.id !== input.guideId || !draft.payload || !Number.isSafeInteger(draft.revision) || draft.revision < 1 ||
        (draft.revision === 1 && !sameValue(draft.payload, receipt.payload))) return failure('UNAVAILABLE', 503);
    return reply({ok: true, data: {id: input.guideId}});
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
