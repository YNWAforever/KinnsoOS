import { isIP } from 'node:net';
import { object, uuid } from '../api/validation.ts';
import { authoredLanguage } from '../seo/public-language.ts';

type Submission = { email: string; locale: string } & (
  | { action: 'creator_collab' | 'merchant_contact'; targetId: string; name: string; message: string }
  | { action: 'rsvp'; targetId: string }
  | { action: 'waitlist' }
);

function field(value: unknown, min: number, max: number): string {
  if (typeof value !== 'string') throw Error('INVALID');
  const text = value.trim();
  // PostgreSQL char_length counts Unicode code points, not UTF-16 units.
  if (Array.from(text).length < min || text.length > max || text.includes('\0')) throw Error('INVALID');
  return text;
}

export function parseSubmission(value: unknown): Submission {
  const common = ['action', 'email', 'locale', 'website', 'consent'];
  const { action, locale, email, consent, website, targetId, name, message } =
    object(value, [...common, 'targetId', 'name', 'message']);
  // The off-screen field must be present and empty, consent must be affirmative.
  if (website !== '' || consent !== true || typeof locale !== 'string') throw Error('INVALID');
  const language = authoredLanguage(locale);
  const address = field(email, 1, 254).toLowerCase();
  if (!language || address.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw Error('INVALID');
  const contact = { email: address, locale: language };
  if (action === 'waitlist') {
    object(value, common);
    return { action, ...contact };
  }
  if (!uuid(targetId)) throw Error('INVALID');
  if (action === 'rsvp') {
    object(value, [...common, 'targetId']);
    return { action, targetId, ...contact };
  }
  if (action !== 'creator_collab' && action !== 'merchant_contact') throw Error('INVALID');
  return { action, targetId, ...contact, name: field(name, 1, 120), message: field(message, 10, 4000) };
}

/** Deployed Remix header precedence. Use the same canonical address as
 * PostgreSQL host(inet) for the enquiry signature and session quota. */
export function submissionIp(headers: Headers): string | null {
  const raw = headers.get('x-vercel-forwarded-for') ?? headers.get('x-forwarded-for') ?? headers.get('x-real-ip');
  if (!raw) return null;
  const address = raw.split(',', 1)[0].trim();
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) {
    const decimal = address.split('.').map(Number).join('.');
    return isIP(decimal) === 4 ? decimal : null;
  }
  if (address.includes('%') || isIP(address) !== 6) return null;
  const compact = new URL('http://[' + address + ']').hostname.slice(1, -1);
  // URL serializes IPv4-mapped IPv6 in hex, PostgreSQL uses dotted octets.
  const mapped = /^::(ffff:)?(?:([0-9a-f]+):)?([0-9a-f]+)$/.exec(compact);
  if (!mapped) return compact;
  const upper = parseInt(mapped[2] ?? '0', 16);
  const lower = parseInt(mapped[3], 16);
  return '::' + (mapped[1] ?? '') + [upper >> 8, upper & 255, lower >> 8, lower & 255].join('.');
}
