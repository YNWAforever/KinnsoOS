export type HomeUpcoming = {guideTitle: string; startsOn: string; daysUntil: number};

export type HomeSummary = {
  paymentDue: number;
  pending: number;
  unread: number;
  upcoming: HomeUpcoming | null;
};

function items(body: unknown): Array<Record<string, unknown>> {
  const data = (body as {data?: {items?: unknown}} | null)?.data;
  if (!Array.isArray(data?.items)) return [];
  return data.items.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
}

function countStatus(rows: Array<Record<string, unknown>>, status: string): number {
  return rows.filter(row => row.status === status).length;
}

/** Derives the signed-in home attention cards from existing API payloads. */
export function homeSummaryFromReads(requestBody: unknown, upcomingBody: unknown, inboxBody: unknown): HomeSummary {
  const requests = items(requestBody);
  const upcomingRows = items(upcomingBody);
  const unread = (inboxBody as {data?: {unreadCount?: unknown}} | null)?.data?.unreadCount;
  const first = upcomingRows[0];
  return {
    paymentDue: countStatus(requests, 'awaiting_payment'),
    pending: countStatus(requests, 'requested'),
    unread: typeof unread === 'number' && Number.isFinite(unread) && unread > 0 ? Math.floor(unread) : 0,
    upcoming: first && typeof first.guideTitle === 'string' && typeof first.startsOn === 'string'
      ? {guideTitle: first.guideTitle, startsOn: first.startsOn, daysUntil: Number(first.daysUntil) || 0}
      : null,
  };
}
