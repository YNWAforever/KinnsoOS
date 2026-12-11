import type {Profile} from './contracts';

/** Private, device-local creator profile draft. It never leaves this browser and is
 *  keyed by the signed-in account so another account on the same device cannot read it.
 *  Server persistence still happens only through the explicit confirmation command. */
export type ProfileDraft = {version: 1; profile: Profile; savedAt: string};
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const PREFIX = 'kinnso.creator.profileDraft.';
const MAX_DRAFT_BYTES = 16384;
const MAX_VALUES = 20;
const MAX_VALUE = 120;
const MAX_BIO = 4000;
const actorPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

function list(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map(item => item.trim())
    .filter(Boolean)
    .slice(0, MAX_VALUES)
    .map(item => item.slice(0, MAX_VALUE));
}

export function cleanProfile(value: unknown): Profile {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    bio: text(source.bio, MAX_BIO),
    niches: list(source.niches),
    content_pillars: list(source.content_pillars),
    tone: list(source.tone),
    languages: list(source.languages),
  };
}

function utf8Bytes(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function profileByteLength(profile: Profile): number {
  return utf8Bytes(JSON.stringify(cleanProfile(profile)));
}

export function profileWithinLimits(profile: Profile): boolean {
  return profileByteLength(profile) <= MAX_DRAFT_BYTES;
}

export function sameProfile(left: Profile, right: Profile): boolean {
  return JSON.stringify(cleanProfile(left)) === JSON.stringify(cleanProfile(right));
}

function key(actorId: string): string | null {
  return typeof actorId === 'string' && actorPattern.test(actorId) ? PREFIX + actorId.toLowerCase() : null;
}

export function readProfileDraft(storage: DraftStorage | null | undefined, actorId: string): ProfileDraft | null {
  const storageKey = key(actorId);
  if (!storageKey || !storage) return null;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw || raw.length > MAX_DRAFT_BYTES * 2) return null;
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || typeof value !== 'object' || value.version !== 1 || typeof value.savedAt !== 'string') return null;
    if (!value.profile || typeof value.profile !== 'object' || Array.isArray(value.profile)) return null;
    if (Number.isNaN(new Date(value.savedAt).getTime())) return null;
    return {version: 1, profile: cleanProfile(value.profile), savedAt: value.savedAt};
  } catch {
    return null;
  }
}

export function writeProfileDraft(storage: DraftStorage | null | undefined, actorId: string, profile: Profile, now: Date = new Date()): ProfileDraft {
  const storageKey = key(actorId);
  if (!storageKey) throw new Error('ACCOUNT_REQUIRED');
  if (!storage) throw new Error('LOCAL_STORAGE_UNAVAILABLE');
  const clean = cleanProfile(profile);
  if (!profileWithinLimits(clean)) throw new Error('PROFILE_TOO_LARGE');
  const draft: ProfileDraft = {version: 1, profile: clean, savedAt: now.toISOString()};
  storage.setItem(storageKey, JSON.stringify(draft));
  return draft;
}

export function clearProfileDraft(storage: DraftStorage | null | undefined, actorId: string): void {
  const storageKey = key(actorId);
  if (!storageKey || !storage) return;
  try { storage.removeItem(storageKey); } catch { /* A read-only cache cannot leak the draft; nothing else to do. */ }
}

/** UI copy is deliberately explicit: this draft is not a server copy. */
export function draftSavedLabel(savedAt: string | null, locale: string): string | null {
  if (!savedAt) return null;
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return null;
  const time = new Intl.DateTimeFormat(locale === 'zh-HK' ? 'zh-HK' : 'en', {dateStyle: 'medium', timeStyle: 'short'}).format(date);
  return locale === 'zh-HK' ? `已儲存於此裝置：${time}` : `Saved on this device: ${time}`;
}
