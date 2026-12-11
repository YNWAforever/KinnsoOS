import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../lib/api/server';
import { object, uuid } from '../../../../lib/api/validation';
import { resumeStep, type JobSnapshot } from '../../../../lib/creators/progress';
import { emptyProfile } from '../../../../lib/creators/contracts';
import { creatorAvatarUrl } from '../../../../lib/creators/avatar';
import { backendTarget } from '../../../../lib/contracts/capabilities';
export async function GET(request: Request) {
 const ctx = await apiContext(request, 'creator'); if (ctx.response) return ctx.response;
 const results = await Promise.all([
  ctx.client.from('creators').select('status,display_name,handle,public_profile,avatar_path').eq('id', ctx.actor.id).maybeSingle(),
  ctx.client.from('creator_scan_jobs').select('id,status').eq('creator_id', ctx.actor.id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1),
  ctx.client.from('creator_social_handles').select('platform,handle').eq('creator_id', ctx.actor.id),
  ctx.client.from('creator_dna').select('final,ai_draft,manual_draft').eq('creator_id', ctx.actor.id).maybeSingle(),
 ]);
 const error = results.find(r => r.error)?.error; if (error) return backendFailure(error);
 const creator = results[0].data;
 const status = creator?.status ?? null;
 if (status && !['onboarding', 'active'].includes(status)) return failure('FORBIDDEN', 403);
 const job = (results[1].data?.[0] ?? null) as JobSnapshot | null;
 const handles = results[2].data ?? [];
 const dna = results[3].data;
 const source = dna?.manual_draft ?? dna?.final ?? dna?.ai_draft ?? {};
 const profile = emptyProfile();
 profile.bio = typeof source.bio === 'string' ? source.bio.slice(0, 4000) : '';
 for (const key of ['niches', 'content_pillars', 'tone', 'languages'] as const) profile[key] = Array.isArray(source[key]) ? source[key].filter((s: unknown) => typeof s === 'string').slice(0, 20).map((s: string) => s.slice(0, 120)) : [];
 const profilePublished = creator?.public_profile != null;
 return reply({ ok: true, data: {
  step: resumeStep(status, job, handles.length),
  jobId: job?.id ?? null, jobStatus: job?.status ?? null, retryable: job?.status === 'failed',
  handles, profile,
  displayName: typeof creator?.display_name === 'string' ? creator.display_name : '',
  handle: typeof creator?.handle === 'string' ? creator.handle : '',
  profileReady: Boolean(dna?.manual_draft ?? dna?.final ?? dna?.ai_draft),
  profilePublished, scanAvailable: false,
  avatarUrl: creatorAvatarUrl(backendTarget(process.env)?.origin ?? '', creator?.avatar_path),
 } });
}
export async function POST(request: Request) {
 const ctx = await apiContext(request, 'creator', true); if (ctx.response) return ctx.response;
 try {
  const body = object(await boundedBody(request, 20000), ['action', 'requestId', 'profile', 'displayName', 'handle', 'confirmed']);
  if (!uuid(body.requestId)) return failure('INVALID', 400);
  if (body.action === 'complete') {
   const result = await ctx.client.rpc('complete_kinnso_creator_setup', { p_request_id: body.requestId });
   return result.error ? backendFailure(result.error) : reply({ ok: true, data: result.data });
  }
  if (body.action === 'save' || body.action === 'publish') {
   if (typeof body.displayName !== 'string' || body.displayName.length > 80 || typeof body.handle !== 'string' || body.handle.length > 40) return failure('INVALID', 400);
   const profile = object(body.profile, ['bio', 'niches', 'content_pillars', 'tone', 'languages']);
   const name = body.action === 'save' ? 'save_kinnso_creator_profile' : 'publish_kinnso_creator_profile';
   const result = await ctx.client.rpc(name, { p_request_id: body.requestId, p_display_name: body.displayName, p_handle: body.handle, p_profile: profile });
   return result.error ? backendFailure(result.error) : reply({ ok: true, data: result.data });
  }
  if (body.action === null || body.action === undefined) {
   if (body.confirmed !== true) return failure('INVALID', 400);
   const result = await ctx.client.rpc('confirm_kinnso_creator_profile', { p_request_id: body.requestId, p_profile: body.profile, p_confirmed: true });
   return result.error ? backendFailure(result.error) : reply({ ok: true, data: result.data });
  }
  return failure('INVALID', 400);
 } catch { return failure('INVALID', 400); }
}
