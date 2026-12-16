import type { PilotInterestLanguage, PilotInterestNotice } from './notice.ts';

export type { PilotInterestLanguage } from './notice.ts';

export type PilotInterestAction =
  | { action: 'withdraw'; expectedRevision: number }
  | {
      action: 'join' | 'updateLanguage';
      expectedRevision: number;
      language: PilotInterestLanguage;
      noticeVersion: string;
      noticeDigest: string;
    };

export function parsePilotInterestLanguage(value: unknown): PilotInterestLanguage | null {
  return value === 'en' || value === 'zh-HK' ? value : null;
}

function hasExactKeys(value: object, keys: readonly string[]): boolean {
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
  });
}

export function parsePilotInterestAction(value: unknown): PilotInterestAction | null {
  if (typeof value !== 'object' || value === null) return null;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;

  const action: unknown = Object.getOwnPropertyDescriptor(value, 'action')?.value;
  const commonKeys = ['action', 'expectedRevision'];
  if (action === 'withdraw') {
    if (!hasExactKeys(value, commonKeys)) return null;
  } else if (action === 'join' || action === 'updateLanguage') {
    if (!hasExactKeys(value, [...commonKeys, 'language', 'noticeVersion', 'noticeDigest'])) return null;
  } else {
    return null;
  }

  const { expectedRevision, language, noticeVersion, noticeDigest } = value as Record<string, unknown>;
  if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return null;
  if (action === 'withdraw') return { action, expectedRevision };

  const chosenLanguage = parsePilotInterestLanguage(language);
  if (!chosenLanguage || typeof noticeVersion !== 'string' || noticeVersion !== noticeVersion.trim() ||
      noticeVersion.length === 0 || noticeVersion.length > 240 || [...noticeVersion].length > 120 ||
      typeof noticeDigest !== 'string' || noticeDigest.length !== 64 || !/^[a-f0-9]+$/.test(noticeDigest)) return null;

  return { action, expectedRevision, language: chosenLanguage, noticeVersion, noticeDigest };
}

export type PilotInterestOwnRow =
  | { status: 'none'; revision: 0 }
  | { status: 'withdrawn'; revision: number }
  | {
      status: 'interested';
      revision: number;
      chosenLanguage: PilotInterestLanguage;
      noticeVersion: string;
      noticeDigest: string;
    };

type PublicNotice = Pick<PilotInterestNotice, 'version' | 'digest'>;

export type PilotInterestState = { revision: number; activeNotice?: PublicNotice } & (
  | { status: 'none' | 'withdrawn'; noticeMatches: false }
  | { status: 'interested-current'; chosenLanguage: PilotInterestLanguage; noticeMatches: true }
  | { status: 'interested-stale'; chosenLanguage: PilotInterestLanguage; noticeMatches: false }
);

/** Project a row already scoped to the authenticated account by the trusted RPC. */
export function projectPilotInterestState(
  row: PilotInterestOwnRow | null,
  activeNotice: PublicNotice | null,
): PilotInterestState {
  const metadata = activeNotice ? { activeNotice: { version: activeNotice.version, digest: activeNotice.digest } } : {};
  if (!row || row.status === 'none') return { status: 'none', revision: 0, noticeMatches: false, ...metadata };
  if (row.status === 'withdrawn') return { status: 'withdrawn', revision: row.revision, noticeMatches: false, ...metadata };

  const ownInterest = { revision: row.revision, chosenLanguage: row.chosenLanguage, ...metadata };
  if (activeNotice && row.noticeVersion === activeNotice.version && row.noticeDigest === activeNotice.digest) {
    return { status: 'interested-current', noticeMatches: true, ...ownInterest };
  }
  return { status: 'interested-stale', noticeMatches: false, ...ownInterest };
}
