import type { SupabaseClient } from '@supabase/supabase-js';
import { object, uuid } from '../../../../lib/api/validation';
import type { DraftPayload, GuideDraft, WalkSupport } from '../../../../lib/creators/contracts';

const slugPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/;
export const isDestination = (slug: unknown): slug is string =>
  typeof slug === 'string' && slugPattern.test(slug);

type Intent = { walkSupport: WalkSupport; destinationSlug?: string | null };

/** A null guide ID is the installed reader's non-mutating capability probe.
 * Only a missing reader identifies the pre-walk deployment. A timeout, denied
 * request or invalid reply must never be interpreted as an empty destination. */
export async function readWalk(client: SupabaseClient, id: string | null): Promise<Intent> {
  try {
    const { data, error } = await client.rpc('get_kinnso_walk_intent', { p_guide_id: id });
    if (error?.code === 'PGRST202' && /\bget_kinnso_walk_intent\b/.test(error.message))
      return { walkSupport: 'legacy', destinationSlug: null };
    if (!error && (data?.destinationSlug === null || isDestination(data?.destinationSlug)))
      return { walkSupport: 'available', destinationSlug: data.destinationSlug };
  } catch { /* The owner can still read the authored content. */ }
  return { walkSupport: 'unavailable' };
}

/** Preserve the original Studio handoff markers for the guarded SQL wrapper.
 * The legacy domain validator sees only the five authored stop fields.
 * Never remove unknown keys, authored directions, or malformed identities. */
export function legacyPayload(payload: Record<string, unknown>): DraftPayload {
  const content = object(payload.content, ['days']);
  if (!Array.isArray(content.days)) throw Error('INVALID');
  const seen = new Set<string>();
  const days = content.days.map(value => {
    const day = object(value, ['offset', 'title', 'stops']);
    if (!Array.isArray(day.stops)) throw Error('INVALID');
    const stops = day.stops.map(value => {
      const { walkStopId, ...stop } = object(value, [
        'title', 'description', 'placeId', 'startMinuteOfDay', 'durationMinutes', 'studioBlockId', 'walkStopId',
      ]);
      if (walkStopId !== undefined) {
        if (!uuid(walkStopId) || walkStopId !== walkStopId.toLowerCase() || seen.has(walkStopId)) throw Error('INVALID');
        seen.add(walkStopId);
      }
      return stop;
    });
    return { ...day, stops };
  });
  return { ...payload, content: { days } } as DraftPayload;
}

export async function canDiscard(client: SupabaseClient, actorId: string, draft: GuideDraft) {
  if (draft.status !== 'draft' || draft.publishedVersion !== 0 || !(draft.revision > 0) || draft.studio) return false;
  // A previous summary-only publication has no version. Its published_at
  // survives unpublish, but is absent from the draft RPC projection.
  const { data, error } = await client.from('guides').select('id,status,published_at')
    .eq('id', draft.id).eq('creator_id', actorId).maybeSingle();
  return !error && data?.id === draft.id && data.status === 'draft' && data.published_at === null;
}
