import { describe, expect, it } from 'vitest'
import { articleWalk, walkPublication } from '@/lib/walks/publication'

const publication = { id: '33333333-3333-4333-8333-333333333333', walkId: 'west-kowloon-waterfront',
  destinationSlug: 'west-kowloon', locale: 'zh-hk', guideId: '11111111-1111-4111-8111-111111111111', guideVersion: 2 }

describe('walk publication payload validation', () => {
  it('accepts the approval identity and keeps it available to the editorial reader', () => {
    expect(walkPublication(publication)).toEqual(publication)
  })

  it('rejects a malformed approval identity rather than linking the wrong revision', () => {
    expect(walkPublication({ ...publication, id: 'not-a-uuid' })).toBeNull()
  })

  it('still accepts the article payload that has no approval identity', () => {
    expect(articleWalk({ ...publication, articleSlug: 'creator-article-demo', destinationName: 'West Kowloon',
      guideTitle: 'Harbour walk' })).toMatchObject({ walkId: publication.walkId })
  })

  it('rejects unknown fields', () => {
    expect(walkPublication({ ...publication, extra: true })).toBeNull()
  })
})
