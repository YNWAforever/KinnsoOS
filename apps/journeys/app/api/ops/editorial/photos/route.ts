import { backendFailure, boundedBody, failure } from '../../../../../lib/api/server';
import { uuid } from '../../../../../lib/api/validation';
import { photoRights, photoUpload } from '../../../../../lib/newsroom/photo-upload.server';
import { photoContext, photoReply } from '../../../../../lib/newsroom/photos.server';
import { serviceRpc } from '../../../../../lib/newsroom/service.server';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const ctx = await photoContext(request, true);
    if (ctx.response) return ctx.response;
    const claims = await ctx.client.auth.getClaims();
    const session = claims.data?.claims.session_id;
    if (claims.error || claims.data?.claims.sub !== ctx.actor.id || !uuid(session))
      return failure('AUTH_REQUIRED', 401);
    const upload = await photoUpload(request).catch(() => null);
    if (!upload) return failure('INVALID', 400);
    return photoReply(await serviceRpc('newsroom_photo_upload', {
      p_actor: ctx.actor.id, p_session: session, ...upload,
    }));
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}

async function library(request: Request, action: 'list'|'edit'|'retire') {
  try {
    const ctx = await photoContext(request, action !== 'list');
    if (ctx.response) return ctx.response;
    const input: Record<string, unknown> = {};
    if (action !== 'list') {
      const ids = new URL(request.url).searchParams.getAll('id');
      if (ids.length !== 1 || !uuid(ids[0])) return failure('INVALID', 400);
      input.id = ids[0];
    }
    if (action === 'edit') {
      try {
        Object.assign(input, photoRights(await boundedBody(request, 8192)));
      } catch {
        return failure('INVALID', 400);
      }
    }
    const { data, error } = await ctx.client.rpc('newsroom_photo_ops', { p_action: action, p_input: input });
    if (error?.message === 'photo_in_use') return failure('CONFLICT', 409);
    if (error?.message === 'photo_not_found') return failure('NOT_FOUND', 404);
    if (error) return backendFailure(error);
    return photoReply(data, action === 'list');
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}

export async function GET(request: Request) { return library(request, 'list'); }
export async function PATCH(request: Request) { return library(request, 'edit'); }
export async function DELETE(request: Request) { return library(request, 'retire'); }
