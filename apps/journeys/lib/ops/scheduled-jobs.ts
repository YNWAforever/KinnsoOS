export type ScheduledJob = {
  id: string;
  path: string;
  capability: string;
  schedule: string | null;
  status: 'scheduled' | 'unscheduled' | 'handoff';
  requiredEnv: string[];
  owner: string;
  runbook: string;
  reason?: string;
  webOnly?: true;
};

export const SCHEDULED_JOBS: readonly ScheduledJob[] = [
  {
    id: 'health_alert',
    path: '/api/cron/health-alert',
    capability: 'ops',
    schedule: '*/15 * * * *',
    status: 'scheduled',
    requiredEnv: ['CRON_SECRET', 'KINNSO_SITE_URL', 'KINNSO_SUPABASE_URL', 'KINNSO_SUPABASE_PUBLISHABLE_KEY', 'KINNSO_ALERT_WEBHOOK_URL'],
    owner: 'platform_operations',
    runbook: 'docs/implementation/HEALTH_ALERTING_2026-11-09.md',
  },
  {
    id: 'email_outbox',
    path: '/api/cron/email-outbox',
    capability: 'notifications',
    schedule: '*/15 * * * *',
    status: 'scheduled',
    requiredEnv: ['CRON_SECRET', 'KINNSO_SITE_URL', 'KINNSO_SUPABASE_URL', 'KINNSO_SUPABASE_SERVICE_ROLE_KEY', 'KINNSO_EMAIL_PROVIDER'],
    owner: 'platform_operations',
    runbook: 'docs/implementation/EMAIL_DELIVERY_DESIGN_2026-11-10.md',
  },
  {
    id: 'payment_expiry',
    path: '/api/cron/payment-expiry',
    capability: 'payment',
    schedule: '*/15 * * * *',
    status: 'unscheduled',
    requiredEnv: ['CRON_SECRET'],
    owner: 'platform_operations',
    runbook: 'docs/implementation/METRICS_AND_ALERTS.md',
    reason: 'Provision only after payment is approved and expiry/reminder idempotency is verified against the target project.',
  },
  {
    id: 'collaboration_reminders',
    path: '/api/cron/collaboration-reminders',
    capability: 'notifications',
    schedule: '0 * * * *',
    status: 'unscheduled',
    requiredEnv: ['CRON_SECRET', 'KINNSO_SUPABASE_URL', 'KINNSO_SUPABASE_SERVICE_ROLE_KEY'],
    owner: 'platform_operations',
    runbook: 'docs/implementation/METRICS_AND_ALERTS.md',
    reason: 'No checked provider schedule exists; enable with notification rollout and verify bounded pagination completes.',
  },
  {
    id: 'media_cleanup',
    path: '/api/cron/media-cleanup',
    capability: 'media',
    schedule: '0 3 * * *',
    status: 'unscheduled',
    requiredEnv: ['CRON_SECRET'],
    owner: 'platform_operations',
    runbook: 'docs/implementation/METRICS_AND_ALERTS.md',
    reason: 'Deletion job needs an approved provider schedule and a verified retention window before activation.',
  },
  {
    id: 'telemetry_retention',
    path: '/api/cron/telemetry-retention',
    capability: 'telemetry',
    schedule: '30 3 * * *',
    status: 'unscheduled',
    requiredEnv: ['CRON_SECRET', 'KINNSO_SUPABASE_URL', 'KINNSO_SUPABASE_SERVICE_ROLE_KEY'],
    owner: 'platform_operations',
    runbook: 'docs/implementation/METRICS_AND_ALERTS.md',
    reason: 'Retention pruning needs an approved provider schedule and a verified retention window before activation.',
  },
  {
    id: 'booking_reservation_expiry',
    path: '/api/cron/booking-reservation-expire',
    capability: 'booking',
    schedule: null,
    status: 'unscheduled',
    webOnly: true,
    requiredEnv: ['CRON_SECRET', 'SUPABASE_SERVICE_ROLE_KEY'],
    owner: 'platform_operations',
    runbook: 'docs/operations/commerce-stage-3-reservation-expiry.md',
    reason: 'Web owns this route. Expiry is enforced by the database clock; no hosted cleanup schedule is approved.',
  },
  {
    id: 'traveller_analytics_retention',
    path: '/api/cron/traveller-analytics-retention',
    capability: 'telemetry',
    schedule: '0 4 * * *',
    status: 'handoff',
    requiredEnv: ['CRON_SECRET', 'KINNSO_TRAVELLER_ANALYTICS_RETENTION_OWNER'],
    owner: 'platform_operations',
    runbook: 'docs/journeys-legacy-cron-handoff.md',
    reason: 'The legacy web deployment owns this schedule; leaving the Journeys variable unset avoids two schedulers.',
  },
  {
    id: 'travelpayouts_sync',
    path: '/api/cron/travelpayouts-sync',
    capability: 'telemetry',
    schedule: '0 3 * * *',
    status: 'handoff',
    requiredEnv: ['CRON_SECRET', 'TRAVELPAYOUTS_API_TOKEN', 'KINNSO_TRAVELPAYOUTS_SYNC_OWNER'],
    owner: 'platform_operations',
    runbook: 'docs/journeys-legacy-cron-handoff.md',
    reason: 'The legacy web deployment owns this schedule; do not duplicate it on Journeys.',
  },
] as const;

type CronEntry = { path: string; schedule: string };
type ScheduleVerification = { missing: string[]; unknown: string[]; mismatched: string[] };

function verifyOwner(crons: readonly CronEntry[], ownerStatus: 'scheduled' | 'handoff'): ScheduleVerification {
  const scheduled = SCHEDULED_JOBS.filter(job => job.status === ownerStatus);
  const missing: string[] = [];
  const unknown: string[] = [];
  const mismatched: string[] = [];
  for (const job of scheduled) {
    const entries = crons.filter(entry => entry.path === job.path);
    if (entries.length !== 1) missing.push(job.id);
    else if (entries[0].schedule !== job.schedule) mismatched.push(job.id);
  }
  for (const entry of crons) {
    const job = SCHEDULED_JOBS.find(item => item.path === entry.path);
    if (!job) unknown.push(entry.path);
    else if (job.status !== ownerStatus && !mismatched.includes(job.id)) mismatched.push(job.id);
  }
  return { missing, unknown, mismatched };
}

export function verifySchedules(crons: readonly CronEntry[]): ScheduleVerification {
  return verifyOwner(crons, 'scheduled');
}

export function verifyLegacySchedules(crons: readonly CronEntry[]): ScheduleVerification {
  return verifyOwner(crons, 'handoff');
}
