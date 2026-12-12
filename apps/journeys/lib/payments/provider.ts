/** Payment provider adapter seam (P2 — fake locally, Stripe hosted checkout later).
 *
 * The checkout page is always provider-hosted: the fake adapter points at our own
 * test-checkout page (no card data, no charge), and the Stripe adapter creates a
 * hosted Checkout Session server-side with a bounded line item. The browser never
 * supplies the amount, and a missing configuration makes the caller refuse instead
 * of charging anything. HTTP errors report the operation and status code.
 * Provider error bodies are discarded.
 */
export type CheckoutInput = {
  paymentId: string;
  amountMinor: number;
  currency: string;
  guideTitle: string;
  locale: string;
  stripeAttempt?: { id: string; returnOrigin: string; expiresAt: number };
};

export type StripeCheckout = {
  id: string;
  url: string | null;
  status: 'open' | 'expired' | 'complete';
  paymentStatus: unknown;
  paymentId: unknown;
  attemptId: unknown;
  amountMinor: unknown;
  currency: unknown;
  expiresAt: number;
};

export type CheckoutSession = { url: string; sessionId: string; mode: 'hosted' | 'test' };

export type RefundInput = {
  paymentId: string;
  paymentIntentId: string;
  amountMinor: number;
  currency: string;
};

export type RefundResult = { id: string; status: 'succeeded' | 'pending' };

export type PaymentAdapter = {
  name: 'fake' | 'stripe' | 'none';
  configured: boolean;
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>;
  retrieveCheckout?(sessionId: string): Promise<StripeCheckout>;
  refund(input: RefundInput): Promise<RefundResult>;
};

/** Deterministic provider refund id for the fake adapter: no money moves and the id
 *  is stable for a payment, so a retried refund records the same id. */
function fakeRefundId(paymentId: string): string {
  return `re_fake_${paymentId.replace(/[^0-9a-f]/gi, '').slice(0, 40)}`;
}

const STRIPE_DEFAULT_BASE = 'https://api.stripe.com';

function cleanSite(siteUrl: string): string {
  return siteUrl.replace(/\/+$/, '');
}

function stripeCheckout(value: unknown): StripeCheckout {
  const record = value as Record<string, unknown> | null;
  if (!record || record.object !== 'checkout.session' || record.mode !== 'payment' ||
    typeof record.id !== 'string' || !/^cs_[A-Za-z0-9_]{1,197}$/.test(record.id) ||
    typeof record.expires_at !== 'number' || !Number.isSafeInteger(record.expires_at) ||
    (record.status !== 'open' && record.status !== 'expired' && record.status !== 'complete')) {
    throw new Error('invalid-checkout-session');
  }
  const metadata = record.metadata as Record<string, unknown> | undefined;
  return {
    id: record.id, url: typeof record.url === 'string' ? record.url : null, status: record.status,
    paymentStatus: record.payment_status, paymentId: record.client_reference_id,
    attemptId: metadata?.checkout_attempt_id, amountMinor: record.amount_total, currency: record.currency,
    expiresAt: record.expires_at,
  };
}

