import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { emailProvider, emailServiceKey } from './provider';
import { renderBookingEmail, type EmailPayload } from './templates';

/** Retry backoff for a failed send, in seconds. */
const BACKOFF_SECONDS = [60, 300, 900, 3600, 21600];
const MAX_ATTEMPTS = BACKOFF_SECONDS.length;
const CLAIM_LEASE_SECONDS = 300;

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
  reaped?: number;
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

  const reaped = await client.rpc('kinnso_reap_email_deliveries', { p_max_attempts: MAX_ATTEMPTS });
  if (reaped.error) return { ...result, reason: 'outbox-reap-unavailable' };
  if (typeof reaped.data === 'number' && reaped.data > 0) result.reaped = reaped.data;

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
    const claimToken = randomUUID();
    const claimed = await client.rpc('kinnso_claim_email_delivery', {
      p_row: row.id,
      p_claim_token: claimToken,
      p_pilot: pilotId,
      p_lease_seconds: CLAIM_LEASE_SECONDS,
    });
    if (claimed.error) return { ...result, reason: 'outbox-claim-unavailable' };
    if (claimed.data !== true) {
      result.skipped += 1;
      continue;
    }
    result.processed += 1;
    const attempts = row.attempts + 1;
    const recordUnavailable = pilotId ? 'pilot-record-unavailable' : 'outbox-record-unavailable';
    const finish = async (args: {
      outcome: 'sent' | 'pending' | 'failed';
      providerMessageId: string | null;
      lastError: string | null;
      nextAttemptAt: string | null;
    }): Promise<{ ok: boolean; error?: unknown }> => {
      try {
        const recorded = await client.rpc('kinnso_finish_email_delivery', {
          p_row: row.id,
          p_claim_token: claimToken,
          p_outcome: args.outcome,
          p_attempts: attempts,
          p_provider_message_id: args.providerMessageId,
          p_last_error: args.lastError,
          p_next_attempt_at: args.nextAttemptAt,
        });
        return { ok: !recorded.error && recorded.data === true, error: recorded.error };
      } catch (error) {
        return { ok: false, error };
      }
    };

    let sentId: string | null = null;
    let sendFailure: { permanent: boolean; message: string } | null = null;
    try {
      const user = pilotRecipient ?? await client.auth.admin.getUserById(row.recipient_user_id);
      const to = user.data?.user?.email ?? '';
      if (!to) throw new Error('recipient-email-missing');
      const site = env.KINNSO_SITE_URL ?? '';
      const body = renderBookingEmail(row.event_type, row.payload ?? {}, site);
      const sent = await provider.send({ to, subject: body.subject, text: body.text, idempotencyKey: row.id });
      if (typeof sent.id !== 'string' || !sent.id) throw new Error('invalid-provider-receipt');
      sentId = sent.id;
    } catch (error) {
      const message = (error instanceof Error ? error.message : 'send-failed').slice(0, 200);
      sendFailure = { permanent: attempts >= MAX_ATTEMPTS, message };
    }

    if (sentId) {
      const recorded = await finish({
        outcome: 'sent',
        providerMessageId: sentId,
        lastError: null,
        nextAttemptAt: null,
      });
      if (!recorded.ok) return { ...result, reason: recordUnavailable };
      result.sent += 1;
    } else {
      const failure = sendFailure ?? { permanent: attempts >= MAX_ATTEMPTS, message: 'send-failed' };
      const delay = BACKOFF_SECONDS[Math.min(attempts, MAX_ATTEMPTS - 1)] ?? 60;
      const recorded = await finish({
        outcome: failure.permanent ? 'failed' : 'pending',
        providerMessageId: null,
        lastError: pilotId ? 'pilot-send-failed' : failure.message,
        nextAttemptAt: failure.permanent ? null : new Date(Date.now() + delay * 1000).toISOString(),
      });
      if (!recorded.ok) return { ...result, reason: recordUnavailable };
      result.failed += 1;
      if (pilotId) return { ...result, reason: 'pilot-send-failed' };
    }
  }

  // Retention: sent and failed rows are kept for ops review, then removed. Pending
  // rows are never purged; they are the queue.
  const retentionDays = Number.parseInt(env.KINNSO_EMAIL_RETENTION_DAYS ?? '30', 10);
  if (Number.isFinite(retentionDays) && retentionDays > 0) {
    const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
    const { error: retentionError } = await client.from('email_outbox').delete().in('status', ['sent', 'failed']).lt('updated_at', cutoff);
    if (retentionError) {
      console.warn('[email-outbox] retention cleanup failed');
      result.reason ??= 'outbox-retention-failed';
    }
  }
  return result;
}
