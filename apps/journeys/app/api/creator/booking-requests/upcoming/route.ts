import { apiContext, failure, reply } from '../../../../../lib/api/server';

export const dynamic = 'force-dynamic';

/** Accepted trips starting within a few days, for the signed-in creator. */
export async function GET(request: Request) {
  const ctx = await apiContext(request, 'creator');
  if (ctx.response) return ctx.response;
  if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
  try {
    const response = await ctx.client.rpc('kinnso_upcoming_bookings', { p_days: 3 });
    if (response.error) throw new Error(response.error.message);
    const data = (response.data ?? {}) as { creator?: unknown[] };
    return reply({ ok: true, data: { items: Array.isArray(data.creator) ? data.creator : [] } });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