export function paymentsProvider(env: Record<string, string | undefined> = process.env): PaymentAdapter {
  const kind = env.KINNSO_PAYMENTS_PROVIDER ?? 'none';
  const siteUrl = cleanSite(env.KINNSO_SITE_URL ?? '');
  if (kind === 'fake') {
    return {
      name: 'fake',
      configured: Boolean(siteUrl),
      async createCheckout(input) {
        if (!siteUrl) throw new Error('payments-provider-not-configured');
        const locale = input.locale === 'zh-HK' ? 'zh-HK' : 'en';
        return {
          url: `${siteUrl}/api/payments/fake/checkout/${input.paymentId}?locale=${locale}`,
          sessionId: `fake_${input.paymentId}`,
          mode: 'test',
        };
      },
      async refund(input) {
        if (!siteUrl) throw new Error('payments-provider-not-configured');
        return { id: fakeRefundId(input.paymentId), status: 'succeeded' };
      },
    };
  }
  if (kind === 'stripe') {
    const secretKey = env.STRIPE_SECRET_KEY ?? '';
    const base = (env.KINNSO_PAYMENTS_API_BASE ?? STRIPE_DEFAULT_BASE).replace(/\/+$/, '');
    return {
      name: 'stripe',
      configured: Boolean(secretKey && siteUrl),
      async createCheckout(input) {
        if (!secretKey || !siteUrl) throw new Error('payments-provider-not-configured');
        const locale = input.locale === 'zh-HK' ? 'zh-HK' : 'en';
        const attempt = input.stripeAttempt;
        if (!attempt) throw new Error('checkout-attempt-required');
        const returnUrl = `${attempt.returnOrigin}/${locale}/requests`;
        const form = new URLSearchParams();
        form.set('mode', 'payment');
        form.set('success_url', `${returnUrl}?paid=1`);
        form.set('cancel_url', `${returnUrl}?pay_cancelled=1`);
        form.set('client_reference_id', input.paymentId);
        form.set('metadata[payment_id]', input.paymentId);
        form.set('line_items[0][quantity]', '1');
        form.set('line_items[0][price_data][currency]', input.currency.toLowerCase());
        form.set('line_items[0][price_data][unit_amount]', String(input.amountMinor));
        form.set('line_items[0][price_data][product_data][name]', Array.from(input.guideTitle).slice(0, 120).join(''));
        form.set('metadata[checkout_attempt_id]', attempt.id);
        form.set('expires_at', String(attempt.expiresAt));
        form.set('locale', locale);
        form.set('payment_method_types[0]', 'card');
        form.set('adaptive_pricing[enabled]', 'false');
        const response = await fetch(`${base}/v1/checkout/sessions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Idempotency-Key': `checkout_${attempt.id}`,
          },
          body: form.toString(),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw new Error(`stripe ${response.status}: checkout-failed`);
        }
        const parsed = await response.json().catch(() => null) as { id?: unknown; url?: unknown } | null;
        if (typeof parsed?.id !== 'string' || !parsed.id || typeof parsed.url !== 'string' || !parsed.url) {
          throw new Error('stripe checkout response missing id/url');
        }
        return { url: parsed.url, sessionId: parsed.id, mode: 'hosted' };
      },
      async retrieveCheckout(sessionId) {
        if (!secretKey || !/^cs_[A-Za-z0-9_]{1,197}$/.test(sessionId)) throw new Error('invalid-checkout-session');
        const response = await fetch(`${base}/v1/checkout/sessions/${sessionId}`, {
          headers: { Authorization: `Bearer ${secretKey}` }, signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw new Error(`stripe ${response.status}: checkout-lookup-failed`);
        }
        return stripeCheckout(await response.json().catch(() => null));
      },
      async refund(input) {
        if (!secretKey) throw new Error('payments-provider-not-configured');
        const form = new URLSearchParams();
        form.set('payment_intent', input.paymentIntentId);
        form.set('amount', String(input.amountMinor));
        form.set('metadata[payment_id]', input.paymentId);
        const response = await fetch(`${base}/v1/refunds`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Idempotency-Key': `refund_${input.paymentId}`,
          },
          body: form.toString(),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw new Error(`stripe ${response.status}: refund-failed`);
        }
        const parsed = await response.json().catch(() => null) as { id?: unknown; status?: unknown } | null;
        if (typeof parsed?.id !== 'string' || !parsed.id) throw new Error('stripe refund response missing id');
        if (parsed.status === 'succeeded') return { id: parsed.id, status: 'succeeded' };
        if (parsed.status === 'pending') return { id: parsed.id, status: 'pending' };
        throw new Error(`stripe refund status ${typeof parsed.status === 'string' ? parsed.status : 'unknown'}`);
      },
    };
  }
  return {
    name: 'none',
    configured: false,
    async createCheckout() {
      throw new Error('payments-provider-not-configured');
    },
    async refund() {
      throw new Error('payments-provider-not-configured');
    },
  };
}
