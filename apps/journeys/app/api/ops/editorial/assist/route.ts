import { apiContext, boundedBody, reply } from '../../../../../lib/api/server';
import { uuid } from '../../../../../lib/api/validation';
import { assistConfig, parseAssist, suggest } from '../../../../../lib/newsroom/assist';

function reject(code: string, status: number) {
  return reply({ ok: false, code }, status);
}

export async function POST(request: Request) {
  if (process.env.KINNSO_NEWSROOM_ENABLED !== 'true' || process.env.KINNSO_NEWSROOM_AI_ENABLED !== 'true')
    return reject('UNAVAILABLE', 503);

  const intent = request.headers.get('X-Kinnso-Intent-Actor');
  if (!uuid(intent)) return reject('AUTH_REQUIRED', 401);
  if (!request.headers.get('host') || !request.headers.get('origin')) return reject('FORBIDDEN', 403);
  if (new URL(request.url).search || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return reject('INVALID', 400);

  try {
    const ctx = await apiContext(request, 'ops', true);
    if (ctx.response) {
      const { status } = ctx.response;
      return reject(status === 401 ? 'AUTH_REQUIRED' : status === 403 ? 'FORBIDDEN' : 'UNAVAILABLE', status);
    }
    if (intent !== ctx.actor.id) return reject('AUTH_REQUIRED', 401);
    if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('ops')) return reject('FORBIDDEN', 403);

    const input = await boundedBody(request, 81_920).then(parseAssist).catch(() => null);
    if (!input) return reject('INVALID', 400);
    const config = assistConfig();
    if (!config || request.signal.aborted) return reject('UNAVAILABLE', 503);

    // Reserve before the single provider call. Even failed attempts consume quota.
    const { data, error } = await ctx.client.rpc('newsroom_ai_reserve', { p_actor: ctx.actor.id });
    if (error?.message === 'unauthenticated') return reject('AUTH_REQUIRED', 401);
    if (error?.code === '42501' || error?.message === 'forbidden') return reject('FORBIDDEN', 403);
    if (error || typeof data !== 'boolean') return reject('UNAVAILABLE', 503);
    if (!data) return reject('RATE_LIMITED', 429);

    const suggestion = await suggest(config, input, request.signal);
    if (!suggestion) return reject('UNAVAILABLE', 503);
    return reply({ ok: true, data: { suggestion } });
  } catch {
    return reject('UNAVAILABLE', 503);
  }
}
