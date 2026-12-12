import { uuid } from '../../../../lib/api/validation';
import { handoffService, rawBody } from '../../../../lib/integrations/smeassistant/handoff.server';
import { plain, validMessage } from '../../../../lib/integrations/smeassistant/handoff-wire';

const headers = { 'Cache-Control': 'private, no-store' };

function reject(status = 503, code = 'UNAVAILABLE') {
  return Response.json({ ok: false, code }, { status, headers });
}

function rejectedByDatabase(message: string) {
  switch (message) {
    // Only signed preview/delivery reach this mapper. Never distinguish
    // unknown codes from expired, revoked or changed destinations.
    case 'forbidden': return reject(410, 'GONE');
    case 'invalid_snapshot': return reject(400, 'INVALID');
    case 'idempotency_conflict': return reject(409, 'CONFLICT');
    case 'sme_limit': return reject(429, 'LIMIT');
    default: return reject();
  }
}

export async function POST(request: Request) {
  try {
    if (new URL(request.url).search || request.headers.has('cookie') || request.headers.has('authorization') ||
        request.headers.has('content-encoding') ||
        request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return reject(400, 'INVALID');
    const service = handoffService();
    if (!service) return reject();
    const raw = await rawBody(request).catch(() => null);
    if (!raw) return reject(400, 'INVALID');
    if (!service.authentic(request.headers, raw)) return reject(401, 'AUTH_REQUIRED');
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    } catch { return reject(400, 'INVALID'); }
    if (!validMessage(body)) return reject(400, 'INVALID');

    if (body.action === 'preview') {
      const { data, error } = await service.preview(body.codeHash);
      if (error) return rejectedByDatabase(error.message);
      if (!plain(data?.recipient, 200) || (data.branch !== null && !plain(data.branch, 120)) ||
          typeof data.expiresAt !== 'string' || !Number.isFinite(Date.parse(data.expiresAt))) return reject();
      const { recipient, branch, expiresAt } = data;
      return Response.json({ ok: true, data: { recipient, branch, expiresAt } }, { headers });
    }
    const { data, error } = await service.deliver(body.codeHash, body.snapshot);
    if (error) return rejectedByDatabase(error.message);
    if (!uuid(data)) return reject();
    return Response.json({ ok: true, data: { receiptId: data } }, { headers });
  } catch { return reject(); }
}
