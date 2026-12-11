import { createClient } from '@supabase/supabase-js';
import { emailProvider, emailServiceKey } from './provider';
import { renderBookingEmail, type EmailPayload } from './templates';

/** Retry backoff for a failed send, in seconds. */
const BACKOFF_SECONDS = [60, 300, 900, 3600, 21600];
const MAX_ATTEMPTS = BACKOFF_SECONDS.length;

type OutboxRow = {
  id: string;
  recipient_user_id: string;
  event_type: string;
  entity_type: string;
  entity_id: string;
  payload: EmailPayload | null;
  attempts: number;
};

export type FlushResult = {
  provider: string;
  configured: boolean;
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
  reason?: string;
};

/** Send due outbox rows once. Claims each row before sending so overlapping runs
 *  cannot double-send; failures retry with backoff and stop after MAX_ATTEMPTS. */
export async function flushEmailOutbox(env: Record<string, string | undefined> = process.env, limit = 20): Promise<FlushResult> {
  const provider = emailProvider(env);
  const result: FlushResult = { provider: provider.name, configured: provider.configured, processed: 0, sent: 0, failed: 0, skipped: 0 };
  const origin = env.KINNSO_SUPABASE_URL ?? '';
  const key = emailServiceKey(env);
  if (!provider.configured) return { ...result, reason: 'provider-not-configured' };
  if (!origin || !key) return { ...result, reason: 'service-role-missing' };
  const client = createClient(origin, key, { auth: { autoRefreshToken: false, persistSession: false } });

  const scope = await client.rpc('kinnso_booking_email_worker_scope');
  if (scope.error) {
    const reason = [401, 403].includes(scope.status) ? 'outbox-credential-rejected' : 'outbox-scope-unavailable';
    return { ...result, reason };
  }
  if (scope.data?.mode === 'off') return { ...result, reason: 'outbox-flag-off' };
  const pilotId = scope.data?.mode === 'pilot' && typeof scope.data.id === 'string' ? scope.data.id : null;
  if (!pilotId && scope.data?.mode !== 'global') return { ...result, reason: 'outbox-scope-unavailable' };

  const pending = client
    .from('email_outbox')
    .select('id, recipient_user_id, event_type, entity_type, entity_id, payload, attempts')
    .eq('status', 'pending')
    .lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at')
    .limit(limit);
  const due = await (pilotId ? pending.eq('booking_email_pilot_id', pilotId) : pending.is('booking_email_pilot_id', null));
  const rows = (due.data ?? []) as OutboxRow[];
  if (due.error) return { ...result, reason: 'outbox-read-failed' };

  for (const row of rows) {
    const pilotRecipient = pilotId ? await client.auth.admin.getUserById(row.recipient_user_id) : null;
    if (pilotId && (pilotRecipient?.error || !pilotRecipient?.data.user?.email)) {
      return { ...result, reason: 'pilot-recipient-unavailable' };
    }
    const claimed = pilotId
      ? await client.rpc('kinnso_claim_booking_pilot_email', { p_pilot: pilotId, p_row: row.id })
      : await client.from('email_outbox')
        .update({ status: 'sending', updated_at: new Date().toISOString() })
        .eq('id', row.id).eq('status', 'pending').is('booking_email_pilot_id', null).select('id');
    if (claimed.error && pilotId) return { ...result, reason: 'pilot-claim-unavailable' };
    if (claimed.error || (pilotId ? claimed.data !== true : !claimed.data?.length)) {
      result.skipped += 1;
      continue;
    }
    result.processed += 1;
    const attempts = row.attempts + 1;
    try {
      const user = pilotRecipient ?? await client.auth.admin.getUserById(row.recipient_user_id);
      const to = user.data?.user?.email ?? '';
      if (!to) throw new Error('recipient-email-missing');
      const site = env.KINNSO_SITE_URL ?? '';
      const body = renderBookingEmail(row.event_type, row.payload ?? {}, site);
      const sent = await provider.send({ to, subject: body.subject, text: body.text, idempotencyKey: row.id });
      const recorded = await client.from('email_outbox')
        .update({ status: 'sent', attempts, provider_message_id: sent.id, last_error: null, updated_at: new Date().toISOString() })
        .eq('id', row.id);
      if (recorded.error && pilotId) return { ...result, reason: 'pilot-record-unavailable' };
      result.sent += 1;
    } catch (error) {
      const message = (error instanceof Error ? error.message : 'send-failed').slice(0, 200);
      if (pilotId) {
        const recorded = await client.from('email_outbox')
          .update({ status: 'failed', attempts, last_error: 'pilot-send-failed', updated_at: new Date().toISOString() })
          .eq('id', row.id);
        return { ...result, failed: result.failed + 1, reason: recorded.error ? 'pilot-record-unavailable' : 'pilot-send-failed' };
      }
      if (attempts >= MAX_ATTEMPTS) {
        await client
          .from('email_outbox')
          .update({ status: 'failed', attempts, last_error: message, updated_at: new Date().toISOString() })
          .eq('id', row.id);
        result.failed += 1;
      } else {
        const delay = BACKOFF_SECONDS[Math.min(attempts, MAX_ATTEMPTS - 1)] ?? 60;
        await client
          .from('email_outbox')
          .update({
            status: 'pending',
            attempts,
            last_error: message,
            next_attempt_at: new Date(Date.now() + delay * 1000).toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        result.failed += 1;
      }
    }
  }

  // Retention: sent and failed rows are kept for ops review, then removed. Pending
  // rows are never purged; they are the queue.
  const retentionDays = Number.parseInt(env.KINNSO_EMAIL_RETENTION_DAYS ?? '30', 10);
  if (Number.isFinite(retentionDays) && retentionDays > 0) {
    const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
    await client.from('email_outbox').delete().in('status', ['sent', 'failed']).lt('updated_at', cutoff);
  }
  return result;
}
