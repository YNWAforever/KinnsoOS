import { apiContext, backendFailure, failure, reply } from '../../../../lib/api/server';
import { uuid } from '../../../../lib/api/validation';
import { readWalk } from './guide-storage';
type Cursor = { updatedAt: string; id: string };
function decodeCursor(value: string): Cursor | null {
 try {
  const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const row = parsed as Record<string, unknown>;
  if (typeof row.updatedAt !== 'string' || typeof row.id !== 'string' || !uuid(row.id) || !Number.isFinite(Date.parse(row.updatedAt))) return null;
  return { updatedAt: row.updatedAt, id: row.id };
 } catch { return null; }
}
function encodeCursor(value: unknown): string | null {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
 const row = value as Record<string, unknown>;
 if (typeof row.updatedAt !== 'string' || typeof row.id !== 'string' || !uuid(row.id) || !Number.isFinite(Date.parse(row.updatedAt))) return null;
 return Buffer.from(JSON.stringify({ updatedAt: row.updatedAt, id: row.id })).toString('base64url');
}
export async function GET(request: Request) {
 const ctx = await apiContext(request, 'creator'); if (ctx.response) return ctx.response;
 if (!ctx.actor.roles.includes('creator')) return failure('FORBIDDEN', 403);
 const params = new URL(request.url).searchParams;
 if (params.get('capabilities') === 'walk') {
  const { walkSupport } = await readWalk(ctx.client, null);
  return reply({ ok: true, data: { walkSupport } });
 }
 const after = params.get('after');
 const cursor = after ? decodeCursor(after) : null;
 if (after && !cursor) return failure('INVALID', 400);
 const result = await ctx.client.rpc('list_kinnso_creator_guides', {
  p_after_at: cursor?.updatedAt ?? null,
  p_after_id: cursor?.id ?? null,
 });
 if (result.error) return backendFailure(result.error);
 const data = result.data as { items?: unknown; nextCursor?: unknown } | null;
 const nextCursor = data?.nextCursor == null ? null : encodeCursor(data.nextCursor);
 if (data?.nextCursor != null && !nextCursor) return failure('UNAVAILABLE', 503);
 return reply({ ok: true, data: { items: data?.items ?? [], nextCursor } });
}
