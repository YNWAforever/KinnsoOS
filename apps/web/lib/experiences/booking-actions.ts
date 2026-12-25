// apps/web/lib/experiences/booking-actions.ts
'use server'

import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getExperienceById } from '@/lib/experiences/public-queries'
import { listMyBookingPilotSlots } from '@/lib/experiences/booking-pilot'
import { validateCheckoutInput, type CheckoutValidationErrors } from '@/lib/experiences/booking-validation'
import {
  ALLOWED_SOURCE_SURFACES,
  type BookingSourceSurface,
  type CreateCheckoutSessionInput,
} from '@/lib/experiences/booking-types'
import { getGuideBySlug } from '@/lib/guides/queries'
import { getStripeClient, toStripeAmount } from '@/lib/stripe/client'
import { checkServerRateLimit } from '@/lib/http/server-rate-limit'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import type { Locale } from '@/lib/i18n/config'
import { resolveConfiguredProductState } from '@/lib/product-state'

type ActionFailure = { ok: false; errors: CheckoutValidationErrors }
type ActionResult<T extends Record<string, unknown> = Record<string, never>> =
  | ({ ok: true } & T)
  | ActionFailure

const formError = (message: string): ActionFailure => ({ ok: false, errors: { form: [message] } })

type CheckoutReservation = {
  bookingId: string
  expiresAt: number
  unitAmount: number
  totalAmount: number
  currency: string
}

function parseReservation(value: unknown): CheckoutReservation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (typeof row.bookingId !== 'string' || !row.bookingId) return null
  if (typeof row.expiresAt !== 'number' || !Number.isSafeInteger(row.expiresAt)) return null
  if (typeof row.unitAmount !== 'number' || !Number.isFinite(row.unitAmount) || row.unitAmount < 0) return null
  if (typeof row.totalAmount !== 'number' || !Number.isFinite(row.totalAmount) || row.totalAmount < 0) return null
  if (typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency)) return null
  return {
    bookingId: row.bookingId,
    expiresAt: row.expiresAt,
    unitAmount: row.unitAmount,
    totalAmount: row.totalAmount,
    currency: row.currency,
  }
}

function reservationError(message: string | undefined): string {
  if (message?.includes('not_enough_spots')) return 'Not enough spots left for that date'
  if (message?.includes('availability_unavailable')) return 'That date is no longer available'
  if (message?.includes('experience_unavailable')) return 'Experience not found'
  return 'Something went wrong. Please try again.'
}

async function releaseReservation(service: ReturnType<typeof createSupabaseServiceClient>, bookingId: string) {
  try {
    const { error } = await service.rpc('release_booking_reservation', { p_booking_id: bookingId })
    if (error) console.error('[experiences:booking] reservation release failed', bookingId)
  } catch {
    console.error('[experiences:booking] reservation release failed', bookingId)
  }
}

async function discardStripeSession(
  stripe: ReturnType<typeof getStripeClient>,
  service: ReturnType<typeof createSupabaseServiceClient>,
  bookingId: string,
  sessionId: string,
) {
  try {
    await stripe.checkout.sessions.expire(sessionId)
  } catch {
    console.error('[experiences:booking] failed to expire unattached session', sessionId)
    return
  }
  await releaseReservation(service, bookingId)
}

/**
 * Re-resolves attribution server-side from a real, published guide — never trusts
 * a client-supplied creator/guide id directly (same house rule R3A-2 used for
 * price/currency re-derivation). An unrecognized surface or unresolvable slug
 * degrades to today's exact behavior rather than blocking the checkout (D-R3C-3).
 */
async function resolveAttribution(input: { sourceSurface?: string; guideSlug?: string }): Promise<{
  sourceSurface: BookingSourceSurface
  creatorId: string | null
  guideId: string | null
}> {
  const sourceSurface = (ALLOWED_SOURCE_SURFACES as readonly string[]).includes(input.sourceSurface ?? '')
    ? (input.sourceSurface as BookingSourceSurface)
    : 'experience_page'
  if (sourceSurface !== 'guide' || !input.guideSlug) {
    return { sourceSurface, creatorId: null, guideId: null }
  }
  try {
    const guide = await getGuideBySlug(input.guideSlug)
    if (!guide) return { sourceSurface: 'experience_page', creatorId: null, guideId: null }
    return { sourceSurface, creatorId: guide.creatorId, guideId: guide.id }
  } catch (err) {
    console.error('[experiences:booking] guide attribution lookup failed', err)
    return { sourceSurface: 'experience_page', creatorId: null, guideId: null }
  }
}

