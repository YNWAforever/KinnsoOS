// @vitest-environment node
import { randomUUID } from 'node:crypto'
import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rpcMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({ rpc: rpcMock }),
}))

import { POST } from '@/app/api/stripe/webhook/route'

const secret = randomUUID()
const session = {
  id: 'cs_123', mode: 'payment', status: 'complete', payment_status: 'paid',
  payment_intent: 'pi_123', amount_total: 24000, currency: 'hkd',
  customer_email: 'private@example.invalid', metadata: { internal: 'private metadata' },
}
const event = {
  id: 'evt_checkout', type: 'checkout.session.completed', livemode: false,
  data: { object: session },
}
const facts = {
  p_event_id: event.id, p_event_type: event.type, p_livemode: false,
  p_checkout_session_id: session.id, p_payment_status: 'paid',
  p_payment_intent_id: session.payment_intent, p_amount_total: session.amount_total, p_currency: 'HKD',
}

function makeRequest(input: unknown = event, signingSecret: string | null = secret) {
  const body = JSON.stringify(input, null, 2)
  const signature = signingSecret && Stripe.webhooks.generateTestHeaderString({ payload: body, secret: signingSecret })
  return new Request('http://localhost/api/stripe/webhook', {
    method: 'POST',
    headers: signature ? { 'stripe-signature': signature } : {},
    body,
  })
}

beforeEach(() => {
  vi.stubEnv('STRIPE_SECRET_KEY', undefined)
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', secret)
  vi.stubEnv('BOOKING_LIVE', 'false')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rpcMock.mockReset().mockResolvedValue({ data: { outcome: 'confirmed', replayed: false }, error: null })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/stripe/webhook', () => {
  it('does not touch the inbox without a signature or signing secret', async () => {
    expect((await POST(makeRequest(event, null))).status).toBe(401)
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '')
    expect((await POST(makeRequest())).status).toBe(401)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('verifies the raw bytes before writing and does not log the rejected payload', async () => {
    expect((await POST(makeRequest(event, randomUUID()))).status).toBe(400)
    expect(rpcMock).not.toHaveBeenCalled()
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('private@example.invalid')
  })

  it('uses one atomic RPC for signed payment facts with checkout off and no Stripe API key', async () => {
    expect((await POST(makeRequest())).status).toBe(200)
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('ingest_stripe_booking_event', facts)
  })

  it('records an unpaid completion separately from the delayed payment with an expanded intent', async () => {
    const unpaid = { ...session, payment_status: 'unpaid', payment_intent: null }
    const paid = { ...session, payment_intent: { id: session.payment_intent, metadata: { internal: true } } }
    rpcMock.mockResolvedValueOnce({ data: { outcome: 'ignored', replayed: false }, error: null })
    expect((await POST(makeRequest({ ...event, data: { object: unpaid } }))).status).toBe(200)
    const delayed = { ...event, id: 'evt_async', type: 'checkout.session.async_payment_succeeded', data: { object: paid } }
    expect((await POST(makeRequest(delayed))).status).toBe(200)
    expect(rpcMock).toHaveBeenNthCalledWith(1, 'ingest_stripe_booking_event', {
      ...facts, p_payment_status: 'unpaid', p_payment_intent_id: null,
    })
    expect(rpcMock).toHaveBeenNthCalledWith(2, 'ingest_stripe_booking_event', {
      ...facts, p_event_id: delayed.id, p_event_type: delayed.type,
    })
  })

  it('forwards missing provider totals as null for the Stage 1 hold, never inferring them', async () => {
    const missing = { ...session, amount_total: null, currency: undefined }
    rpcMock.mockResolvedValueOnce({ data: { outcome: 'payment_exception', reason: 'payment_details_missing', replayed: false }, error: null })
    expect((await POST(makeRequest({ ...event, data: { object: missing } }))).status).toBe(200)
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('ingest_stripe_booking_event', {
      ...facts, p_amount_total: null, p_currency: null,
    })
  })

  it('does not silently acknowledge a paid event without a PaymentIntent', async () => {
    rpcMock.mockResolvedValueOnce({ data: { outcome: 'failed', reason: 'missing_payment_intent', replayed: false }, error: null })
    const missing = { ...session, payment_intent: null }
    expect((await POST(makeRequest({ ...event, data: { object: missing } }))).status).toBe(500)
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('ingest_stripe_booking_event', {
      ...facts, p_payment_intent_id: null,
    })
  })

  it.each([
    { id: undefined }, { id: ' ' }, { id: 'evt_' + 'x'.repeat(256) }, { livemode: 'false' }, { data: null },
    ...[{ id: '' }, { payment_intent: {} }, { amount_total: 12.5 }, { amount_total: -1 },
      { amount_total: Number.MAX_SAFE_INTEGER + 1 }, { currency: 'hkd,usd' }, { payment_status: 'unknown' }]
      .map(patch => ({ data: { object: { ...session, ...patch } } })),
  ])('rejects a malformed signed Checkout event before writing (%#)', async patch => {
    expect((await POST(makeRequest({ ...event, ...patch }))).status).toBe(400)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it.each([
    { outcome: 'confirmed', replayed: true },
    { outcome: 'already_processed', replayed: false },
    { outcome: 'payment_exception', reason: 'capacity_exhausted', replayed: true },
  ])('acknowledges durable no-ops without another alert (%j)', async data => {
    rpcMock.mockResolvedValueOnce({ data, error: null })
    expect((await POST(makeRequest())).status).toBe(200)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('alerts once on a newly recorded capacity exception', async () => {
    rpcMock.mockResolvedValueOnce({ data: { outcome: 'payment_exception', reason: 'capacity_exhausted', replayed: false }, error: null })
    expect((await POST(makeRequest())).status).toBe(200)
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      '[stripe:webhook] paid booking requires manual reconciliation',
      { eventId: event.id, sessionId: session.id, reason: 'capacity_exhausted' },
    )
  })

  it('does not acknowledge a reused event ID with incompatible payment facts', async () => {
    rpcMock.mockResolvedValueOnce({ data: { outcome: 'event_conflict' }, error: null })
    expect((await POST(makeRequest())).status).toBe(409)
  })

  it.each([null, {}, { outcome: 'confirmed' }, { outcome: 'ignored', replayed: false },
    { outcome: 'pending', replayed: false }, { outcome: 'failed', replayed: false, reason: 'booking_not_found' },
  ])('returns 500 if no terminal result is known for a paid event (%j)', async data => {
    rpcMock.mockResolvedValueOnce({ data, error: null })
    expect((await POST(makeRequest())).status).toBe(500)
  })

  it('allows Stripe to retry on RPC failure or lost acknowledgement without logging internals', async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'internal details' } })
      .mockRejectedValueOnce(new Error('internal details'))
    expect((await POST(makeRequest())).status).toBe(500)
    expect((await POST(makeRequest())).status).toBe(500)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('internal details')
  })

  it('ignores unrelated event types and non-payment checkouts', async () => {
    expect((await POST(makeRequest({ ...event, type: 'payment_intent.created' }))).status).toBe(200)
    expect((await POST(makeRequest({ ...event, data: { object: { ...session, mode: 'subscription' } } }))).status).toBe(200)
    expect(rpcMock).not.toHaveBeenCalled()
  })
})
