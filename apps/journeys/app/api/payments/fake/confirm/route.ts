import { apiContext, boundedBody, failure, reply } from '../../../../../lib/api/server';
import { object, uuid } from '../../../../../lib/api/validation';
import { paymentsProvider } from '../../../../../lib/payments/provider';
import { paymentsServiceClient } from '../../../../../lib/payments/service';

export const dynamic = 'force-dynamic';

function errorCode(message: string): string {
  if (/payments_disabled|fake_checkout_disabled/.test(message)) return 'payments-disabled';
  if (/payment_expired/.test(message)) return 'payment-expired';
  if (/fake_provider_required/.test(message)) return 'provider-mismatch';
  if (/payment_not_payable|checkout_not_pending/.test(message)) return 'not-payable';
  if (/payment_not_found/.test(message)) return 'not-found';
  if (/forbidden/.test(message)) return 'forbidden';
  return 'unavailable';
}

function mapError(message: string) {
  if (/payments_disabled|fake_checkout_disabled|actor_required|forbidden/.test(message)) return failure('FORBIDDEN', 403);
  if (/payment_not_found/.test(message)) return failure('NOT_FOUND', 404);
  if (/payment_expired|payment_not_payable|checkout_not_pending|fake_provider_required/.test(message)) return failure('CONFLICT', 409);
  return failure('UNAVAILABLE', 503);
}

/** Confirm the fake provider's test checkout (local/acceptance only).
 *  A browser form post redirects back to the request list; a fetch call gets JSON.
 *  Confirmation is one-way and replay-safe in the database. */
export async function POST(request: Request) {
  const isForm = (request.headers.get('content-type') ?? '').includes('application/x-www-form-urlencoded');
  const ctx = await apiContext(request, 'trips', true);
  if (ctx.response) return ctx.response;
  const provider = paymentsProvider();
  if (provider.name !== 'fake' || !provider.configured) return failure('NOT_FOUND', 404);
  let paymentId: unknown = null;
  let locale = 'en';
  try {
    if (isForm) {
      const form = await request.formData();
      if (form.getAll('paymentId').length !== 1 || form.getAll('locale').length > 1 ||
        [...form.keys()].some(key => key !== 'paymentId' && key !== 'locale')) return failure('INVALID', 400);
      paymentId = form.get('paymentId');
      locale = form.get('locale') === 'zh-HK' ? 'zh-HK' : 'en';
    } else {
      const body = object(await boundedBody(request, 1024), ['paymentId']);
      paymentId = body.paymentId;
    }
  } catch {
    return failure('INVALID', 400);
  }
  if (!uuid(paymentId)) return failure('INVALID', 400);
  const siteUrl = (process.env.KINNSO_SITE_URL ?? new URL(request.url).origin).replace(/\/+$/, '');
  try {
    const client = paymentsServiceClient();
    if (!client) throw new Error('unavailable');
    const response = await client.rpc('kinnso_confirm_fake_checkout', { p_actor: ctx.actor.id, p_payment_id: paymentId });
    if (response.error) throw new Error(response.error.message);
    if ((response.data as { expired?: boolean } | null)?.expired === true) throw new Error('payment_expired');
    if (response.data?.paymentId !== paymentId.toLowerCase() || response.data?.status !== 'paid') throw new Error('unavailable');
    if (isForm) return Response.redirect(`${siteUrl}/${locale}/requests?paid=1`, 303);
    return reply({ ok: true, data: response.data });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (isForm) return Response.redirect(`${siteUrl}/${locale}/requests?pay_error=${errorCode(message)}`, 303);
    return mapError(message);
  }
}
