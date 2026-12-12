import { bookingPage } from '../../../../lib/bookings/request-page';
import { apiContext, boundedBody, failure, reply } from '../../../../lib/api/server';
import { uuid } from '../../../../lib/api/validation';

export const dynamic = 'force-dynamic';

function mapError(message: string) {
  if (/creator_required|actor_required|forbidden/.test(message)) return failure('FORBIDDEN', 403);
  if (message === 'booking_not_found') return failure('NOT_FOUND', 404);
  if (/request_not_found_or_decided|trip_not_finished/.test(message)) return failure('CONFLICT', 409);
  if (/invalid_/.test(message)) return failure('INVALID', 400);
  return failure('UNAVAILABLE', 503);
}

/** Creator inbox for request-to-book inquiries. No traveller contact details are stored. */
export async function GET(request: Request) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  try {
    const search = new URL(request.url).searchParams;
    const id = search.get('id');
    if (id !== null) {
      if (!uuid(id)) return failure('INVALID', 400);
      const { data, error } = await ctx.client.rpc('kinnso_creator_booking_response_state', { p_id: id });
      if (error) throw new Error(error.message);
      return reply({ ok: true, data });
    }
    const data = await bookingPage(ctx.client, ctx.actor.id, 'creator', search.get('cursor'));
    return reply({ ok: true, data });
  } catch (error) {
    return mapError(error instanceof Error ? error.message : '');
  }
}

export async function PATCH(request: Request) {
  const ctx = await apiContext(request, 'creator', true);
  if (ctx.response) return ctx.response;
  if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  let input: unknown;
  try {
    input = await boundedBody(request, 4096);
  } catch {
    return failure('INVALID', 400);
  }
  const body = input as { id?: unknown; status?: unknown; note?: unknown } | null;
  if (!body || typeof body !== 'object') return failure('INVALID', 400);
  if (typeof body.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)) return failure('INVALID', 400);
  if (body.status !== 'accepted' && body.status !== 'declined' && body.status !== 'completed') return failure('INVALID', 400);
  if (body.note !== undefined && body.note !== null && (typeof body.note !== 'string' || body.note.length > 500)) return failure('INVALID', 400);
  try {
    const response = body.status === 'completed'
      ? await ctx.client.rpc('kinnso_creator_complete_booking', { p_id: body.id })
      : await ctx.client.rpc('kinnso_respond_booking_request', { p_id: body.id, p_status: body.status, p_note: typeof body.note === 'string' ? body.note : null });
    if (response.error) throw new Error(response.error.message);
    return reply({ ok: true, data: response.data });
  } catch (error) {
    return mapError(error instanceof Error ? error.message : '');
  }
}
