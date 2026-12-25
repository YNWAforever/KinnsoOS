export type HealthSnapshot = {
  publishedGuides: number;
  syntheticGuides: number;
  attestedGuides: number;
  verifiedGuides: number;
  chatTurnsUsedThisHour: number;
  pendingBookingRequests: number;
  stalePendingBookingRequests: number;
  oldestPendingBookingHours: number;
  emailOutboxEnabled: boolean;
  emailOutboxPending: number;
  emailOutboxFailed: number;
  emailOutboxOldestPendingHours: number;
  emailOutboxSending?: number;
  emailOutboxStaleSending?: number;
};

export type HealthDigest = {
  signoffsAccepted: number;
  waiversActive: number;
  waiversExpiringSoon: number;
  waiversExpired: number;
  rejectedGates: number;
  holdBlocks: number;
};

export type HealthAlertState =
  | 'unavailable'
  | 'cost-exhausted'
  | 'booking-queue-stale'
  | 'email-delivery-failing'
  | 'content-not-ready'
  | 'waivers-expiring';

export type HealthAlert = { state: HealthAlertState; text: string };

export function evaluateHealthAlerts(input: {
  snapshot: HealthSnapshot | null;
  digest: HealthDigest | null;
  limit: number;
  now: Date;
  unavailableReason?: string;
}): HealthAlert[] {
  const { snapshot, digest, limit, now } = input;
  if (input.unavailableReason !== undefined) {
    return [{
      state: 'unavailable',
      text: `KinnsoOS alert: operational snapshot unavailable (${input.unavailableReason}). Scheduled health checks cannot confirm the database.`,
    }];
  }
  if (!snapshot) return [];

  const alerts: HealthAlert[] = [];
  const firstQuarterHour = now.getUTCMinutes() < 15;
  const dailyWindow = now.getUTCHours() === 8 && firstQuarterHour;

  if (Number.isFinite(limit) && snapshot.chatTurnsUsedThisHour >= limit && firstQuarterHour) {
    alerts.push({
      state: 'cost-exhausted',
      text: `KinnsoOS alert: hourly chat budget exhausted (${snapshot.chatTurnsUsedThisHour}/${limit}). Chat turns are being rejected until the window resets.`,
    });
  }
  if (snapshot.stalePendingBookingRequests > 0 && dailyWindow) {
    alerts.push({
      state: 'booking-queue-stale',
      text: `KinnsoOS alert: ${snapshot.stalePendingBookingRequests} booking request(s) have waited longer than 72 hours (oldest ${snapshot.oldestPendingBookingHours}h, pending ${snapshot.pendingBookingRequests}). A creator has not opened their inbox; review the booking queue.`,
    });
  }
  if (
    snapshot.emailOutboxEnabled === true
    && (snapshot.emailOutboxFailed > 0
      || snapshot.emailOutboxOldestPendingHours >= 1
      || (snapshot.emailOutboxStaleSending ?? 0) > 0)
    && firstQuarterHour
  ) {
    alerts.push({
      state: 'email-delivery-failing',
      text: `KinnsoOS alert: email delivery is enabled but the outbox is not draining — ${snapshot.emailOutboxFailed} failed send(s), ${snapshot.emailOutboxPending} pending (oldest ${snapshot.emailOutboxOldestPendingHours}h), ${snapshot.emailOutboxStaleSending ?? 0} stale lease(s). Check the provider key and the sender cron.`,
    });
  }
  if (snapshot.verifiedGuides === 0 && dailyWindow) {
    alerts.push({
      state: 'content-not-ready',
      text: `KinnsoOS digest: content gate still blocked — ${snapshot.publishedGuides} published, ${snapshot.syntheticGuides} synthetic, ${snapshot.verifiedGuides} verified. Launch remains HOLD.`,
    });
  }
  if (digest && (digest.waiversExpiringSoon > 0 || digest.waiversExpired > 0) && dailyWindow) {
    alerts.push({
      state: 'waivers-expiring',
      text: `KinnsoOS digest: ${digest.waiversExpired} launch waiver(s) have expired and ${digest.waiversExpiringSoon} expire within 14 days. An expired waiver blocks launch again; review them in the launch panel.`,
    });
  }
  return alerts;
}
