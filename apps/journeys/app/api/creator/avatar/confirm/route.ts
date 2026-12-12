import sharp from 'sharp';
import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../../lib/api/server';
import { object, uuid } from '../../../../../lib/api/validation';
import { backendTarget } from '../../../../../lib/contracts/capabilities';
import { AVATAR_BUCKET, AVATAR_MAX_BYTES, avatarFinalPath, avatarPathOwnedBy, avatarPublicUrl, avatarSourceOwnedBy } from '../../../../../lib/creators/avatar';

export const runtime = 'nodejs';

function looksLikeImage(bytes: Buffer): boolean {
  if (bytes.length < 12) return false;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return true;
  return bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
}

export async function POST(request: Request) {
  const ctx = await apiContext(request, 'creator', true);
  if (ctx.response) return ctx.response;
  const target = backendTarget(process.env);
  if (!target) return failure('UNAVAILABLE', 503);
  let body: Record<string, unknown>;
  try {
    body = object(await boundedBody(request, 4096), ['path', 'requestId']);
  } catch {
    return failure('INVALID', 400);
  }
  if (typeof body.path !== 'string' || !avatarSourceOwnedBy(body.path, ctx.actor.id) || !uuid(body.requestId)) return failure('INVALID', 400);

  const bucket = ctx.client.storage.from(AVATAR_BUCKET);
  const source = await bucket.download(body.path);
  if (source.error) return failure('INVALID', 400);
  const original = Buffer.from(await source.data.arrayBuffer());
  if (original.length > AVATAR_MAX_BYTES || !looksLikeImage(original)) return failure('INVALID', 400);

  let normalized: Buffer;
  try {
    normalized = await sharp(original, { limitInputPixels: 16_000_000 }).rotate().resize(512, 512, { fit: 'cover' }).webp({ quality: 82 }).toBuffer();
  } catch {
    return failure('INVALID', 400);
  }

  const finalPath = avatarFinalPath(body.path);
  const uploaded = await bucket.upload(finalPath, normalized, { contentType: 'image/webp', upsert: true });
  if (uploaded.error) return failure('UNAVAILABLE', 503);

  const result = await ctx.client.rpc('set_kinnso_creator_avatar', {
    p_request_id: body.requestId,
    p_avatar_path: finalPath,
  });
  if (result.error) {
    await bucket.remove([finalPath]).catch(() => undefined);
    return backendFailure(result.error);
  }

  const previous = typeof result.data?.previousPath === 'string' && avatarPathOwnedBy(result.data.previousPath, ctx.actor.id) ? result.data.previousPath : null;
  const cleanup = [body.path];
  if (previous && previous !== finalPath) cleanup.push(previous);
  await bucket.remove(cleanup).catch(() => undefined);

  return reply({ ok: true, data: { avatarUrl: avatarPublicUrl(target.origin, finalPath), path: finalPath } });
}
