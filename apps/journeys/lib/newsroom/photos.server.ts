import { apiContext, backendFailure, failure, reply } from '../api/server';
import { uuid } from '../api/validation';
import type { Photo } from './contracts';

export async function photoContext(request: Request, write: boolean, preview = false) {
  if (process.env.KINNSO_NEWSROOM_ENABLED !== 'true') return { response: failure('NOT_FOUND', 404) } as const;
  const ctx = await apiContext(request, 'ops', write);
  if (ctx.response) return ctx;
  const intent = request.headers.get('X-Kinnso-Intent-Actor');
  if ((!preview || intent !== null) && intent !== ctx.actor.id)
    return { response: failure('AUTH_REQUIRED', 401) } as const;
  if (!Array.isArray(ctx.actor.roles) || !ctx.actor.roles.includes('ops'))
    return { response: failure('FORBIDDEN', 403) } as const;
  const active = await ctx.client.rpc('is_active_ops');
  if (active.error) return { response: backendFailure(active.error) } as const;
  if (active.data !== true) return { response: failure('FORBIDDEN', 403) } as const;
  return ctx;
}

// Only send the shared contract, even if an RPC grows additional private fields.
function photo(value: unknown): Photo {
  if (!value || typeof value !== 'object') throw new Error('Invalid photo');
  const { id, filename, credit, source, license, width, height, updatedAt, retired } = value as Photo;
  if (!uuid(id) || ![filename, credit, source, license, updatedAt].every(v => typeof v === 'string' && v) ||
    ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 2400) ||
    typeof retired !== 'boolean') throw new Error('Invalid photo');
  return { id, filename, credit, source, license, width, height, updatedAt, retired };
}

export function photoReply(data: unknown, list = false) {
  if (list && !Array.isArray(data)) throw new Error('Invalid photo list');
  return reply({ ok: true, data: Array.isArray(data) && list ? data.map(photo) : photo(data) });
}

export function jpegResponse(value: unknown) {
  if (typeof value !== 'string' || value.length > 1_333_336 || !value.startsWith('/9j/'))
    return failure('NOT_FOUND', 404);
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < 32 || bytes.length > 1_000_000 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9 ||
    bytes.toString('base64') !== value) return failure('NOT_FOUND', 404);
  return new Response(bytes, { headers: {
    'Content-Type': 'image/jpeg', 'Content-Length': String(bytes.length),
    'Cache-Control': 'private, no-store', 'Vary': 'Cookie', 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  } });
}
