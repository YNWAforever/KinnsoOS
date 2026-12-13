import 'server-only';
import {unstable_cache} from 'next/cache';
import {publicLanguages, type PublicLanguage} from '../seo/public-language.ts';
import {bundledDate, bundledIds, calendarDate, indexRows} from './archive.ts';
import {heldArticle, referencesFor} from '../agent-connect/references.ts';

const pilotSlugs = new Set<string>(referencesFor('en').articles.map(article => article.slug));
const root = 'https://raw.githubusercontent.com/YNWAforever/KinnsoOS/codex/editorial-feed/archive/';
const maxBytes = 1_500_000;
const day = 86_400_000;
const publisherDay = (time: number) => new Date(time + 8 * 3600_000).toISOString().slice(0, 10);
type Index = ReturnType<typeof indexRows>;
type Snapshot = {index: Index; checkedOn: string; validatedAt: number; expires: number};
const lastGood = new Map<PublicLanguage, Snapshot>();
const pending = new Map<PublicLanguage, Promise<Snapshot | undefined>>();
const retryAfter = new Map<PublicLanguage, number>();

async function download(locale: PublicLanguage): Promise<unknown> {
  if (!publicLanguages.includes(locale)) throw Error('editorial_locale');
  const response = await fetch(root + locale + '.json', {
    method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000),
  });
  const reader = response.body?.getReader();
  if (!reader) throw Error('editorial_unavailable');
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let size = 0, text = '';
  try {
    if (response.status !== 200 || Number(response.headers.get('content-length')) > maxBytes) throw Error();
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw Error();
      text += decoder.decode(value, {stream: true});
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    await reader.cancel().catch(() => {});
    throw Error('editorial_download');
  }
}

// Match the public export's script and title checks. No translated fallback.
function validTitle(title: string, locale: PublicLanguage) {
  const length = Array.from(title).length;
  if (length < 4 || length > 310 ||
      /[\ufffd\p{Cf}]|https?:\/\/|www\.|[\w.]+@[\w.]+|ignore previous instructions/iu.test(title)) return false;
  if (locale === 'ja') return /[\u3040-\u30fe]/u.test(title);
  if (locale === 'ko') return /[\uac00-\ud7af]/u.test(title);
  if (locale === 'th') return /[\u0e00-\u0e7f]/u.test(title);
  const han = title.match(/[\u3400-\u9fff]/gu)?.length ?? 0;
  if (locale === 'en') return (title.match(/[a-z]{2,}/gi)?.length ?? 0) >= 2 &&
    (title.match(/[a-z]/gi)?.length ?? 0) >= 2 * han;
  // Han alone is shared with Japanese. Allow short names such as 青の洞窟
  // in otherwise Chinese copy, including half-width kana after normalization.
  const normalized = title.normalize('NFKC');
  const other = normalized.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu);
  if (!han || (other?.length ?? 0) * 2 > han) return false;
  // Han-heavy Japanese headlines can pass the ratio. Allow a single name,
  // joining its long-vowel marks and middle dots, but reject travel phrases.
  const kana = normalized.replace(/[ー・]/gu, '').match(/[\p{Script=Hiragana}\p{Script=Katakana}]+/gu);
  return (kana?.length ?? 0) <= 1 && !/ガイド|おすすめ|モデルコース/u.test(normalized);
}

// Additions cannot hide missing identities. Compare both the release and the
// preceding snapshot so cold starts and gradual losses receive the same checks.
function checkCoverage(locale: PublicLanguage, index: Index, previous?: Index) {
  for (const category of ['destinations', 'dining', 'shopping']) {
    const ids = new Set(index.filter(({reading}) => reading.category === category).map(({reading}) => reading.id));
    const release = bundledIds(locale, category);
    const prior = previous?.filter(({reading}) => reading.category === category).map(({reading}) => reading.id);
    const lostTooMany = (baseline: string[]) => baseline.filter(id => !ids.has(id)).length * 20 > baseline.length;
    if (!ids.size || ids.size * 100 < release.length * 95 || lostTooMany(release) ||
        (prior && lostTooMany(prior))) throw Error('editorial_coverage');
  }
}

function accept(locale: PublicLanguage, payload: unknown, validatedAt: number) {
  const previous = lastGood.get(locale);
  const data = payload as Record<string, unknown> | null;
  if (data?.version !== 1 || data.locale !== locale || Object.keys(data).length !== 4 ||
      !calendarDate(data.checkedOn) || data.checkedOn < bundledDate ||
      data.checkedOn < publisherDay(validatedAt - 14 * day) || data.checkedOn > publisherDay(validatedAt) ||
      (previous && data.checkedOn < previous.checkedOn) ||
      !Array.isArray(data.rows) || !data.rows.length || data.rows.length > 10_000) throw Error('editorial_snapshot');

  const index = indexRows(locale, data.rows, data.checkedOn);
  if (index.length !== data.rows.length) throw Error('editorial_invalid_row');
  const seen = new Set<string>();
  for (const {reading} of index) {
    const slug = reading.id.split('/')[1];
    const key = slug.toLowerCase();
    if (seen.has(key) || key.includes(heldArticle.slug) || !validTitle(reading.title, locale) ||
        reading.date < '2010-01-01' ||
        (pilotSlugs.has(key) && (reading.category !== 'destinations' || key !== slug))) throw Error('editorial_invalid_record');
    seen.add(key);
  }
  checkCoverage(locale, index, previous?.index);
  lastGood.set(locale, {index, checkedOn: data.checkedOn, validatedAt, expires: Date.now() + 300_000});
}

// Next persists only a complete, validated tuple payload. Throw on refresh failure so the
// Data Cache keeps its previous entry. No holds, search terms or request data are cached.
const refresh = unstable_cache(async (locale: PublicLanguage) => {
  const payload = await download(locale);
  const validatedAt = Date.now();
  accept(locale, payload, validatedAt);
  return {payload, validatedAt};
}, ['editorial-v1', bundledDate], {revalidate: 3600});

async function load(locale: PublicLanguage) {
  try {
    const {payload, validatedAt} = await refresh(locale);
    // A warm Data Cache can outlive this process. Recheck against the installed cities and
    // the original validation date, even during a prolonged upstream outage.
    const local = lastGood.get(locale);
    if (!local || validatedAt > local.validatedAt) accept(locale, payload, validatedAt);
    else local.expires = Date.now() + 300_000;
  } catch {
    // A bundled reference may have been withdrawn. Back off on cold failure
    // without caching an error or replacing any validated snapshot.
    if (!lastGood.has(locale)) retryAfter.set(locale, Date.now() + 15_000);
  }
  return lastGood.get(locale);
}

export async function currentSnapshot(locale: PublicLanguage): Promise<Snapshot | undefined> {
  if (!publicLanguages.includes(locale)) return;
  const local = lastGood.get(locale);
  if (local && local.expires > Date.now()) return local;
  if (!local && (retryAfter.get(locale) ?? 0) > Date.now()) return;
  retryAfter.delete(locale);
  const existing = pending.get(locale);
  if (existing) return existing;
  const request = load(locale).finally(() => pending.delete(locale));
  pending.set(locale, request);
  return request;
}
