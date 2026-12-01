import {meetingText,legText} from './field-directions.ts';
import type { Walk } from './plans.ts';

/** One plain-text layout shared by the printed street sheet and the copy action. */
export function walkSheetText(walk: Walk): string {
  const lines: string[] = [walk.title, walk.credit ? `${walk.credit.name} · 第 ${walk.credit.version} 版` : '已審核示範路線'];
  if (walk.fieldDirections) lines.push(...meetingText(walk.fieldDirections));
  walk.stops.forEach((stop, index) => {
    lines.push('', `${index + 1}. ${stop.name}`, stop.detail);
    if (walk.fieldDirections && index>0) lines.push(...legText(walk.fieldDirections.legs[index-1]));
    if (stop.shopNote) {
      const until = stop.shopNote.expiresAt.slice(0, 10);
      lines.push(`分店消息：${stop.shopNote.branchName} — ${stop.shopNote.note}（有效至 ${until}）`);
    }
  });
  if (walk.tip) lines.push('', walk.tip);
  return lines.join('\n');
}

/** A shareable recap of a finished walk. Private notes stay on the device and are only counted. */
export function walkRecapText(walk: Walk, completedAt: string | null, notes: number): string {
  const lines = [walk.title, walk.credit ? `${walk.credit.name} · 第 ${walk.credit.version} 版` : '已審核示範路線'];
  if (completedAt) lines.push(`完成於 ${completedAt.slice(0, 10)}`);
  lines.push('', ...walk.stops.map((stop, index) => `${index + 1}. ${stop.name}`));
  if (notes > 0) lines.push('', `此裝置另有 ${notes} 則私人筆記，未包含在分享內容。`);
  return lines.join('\n');
}
