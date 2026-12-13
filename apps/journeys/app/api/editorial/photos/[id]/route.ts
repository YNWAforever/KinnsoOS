import { failure } from '../../../../../lib/api/server';
import { uuid } from '../../../../../lib/api/validation';
import { readArchive } from '../../../../../lib/editorial/archive';
import type { Key } from '../../../../../lib/newsroom/contracts';
import { jpegResponse } from '../../../../../lib/newsroom/photos.server';
import { serviceRpc } from '../../../../../lib/newsroom/service.server';
import { onHold, parseKey } from '../../../../../lib/newsroom/validation';
import { readReleases } from '../../../../../lib/newsroom/visibility';

async function hasVisibleSource(id: string) {
  const sources = await serviceRpc('newsroom_photo_sources', { p_id: id });
  if (!Array.isArray(sources)) return false;

  // One archive snapshot per locale per request. A title or partial slug match
  // cannot stand in for the exact edition that references this photo.
  const archives = new Map<Key['locale'], Awaited<ReturnType<typeof readArchive>>>();
  for (const source of sources) {
    let ref: Key;
    try {
      ref = parseKey(source);
    } catch {
      continue;
    }
    if (onHold(ref, process.env)) continue;
    const archive = archives.get(ref.locale) ?? await readArchive(ref.locale);
    archives.set(ref.locale, archive);
    if (archive.search(ref.slug).some(row => row.locale === ref.locale && row.id === ref.category + '/' + ref.slug))
      return true;
  }
  return false;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid(id) || !readReleases(process.env)) return failure('NOT_FOUND', 404);
  try {
    if (!await hasVisibleSource(id)) return failure('NOT_FOUND', 404);
    // Recheck live status when selecting the bytes, after archive resolution.
    return jpegResponse(await serviceRpc('newsroom_photo_public', { p_id: id }));
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
