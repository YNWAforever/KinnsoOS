import {confirmedJourney} from '../../../lib/journey-flow/write';
import { bookingPage } from '../../../lib/bookings/request-page';
import { apiContext, boundedBody, failure, reply } from '../../../lib/api/server';
import { uuid } from '../../../lib/api/validation';

export const dynamic = 'force-dynamic';

function bookingDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function mapError(message: string) {
  if (message === 'idempotency_conflict') return failure('CONFLICT', 409);
  if (/guide_not_found|booking_not_found/.test(message)) return failure('NOT_FOUND', 404);
  if (/rate_limited/.test(message)) return failure('UNAVAILABLE', 429);
  const reasons = new Map([['dates_unavailable', 'dates-unavailable'], ['creator_unavailable', 'creator-unavailable'], ['synthetic_guide', 'guide-unavailable']]);
  const reason = reasons.get(message);
  if (reason) return reply({ ok: false, code: 'INVALID', reason, retryable: false, requestId: crypto.randomUUID() }, 400);
  if (/invalid_|self_request/.test(message)) return failure('INVALID', 400);
  if (/actor_required|forbidden/.test(message)) return failure('FORBIDDEN', 403);
  return failure('UNAVAILABLE', 503);
}

/** Submit a request to book a published guide. Request-only: no payment, no confirmation. */
export async function POST(request: Request) {
  const ctx = await apiContext(request, 'trips', true);
  if (ctx.response) return ctx.response;
  let input: unknown;
  try {
    input = await boundedBody(request, 8192);
  } catch {
    return failure('INVALID', 400);
  }
  const body = input as { requestId?: unknown; guideId?: unknown; startsOn?: unknown; endsOn?: unknown; partySize?: unknown; message?: unknown } | null;
  if (!body || typeof body !== 'object' || !uuid(body.guideId)) return failure('INVALID', 400);
  const requestId = body.requestId;
  if (requestId !== undefined && !uuid(requestId)) return failure('INVALID', 400);
  if (!bookingDate(body.startsOn)) return failure('INVALID', 400);
  if (body.endsOn !== undefined && body.endsOn !== null && !bookingDate(body.endsOn)) return failure('INVALID', 400);
  if (typeof body.partySize !== 'number' || !Number.isInteger(body.partySize) || body.partySize < 1 || body.partySize > 20) return failure('INVALID', 400);
  if (body.message !== undefined && (typeof body.message !== 'string' || body.message.length > 1000)) return failure('INVALID', 400);
  try {
    const args = {
      p_guide_id: body.guideId,
      p_starts_on: body.startsOn,
      p_ends_on: typeof body.endsOn === 'string' ? body.endsOn : null,
      p_party_size: body.partySize,
      p_message: typeof body.message === 'string' ? body.message : '',
    };
    const response = requestId
      ? await ctx.client.rpc('kinnso_request_booking_once', { ...args, p_request_id: requestId })
      : await ctx.client.rpc('kinnso_request_booking', args);
    if (response.error) throw new Error(response.error.message);
    const receipt = response.data;
    // The replay RPC can return a later lifecycle state for the same request.
    const statuses = ['requested','accepted','declined','withdrawn','completed','awaiting_payment','paid','payment_expired','refunded'];
    const guideId = uuid(receipt?.id) && uuid(receipt.guideId) && statuses.includes(receipt.status)
      && receipt.guideId.toLowerCase() === body.guideId.toLowerCase()
      ? receipt.guideId : undefined;
    const measurement = await confirmedJourney(request, 'booking_interest', guideId ? receipt.id : undefined, {bookingGuideId:guideId});
    return reply({ ok: true, data: receipt, ...measurement }, 201);
  } catch (error) {
    return mapError(error instanceof Error ? error.message : '');
  }
}

/** Traveller's own booking requests. */
export async function GET(request: Request) {
  const ctx = await apiContext(request, 'trips');
  if (ctx.response) return ctx.response;
  try {
    const data = await bookingPage(ctx.client, ctx.actor.id, 'traveller', new URL(request.url).searchParams.get('cursor'));
    return reply({ ok: true, data });
  } catch (error) {
    return mapError(error instanceof Error ? error.message : '');
  }
}
