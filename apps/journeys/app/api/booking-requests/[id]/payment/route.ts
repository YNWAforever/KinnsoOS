import { apiContext, boundedBody, failure, reply } from '../../../../../lib/api/server';
import { object, uuid } from '../../../../../lib/api/validation';
import { paymentsProvider } from '../../../../../lib/payments/provider';
import { paymentsServiceClient } from '../../../../../lib/payments/service';
import { startStripeCheckout } from '../../../../../lib/payments/stripe-checkout';

export const dynamic = 'force-dynamic';

function mapError(message: string) {
  if (message === 'checkout_window_short' || message === 'checkout_reconciliation_required') {
    return reply({ ok: false, code: 'CONFLICT', reason: message }, 409);
  }
  if (/payments_disabled|fake_checkout_disabled/.test(message)) return failure('FORBIDDEN', 403);
  if (/booking_not_found|payment_not_found/.test(message)) return failure('NOT_FOUND', 404);
  if (/payment_already_paid|booking_not_payable|payment_expired|checkout_not_pending|checkout_conflict|provider_mismatch/.test(message)) return failure('CONFLICT', 409);
  if (/actor_required|forbidden/.test(message)) return failure('FORBIDDEN', 403);
  if (/invalid_/.test(message)) return failure('INVALID', 400);
  return failure('UNAVAILABLE', 503);
}

/** The traveller reads the payment attached to their own request. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await apiContext(request, 'trips');
  if (ctx.response) return ctx.response;
  const { id } = await context.params;
  if (!uuid(id)) return failure('INVALID', 400);
  try {
    const client = ctx.client;
    if (!client) throw new Error('unavailable');
    const response = await client.rpc('kinnso_traveller_payment', { p_booking_request_id: id, p_payment_id: null });
    if (response.error) throw new Error(response.error.message);
    return reply({ ok: true, data: response.data });
  } catch (error) {
    return mapError(error instanceof Error ? error.message : '');
  }
}

/** Start (or retry) the hosted checkout for the traveller's own accepted request.
 *  The RPC owns the flag/status/deadline checks; the adapter only receives an amount
 *  this server-side read already produced. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await apiContext(request, 'trips', true);
  if (ctx.response) return ctx.response;
  const { id } = await context.params;
  if (!uuid(id)) return failure('INVALID', 400);
  let locale = 'en';
  try {
    const body = object(await boundedBody(request, 512), ['locale']);
    if (body.locale !== undefined && body.locale !== 'en' && body.locale !== 'zh-HK') return failure('INVALID', 400);
    if (body.locale === 'zh-HK') locale = 'zh-HK';
  } catch {
    return failure('INVALID', 400);
  }
  const provider = paymentsProvider();
  try {
    const client = ctx.client;
    if (!client) throw new Error('unavailable');
    const summary = await client.rpc('kinnso_traveller_payment', { p_booking_request_id: id, p_payment_id: null });
    if (summary.error) throw new Error(summary.error.message);
    const payment = summary.data;
    if (payment?.enabled !== true) return failure('FORBIDDEN', 403);
    if (!provider.configured || provider.name === 'none') return failure('UNAVAILABLE', 503);
    if (provider.name === 'fake' && payment.fakeCheckoutEnabled !== true) return failure('FORBIDDEN', 403);
    if (payment.bookingStatus !== 'awaiting_payment' || !['requires_payment', 'processing'].includes(payment.paymentStatus)) {
      return failure('CONFLICT', 409);
    }
    if (payment.checkoutSessionId && payment.provider !== provider.name) return failure('CONFLICT', 409);
    if (provider.name === 'stripe') {
      return reply({ ok: true, data: await startStripeCheckout(provider, ctx.actor.id, id, locale) });
    }
    const service = paymentsServiceClient();
    if (!service) return failure('UNAVAILABLE', 503);
    const started = await client.rpc('kinnso_traveller_start_checkout', { p_booking_request_id: id });
    if (started.error) throw new Error(started.error.message);
    const start = started.data as {
      paymentId: string;
      bookingRequestId: string;
      amountMinor: number;
      currency: string;
      guideTitle: string;
      deadlineAt: string;
      expired?: boolean;
    };
    if (start?.expired === true) return failure('CONFLICT', 409);
    if (!start || !uuid(start.paymentId) || start.paymentId !== payment.paymentId || start.bookingRequestId !== id.toLowerCase() ||
      !Number.isSafeInteger(start.amountMinor) || start.amountMinor <= 0 || !/^[A-Z]{3}$/.test(start.currency) ||
      typeof start.guideTitle !== 'string') return failure('UNAVAILABLE', 503);

    let sessionId: string;
    let checkoutUrl: string;
    const siteUrl = (process.env.KINNSO_SITE_URL ?? '').replace(/\/+$/, '');
    if (payment.checkoutSessionId && payment.checkoutUrl) {
      sessionId = payment.checkoutSessionId;
      checkoutUrl = payment.checkoutUrl;
    } else {
      const session = await provider.createCheckout({
        paymentId: start.paymentId, amountMinor: start.amountMinor, currency: start.currency, guideTitle: start.guideTitle, locale,
      });
      sessionId = session.sessionId;
      checkoutUrl = `/api/payments/fake/checkout/${start.paymentId}?locale=${locale}`;
      if (session.url !== siteUrl + checkoutUrl) return failure('UNAVAILABLE', 503);
    }
    const recorded = await service.rpc('kinnso_record_fake_checkout', {
      p_actor: ctx.actor.id,
      p_payment_id: start.paymentId,
      p_session_id: sessionId,
      p_url: checkoutUrl,
    });
    if (recorded.error) throw new Error(recorded.error.message);
    if (recorded.data?.expired === true) return failure('CONFLICT', 409);
    if (recorded.data?.paymentId !== start.paymentId || recorded.data.checkoutUrl !== checkoutUrl) return failure('UNAVAILABLE', 503);
    return reply({
      ok: true,
      data: {
        url: siteUrl + checkoutUrl,
        mode: 'test',
        paymentId: start.paymentId,
        amountMinor: start.amountMinor,
        currency: start.currency,
        deadlineAt: start.deadlineAt,
      },
    });
  } catch (error) {
    return mapError(error instanceof Error ? error.message : '');
  }
}
