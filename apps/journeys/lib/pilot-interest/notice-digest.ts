import { createHash } from 'node:crypto';
import type { PilotInterestNotice } from './notice.ts';

const languages = ['en', 'zh-HK'] as const;

/** Server-only digest helper; never import this module from client components. */
export function canonicalPilotInterestNoticeDigest(notice: Omit<PilotInterestNotice, 'digest'>): string {
  const canonical = JSON.stringify(languages.map(language => [
    language, notice.version, notice.paragraphs[language],
  ]));
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
