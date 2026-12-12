import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../lib/api/server';
import { uuid } from '../../../../lib/api/validation';
import { handoffConfigured, handoffService } from '../../../../lib/integrations/smeassistant/handoff.server';
import type { SmeHandoffAction, SmeHandoffInbox } from '../../../../lib/integrations/smeassistant/handoff-types';
import { exact, validSnapshot } from '../../../../lib/integrations/smeassistant/handoff-wire';

function validAction(value: unknown): value is SmeHandoffAction {
  return (exact(value, ['action', 'merchantId', 'branchId']) && value.action === 'issue' &&
      uuid(value.merchantId) && (value.branchId === null || uuid(value.branchId))) ||
    (exact(value, ['action', 'merchantId', 'id']) && uuid(value.merchantId) && uuid(value.id) &&
      (value.action === 'discard' || value.action === 'review' || value.action === 'revoke'));
}

async function owner(request: Request, write: boolean) {
  if (!uuid(request.headers.get('X-Kinnso-Intent-Actor'))) return { response: failure('AUTH_REQUIRED', 401) } as const;
  const context = await apiContext(request, 'merchant', write);
  if (context.response) return context;
  const query = new URL(request.url).searchParams;
  let action: SmeHandoffAction | undefined;
  if (write) {
    if (query.size || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return { response: failure('INVALID', 400) } as const;
    const body = await boundedBody(request, 4096).catch(() => null);
    if (!validAction(body)) return { response: failure('INVALID', 400) } as const;
    action = body;
  } else if (query.size !== 1) return { response: failure('INVALID', 400) } as const;

  const merchant = action?.merchantId ?? query.get('merchantId');
  if (!uuid(merchant)) return { response: failure('INVALID', 400) } as const;
  const merchantId = merchant.toLowerCase();
  const { data, error } = await context.client.rpc('get_kinnso_merchant_memberships');
  if (error) return { response: backendFailure(error) } as const;
  const membership = Array.isArray(data) && data.find(row => row?.merchantId === merchantId && row.role === 'owner');
  if (!membership || (action?.action === 'issue' && action.branchId &&
      (!Array.isArray(membership.branchIds) || !membership.branchIds.includes(action.branchId.toLowerCase()))))
    return { response: failure('FORBIDDEN', 403) } as const;
  return { ...context, merchantId, action } as const;
}

// Fail closed on a widened database projection (in particular private digests).
function inboxMatches(data: SmeHandoffInbox, actor: string, merchant: string) {
  return data?.actorId === actor && data.merchantId === merchant && typeof data.companyName === 'string' &&
    Array.isArray(data.branches) && data.branches.every(b => exact(b, ['id', 'name'])) &&
    Array.isArray(data.codes) && data.codes.every(c => exact(c,
      ['id', 'branchId', 'branchName', 'createdAt', 'expiresAt', 'usedAt', 'revokedAt'])) &&
    Array.isArray(data.receipts) && data.receipts.every(r => exact(r,
      ['id', 'branchId', 'branchName', 'receivedAt', 'reviewedAt', 'snapshot']) && validSnapshot(r.snapshot));
}

export async function GET(request: Request) {
  try {
    const context = await owner(request, false);
    if (context.response) return context.response;
    const { client, actor, merchantId } = context;
    const { data, error } = await client.rpc('kinnso_sme_inbox', { p_actor: actor.id, p_merchant: merchantId });
    if (error) return backendFailure(error);
    if (!inboxMatches(data, actor.id, merchantId)) return failure('UNAVAILABLE', 503);
    const { companyName, branches, codes, receipts } = data;
    return reply({ ok: true, data: { actorId: actor.id, merchantId, companyName,
      enabled: data.enabled === true && handoffConfigured(), branches, codes, receipts } });
  } catch { return failure('UNAVAILABLE', 503); }
}

export async function POST(request: Request) {
  try {
    const context = await owner(request, true);
    if (context.response) return context.response;
    const { client, actor, merchantId, action } = context;
    if (!action) return failure('INVALID', 400);
    if (action.action === 'issue') {
      const service = handoffService();
      if (!service) return failure('UNAVAILABLE', 503);
      const claims = await client.auth.getClaims();
      const session = claims.data?.claims.session_id;
      if (claims.error || claims.data?.claims.sub !== actor.id || !uuid(session)) return failure('AUTH_REQUIRED', 401);
      const { data, error, code } = await service.issue(actor.id, session, merchantId, action.branchId);
      if (error?.message === 'sme_limit') return failure('CONFLICT', 429);
      if (error) return backendFailure(error);
      if (!uuid(data?.id) || typeof data.expiresAt !== 'string' || !Number.isFinite(Date.parse(data.expiresAt)))
        return failure('UNAVAILABLE', 503);
      return reply({ ok: true, data: { id: data.id, code, expiresAt: data.expiresAt } });
    }
    const { data, error } = await client.rpc('kinnso_sme_manage', {
      p_actor: actor.id, p_merchant: merchantId, p_action: action.action, p_id: action.id,
    });
    if (error) return backendFailure(error);
    if (data?.id !== action.id.toLowerCase()) return failure('UNAVAILABLE', 503);
    return reply({ ok: true, data: { id: data.id } });
  } catch { return failure('UNAVAILABLE', 503); }
}
