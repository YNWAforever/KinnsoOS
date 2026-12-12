// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import type { Dna } from '@kinnso/scan'

afterEach(cleanup)

const rpc = vi.fn()
vi.mock('@/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({ rpc }),
}))

import { DnaReviewForm } from '@/components/onboarding/DnaReviewForm'
import en from '@/lib/i18n/messages/en'
const t = en.dna

const draft: Dna = {
  bio: 'Travel creator in HK',
  niches: ['travel'],
  content_pillars: ['guides'],
  tone: ['warm'],
  audience: { top_geos: ['HK'], top_locales: ['zh-HK'] },
  platforms: [{ platform: 'instagram', followers: 1000, avg_engagement: 2.5, post_cadence: 'weekly', verified: false }],
  languages: ['zh-HK', 'en'],
}

const receipt = { creatorId: 'c1', creatorStatus: 'active', dnaStatus: 'published', final: draft }

beforeEach(() => {
  rpc.mockReset().mockImplementation((_name, { p_final }) =>
    Promise.resolve({ data: { ...receipt, final: p_final }, error: null }),
  )
})

describe('DnaReviewForm', () => {
  it('renders the draft bio and read-only platform with unverified badge', () => {
    render(<DnaReviewForm creatorId="c1" draft={draft} thin={false} t={t} onPublished={vi.fn()} />)
    expect(screen.getByLabelText(t.bio)).toHaveValue('Travel creator in HK')
    expect(screen.getByText(/instagram/i)).toBeTruthy()
    expect(screen.getByText(t.unverified)).toBeTruthy()
  })

  it('shows the thin notice when thin', () => {
    render(<DnaReviewForm creatorId="c1" draft={draft} thin={true} t={t} onPublished={vi.fn()} />)
    expect(screen.getByText(t.thinNotice)).toBeTruthy()
  })

  it('publishes the edited DNA and unchanged scan signals in one account-scoped command', async () => {
    const onPublished = vi.fn()
    render(<DnaReviewForm creatorId="c1" draft={draft} thin={false} t={t} onPublished={onPublished} />)
    fireEvent.change(screen.getByLabelText(t.bio), { target: { value: 'Updated bio' } })
    fireEvent.change(screen.getByLabelText(t.niches), { target: { value: 'travel, food' } })
    fireEvent.change(screen.getByLabelText(t.topGeos), { target: { value: 'Japan, Hong Kong' } })
    fireEvent.change(screen.getByLabelText(t.topLocales), { target: { value: 'en, ja' } })
    fireEvent.click(screen.getByRole('button', { name: t.publish }))

    const final = {
      ...draft, bio: 'Updated bio', niches: ['travel', 'food'],
      audience: { top_geos: ['Japan', 'Hong Kong'], top_locales: ['en', 'ja'] },
    }
    await waitFor(() => expect(onPublished).toHaveBeenCalledExactlyOnceWith(final))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('publish_reviewed_creator_dna', {
      p_creator_id: 'c1', p_request_id: expect.any(String), p_final: final,
    })
  })

  it.each([
    ['missing receipt', null],
    ['other creator', { ...receipt, creatorId: 'c2' }],
    ['inactive account', { ...receipt, creatorStatus: 'onboarding' }],
    ['unpublished DNA', { ...receipt, dnaStatus: 'draft' }],
    ['invalid persisted final', { ...receipt, final: {} }],
    ['different reviewed content', { ...receipt, final: { ...draft, bio: 'Previous bio' } }],
  ])('keeps the review open for a %s', async (_reason, data) => {
    rpc.mockResolvedValueOnce({ data, error: null })
    const onPublished = vi.fn()
    render(<DnaReviewForm creatorId="c1" draft={draft} thin={false} t={t} onPublished={onPublished} />)
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
    expect(await screen.findByRole('alert')).toHaveTextContent(t.publishFailed)
    expect(onPublished).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: t.publish })).toBeEnabled()
  })

  it('retains the edits and request ID when retrying an uncertain response', async () => {
    rpc.mockRejectedValueOnce(new Error('connection interrupted'))
    const onPublished = vi.fn()
    render(<DnaReviewForm creatorId="c1" draft={draft} thin={false} t={t} onPublished={onPublished} />)
    fireEvent.change(screen.getByLabelText(t.bio), { target: { value: 'My review' } })
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
    expect(await screen.findByRole('alert')).toHaveTextContent(t.publishFailed)
    expect(onPublished).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
    await waitFor(() => expect(onPublished).toHaveBeenCalledOnce())
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0])
  })

  it('keeps the review open on a rejected command and sends a new request ID after an edit', async () => {
    rpc.mockResolvedValueOnce({ error: { message: 'invalid_profile' }, data: null })
    const onPublished = vi.fn()
    render(<DnaReviewForm creatorId="c1" draft={draft} thin={false} t={t} onPublished={onPublished} />)
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid_profile')
    expect(onPublished).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(t.bio), { target: { value: 'Revised' } })
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
    await waitFor(() => expect(onPublished).toHaveBeenCalledOnce())
    expect(rpc.mock.calls[1][1].p_request_id).not.toBe(rpc.mock.calls[0][1].p_request_id)
  })

  it('rejects invalid platform data before making a request', () => {
    const onPublished = vi.fn()
    const invalid = { ...draft, platforms: [{ ...draft.platforms[0], followers: -1 }] }
    render(<DnaReviewForm creatorId="c1" draft={invalid} thin={false} t={t} onPublished={onPublished} />)
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
    expect(screen.getByText(t.invalid)).toBeVisible()
    expect(rpc).not.toHaveBeenCalled()
    expect(onPublished).not.toHaveBeenCalled()
  })

  it('can publish a thin scan with an empty bio', async () => {
    const onPublished = vi.fn()
    render(<DnaReviewForm creatorId="c1" draft={{ ...draft, bio: '' }} thin={true} t={t} onPublished={onPublished} />)
    fireEvent.click(screen.getByRole('button', { name: t.publish }))
    await waitFor(() => expect(onPublished).toHaveBeenCalledOnce())
  })
})
