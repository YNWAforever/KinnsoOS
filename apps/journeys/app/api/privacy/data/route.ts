import { apiContext, boundedBody, failure, reply } from '../../../../lib/api/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { uuid } from '../../../../lib/api/validation';
import { capabilities } from '../../../../lib/contracts/capabilities';

export const dynamic = 'force-dynamic';

function errorCode(message: string) {
  if (/actor_required|forbidden|not_authorized/.test(message)) return 'FORBIDDEN' as const;
  if (/invalid_/.test(message)) return 'INVALID' as const;
  if (/request_not_found/.test(message)) return 'NOT_FOUND' as const;
  return 'UNAVAILABLE' as const;
}

const MAX_GUIDES = 500;
const GUIDE_BATCH = 50;
const EDITOR_PAGE = 20;
const MAX_EXPORT_BYTES = 4 * 1024 * 1024;

type Row = Record<string, unknown>;
type Metadata = { slug: string; city: string; summary: string; coverUrl: string | null; publishedAt: string | null };

function rows(value: unknown): Row[] {
  if (!Array.isArray(value) || value.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw Error('unavailable');
  }
  return value;
}

// The export RPC is owner-scoped, but runs as a definer. Intersect its IDs
// with the authenticated reader so Studio and discovery visibility still apply.
async function guideMetadata(client: SupabaseClient, owner: string, guides: Row[], signal: AbortSignal) {
  const ids = guides.map(({id}) => {
    if (!uuid(id)) throw Error('unavailable');
    return id;
  });
  if (new Set(ids).size !== ids.length) throw Error('unavailable');
  const metadata = new Map<string, Metadata>();
  for (let offset = 0; offset < ids.length; offset += GUIDE_BATCH) {
    signal.throwIfAborted();
    const batch = ids.slice(offset, offset + GUIDE_BATCH);
    const result = await client.from('guides').select('id,creator_id,slug,city,summary,cover_url,published_at')
      .eq('creator_id', owner).in('id', batch).limit(batch.length);
    if (result.error) throw Error('unavailable');
    for (const row of rows(result.data)) {
      const { id, creator_id, slug, city, summary, cover_url, published_at } = row;
      if (creator_id !== owner || !uuid(id) || !batch.includes(id)) continue;
      if (metadata.has(id) || typeof slug !== 'string' || typeof city !== 'string' ||
          typeof summary !== 'string' || (cover_url !== null && typeof cover_url !== 'string') ||
          (published_at !== null && typeof published_at !== 'string')) throw Error('unavailable');
      metadata.set(id, {slug, city, summary, coverUrl: cover_url, publishedAt: published_at});
    }
  }
  return metadata;
}

// A published row can remain visible after the right to read its newer
// Studio draft ends. This owner RPC excludes restricted drafts. Only use
// its IDs and revisions, never its fallback payload from a published version.
async function readableDrafts(client: SupabaseClient, drafts: Row[], signal: AbortSignal) {
  const remaining = new Set(drafts.map(row => row.guideId));
  const revisions = new Map<string, number>();
  let after: string | null = null;
  for (let page = 0; remaining.size > 0; page++) {
    if (page >= MAX_GUIDES / EDITOR_PAGE) throw Error('unavailable');
    signal.throwIfAborted();
    const result = await client.rpc('list_kinnso_guide_drafts', {p_after: after});
    if (result.error) throw Error('unavailable');
    const items = rows(result.data?.items);
    if (items.length > EDITOR_PAGE) throw Error('unavailable');
    let previous: string | null = after;
    for (const {id, revision} of items) {
      if (!uuid(id) || (previous !== null && id <= previous) || typeof revision !== 'number' || !Number.isSafeInteger(revision)) {
        throw Error('unavailable');
      }
      previous = id;
      if (remaining.delete(id)) revisions.set(id, revision);
    }
    const cursor: unknown = result.data.nextCursor;
    if (cursor === null) break;
    if (!uuid(cursor) || items.length !== EDITOR_PAGE || cursor !== items.at(-1)?.id) throw Error('unavailable');
    after = cursor;
  }
  return drafts.filter(({guideId, revision}) => {
    if (!uuid(guideId) || !revisions.has(guideId)) return false;
    // A concurrent edit requires a fresh export, not a mixed or partial draft.
    if (revisions.get(guideId) !== revision || !Number.isSafeInteger(revision) || Number(revision) < 1) throw Error('unavailable');
    return true;
  });
}

// Keep the old conversations separate from Spaces. They remain read-only,
// never become planner context, and are only requested by their owner.
async function previousMessages(client: SupabaseClient, owner: string, copilot: boolean, signal: AbortSignal) {
  const ownerField = copilot ? 'creator_id' : 'traveler_user_id';
  const table = copilot ? 'copilot_messages' : 'agent_messages';
  const fields = copilot ? 'creator_id,role,content,created_at,archived' : 'traveler_user_id,role,content,created_at';
  const query = client.from(table).select(fields, {count:'exact'}).eq(ownerField, owner);
  if (copilot) query.eq('archived', false);
  const result = await query.order('created_at').order('id').limit(500).abortSignal(signal);
  if (result.error || result.count === null) throw Error('unavailable');
  const items = rows(result.data);
  if (items.length !== result.count || result.count > 500) throw Error('export_limit');
  return items.map(row => {
    const {role, content, created_at} = row;
    if (row[ownerField] !== owner || (copilot && row.archived !== false) ||
        (role !== 'user' && role !== 'assistant') || typeof content !== 'string' || typeof created_at !== 'string') {
      throw Error('unavailable');
    }
    return {role, content, createdAt:created_at};
  });
}

