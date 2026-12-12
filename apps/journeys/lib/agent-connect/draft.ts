import { CONSOLIDATED_ORIGIN, PUBLIC_ORIGIN } from '../seo/migration-policy.ts';
import { publicLanguages } from '../seo/public-language.ts';

export type AgentDraft = {
  version: 1;
  kind: 'trip' | 'guide';
  title: string;
  city: string;
  summary: string;
  stops: Array<{ name: string; note: string; sourceUrl?: string }>;
};

const kinds = ['trip', 'guide'] as const;
const limits = { title: 120, city: 80, summary: 1000, stops: 10, name: 120, note: 360, sourceUrl: 180 };
const unsafeChars = '\\u0000-\\u001F\\u007F-\\u009F\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uD800-\\uDFFF';
const outsideSpace = ' \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF';
const endOfInput = '(?![\\s\\S])';
const textPattern = '^(?=[' + outsideSpace + ']*[^' + outsideSpace + unsafeChars + '])[^' +
  unsafeChars + ']*' + endOfInput;
const validText = new RegExp(textPattern, 'u');
const locales = [...publicLanguages, 'zh-hk'].join('|');
const hosts = [PUBLIC_ORIGIN, CONSOLIDATED_ORIGIN].map(origin => new URL(origin).hostname.replaceAll('.', '\\.')).join('|');
const publicSection = '(?:articles/(?:destinations|dining|shopping)|g|guides|places?|attractions?|destinations)';
// A complete, shortest-form UTF-8 scalar in uppercase escapes. Exclude encoded
// C0/C1 and bidi controls before the parser applies the public slug rules.
const continuation = '%[89AB][0-9A-F]';
const bidiEscape = '%D8%9C|%E2(?:%80%(?:8[EF]|A[A-E])|%81%A[6-9])';
const utf8Escape = '(?:(?!' + bidiEscape + ')(?:' + [
  '%C2%[AB][0-9A-F]|%(?:C[3-9A-F]|D[0-9A-F])' + continuation,
  '(?:%E0%[AB][0-9A-F]|%E[1-9A-CEF]' + continuation + '|%ED%[89][0-9A-F])' + continuation,
  '(?:%F0%[9AB][0-9A-F]|%F[1-3]' + continuation + '|%F4%8[0-9A-F])' + continuation.repeat(2),
].join('|') + '))';
const rawNonAscii = '[^\\u0000-\\u007F' + unsafeChars + outsideSpace + ']';
const asciiSlug = '[A-Za-z0-9_.-]';
const slug = '(?![_.-])(?:(?:' + asciiSlug + '|' + rawNonAscii + ')+|(?:' + asciiSlug + '|' + utf8Escape + ')+)';
const sourcePattern = '^[' + outsideSpace + ']*https://(?:' + hosts + ')/(?:' + locales + ')/' +
  publicSection + '/(' + slug + ')[' + outsideSpace + ']*' + endOfInput;
const publicSource = new RegExp(sourcePattern, 'u');
const publicSlug = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]*$/u;
const draftFields = ['version', 'kind', 'title', 'city', 'summary', 'stops'];
const stopFields = ['name', 'note'];

function textSchema(maxLength: number) {
  return { type: 'string', minLength: 1, maxLength, pattern: textPattern } as const;
}

export const draftSchema = {
  type: 'object',
  additionalProperties: false,
  required: draftFields,
  properties: {
    version: { type: 'integer', const: 1 },
    kind: { type: 'string', enum: kinds },
    title: textSchema(limits.title),
    city: textSchema(limits.city),
    summary: textSchema(limits.summary),
    stops: {
      type: 'array',
      minItems: 1,
      maxItems: limits.stops,
      items: {
        type: 'object',
        additionalProperties: false,
        required: stopFields,
        properties: {
          name: textSchema(limits.name),
          note: textSchema(limits.note),
          sourceUrl: {
            type: 'string', maxLength: limits.sourceUrl, pattern: sourcePattern,
            description: 'Public Kinnso URL. The server checks decoded slug characters and URL semantics.',
          },
        },
      },
    },
  },
} as const;

function invalidDraft(): never {
  throw new Error('invalid_agent_draft');
}

function fields(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !required.every(key => Object.hasOwn(value, key)) ||
      !Object.keys(value).every(key => required.includes(key) || optional.includes(key))) invalidDraft();
  return value as Record<string, unknown>;
}

function text(value: unknown, maxLength: number): string {
  if (typeof value !== 'string' || value.length > maxLength * 2 ||
      Array.from(value).length > maxLength || !validText.test(value)) invalidDraft();
  return value.trim();
}

function sourceLink(value: unknown): string {
  const url = text(value, limits.sourceUrl);
  const slug = publicSource.exec(url)?.[1];
  if (!slug) invalidDraft();
  const decoded = decodeURIComponent(slug);
  if (!publicSlug.test(decoded) || (slug.includes('%') && encodeURIComponent(decoded) !== slug)) invalidDraft();
  return url;
}

export function parseAgentDraft(input: unknown): AgentDraft {
  const draft = fields(input, draftFields);
  if (draft.version !== 1 || (draft.kind !== 'trip' && draft.kind !== 'guide') ||
      !Array.isArray(draft.stops) || draft.stops.length < 1 || draft.stops.length > limits.stops) invalidDraft();
  return {
    version: 1,
    kind: draft.kind,
    title: text(draft.title, limits.title),
    city: text(draft.city, limits.city),
    summary: text(draft.summary, limits.summary),
    stops: Array.from(draft.stops, (value: unknown) => {
      const stop = fields(value, stopFields, ['sourceUrl']);
      const parsed = { name: text(stop.name, limits.name), note: text(stop.note, limits.note) };
      return Object.hasOwn(stop, 'sourceUrl') ? { ...parsed, sourceUrl: sourceLink(stop.sourceUrl) } : parsed;
    }),
  };
}

/** Check the complete plain-text preview before passing it to Studio, which clips at 8000. */
export function assertAgentDraftPreviewLength(preview: string): void {
  if (preview.length > 8000) throw new Error('agent_draft_preview_too_long');
}
