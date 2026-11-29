import { createSupabasePublicClient } from '@/lib/supabase/public'

export type WalkPublication = {
  id?: string
  walkId: string
  destinationSlug: string
  locale: 'zh-hk' | 'zh-tw'
  guideId: string
  guideVersion: number
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Validate the anonymous `get_kinnso_walk_publication` payload before it can decide which
 * guide an article links to. A malformed value degrades to "no publication" rather than
 * propagating backend text into the editorial card.
 */
export function walkPublication(value: unknown): WalkPublication | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (Object.keys(row).some(key => !['id', 'walkId', 'destinationSlug', 'locale', 'guideId', 'guideVersion', 'approvedAt'].includes(key))) return null
  const { id, walkId, destinationSlug, locale, guideId, guideVersion } = row
  if (id !== undefined && (typeof id !== 'string' || !uuidPattern.test(id))) return null
  if (typeof walkId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(walkId)) return null
  if (typeof destinationSlug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(destinationSlug)) return null
  if (locale !== 'zh-hk' && locale !== 'zh-tw') return null
  if (typeof guideId !== 'string' || !uuidPattern.test(guideId)) return null
  if (!Number.isSafeInteger(guideVersion) || Number(guideVersion) < 1) return null
  return { ...(id ? { id } : {}), walkId, destinationSlug, locale, guideId, guideVersion: Number(guideVersion) }
}

/** Anonymous read of the approved publication for one walk. Null when none is approved. */
export async function getApprovedWalkPublication(walkId: string): Promise<WalkPublication | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(walkId)) return null
  const supabase = createSupabasePublicClient()
  const { data, error } = await supabase.rpc('get_kinnso_walk_publication' as never, { p_walk_id: walkId } as never)
  return error ? null : walkPublication(data)
}

export type ArticleWalk = WalkPublication & { articleSlug: string; destinationName: string; guideTitle: string }

/** Validate the anonymous article -> walk payload before an article can render that walk. */
export function articleWalk(value: unknown): ArticleWalk | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (Object.keys(row).some(key => !['id', 'walkId', 'destinationSlug', 'locale', 'guideId', 'guideVersion',
    'articleSlug', 'destinationName', 'guideTitle', 'approvedAt'].includes(key))) return null
  const publication = walkPublication({
    id: row.id,
    walkId: row.walkId,
    destinationSlug: row.destinationSlug,
    locale: row.locale,
    guideId: row.guideId,
    guideVersion: row.guideVersion,
    approvedAt: row.approvedAt,
  })
  if (!publication) return null
  const { articleSlug, destinationName, guideTitle } = row
  if (typeof articleSlug !== 'string' || !/^[a-z0-9-]{1,120}$/.test(articleSlug)) return null
  if (typeof destinationName !== 'string' || !destinationName.length || destinationName.length > 200) return null
  if (typeof guideTitle !== 'string' || !guideTitle.length || guideTitle.length > 500) return null
  return { ...publication, articleSlug, destinationName, guideTitle }
}

/** Anonymous read of the approved creator walk an article names, if any. */
export async function getArticleWalk(articleSlug: string): Promise<ArticleWalk | null> {
  if (!/^[a-z0-9-]{1,120}$/.test(articleSlug)) return null
  const supabase = createSupabasePublicClient()
  const { data, error } = await supabase.rpc('get_kinnso_article_walk' as never, { p_article_slug: articleSlug } as never)
  return error ? null : articleWalk(data)
}
