import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../lib/api/server';
import { uuid } from '../../../lib/api/validation';
import { deliveryConfigured, deliveryService } from '../../../lib/agent-connect/delivery.server';
import { hasOnlyKeys, isJsonObject } from '../../../lib/agent-connect/protocol';

async function owner(request: Request, write: boolean) {
  const intent = request.headers.get('X-Kinnso-Intent-Actor');
  if (!uuid(intent)) return { response: failure('AUTH_REQUIRED', 401) } as const;
  if (new URL(request.url).search) return { response: failure('INVALID', 400) } as const;
  return apiContext(request, 'auth', write);
}

export async function GET(request: Request) {
  try {
    const context = await owner(request, false);
    if (context.response) return context.response;
    const actorId = context.actor.id;
    const { data, error } = await context.client.rpc('kinnso_agent_inbox', { p_actor: actorId });
    if (error) return backendFailure(error);
    if (data?.actorId !== actorId || !Array.isArray(data.connections) || !Array.isArray(data.drafts))
      return failure('UNAVAILABLE', 503);
    return reply({ ok: true, data: { actorId, enabled: data.enabled === true && deliveryConfigured(),
      connections: data.connections, drafts: data.drafts } });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}

export async function POST(request: Request) {
  try {
    const context = await owner(request, true);
    if (context.response) return context.response;
    const { client, actor } = context;
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return failure('INVALID', 400);
    const body = await boundedBody(request, 4096).catch(() => null);
    if (!isJsonObject(body)) return failure('INVALID', 400);

    if (body.action === 'revoke' || body.action === 'discard') {
      if (!hasOnlyKeys(body, ['action', 'id']) || !uuid(body.id)) return failure('INVALID', 400);
      const rpc = body.action === 'revoke' ? 'kinnso_agent_revoke' : 'kinnso_agent_discard';
      const { data, error } = await client.rpc(rpc, { p_actor: actor.id, p_id: body.id });
      if (error) return backendFailure(error);
      if (data?.id !== body.id.toLowerCase()) return failure('UNAVAILABLE', 503);
      return reply({ ok: true, data: { id: data.id } });
    }

    const { label, kind } = body;
    if (body.action !== 'connect' || !hasOnlyKeys(body, ['action', 'label', 'kind']) ||
        (kind !== 'trip' && kind !== 'guide') || typeof label !== 'string' || !label.trim() ||
        Array.from(label.trim()).length > 50 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(label))
      return failure('INVALID', 400);
    if (kind === 'guide' && !actor.roles?.includes('creator')) return failure('FORBIDDEN', 403);
    const service = deliveryService();
    if (!service) return failure('UNAVAILABLE', 503);
    const claims = await client.auth.getClaims();
    const session = claims.data?.claims.session_id;
    if (claims.error || claims.data?.claims.sub !== actor.id || !uuid(session)) return failure('AUTH_REQUIRED', 401);
    const { data, error, token } = await service.issue(actor.id, session, label.trim(), kind);
    if (error?.message === 'agent_limit') return failure('CONFLICT', 429);
    if (error) return backendFailure(error);
    if (!uuid(data?.id) || typeof data.expiresAt !== 'string' || !Number.isFinite(Date.parse(data.expiresAt)))
      return failure('UNAVAILABLE', 503);
    return reply({ ok: true, data: { id: data.id, token, expiresAt: data.expiresAt } });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
