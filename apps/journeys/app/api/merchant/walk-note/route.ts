import {apiContext, backendFailure, boundedBody, failure, reply} from '../../../../lib/api/server';
import {object, uuid} from '../../../../lib/api/validation';
import {enabledPilotPlan} from '../../../../lib/walks/plans';
import {readPilotWalk} from '../../../../lib/walks/published-walk';
import {shopNotesEnabled} from '../../../../lib/walks/shop-notes';
import {noteHistoryRows} from '../../../../lib/walks/merchant-stops';

type Link = {walkId:string; stopId:string};

export async function GET(request: Request) {
  if (!shopNotesEnabled(process.env)) return failure('NOT_FOUND', 404);
  const ctx = await apiContext(request, 'merchant');
  if (ctx.response) return ctx.response;
  const q = new URL(request.url).searchParams;
  const merchant = q.get('merchantId'), branch = q.get('branchId');
  if (!uuid(merchant) || !uuid(branch)) return failure('INVALID', 400);
  const [noteResult, historyResult] = await Promise.all([
    ctx.client.rpc('get_kinnso_branch_visitor_note', {p_merchant_id:merchant, p_branch_id:branch}),
    ctx.client.rpc('get_kinnso_walk_note_history', {p_merchant_id:merchant, p_branch_id:branch}),
  ]);
  if (noteResult.error) return backendFailure(noteResult.error);
  if (historyResult.error) return backendFailure(historyResult.error);
  const history = noteHistoryRows((historyResult.data as {history?: unknown} | null)?.history);
  if (!history) return failure('UNAVAILABLE', 503);
  const data = noteResult.data;
  const links: Link[] = data.links;
  const walks = [], previews = [];
  for (const locale of ['zh-hk','zh-tw']) {
    const plan = enabledPilotPlan(locale);
    if (!plan) continue;
    const result = await readPilotWalk(plan, process.env);
    if (result.state === 'unavailable') return failure('UNAVAILABLE', 503);
    if (result.state !== 'ready') continue;
    const stops = result.walk.stops.map((stop, index) => ({
      stop, index,
      // Approved routes rename stops to snapshot identities; the reviewed stop id stays the link key.
      reviewedId: stop.reviewedId ?? (plan.stops[index]?.name === stop.name ? plan.stops[index].id : null),
    }));
    walks.push({walkId:plan.id, title:result.walk.title, stops:stops.map(entry => ({id:entry.reviewedId ?? entry.stop.id, name:entry.stop.name}))});
    for (const entry of stops) {
      const link = links.find(candidate => candidate.walkId === plan.id &&
        (candidate.stopId === entry.stop.id || candidate.stopId === entry.reviewedId));
      if (link) previews.push({walkId:plan.id, stopId:link.stopId, title:result.walk.title, position:entry.index+1, name:entry.stop.name, detail:entry.stop.detail});
    }
  }
  return reply({ok:true, data:{revision:data.revision, note:data.note, expiresAt:data.expiresAt, history,
    previews, link:links[0] ?? null, available:walks}});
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
