import { failure, reply } from '../../../../lib/api/server';
import { cronAccess } from '../../../../lib/telemetry/cron-auth';
import { alertDestination, deliverAlert } from '../../../../lib/ops/alerts';
import { evaluateHealthAlerts, type HealthDigest, type HealthSnapshot } from '../../../../lib/ops/health-alerts';
import { commerceAlertMode, evaluateCommerceAlerts, readCommerceAlertSnapshot } from '../../../../lib/ops/commerce-alerts';

export const runtime = 'nodejs';
export const maxDuration = 30;

/** Scheduled health alerting.
 *
 * Runs without a user session (cron credential only) and uses the aggregate-only
 * public health RPC, so no secret service key is required. It alerts only when
 * something needs a human:
 *  - `unavailable`: the snapshot could not be read at all (repeats each run during
 *    an outage: a monitor that goes quiet on failure is worse than a noisy one).
 *  - `cost-exhausted`: the hourly chat budget is spent (sent once per hour, on the
 *    :00 run).
 *  - `content-not-ready`: one daily digest at 08:00 UTC while the launch content
 *    gate is still blocked.
 *  - `ok`: nothing is sent.
 *
 * `?test=1` (also cron-credential-gated) sends one labelled test alert through the
 * same delivery path, proving the destination accepts deliveries.
 *
 * Delivery requires `KINNSO_ALERT_WEBHOOK_URL`. Without it the route still runs
 * and reports `delivered:false`, so a missing binding is visible rather than
 * silently pretending to alert. The scheduler credential is `CRON_SECRET`
 * (Vercel sends it automatically once set); without it the route no-ops so the
 * scheduled invocation never produces log noise.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return reply({ ok: true, data: { skipped: 'cron-secret-not-configured', delivered: false } });
  }
  const denied = cronAccess(request, process.env, { allowProductionDeploymentOrigin: true });
  if (denied) return failure(denied, denied === 'FORBIDDEN' ? 403 : 401);

  const destination = alertDestination(process.env);
  const query = new URL(request.url).searchParams;
  const commerceMode = commerceAlertMode(process.env);
  if (commerceMode === 'invalid') return failure('UNAVAILABLE', 503);
  const dryRun = query.get('dryRun') === '1' || commerceMode === 'preview';
  if (query.get('test') === '1') {
    if (dryRun) return reply({ ok: true, data: { test: true, dryRun: true, delivered: false } });
    const simulated = query.get('state');
    const allowed = ['unavailable', 'cost-exhausted', 'booking-queue-stale', 'email-delivery-failing', 'content-not-ready', 'waivers-expiring'];
    const simulatedState = simulated && allowed.includes(simulated) ? (simulated as 'unavailable' | 'cost-exhausted' | 'booking-queue-stale' | 'email-delivery-failing' | 'content-not-ready' | 'waivers-expiring') : null;
    const text = simulatedState
      ? `KinnsoOS simulated failure drill (${simulatedState}): this is a labelled test of the incident path, not a real incident. Delivery classification and transport are being verified.`
      : 'KinnsoOS alert self-test (scheduler path): delivery works end to end. No incident is implied.';
    const result = await deliverAlert(
      {
        text,
        state: simulatedState ?? 'test',
        site: process.env.KINNSO_SITE_URL ?? '',
        checkedAt: new Date().toISOString(),
        ...(simulatedState ? { simulated: true } : {}),
      },
      process.env,
    );
    return result.delivered
      ? reply({ ok: true, data: { test: true, delivered: true, status: result.status } })
      : reply({ ok: true, data: { test: true, delivered: false, reason: result.reason, webhookConfigured: destination.configured } }, result.reason === 'webhook-not-configured' ? 200 : 503);
  }

  const site = process.env.KINNSO_SITE_URL ?? '';
  const target = process.env.KINNSO_SUPABASE_URL ?? '';
  const key = process.env.KINNSO_SUPABASE_PUBLISHABLE_KEY ?? '';
  const limit = Number.parseInt(process.env.KINNSO_CHAT_TURNS_PER_HOUR ?? '30', 10);
  const now = new Date();
  const commerceRead = commerceMode === 'off' ? Promise.resolve(null) : readCommerceAlertSnapshot(process.env);

  let snapshot: HealthSnapshot | null = null;
  let digest: HealthDigest | null = null;
  let reason = '';

  const read = async (rpc: string) => {
    const response = await fetch(`${target}/rest/v1/rpc/${rpc}`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('snapshot unavailable');
    return response.json();
  };
  try {
    const [health, delivery, launchDigest] = await Promise.all([
      read('kinnso_public_health'), read('kinnso_email_outbox_health_v1'), read('kinnso_public_launch_digest').catch(() => null),
    ]);
    snapshot = { ...health, emailOutboxSending: delivery.sending ?? 0, emailOutboxStaleSending: delivery.staleSending ?? 0 } as HealthSnapshot;
    digest = launchDigest as HealthDigest | null;
  } catch {
    reason = 'snapshot unavailable';
  }

  const commerce = await commerceRead;
  const alerts = [
    ...evaluateHealthAlerts({ snapshot, digest, limit, now, ...(reason ? { unavailableReason: reason } : {}) }),
    ...(commerceMode === 'off' ? [] : evaluateCommerceAlerts(commerce, now, dryRun)),
  ];
  const commerceData = commerceMode === 'off' ? {} : { commerce };

  if (dryRun) {
    return reply({
      ok: true,
      data: {
        dryRun: true, state: alerts[0]?.state ?? 'ok', states: alerts.map(alert => alert.state),
        delivered: false, snapshot, digest, ...commerceData, webhookConfigured: destination.configured,
      },
    }, commerceMode !== 'off' && !commerce ? 503 : 200);
  }

  if (alerts.length === 0) {
    if (commerceMode === 'live' && !commerce) return failure('UNAVAILABLE', 503);
    return reply({
      ok: true,
      data: { state: 'ok', states: [], delivered: false, webhookConfigured: destination.configured, snapshot, digest, site: Boolean(site), ...commerceData },
    });
  }

  const state = alerts[0].state;
  const states = alerts.map(alert => alert.state);
  const text = alerts.map(alert => alert.text).join('\n\n');

  const result = await deliverAlert(
    {
      text,
      state,
      states,
      site,
      checkedAt: now.toISOString(),
      snapshot,
      ...(digest ? { digest } : {}),
      ...commerceData,
      limit,
    },
    process.env,
  );

  if (!result.delivered) {
    return result.reason === 'webhook-not-configured'
      ? reply({ ok: true, data: { state, states, delivered: false, reason: result.reason, webhookConfigured: false, snapshot, ...commerceData } })
      : failure('UNAVAILABLE', 503);
  }
  return reply({ ok: true, data: { state, states, delivered: true, webhookConfigured: true, snapshot, ...commerceData } });
}
