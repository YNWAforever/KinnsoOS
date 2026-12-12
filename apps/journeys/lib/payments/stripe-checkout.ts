import type { PaymentAdapter } from './provider';
import { paymentsServiceClient } from './service';
import { uuid } from '../api/validation';

type Attempt = {
  attemptId: string;
  paymentId: string;
  sessionId: string | null;
  amountMinor: number;
  currency: string;
  guideTitle: string;
  locale: string;
  returnOrigin: string;
  expiresAt: number;
  deadlineAt: string;
  legacy: boolean;
};

export async function startStripeCheckout(provider: PaymentAdapter, actorId: string, bookingId: string, locale: string) {
  const client = paymentsServiceClient();
  const origin = new URL(process.env.KINNSO_SITE_URL ?? '').origin;
  if (!client || !provider.retrieveCheckout) throw new Error('checkout-unavailable');

  // One confirmed expiration can be followed immediately by a replacement. A
  // concurrent expiration or uncertain observation is retried by the caller.
  for (let pass = 0; pass < 2; pass++) {
    const reservation = await client.rpc('kinnso_reserve_stripe_checkout', {
      p_actor: actorId, p_booking: bookingId, p_locale: locale, p_origin: origin,
    });
    if (reservation.error) throw new Error(reservation.error.message);
    if (reservation.data?.expired === true) throw new Error('payment_expired');
    const attempt = reservation.data as Attempt;
    if (!attempt || !uuid(attempt.attemptId) || !uuid(attempt.paymentId) || !Number.isSafeInteger(attempt.amountMinor) ||
      attempt.amountMinor <= 0 || !/^[A-Z]{3}$/.test(attempt.currency) || !Number.isSafeInteger(attempt.expiresAt) ||
      typeof attempt.guideTitle !== 'string' || !['en', 'zh-HK'].includes(attempt.locale) ||
      new URL(attempt.returnOrigin).origin !== attempt.returnOrigin) throw new Error('checkout-unavailable');
    const sessionId = attempt.sessionId ?? (await provider.createCheckout({
      paymentId: attempt.paymentId,
      amountMinor: attempt.amountMinor,
      currency: attempt.currency,
      guideTitle: attempt.guideTitle,
      locale: attempt.locale,
      stripeAttempt: { id: attempt.attemptId, returnOrigin: attempt.returnOrigin, expiresAt: attempt.expiresAt },
    })).sessionId;
    // Stripe can replay the original POST body after the session's state changes.
    const session = await provider.retrieveCheckout(sessionId);
    if (session.id !== sessionId || session.paymentId !== attempt.paymentId ||
      session.amountMinor !== attempt.amountMinor || session.currency !== attempt.currency.toLowerCase() ||
      (!attempt.legacy && (session.attemptId !== attempt.attemptId || session.expiresAt !== attempt.expiresAt))) {
      throw new Error('checkout_reconciliation_required');
    }
    if (session.status === 'complete' || session.paymentStatus !== 'unpaid') throw new Error('checkout_reconciliation_required');
    if (session.status === 'open') {
      if (session.expiresAt * 1000 <= Date.now() || !session.url || new URL(session.url).origin !== 'https://checkout.stripe.com') {
        throw new Error('checkout-unavailable');
      }
    }
    const recorded = await client.rpc('kinnso_observe_stripe_checkout', {
      p_actor: actorId, p_attempt: attempt.attemptId, p_session: session.id, p_state: session.status,
      p_url: session.status === 'open' ? session.url : null,
    });
    if (recorded.error) throw new Error(recorded.error.message);
    if (recorded.data?.state === 'expired') continue;
    if (recorded.data?.state !== 'open' || !session.url) throw new Error('checkout-unavailable');
    return {
      url: session.url, mode: 'hosted', paymentId: attempt.paymentId,
      amountMinor: attempt.amountMinor, currency: attempt.currency, deadlineAt: attempt.deadlineAt,
    };
  }
  throw new Error('checkout-unavailable');
}
