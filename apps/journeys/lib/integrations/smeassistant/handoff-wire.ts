import type { SmeHandoffOffer, SmeHandoffSnapshot } from './handoff-types';

export function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function plain(value: unknown, max: number, multiline = false, empty = false): value is string {
  return typeof value === 'string' && (empty || value.length > 0) && value.trim() === value &&
    Array.from(value).length <= max &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(
      multiline ? value.replaceAll('\n', '') : value);
}

function day(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validOffer(value: unknown, market: 'hk' | 'tw'): value is SmeHandoffOffer {
  if (!exact(value, ['title', 'details', 'terms', 'priceAmount', 'currency', 'validFrom', 'validUntil', 'revision']))
    return false;
  const { title, details, terms, priceAmount, currency, validFrom, validUntil, revision } = value;
  // The database checks the market day after locking, only on first acceptance.
  // A lost response can still be retried across midnight within the code lifetime.
  return plain(title, 200) && plain(details, 10000, true) && plain(terms, 10000, true, true) &&
    day(validFrom) && day(validUntil) && validFrom <= validUntil &&
    typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0 &&
    (priceAmount === null ? currency === null :
      typeof priceAmount === 'string' && /^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(priceAmount) &&
      currency === (market === 'hk' ? 'HKD' : 'TWD'));
}

export function validSnapshot(value: unknown): value is SmeHandoffSnapshot {
  if (!exact(value, ['businessName', 'market', 'locationName', 'address', 'district', 'industry', 'offer']))
    return false;
  const { businessName, market, locationName, address, district, industry, offer } = value;
  return (market === 'hk' || market === 'tw') && plain(businessName, 200) && plain(locationName, 200) &&
    (address === null || plain(address, 500)) && (district === null || plain(district, 120)) &&
    (industry === null || plain(industry, 120)) && (offer === null || validOffer(offer, market));
}

type Message = { version: 1; codeHash: string } & (
  { action: 'preview' } | { action: 'deliver'; snapshot: SmeHandoffSnapshot }
);

export function validMessage(value: unknown): value is Message {
  const keys = ['version', 'action', 'codeHash'];
  return ((exact(value, keys) && value.action === 'preview') ||
    (exact(value, [...keys, 'snapshot']) && value.action === 'deliver' && validSnapshot(value.snapshot))) &&
    value.version === 1 && typeof value.codeHash === 'string' && /^[0-9a-f]{64}$/.test(value.codeHash);
}
