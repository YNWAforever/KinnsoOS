import type { SupabaseClient } from '@supabase/supabase-js';
import type { GuideDraft } from '../../../../../../lib/creators/contracts';
import type { GuideSnapshot } from '../../../../../../lib/contracts/trips';
import { sameValue } from '../../../../../../lib/studio/contracts';

export type Publication = { draft: GuideDraft; snapshot: GuideSnapshot };

/** Check actual authored fields. Public stop IDs are version-specific and a
 * migrated publisher can add walk lineage to an unkeyed legacy stop. */
function matches(draft: GuideDraft, live: GuideSnapshot) {
  const { title, city, summary, content } = draft.payload;
  return draft.title === title && draft.city === city && draft.summary === summary &&
    live.title === title && content?.days?.length > 0 && live.days?.length === content.days.length &&
    content.days.every((day, i) => {
      const published = live.days[i];
      return published.offset === day.offset && published.title === day.title &&
        sameValue(day.fieldDirections, published.fieldDirections) && day.stops.length > 0 &&
        day.stops.length === published.stops.length && day.stops.every((stop, j) => {
          const target = published.stops[j];
          return target.title === stop.title && target.description === stop.description &&
            target.placeId === stop.placeId && target.startMinuteOfDay === stop.startMinuteOfDay &&
            target.durationMinutes === stop.durationMinutes && (!stop.walkStopId || target.walkStopId === stop.walkStopId);
        });
    });
}

/** The old publisher tests the revision before looking up the receipt.
 * A conflict can establish the current version, never the original request ID. */
export async function readManualPublication(client: SupabaseClient, id: string, actor: string, expected: number) {
  const [owner, visible, rights] = await Promise.all([
    client.rpc('get_kinnso_guide_draft', { p_draft_id: id }),
    client.rpc('kinnso_guide', { p_guide_id: id }),
    client.rpc('kinnso_creator_guide_honesty', { p_guide_id: id }),
  ]);
  if (owner.error || visible.error || rights.error) {
    if (owner.error?.message === 'guide_not_found' || visible.error?.message === 'guide_not_found') return null;
    return undefined;
  }
  const draft = owner.data as GuideDraft;
  const snapshot = visible.data as GuideSnapshot;
  const attestation = rights.data;
  if (draft?.id !== id || draft.studio || draft.status !== 'published' || draft.sourceChanged ||
      draft.revision !== expected + 1 || !(draft.publishedVersion > 0) ||
      snapshot?.kind !== 'itinerary' || snapshot.id !== id || snapshot.version !== draft.publishedVersion ||
      snapshot.creator?.id !== actor || attestation?.id !== id || attestation.published !== true ||
      attestation.draftRevision !== draft.revision || attestation.latestAttestedVersion !== snapshot.version ||
      !attestation.attestedAt || !['attested', 'verified'].includes(attestation.status) ||
      !matches(draft, snapshot)) return null;
  // These HTTP reads are separate transactions. A save or withdrawal can
  // complete while the public snapshot and its attestation are being fetched.
  const latest = await client.rpc('get_kinnso_guide_draft', { p_draft_id: id });
  if (latest.error) return undefined;
  if (!sameValue(latest.data, draft)) return null;
  return { draft, snapshot };
}

export function samePublication(receipt: Publication, checked: Publication) {
  return receipt.draft?.id === checked.draft.id && receipt.draft.revision === checked.draft.revision &&
    receipt.draft.status === 'published' && receipt.draft.title === checked.draft.title &&
    receipt.draft.city === checked.draft.city && receipt.draft.summary === checked.draft.summary &&
    receipt.draft.publishedVersion === checked.draft.publishedVersion &&
    sameValue(receipt.draft.payload, checked.draft.payload) && sameValue(receipt.snapshot, checked.snapshot);
}
