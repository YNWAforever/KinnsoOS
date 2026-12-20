import {draftSchema} from '../agent-connect/draft.ts';
import {uuid} from '../api/validation.ts';

export type GuideEvidenceBasis = 'own' | 'licensed' | 'reference';

export type GuideEvidenceItem = {
  id: string;
  basis: GuideEvidenceBasis;
  title: string;
  note: string;
  url?: string;
  rightsNote?: string;
  stopIds: string[];
  importedStopIndex?: number;
};

export type GuideCompletionSheet = {
  revision: number;
  items: GuideEvidenceItem[];
  dismissedImportStops: number[];
};

type SheetContents = Omit<GuideCompletionSheet, 'revision'>;
type CompletionWrite = SheetContents & {expectedRevision: number; requestId: string};

function hasFields(
  value: unknown,
  required: string[],
  optional: string[] = [],
): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function text(value: unknown, limit: number): string | null {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value)) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > limit * 2 || Array.from(trimmed).length > limit) return null;
  return trimmed;
}

export function isValidEvidenceUrl(value: string): boolean {
  if (!text(value, 500) || /[\s\\]/u.test(value)) return false;
  return /^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value) && URL.canParse(value);
}

function isRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isImportIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= 0 && value < draftSchema.properties.stops.maxItems;
}

function parseStopIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  for (const id of value) {
    if (!uuid(id)) return null;
    ids.add(id.toLowerCase());
    if (ids.size > 200) return null;
  }
  return [...ids].sort();
}

function parseItem(value: unknown): GuideEvidenceItem | null {
  if (!hasFields(value, ['id', 'basis', 'title', 'note', 'stopIds'], ['url', 'rightsNote', 'importedStopIndex'])) {
    return null;
  }
  const {id, basis} = value;
  if (!uuid(id) || (basis !== 'own' && basis !== 'licensed' && basis !== 'reference')) return null;
  const title = text(value.title, 200);
  const note = text(value.note, 4000);
  const stopIds = parseStopIds(value.stopIds);
  if (!title || !note || !stopIds) return null;

  const item: GuideEvidenceItem = {id: id.toLowerCase(), basis, title, note, stopIds};
  if (Object.hasOwn(value, 'url')) {
    if (typeof value.url !== 'string' || !isValidEvidenceUrl(value.url)) return null;
    item.url = value.url;
  }
  if (Object.hasOwn(value, 'rightsNote')) {
    const rightsNote = text(value.rightsNote, 1000);
    if (basis !== 'licensed' || !rightsNote) return null;
    item.rightsNote = rightsNote;
  } else if (basis === 'licensed') {
    return null;
  }
  if (Object.hasOwn(value, 'importedStopIndex')) {
    if (!isImportIndex(value.importedStopIndex)) return null;
    item.importedStopIndex = value.importedStopIndex;
  }
  return item;
}

function parseContents(value: Record<string, unknown>): SheetContents | null {
  if (!Array.isArray(value.items) || value.items.length > 20 || !Array.isArray(value.dismissedImportStops)) {
    return null;
  }
  const dismissed = new Set<number>();
  for (const index of value.dismissedImportStops) {
    if (!isImportIndex(index)) return null;
    dismissed.add(index);
  }
  const items: GuideEvidenceItem[] = [];
  const ids = new Set<string>();
  for (const entry of value.items) {
    const item = parseItem(entry);
    if (!item || ids.has(item.id)) return null;
    if (item.importedStopIndex !== undefined && dismissed.has(item.importedStopIndex)) return null;
    ids.add(item.id);
    items.push(item);
  }
  return {items, dismissedImportStops: [...dismissed].sort((left, right) => left - right)};
}

export function parseCompletionSheet(value: unknown): GuideCompletionSheet | null {
  if (!hasFields(value, ['revision', 'items', 'dismissedImportStops']) || !isRevision(value.revision)) return null;
  const contents = parseContents(value);
  return contents && {revision: value.revision, ...contents};
}

export function parseCompletionWrite(value: unknown): CompletionWrite | null {
  if (!hasFields(value, ['expectedRevision', 'requestId', 'items', 'dismissedImportStops']) ||
      !isRevision(value.expectedRevision) || !uuid(value.requestId)) return null;
  const contents = parseContents(value);
  return contents && {expectedRevision: value.expectedRevision, requestId: value.requestId.toLowerCase(), ...contents};
}
