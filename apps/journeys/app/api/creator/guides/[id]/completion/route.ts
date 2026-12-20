import {isDeepStrictEqual} from 'node:util';
import {apiContext, backendFailure, failure, reply} from '../../../../../../lib/api/server';
import {uuid} from '../../../../../../lib/api/validation';
import type {GuideCompletionSheet} from '../../../../../../lib/guide-completion/contracts';
import {readCompletionSheet, readCompletionWrite} from '../../../../../../lib/guide-completion/server';

type GuideContext = {params: Promise<{id: string}>};

function rpcFailure(status: number, error: {message: string; code: string}, confirming = false) {
  if (status === 401) return failure('AUTH_REQUIRED', 401);
  if (status === 403) return failure('FORBIDDEN', 403);
  const response = backendFailure(error);
  if (confirming && response.status !== 401 && response.status !== 403) return failure('UNAVAILABLE', 503);
  return response;
}

async function completion(request: Request, context: GuideContext, write: boolean) {
  try {
    const ctx = await apiContext(request, 'creator', write, {observe: false});
    if (ctx.response) return ctx.response;
    if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
    const {id} = await context.params;
    if (!uuid(id)) return failure('INVALID', 400);
    const guideId = id.toLowerCase();

    let intended: GuideCompletionSheet | undefined;
    let saved: GuideCompletionSheet | null = null;
    if (write) {
      const input = await readCompletionWrite(request);
      if (!input) return failure('INVALID', 400);
      const {expectedRevision, requestId, items, dismissedImportStops} = input;
      const result = await ctx.client.rpc('save_kinnso_guide_completion', {
        p_guide_id: guideId, p_expected_revision: expectedRevision, p_request_id: requestId,
        p_items: items, p_dismissed_import_stops: dismissedImportStops,
      });
      if (result.error) return rpcFailure(result.status, result.error);
      intended = {revision: expectedRevision + 1, items, dismissedImportStops};
      saved = readCompletionSheet(result.data, guideId);
    }

    const result = await ctx.client.rpc('get_kinnso_guide_completion', {p_guide_id: guideId});
    if (result.error) return rpcFailure(result.status, result.error, write);
    const sheet = readCompletionSheet(result.data, guideId);
    if (!sheet || (write && (!isDeepStrictEqual(saved, intended) || !isDeepStrictEqual(saved, sheet)))) {
      return failure('UNAVAILABLE', 503);
    }
    return reply({ok: true, data: {guideId, ...sheet}});
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}

export function GET(request: Request, context: GuideContext) {
  return completion(request, context, false);
}

export function PUT(request: Request, context: GuideContext) {
  return completion(request, context, true);
}
