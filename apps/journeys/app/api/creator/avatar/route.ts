import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../lib/api/server';
import { object } from '../../../../lib/api/validation';
import { AVATAR_BUCKET, AVATAR_MAX_BYTES, avatarSourcePath } from '../../../../lib/creators/avatar';

export const runtime = 'nodejs';

const MIME_EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export async function POST(request: Request) {
  const ctx = await apiContext(request, 'creator', true);
  if (ctx.response) return ctx.response;
  try {
    const body = object(await boundedBody(request, 4096), ['mime', 'size']);
    if (typeof body.mime !== 'string' || !Object.hasOwn(MIME_EXTENSION, body.mime)) return failure('INVALID', 400);
    if (!Number.isSafeInteger(body.size) || (body.size as number) < 1 || (body.size as number) > AVATAR_MAX_BYTES) return failure('INVALID', 400);
    const path = avatarSourcePath(ctx.actor.id, crypto.randomUUID());
    const signed = await ctx.client.storage.from(AVATAR_BUCKET).createSignedUploadUrl(path);
    if (signed.error) return failure('UNAVAILABLE', 503);
    return reply({ ok: true, data: { path, uploadUrl: signed.data.signedUrl } });
  } catch {
    return failure('INVALID', 400);
  }
}

export async function DELETE(request: Request) {
  const ctx = await apiContext(request, 'creator', true);
  if (ctx.response) return ctx.response;
  const result = await ctx.client.rpc('set_kinnso_creator_avatar', {
    p_request_id: crypto.randomUUID(),
    p_avatar_path: null,
  });
  if (result.error) return backendFailure(result.error);
  const previous = typeof result.data?.previousPath === 'string' ? result.data.previousPath : null;
  if (previous) await ctx.client.storage.from(AVATAR_BUCKET).remove([previous]).catch(() => undefined);
  return reply({ ok: true, data: { avatarUrl: null } });
}
