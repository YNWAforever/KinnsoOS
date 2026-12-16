import { apiContext, backendFailure, failure, reply } from '../../../../lib/api/server';
import { parsePilotInterestLanguage } from '../../../../lib/pilot-interest/contracts.ts';
import { activePilotInterestNotice, readOpsPilotInterest } from '../../../../lib/pilot-interest/repository.ts';

function parseQuery(params: URLSearchParams) {
  for (const key of params.keys()) {
    if (!['language', 'limit', 'offset'].includes(key) || params.getAll(key).length !== 1) return null;
  }

  const language = parsePilotInterestLanguage(params.get('language'));
  if (params.has('language') && !language) return null;
  const rawLimit = params.get('limit') ?? '25';
  const rawOffset = params.get('offset') ?? '0';
  if (!/^\d+$/.test(rawLimit) || !/^\d+$/.test(rawOffset)) return null;
  const limit = Number(rawLimit);
  const offset = Number(rawOffset);
  if (limit < 1 || limit > 50 || offset > 2147483647) return null;
  return { language, limit, offset };
}

export async function GET(request: Request) {
  try {
    const ctx = await apiContext(request, 'ops', false, { observe: false });
    if (ctx.response) return ctx.response;
    if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
    const notice = activePilotInterestNotice();
    if (!notice) return failure('UNAVAILABLE', 503);
    const query = parseQuery(new URL(request.url).searchParams);
    if (!query) return failure('INVALID', 400);

    const result = await readOpsPilotInterest(ctx.actor.id, query, notice);
    if (result.error) return backendFailure(result.error);
    return reply({ ok: true, data: result.data });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
