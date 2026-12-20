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
    const locale = request.headers.get('Accept-Language') === 'zh-HK' ? 'zh-HK' : 'en';
    const prepared = await prepareGuideRequest(input, locale);
    if (prepared.status === 'invalid') return failure('INVALID', 400);
    if (prepared.status !== 'ready') return failure('UNAVAILABLE', 503);
    const result = await ctx.client.rpc('create_kinnso_agent_guide_draft', prepared.args);
    if (result.error) return backendFailure(result.error);
    const receipt = result.data;
    if (receipt?.id !== input.guideId || receipt.revision !== 1 || receipt.status !== 'draft' ||
        !sameValue(receipt.payload, prepared.args.p_payload)) return failure('UNAVAILABLE', 503);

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
