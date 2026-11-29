import {apiContext, backendFailure, boundedBody, failure, reply} from '../../../../lib/api/server';
import {object, uuid} from '../../../../lib/api/validation';
import {shopNotesEnabled} from '../../../../lib/walks/shop-notes';
import {noteHistoryRows, noteTiming} from '../../../../lib/walks/merchant-stops';
import {branchNoteFields, linkedWalkPreviews, maxOptionPage, merchantWalkOptions, type BranchNoteFields}
  from '../../../../lib/walks/merchant-walk-options';

export async function GET(request: Request) {
  if (!shopNotesEnabled(process.env)) return failure('NOT_FOUND', 404);
  const ctx = await apiContext(request, 'merchant');
  if (ctx.response) return ctx.response;
  const q = new URL(request.url).searchParams;
  const merchant = q.get('merchantId');
  if (!uuid(merchant)) return failure('INVALID', 400);

  // The linking picker. It is loaded only while a branch is choosing a stop, and it never
  // resolves the whole catalogue: one bounded page is read per request.
  if (q.get('options') === '1') {
    const branch = q.get('branchId');
    if (!uuid(branch)) return failure('INVALID', 400);
    const destination = q.get('destination');
    if (destination !== null && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(destination)) return failure('INVALID', 400);
    const limit = q.get('limit') === null ? 5 : Number(q.get('limit'));
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxOptionPage) return failure('INVALID', 400);
    const cursor = q.get('cursor');
    if (cursor !== null && !/^[a-z0-9-]{1,80}$/.test(cursor)) return failure('INVALID', 400);
    // Authorise the caller for this branch. The read resolves no walk on its own.
    const access = await ctx.client.rpc('get_kinnso_branch_visitor_note', {p_merchant_id:merchant, p_branch_id:branch});
    if (access.error) return backendFailure(access.error);
    return reply({ok:true, data:await merchantWalkOptions({destination, cursor, limit}, process.env)});
  }

  // One bounded summary for the whole branch list, so a route read is not multiplied by
  // every branch and walk in the dashboard.
  const branchIds = q.get('branchIds');
  if (branchIds !== null) {
    const ids = branchIds.split(',');
    if (!ids.length || ids.length > 50 || ids.some(id => !uuid(id))) return failure('INVALID', 400);
    const reads = await Promise.all(ids.map(branchId =>
      ctx.client.rpc('get_kinnso_branch_visitor_note', {p_merchant_id:merchant, p_branch_id:branchId})));
    const notes: BranchNoteFields[] = [];
    for (const read of reads) {
      if (read.error) return backendFailure(read.error);
      const note = branchNoteFields(read.data);
      if (!note) return failure('UNAVAILABLE', 503);
      notes.push(note);
    }
    const {previews, unavailable} = await linkedWalkPreviews(notes.flatMap(note => note.links), process.env);
    return reply({ok:true, data:{branches: ids.map((branchId, index) => {
      const note = notes[index];
      const link = note.links[0] ?? null;
      const preview = link ? previews.find(item => item.walkId === link.walkId && item.stopId === link.stopId) ?? null : null;
      return {branchId, revision:note.revision, note:note.note, expiresAt:note.expiresAt,
        link:link && {walkId:link.walkId, stopId:link.stopId},
        preview:preview && {walkId:preview.walkId, stopId:preview.stopId, title:preview.title, name:preview.name},
        unavailable:Boolean(link && unavailable.includes(link.walkId))};
    })}});
  }

  // One branch for the editor. Only the walks it links are resolved.
  const branch = q.get('branchId');
  if (!uuid(branch)) return failure('INVALID', 400);
  const [noteResult, historyResult] = await Promise.all([
    ctx.client.rpc('get_kinnso_branch_visitor_note', {p_merchant_id:merchant, p_branch_id:branch}),
    ctx.client.rpc('get_kinnso_walk_note_history', {p_merchant_id:merchant, p_branch_id:branch}),
  ]);
  if (noteResult.error) return backendFailure(noteResult.error);
  if (historyResult.error) return backendFailure(historyResult.error);
  const history = noteHistoryRows((historyResult.data as {history?: unknown} | null)?.history);
  if (!history) return failure('UNAVAILABLE', 503);
  const note = branchNoteFields(noteResult.data);
  if (!note) return failure('UNAVAILABLE', 503);
  const {previews, unavailable} = await linkedWalkPreviews(note.links, process.env);
  return reply({ok:true, data:{revision:note.revision, note:note.note, expiresAt:note.expiresAt, history,
    timing:noteTiming(history), previews, link:note.links[0] ?? null, unavailable}});
}

export async function POST(request: Request) {
  if (!shopNotesEnabled(process.env)) return failure('NOT_FOUND', 404);
  const ctx = await apiContext(request, 'merchant', true);
  if (ctx.response) return ctx.response;
  try {
    const b = object(await boundedBody(request, 4096), ['merchantId','branchId','requestId','revision','note','expiresAt','walkId','stopId','unlink']);
    if (!uuid(b.merchantId) || !uuid(b.branchId) || !uuid(b.requestId)) return failure('INVALID', 400);
    if (b.walkId !== undefined || b.stopId !== undefined || b.unlink !== undefined) {
      const unlinking = b.unlink === true && b.walkId === undefined && b.stopId === undefined && b.revision === undefined && b.note === undefined;
      const linking = typeof b.walkId === 'string' && typeof b.stopId === 'string' && b.unlink === undefined &&
        b.revision === undefined && b.note === undefined && /^[A-Za-z0-9-]{1,80}$/.test(b.walkId) && /^[A-Za-z0-9:._-]{1,200}$/.test(b.stopId);
      if (!unlinking && !linking) return failure('INVALID', 400);
      const {data, error} = unlinking
        ? await ctx.client.rpc('unlink_kinnso_walk_shop_stop', {p_merchant_id:b.merchantId, p_branch_id:b.branchId, p_request_id:b.requestId})
        : await ctx.client.rpc('link_kinnso_walk_shop_stop', {p_merchant_id:b.merchantId, p_branch_id:b.branchId, p_request_id:b.requestId,
          p_walk_id:b.walkId, p_stop_id:b.stopId});
      return error ? backendFailure(error) : reply({ok:true, data});
    }
    if (!Number.isSafeInteger(b.revision) || Number(b.revision) < 0 ||
      !(b.note === null && b.expiresAt === null || typeof b.note === 'string' && !!b.note.trim() && b.note.length <= 480 &&
        typeof b.expiresAt === 'string' && Number.isFinite(Date.parse(b.expiresAt)))) return failure('INVALID', 400);
    const {data, error} = await ctx.client.rpc('save_kinnso_branch_visitor_note', {p_merchant_id:b.merchantId, p_branch_id:b.branchId,
      p_request_id:b.requestId, p_revision:b.revision, p_note:b.note, p_expires_at:b.expiresAt});
    return error ? backendFailure(error) : reply({ok:true, data});
  } catch { return failure('INVALID', 400); }
}
