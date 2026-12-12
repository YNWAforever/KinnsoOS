import type { SupabaseClient } from '@supabase/supabase-js';
import { uuid } from '../api/validation';

const PAGE_SIZE = 50;
const ZERO_ID = '00000000-0000-0000-0000-000000000000';
type Scope = 'creator' | 'traveller';
type Cursor = { p?: 0 | 1; c: string; i: string };
type Row = { id: string; status: string; createdAt: string };

export function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function decodeCursor(raw: string | null, scope: Scope): Cursor | null {
  if (raw === null) return null;
  try {
    if (raw.length > 256 || !/^[\w-]+$/.test(raw)) throw Error();
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!uuid(value?.i) || !validTimestamp(value.c)) throw Error();
    if (scope === 'creator' ? value.p !== 0 && value.p !== 1 : value.p !== undefined) throw Error();
    return { p: value.p, c: value.c, i: value.i.toLowerCase() };
  } catch {
    throw Error('invalid_cursor');
  }
}

type TieRow = Row & {
  guideId: string;
  guide: { title: string; creatorName: string } | null;
  startsOn: string;
  endsOn: string | null;
  partySize: number;
  message: string;
  responseNote: string | null;
};

// The deployed readers order by id ASC but use id < cursor_id. Read only the
// missing suffix of this exact timestamp via the same session's owner RLS.
// The creator RPC must have succeeded first (it also checks active status).
async function remainingTies(client: SupabaseClient, actorId: string, scope: Scope, cursor: Cursor) {
  let query = client.from('booking_requests')
    .select('id,guideId:guide_id,guide:guides(title,creatorName:creator_name),startsOn:starts_on,endsOn:ends_on,partySize:party_size,message,status,responseNote:response_note,createdAt:created_at')
    .eq(scope === 'creator' ? 'creator_id' : 'traveler_user_id', actorId)
    .eq('created_at', cursor.c).gt('id', cursor.i);
  if (scope === 'creator') query = cursor.p === 0 ? query.eq('status', 'requested') : query.neq('status', 'requested');
  const { data, error } = await query.order('id').limit(PAGE_SIZE + 1).overrideTypes<TieRow[], { merge: false }>();
  if (error || !data) throw Error('booking_read_failed');
  return data.map(({ guide, ...row }) => ({
    ...row, guideTitle: guide?.title ?? null,
    ...(scope === 'traveller' ? { creatorName: guide?.creatorName ?? null } : {}),
  }));
}

export async function bookingPage(client: SupabaseClient, actorId: string, scope: Scope, raw: string | null) {
  const cursor = decodeCursor(raw, scope);
  const creator = scope === 'creator';
  const read = async (id: string | null, limit = PAGE_SIZE) => {
    const args = { p_limit: limit, p_cursor_created_at: cursor?.c ?? null, p_cursor_id: id };
    const { data, error } = creator
      ? await client.rpc('kinnso_creator_booking_requests', { ...args, p_cursor_pending: cursor?.p ?? null })
      : await client.rpc('kinnso_my_booking_requests', args);
    if (error) throw Error(error.message);
    if (!Array.isArray(data?.items) || typeof data.hasMore !== 'boolean') throw Error('booking_read_failed');
    return data as { items: Row[]; hasMore: boolean; cursorOrder?: string };
  };

  const page = await read(cursor?.i ?? null);
  let { items, hasMore } = page;
  if (cursor && page.cursorOrder !== 'id-asc') {
    const ties = await remainingTies(client, actorId, scope, cursor);
    const sameGroup = (row: Row) => row.createdAt === cursor.c && (!creator || (row.status === 'requested' ? 0 : 1) === cursor.p);
    // The minimum UUID skips the complete tie in the deployed '<' reader,
    // even when prior siblings fill its entire result. Keep the next group.
    const older = items.some(sameGroup) ? await read(ZERO_ID) : page;
    // Payment rows are RPC-only. Reuse the authorized projection for ties
    // within the legacy RPC cap, never grant direct access to payment tables.
    const details = new Map<string, Row>();
    const withPayment = ties.slice(0, PAGE_SIZE).filter(row => !['requested', 'accepted', 'declined', 'withdrawn'].includes(row.status));
    if (withPayment.length) {
      const group = await read('ffffffff-ffff-ffff-ffff-ffffffffffff', 100);
      for (const row of group.items) if (sameGroup(row)) details.set(row.id, row);
    }
    if (!creator) {
      // A timestamp can span more than the RPC's 100-row cap. The separate
      // owner read also returns checkout information, which must stay here.
      const missing = withPayment.filter(row => !details.has(row.id));
      for (let i = 0; i < missing.length; i += 5) {
        await Promise.all(missing.slice(i, i + 5).map(async row => {
          const { data, error } = await client.rpc('kinnso_traveller_payment', { p_booking_request_id: row.id, p_payment_id: null });
          if (error?.message === 'payment_not_found' && row.status === 'completed') return;
          if (error || data?.bookingRequestId !== row.id) throw Error('booking_read_failed');
          const { paymentId, paymentStatus, amountMinor, currency, deadlineAt } = data;
          const enriched = { ...row, paymentId, paymentStatus, amountMinor, currency, deadlineAt, paymentsEnabled: data.enabled === true };
          details.set(row.id, enriched);
        }));
      }
    }
    items = [...ties.map(row => details.get(row.id) ?? row), ...older.items];
    hasMore = older.hasMore || items.length > PAGE_SIZE;
    items = items.slice(0, PAGE_SIZE);
  }
  const last = items.at(-1);
  if (hasMore && (!last || !validTimestamp(last.createdAt) || !uuid(last.id))) throw Error('booking_read_failed');
  const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({
    ...(creator ? { p: last.status === 'requested' ? 0 : 1 } : {}),
    c: last.createdAt, i: last.id,
  })).toString('base64url') : null;
  return { actorId, items, hasMore, nextCursor };
}
