import {apiContext,backendFailure,boundedBody,failure,reply} from '../../../../lib/api/server';
import {object,uuid} from '../../../../lib/api/validation';
import {enabledPilotPlans, reviewedPlan} from '../../../../lib/walks/plans';

export async function GET(request: Request) {
  const ctx = await apiContext(request, 'ops');
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
  const [walks, metrics] = await Promise.all([
    ctx.client.rpc('get_kinnso_ops_walks'),
    ctx.client.rpc('get_kinnso_walk_metrics', {p_day: new Date().toISOString().slice(0, 10)}),
  ]);
  if (walks.error) return backendFailure(walks.error);
  if (metrics.error) return backendFailure(metrics.error);
  // Readiness also names the reviewed route this deployment knows about.
  const data = walks.data as {publications?:{walkId:string}[]};
  const publications = (data.publications ?? []).map(row => {
    const plan = reviewedPlan(row.walkId);
    return {...row, reviewed: plan ? {title:plan.title, articleSlug:plan.slug, demo:Boolean(plan.demo)} : null};
  });
  return reply({ok:true, data:{...data, publications,
    reviewedWalks:enabledPilotPlans().map(plan => ({walkId:plan.id, title:plan.title, articleSlug:plan.slug, locale:plan.locale,
      destinationSlug:plan.destinationSlug, stops:plan.stops.length, demo:Boolean(plan.demo)})),
    metrics:metrics.data}});
}

export async function POST(request: Request) {
  const ctx = await apiContext(request, 'ops', true);
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
  try {
    const body = object(await boundedBody(request, 4096), ['requestId','command']);
    if (!uuid(body.requestId)) return failure('INVALID', 400);
    const command = object(body.command, ['type','walkId','destinationSlug','locale','guideId','guideVersion','reason','articleSlug']);
    const {data, error} = await ctx.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:body.requestId, p_command:command});
    return error ? backendFailure(error) : reply({ok:true, data});
  } catch { return failure('INVALID', 400); }
}
