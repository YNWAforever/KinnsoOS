import { backendTarget } from '../contracts/capabilities.ts';

type Env = Record<string, string | undefined>;
const countKeys = ['agingPaymentExceptions', 'refundIssues', 'overdueBookingPayouts', 'overduePayoutBatches'] as const;
export type CommerceAlertSnapshot = Record<(typeof countKeys)[number], number>;
export type CommerceAlertState =
  | 'payment-exceptions-aging'
  | 'refunds-need-review'
  | 'payouts-overdue'
  | 'commerce-alerts-unavailable';

export function commerceAlertMode(env: Env): 'off' | 'preview' | 'live' | 'invalid' {
  const mode = env.KINNSO_COMMERCE_ALERTS_MODE;
  return !mode || mode === 'off' ? 'off' : mode === 'preview' || mode === 'live' ? mode : 'invalid';
}

function serviceCredential(origin: string, key: string, env: Env): Record<string, string> | null {
  if (!key || key.trim() !== key || /\s/.test(key)) return null;
  if (key.startsWith('sb_secret_') && key.length > 'sb_secret_'.length) return { apikey: key };
  try {
    const parts = key.split('.');
    if (parts.length !== 3 || parts.some(part => !part)) return null;
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    const target = new URL(origin);
    const local = env.KINNSO_ENVIRONMENT === 'local' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
    if (claims.role !== 'service_role' || (!local && (!target.hostname.endsWith('.supabase.co') ||
        claims.ref !== target.hostname.slice(0, -'.supabase.co'.length)))) return null;
    return { apikey: key, Authorization: `Bearer ${key}` };
  } catch {
    return null;
  }
}

export async function readCommerceAlertSnapshot(env: Env): Promise<CommerceAlertSnapshot | null> {
  const target = backendTarget(env);
  if (!target) return null;
  const credential = serviceCredential(target.origin, env.KINNSO_SUPABASE_SERVICE_ROLE_KEY ?? env.KINNSO_SUPABASE_SECRET_KEY ?? '', env);
  if (!credential) return null;
  try {
    const response = await fetch(`${target.origin}/rest/v1/rpc/get_commerce_alert_snapshot`, {
      method: 'POST', headers: { ...credential, 'Content-Type': 'application/json' }, body: '{}',
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (countKeys.some(key => !Number.isSafeInteger(data[key]) || data[key] < 0)) return null;
    return {
      agingPaymentExceptions: data.agingPaymentExceptions,
      refundIssues: data.refundIssues,
      overdueBookingPayouts: data.overdueBookingPayouts,
      overduePayoutBatches: data.overduePayoutBatches,
    };
  } catch {
    return null;
  }
}

export function evaluateCommerceAlerts(snapshot: CommerceAlertSnapshot | null, now: Date, preview = false) {
  const alerts: { state: CommerceAlertState; text: string }[] = [];
  const hourly = preview || now.getUTCMinutes() < 15;
  const daily = preview || (hourly && now.getUTCHours() === 8);
  if (!snapshot) {
    if (hourly) alerts.push({
      state: 'commerce-alerts-unavailable',
      text: 'KinnsoOS alert: commerce monitoring is unavailable. Check the database binding and review the Ops commerce queue.',
    });
    return alerts;
  }
  if (hourly && snapshot.refundIssues > 0) alerts.push({
    state: 'refunds-need-review',
    text: `KinnsoOS alert: ${snapshot.refundIssues} booking refund attempt(s) need review. Check the original payment before retrying.`,
  });
  if (daily && snapshot.agingPaymentExceptions > 0) alerts.push({
    state: 'payment-exceptions-aging',
    text: `KinnsoOS digest: ${snapshot.agingPaymentExceptions} payment exception(s) have been open for at least 24 hours. Review the Ops commerce queue.`,
  });
  if (daily && (snapshot.overdueBookingPayouts > 0 || snapshot.overduePayoutBatches > 0)) alerts.push({
    state: 'payouts-overdue',
    text: `KinnsoOS digest: ${snapshot.overdueBookingPayouts} booking payout leg(s) and ${snapshot.overduePayoutBatches} creator payout batch(es) are overdue. Reconcile against the original records before taking action.`,
  });
  return alerts;
}
