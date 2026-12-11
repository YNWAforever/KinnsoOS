import type { Walk } from './plans.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An approved walk adopts its pinned guide version through the established trip
 * adoption flow, so the trip keeps the creator credit instead of a manual copy.
 * Trip workspace pages are served for English and Chinese only.
 */
export function walkAdoptionPath(walk: Walk, flowId: string): string | null {
  const credit = walk.credit;
  if (!credit || !uuid.test(credit.guideId) || typeof flowId !== 'string' || !uuid.test(flowId)) return null;
  if (!Number.isSafeInteger(credit.version) || credit.version < 1) return null;
  // Trip workspace pages are served for English and Chinese; both walk markets use Chinese.
  const language = 'zh-HK';
  return `/${language}/g/${credit.guideId}?` + new URLSearchParams({ adopt: '1', flow: flowId, version: String(credit.version) });
}
