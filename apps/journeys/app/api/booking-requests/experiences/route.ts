import { apiContext, failure, reply } from '../../../../lib/api/server';
import { uuid } from '../../../../lib/api/validation';
import { validTimestamp } from '../../../../lib/bookings/request-page';
import type { ExperienceEntry, ExperiencePage, ExperienceStatus } from '../../../../lib/bookings/experience-history';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 25;
const experienceFields = 'experiences(title,slug,city,status,published_at,merchant_profile_id)';
const identifier = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]{0,199}$/u;
type HistoryRow = {
  id: string;
  created_at: string;
  experiences: {
    title: string; slug: string; city: string; status: string;
    published_at: string | null; merchant_profile_id: string;
  } | null;
  status: ExperienceStatus;
  qty: number;
  total_amount: number;
  currency: string;
  experience_availability: { date: string } | null;
};

function entry(row: HistoryRow, merchants: Map<string, string>, saved: boolean): ExperienceEntry {
  const source = row.experiences;
  const merchant = source && merchants.get(source.merchant_profile_id);
  const visible = source && source.status === 'published' && source.published_at && merchant && identifier.test(source.slug);
  return {
    id: row.id,
    createdAt: row.created_at,
    experience: visible ? { title: source.title, slug: source.slug, city: source.city, merchant } : null,
    booking: saved ? null : {
      status: row.status, quantity: row.qty, totalAmount: row.total_amount, currency: row.currency,
      // Older or closed slots can be hidden by the availability policy.
      date: row.experience_availability?.date ?? null,
    },
  };
}

/** Owner history only. No guest/session lookup or payment identifiers. */
export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const list = search.get('list');
  if (list !== 'saved' && list !== 'bookings') return failure('INVALID', 400);
  const saved = list === 'saved';
  const ctx = await apiContext(request, saved ? 'bookmarks' : 'trips');
  if (ctx.response) return ctx.response;
  try {
    const columns = saved ? `id,created_at,${experienceFields}`
      : `id,created_at,status,qty,total_amount,currency,experience_availability(date),${experienceFields}`;
    // Left embeds retain the owner's records when a listing becomes private.
    // The explicit owner filter also constrains merchant and Ops sessions.
    let query = ctx.client.from(saved ? 'experience_saves' : 'bookings').select(columns)
      .eq('traveler_user_id', ctx.actor.id)
      .order('created_at', { ascending: false }).order('id', { ascending: true }).limit(PAGE_SIZE + 1);
    const after = search.get('after');
    if (after !== null) {
      const [createdAt, id, extra] = after.split(',');
      if (extra !== undefined || !validTimestamp(createdAt) || !uuid(id)) return failure('INVALID', 400);
      query = query.or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.gt.${id})`);
    }
    const { data, error } = await query.overrideTypes<HistoryRow[], { merge: false }>();
    if (error || !data) return failure('UNAVAILABLE', 503);
    const page = data.slice(0, PAGE_SIZE);
    const merchantIds = [...new Set(page.flatMap(({ experiences: e }) => e?.status === 'published' ? [e.merchant_profile_id] : []))];
    const merchants = new Map<string, string>();
    if (merchantIds.length) {
      const result = await ctx.client.from('merchant_public_profiles').select('id,company_name').in('id', merchantIds);
      if (result.error || !result.data) return failure('UNAVAILABLE', 503);
      for (const row of result.data) merchants.set(row.id, row.company_name);
    }
    const last = page.at(-1);
    const history: ExperiencePage = {
      actorId: ctx.actor.id, items: page.map(row => entry(row, merchants, saved)),
      nextCursor: data.length > PAGE_SIZE && last ? `${last.created_at},${last.id}` : null,
    };
    return reply({ ok: true, data: history });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}

/** Remove this particular save. A later re-save has a different id. */
export async function DELETE(request: Request) {
  const ctx = await apiContext(request, 'bookmarks', true);
  if (ctx.response) return ctx.response;
  const id = new URL(request.url).searchParams.get('id');
  if (!uuid(id) || !request.headers.has('X-Kinnso-Intent-Actor')) return failure('INVALID', 400);
  try {
    const { data, error } = await ctx.client.from('experience_saves').delete()
      .eq('traveler_user_id', ctx.actor.id).eq('id', id).select('id').maybeSingle();
    if (error) return failure('UNAVAILABLE', 503);
    if (!data) return failure('NOT_FOUND', 404);
    return reply({ ok: true, data: { id: data.id } });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
