import { createHash } from 'node:crypto';
import type { Environment } from '../contracts/capabilities.ts';

const languages = ['en', 'zh-HK'] as const;
export type PilotInterestLanguage = typeof languages[number];

export type PilotInterestNotice = Readonly<{
  version: string;
  digest: string;
  paragraphs: Readonly<Record<PilotInterestLanguage, readonly string[]>>;
}>;

export function canonicalPilotInterestNoticeDigest(notice: Omit<PilotInterestNotice, 'digest'>): string {
  const canonical = JSON.stringify(languages.map(language => [
    language, notice.version, notice.paragraphs[language],
  ]));
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

const draftContent = {
  version: 'draft-2026-12-17',
  paragraphs: Object.freeze({
    en: Object.freeze([
      'Registering interest is voluntary. Kinnso Operations may use your account and chosen language to contact you about a future pilot.',
      'Registering interest does not enroll you in a pilot or grant access. You can withdraw at any time. After withdrawal, we retain only the account reference, withdrawal status, revision and timestamps to prevent old requests from restoring your interest.',
    ]),
    'zh-HK': Object.freeze([
      '登記意向屬自願性質。Kinnso 營運團隊可能會使用你的帳戶及所選語言，就日後的試行計劃與你聯絡。',
      '登記意向不代表你已參加試行計劃或獲得使用權限。你可隨時撤回。撤回後，我們只保留帳戶識別資料、撤回狀態、版本編號及時間記錄，以防止舊有請求恢復你的意向。',
    ]),
  }),
};

export const draftPilotInterestNotice: PilotInterestNotice = Object.freeze({
  ...draftContent,
  digest: 'dea9e2bb583fa6e93b4ad3c3b5115af20919b112495cb5f945430a6fa862c174',
});

export function pilotInterestNotice(env: Environment): PilotInterestNotice | null {
  if (!env.KINNSO_ENABLED_CAPABILITIES?.split(',').includes('pilotInterest')) return null;
  const notice = draftPilotInterestNotice;
  if (env.KINNSO_PILOT_INTEREST_NOTICE_VERSION !== notice.version) return null;
  if (env.KINNSO_ENVIRONMENT === 'production' && notice.version.startsWith('draft-')) return null;
  return notice;
}