export async function createCheckoutSessionAction(
  experienceId: string,
  rawInput: CreateCheckoutSessionInput,
  options: { locale: Locale; sourceSurface?: string; guideSlug?: string },
): Promise<ActionResult<{ checkoutUrl: string }>> {
  if (!resolveConfiguredProductState().bookingLive) {
    return formError('Something went wrong. Please try again.')
  }

  if (typeof experienceId !== 'string' || !experienceId || typeof rawInput?.availabilityId !== 'string'
    || typeof rawInput.qty !== 'string') return formError('Something went wrong. Please try again.')
  const validation = validateCheckoutInput(rawInput, { requireGuestEmail: false })
  if (!validation.ok) return validation
  const p = validation.parsed

  const supabase = await createSupabaseServerClient().catch(() => null)
  const auth = await supabase?.auth.getUser().catch(() => null)
  const user = auth?.data?.user
  if (!supabase || auth?.error || !user?.id || user.is_anonymous) {
    return formError('Something went wrong. Please try again.')
  }
  const approved = await listMyBookingPilotSlots(supabase, experienceId)
  if ((approved.get(p.availabilityId) ?? 0) < p.qty) return formError('Something went wrong. Please try again.')

  const { allowed, failed } = await checkServerRateLimit('checkout')
  if (failed) {
    console.error('[experiences:booking] rate limit check failed')
    return formError('Something went wrong. Please try again.')
  }
  if (!allowed) return formError('Too many attempts. Please try again in a few minutes.')

  let experience: Awaited<ReturnType<typeof getExperienceById>>
  try {
    experience = await getExperienceById(experienceId)
  } catch (err) {
    console.error('[experiences:booking] experience lookup failed', err)
    return formError('Something went wrong. Please try again.')
  }
  if (!experience) return formError('Experience not found')

  const { data: availability, error: availabilityError } = await supabase.rpc('list_public_availability', {
    p_experience_id: experienceId,
  })
  if (availabilityError) return formError('Something went wrong. Please try again.')
  const slot = (availability ?? []).find(row => row.id === p.availabilityId)
  if (!slot) return formError('That date is no longer available')
  if ((slot.remaining as number) < p.qty) return formError('Not enough spots left for that date')

  const attribution = await resolveAttribution({
    sourceSurface: options.sourceSurface,
    guideSlug: options.guideSlug,
  })
  const service = createSupabaseServiceClient()
  let reserved: unknown
  let reserveError: { message?: string } | null = null
  try {
    const result = await service.rpc('reserve_booking_checkout', {
      p_experience_id: experienceId,
      p_availability_id: p.availabilityId,
      p_qty: p.qty,
      p_traveler_user_id: user.id,
      p_guest_email: null,
      p_source_surface: attribution.sourceSurface,
      p_creator_id: attribution.creatorId,
      p_guide_id: attribution.guideId,
    })
    reserved = result.data
    reserveError = result.error
  } catch {
    return formError('Something went wrong. Please try again.')
  }
  if (reserveError) return formError(reservationError(reserveError.message))
  const reservation = parseReservation(reserved)
  if (!reservation) return formError('Something went wrong. Please try again.')

  const stripe = getStripeClient()
  const origin = process.env.NEXT_PUBLIC_SITE_URL

  let session: { id: string; url: string | null; expires_at: number }
  try {
    session = await stripe.checkout.sessions.create({
      mode: 'payment',
      success_url: `${origin}/${options.locale}/experiences/${experience.slug}/booked?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/${options.locale}/experiences/${experience.slug}`,
      customer_email: user.email ?? undefined,
      expires_at: reservation.expiresAt,
      line_items: [
        {
          quantity: p.qty,
          price_data: {
            currency: reservation.currency.toLowerCase(),
            unit_amount: toStripeAmount(reservation.unitAmount, reservation.currency),
            product_data: { name: experience.title },
          },
        },
      ],
    })
  } catch {
    console.error('[experiences:booking] stripe session creation failed', { bookingId: reservation.bookingId })
    await releaseReservation(service, reservation.bookingId)
    return formError('Something went wrong. Please try again.')
  }

  if (!session.url || session.expires_at !== reservation.expiresAt) {
    console.error('[experiences:booking] stripe session did not match reservation', {
      bookingId: reservation.bookingId,
      sessionId: session.id,
    })
    await discardStripeSession(stripe, service, reservation.bookingId, session.id)
    return formError('Something went wrong. Please try again.')
  }

  try {
    const { error: attachError } = await service.rpc('attach_booking_checkout_session', {
      p_booking_id: reservation.bookingId,
      p_stripe_checkout_session_id: session.id,
      p_stripe_expires_at: reservation.expiresAt,
    })
    if (attachError) {
      await discardStripeSession(stripe, service, reservation.bookingId, session.id)
      return formError('Something went wrong. Please try again.')
    }
  } catch {
    await discardStripeSession(stripe, service, reservation.bookingId, session.id)
    return formError('Something went wrong. Please try again.')
  }

  return { ok: true, checkoutUrl: session.url }
}
