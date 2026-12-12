import { apiContext, failure, reply } from '../../../../../lib/api/server';
import { emailConfiguration } from '../../../../../lib/email/config';
import { uuid } from '../../../../../lib/api/validation';
import { EmailProviderHttpError, emailProvider } from '../../../../../lib/email/provider';
import { renderBookingEmail } from '../../../../../lib/email/templates';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Ops-only email self-test (E3).
 *
 * Sends exactly one message to the signed-in operator's own address through the
 * same provider seam the cron uses, and reports classification only — never the
 * address or body. It deliberately does not read the outbox flag: testing the
 * provider before enabling delivery is the point.
 */
/** Send-free configuration check for an operator preparing the real self-test. */
export async function GET(request: Request) {
  const ctx = await apiContext(request, 'ops');
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
  return reply({ ok: true, data: { ...emailConfiguration(process.env), recipientPresent: Boolean(ctx.authenticatedEmail) } });
}

export async function POST(request: Request) {
  const ctx = await apiContext(request, 'ops', true);
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
  const requestKey = request.headers.get('Idempotency-Key');
  if (requestKey !== null && !uuid(requestKey)) return failure('INVALID', 400);
  const provider = emailProvider(process.env);
  const rejected = (reason: string) => reply({ ok: true, data: { delivered: false, provider: provider.name, reason } });
  if (!provider.configured) return rejected('provider-not-configured');
  const to = ctx.authenticatedEmail;
  if (!to) return rejected('recipient-email-missing');

  const body = renderBookingEmail('email.test', {}, process.env.KINNSO_SITE_URL ?? '');
  const idempotencyKey = `self-test:${ctx.actor.id}:${requestKey?.toLowerCase() ?? crypto.randomUUID()}`;
  try {
    const sent = await provider.send({ to, ...body, idempotencyKey });
    return reply({ ok: true, data: { delivered: true, provider: provider.name, messageId: sent.id } });
  } catch (error) {
    if (error instanceof EmailProviderHttpError && error.status >= 400 && error.status < 500 && ![408, 409].includes(error.status)) {
      return rejected('provider-rejected');
    }
    return rejected('send-outcome-unknown');
  }
}
