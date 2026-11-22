import {apiContext, backendFailure, boundedBody, failure, reply} from '../../../../lib/api/server';
import {object, uuid} from '../../../../lib/api/validation';
import {enabledPilotPlan} from '../../../../lib/walks/plans';
import {readPilotWalk} from '../../../../lib/walks/published-walk';
import {shopNotesEnabled} from '../../../../lib/walks/shop-notes';

export async function GET(request: Request) {
  if (!shopNotesEnabled(process.env)) return failure('NOT_FOUND', 404);
  const ctx = await apiContext(request, 'merchant');
  if (ctx.response) return ctx.response;
  const q = new URL(request.url).searchParams;
  const merchant = q.get('merchantId'), branch = q.get('branchId');
  if (!uuid(merchant) || !uuid(branch)) return failure('INVALID', 400);
  const {data, error} = await ctx.client.rpc('get_kinnso_branch_visitor_note', {p_merchant_id:merchant, p_branch_id:branch});
  if (error) return backendFailure(error);
  const previews = [];
  for (const locale of ['zh-hk','zh-tw']) {
    const plan = enabledPilotPlan(locale);
    const links: {walkId:string; stopId:string}[] = data.links;
    if (!plan || !links.some(link => link.walkId === plan.id)) continue;
    const result = await readPilotWalk(plan, process.env);
    if (result.state === 'unavailable') return failure('UNAVAILABLE', 503);
    if (result.state !== 'ready') continue;
    for (const [index, stop] of result.walk.stops.entries()) {
      if (links.some(link => link.walkId === plan.id && link.stopId === stop.id)) {
        previews.push({walkId:plan.id, stopId:stop.id, title:result.walk.title, position:index+1, name:stop.name, detail:stop.detail});
      }
    }
  }
  return reply({ok:true, data:{revision:data.revision, note:data.note, expiresAt:data.expiresAt, previews}});
}

export async function POST(request: Request) {
  if (!shopNotesEnabled(process.env)) return failure('NOT_FOUND', 404);
  const ctx = await apiContext(request, 'merchant', true);
  if (ctx.response) return ctx.response;
  try {
    const b = object(await boundedBody(request, 4096), ['merchantId','branchId','revision','requestId','note','expiresAt']);
    if (!uuid(b.merchantId) || !uuid(b.branchId) || !uuid(b.requestId) || !Number.isSafeInteger(b.revision) || Number(b.revision) < 0 ||
      !(b.note === null && b.expiresAt === null || typeof b.note === 'string' && !!b.note.trim() && b.note.length <= 480 &&
        typeof b.expiresAt === 'string' && Number.isFinite(Date.parse(b.expiresAt)))) return failure('INVALID', 400);
    const {data, error} = await ctx.client.rpc('save_kinnso_branch_visitor_note', {p_merchant_id:b.merchantId, p_branch_id:b.branchId,
      p_request_id:b.requestId, p_revision:b.revision, p_note:b.note, p_expires_at:b.expiresAt});
    return error ? backendFailure(error) : reply({ok:true, data});
  } catch { return failure('INVALID', 400); }
}
