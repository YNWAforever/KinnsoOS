import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { z } from 'zod'
import { createSupabaseServiceClient } from '@/lib/supabase/service'

const intentId = z.string().regex(/^pi_[A-Za-z0-9_-]{1,252}$/)
const checkoutEvent = z.object({
  id: z.string().regex(/^evt_[A-Za-z0-9_-]{1,251}$/),
  livemode: z.boolean(),
  data: z.object({
    object: z.object({
      id: z.string().regex(/^cs_[A-Za-z0-9_-]{1,252}$/),
      mode: z.literal('payment').optional(),
      status: z.literal('complete').optional(),
      payment_status: z.enum(['paid', 'unpaid', 'no_payment_required']),
      payment_intent: intentId.or(z.object({ id: intentId }).transform(intent => intent.id)).nullish(),
      amount_total: z.number().int().safe().nonnegative().nullish(),
      currency: z.string().regex(/^[a-z]{3}$/i).nullish(),
    }),
  }),
})

function retry(eventId: string) {
  console.error('[stripe:webhook] event processing failed', { eventId })
  return NextResponse.json({ ok: false, error: 'confirmation failed' }, { status: 500 })
}

export async function POST(req: Request) {
  const signature = req.headers.get('stripe-signature')
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET
  if (!signature || !webhookSecret) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  let event: Stripe.Event
  try {
    event = Stripe.webhooks.constructEvent(await req.text(), signature, webhookSecret)
  } catch {
    console.error('[stripe:webhook] signature verification failed')
    return NextResponse.json({ ok: false, error: 'invalid signature' }, { status: 400 })
  }

  if (!event || typeof event.type !== 'string') {
    return NextResponse.json({ ok: false, error: 'invalid event' }, { status: 400 })
  }
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') {
    return NextResponse.json({ ok: true })
  }
  const mode = event.data?.object?.mode
  if (mode === 'setup' || mode === 'subscription') return NextResponse.json({ ok: true })

  const parsed = checkoutEvent.safeParse(event)
  if (!parsed.success) return NextResponse.json({ ok: false, error: 'invalid event' }, { status: 400 })
  const session = parsed.data.data.object
  try {
    const { data, error } = await createSupabaseServiceClient().rpc('ingest_stripe_booking_event', {
      p_event_id: event.id,
      p_event_type: event.type,
      p_livemode: event.livemode,
      p_checkout_session_id: session.id,
      p_payment_status: session.payment_status,
      p_payment_intent_id: session.payment_intent ?? null,
      p_amount_total: session.amount_total ?? null,
      p_currency: session.currency?.toUpperCase() ?? null,
    })
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return retry(event.id)
    if (data.outcome === 'event_conflict') {
      console.error('[stripe:webhook] conflicting event facts', { eventId: event.id })
      return NextResponse.json({ ok: false, error: 'event conflict' }, { status: 409 })
    }
    if (typeof data.replayed !== 'boolean') return retry(event.id)
    if (session.payment_status !== 'paid') {
      return data.outcome === 'ignored' ? NextResponse.json({ ok: true }) : retry(event.id)
    }
    if (data.outcome === 'payment_exception') {
      if (typeof data.reason !== 'string' || !/^[a-z_]{1,64}$/.test(data.reason)) return retry(event.id)
      if (!data.replayed) console.error('[stripe:webhook] paid booking requires manual reconciliation', {
        eventId: event.id, sessionId: session.id, reason: data.reason,
      })
    } else if (data.outcome !== 'confirmed' && data.outcome !== 'already_processed') {
      return retry(event.id)
    }
    return NextResponse.json({ ok: true })
  } catch {
    return retry(event.id)
  }
}