async function exportForOwner(client: SupabaseClient, owner: string, creator: boolean, signal: AbortSignal, data: unknown) {
  if (Buffer.byteLength(JSON.stringify({ok:true, data})) > MAX_EXPORT_BYTES) return failure('INVALID', 413);
  signal.throwIfAborted();
  const current = await client.rpc('kinnso_actor');
  if (current.error || current.data?.id !== owner) return failure('AUTH_REQUIRED', 401);
  if (!Array.isArray(current.data.roles) || (creator && !current.data.roles.includes('creator'))) return failure('FORBIDDEN', 403);
  return reply({ok:true, data});
}

/** Export only the signed-in owner's requested records. */
export async function GET(request: Request) {
  const ctx = await apiContext(request, 'conversation');
  if (ctx.response) return ctx.response;
  try {
    const { client, actor } = ctx;
    if (!uuid(actor.id) || !Array.isArray(actor.roles)) return failure('FORBIDDEN', 403);
    const creator = capabilities(process.env).creator.mode === 'connected' && actor.roles.includes('creator');
    if (new URL(request.url).searchParams.get('scope') === 'previous-chats') {
      if (request.headers.get('X-Kinnso-Intent-Actor') !== actor.id) return failure('FORBIDDEN', 403);
      const travel = await previousMessages(client, actor.id, false, request.signal);
      const copilot = creator ? await previousMessages(client, actor.id, true, request.signal) : [];
      return await exportForOwner(client, actor.id, creator, request.signal, {version:1, travel, copilot});
    }
    const response = await client.rpc('kinnso_export_account_data');
    if (response.error) throw new Error(response.error.message);
    const raw = response.data;
    if (raw?.version !== 1 || !Array.isArray(raw.spaces) || !Array.isArray(raw.privacyRequests)) throw Error('unavailable');
    const owned = creator ? rows(raw.guides) : [];
    const source = creator ? raw : {spaces:raw.spaces, privacyRequests:raw.privacyRequests};
    if (owned.length > MAX_GUIDES || Buffer.byteLength(JSON.stringify(source)) > MAX_EXPORT_BYTES) return failure('INVALID', 413);
    const visible = await guideMetadata(client, actor.id, owned, request.signal);
    const guides = owned.flatMap(({id, title, status, createdAt, updatedAt, synthetic, rightsBasis, sourceCount, placeVerifiedAt}) => {
      const details = uuid(id) && visible.get(id);
      return details ? [{id, title, status, createdAt, updatedAt, synthetic, rightsBasis, sourceCount, placeVerifiedAt, ...details}] : [];
    });
    const allowed = (row: Row) => uuid(row.guideId) && visible.has(row.guideId);
    const drafts = await readableDrafts(client, creator ? rows(raw.drafts).filter(allowed) : [], request.signal);
    const attestations = creator ? rows(raw.attestations).filter(allowed) : [];
    const data = {
      exportedAt:raw.exportedAt, version:raw.version, spaces:raw.spaces, guides,
      drafts:drafts.map(({guideId, revision, payload, updatedAt})=>({guideId, revision, payload, updatedAt})),
      attestations:attestations.map(({guideId, version, rightsBasis, statement, attestedAt})=>({guideId, version, rightsBasis, statement, attestedAt})),
      privacyRequests:raw.privacyRequests,
    };
    return await exportForOwner(client, actor.id, creator, request.signal, data);
  } catch (error) {
    if (error instanceof Error && error.message === 'export_limit') return failure('INVALID', 413);
    const code = errorCode(error instanceof Error ? error.message : '');
    return failure(code, code === 'FORBIDDEN' ? 403 : code === 'INVALID' ? 400 : code === 'NOT_FOUND' ? 404 : 503);
  }
}

/** Bulk deletion of data that is safe to erase. Published guides are withdrawn
 * through the studio workflow, not deleted here; those go through the request channel. */
export async function POST(request: Request) {
  const ctx = await apiContext(request, 'conversation', true);
  if (ctx.response) return ctx.response;
  let input: unknown;
  try {
    input = await boundedBody(request, 4096);
  } catch {
    return failure('INVALID', 400);
  }
  const body = input as { scope?: unknown; confirm?: unknown } | null;
  if (!body || typeof body !== 'object') return failure('INVALID', 400);
  if (body.scope !== 'ai_conversations' && body.scope !== 'creator_drafts') return failure('INVALID', 400);
  if (body.confirm !== true) return failure('INVALID', 400);
  try {
    const client = ctx.client;
    const name = body.scope === 'ai_conversations' ? 'kinnso_delete_ai_conversations' : 'kinnso_delete_creator_drafts';
    const response = await client.rpc(name);
    if (response.error) throw new Error(response.error.message);
    return reply({ ok: true, data: { scope: body.scope, removed: response.data } });
  } catch (error) {
    const code = errorCode(error instanceof Error ? error.message : '');
    return failure(code, code === 'FORBIDDEN' ? 403 : code === 'INVALID' ? 400 : 503);
  }
}
