// Usage: node --experimental-strip-types scripts/kinnso-agent-inventory.mjs [--as-of <ISO instant>] <export.json|->
// Optional export rights: [{ legacyPostId, locale, status: 'cleared' | 'unresolved' }].
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { heldArticle } from '../apps/journeys/lib/agent-connect/references.ts';
import { authoredLanguage } from '../apps/journeys/lib/seo/public-language.ts';
import { legacyTimezone } from '../packages/sync/src/config.ts';
import { csvToArray } from '../packages/sync/src/transform/arrays.ts';
import { primaryCategory } from '../packages/sync/src/transform/category.ts';
import { legacyToIso } from '../packages/sync/src/transform/datetime.ts';

/** @typedef {import('../packages/sync/src/types.ts').LegacyPostBundle} LegacyPostBundle */

const slugPattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]{0,199}$/u;
const dateTime = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/;
const pathCategory = { destination: 'destinations', dining: 'dining', shopping: 'shopping' };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = id => Number.isSafeInteger(id) && id > 0;
const validSlug = value => typeof value === 'string' && slugPattern.test(value);
const key = (id, locale) => id + ':' + locale;

// Use the installed workspace esbuild to load the same TypeScript transform as sync.
// The bundle contains only checked-in code. The export is passed in after it loads.
async function loadSyncTransform() {
  try {
    const require = createRequire(new URL('../apps/journeys/package.json', import.meta.url));
    const { build } = require('esbuild');
    const bundle = await build({
      entryPoints: [fileURLToPath(new URL('../packages/sync/src/transform/index.ts', import.meta.url))],
      alias: { '@kinnso/honesty': fileURLToPath(new URL('../packages/honesty/src/index.ts', import.meta.url)) },
      bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent',
    });
    const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64');
    return (await import(moduleUrl)).transformPost;
  } catch {
    return null;
  }
}

const transformPost = await loadSyncTransform();

function readExport(input) {
  if (!object(input) || typeof input.legacyTimezone !== 'string' ||
      typeof input.cdnBase !== 'string' || !Array.isArray(input.bundles) ||
      (input.rights !== undefined && !Array.isArray(input.rights))) throw new Error('invalid_export');
  const timezone = legacyTimezone({ LEGACY_DB_TIMEZONE: input.legacyTimezone });
  const cdn = new URL(input.cdnBase);
  if (cdn.protocol !== 'https:' || cdn.username || cdn.password || cdn.search || cdn.hash) throw new Error('invalid_export');

  const rights = new Map();
  for (const approval of input.rights ?? []) {
    if (!object(approval) || !validId(approval.legacyPostId) || typeof approval.locale !== 'string' ||
        !['cleared', 'unresolved'].includes(approval.status)) throw new Error('invalid_rights');
    const locale = authoredLanguage(approval.locale);
    if (!locale) throw new Error('invalid_rights');
    const id = key(approval.legacyPostId, locale);
    rights.set(id, rights.has(id) ? 'conflict' : approval.status);
  }
  return { timezone, cdn: cdn.href.replace(/\/$/, ''), rights, bundles: input.bundles };
}

function timestamp(raw, timezone) {
  if (typeof raw !== 'string' || !dateTime.test(raw)) return null;
  const wallClock = legacyToIso(raw, 'UTC');
  // Date accepts some out-of-range calendar dates by rolling into the next month.
  if (wallClock?.slice(0, 19) !== raw.replace(' ', 'T').slice(0, 19)) return null;
  return legacyToIso(raw, timezone);
}

function readyContent(value) {
  if (typeof value !== 'string') return false;
  try {
    const blocks = JSON.parse(value);
    return Array.isArray(blocks) && blocks.some(block => object(block) && typeof block.type === 'string' && block.type.trim());
  } catch {
    return false;
  }
}

/** @param {LegacyPostBundle} bundle */
function inspect(bundle, bundleIndex, { timezone, cdn, rights, now }) {
  if (!object(bundle) || !object(bundle.post) || !Array.isArray(bundle.translations) ||
      !Array.isArray(bundle.categoryWeights) || !bundle.categoryWeights.every(weight =>
        object(weight) && typeof weight.category_slug === 'string' &&
        (weight.weight === null || Number.isFinite(weight.weight)))) throw new Error('invalid_bundle');

  const { post } = bundle;
  const legacyPostId = validId(post.id) ? post.id : null;
  const internalSlug = validSlug(post.slug) ? post.slug : null;
  const urlSlug = validSlug(post.url) ? post.url : null;
  const { category, defaulted } = primaryCategory(bundle.categoryWeights);
  const publishedAt = timestamp(post.published_at, timezone);
  const endsAt = timestamp(post.end_at, timezone);
  const shared = [];
  if (!legacyPostId || !internalSlug) shared.push('invalid_identity');
  if (!urlSlug) shared.push('unverified_public_path');
  if (defaulted) shared.push('unverified_public_category');
  if (legacyPostId === heldArticle.id || urlSlug === heldArticle.slug) shared.push('known_withdrawal');
  if (post.deleted_at === undefined) shared.push('unknown_post_withdrawal_status');
  else if (post.deleted_at !== null) shared.push('post_withdrawn');
  if (post.published_at === null) shared.push('unpublished');
  else if (!publishedAt) shared.push('invalid_publication_time');
  else if (Date.parse(publishedAt) > now) shared.push('not_yet_published');
  if (post.end_at !== null && !endsAt) shared.push('invalid_end_time');
  else if (endsAt && Date.parse(endsAt) < now) shared.push('expired');
  if (publishedAt && endsAt && endsAt < publishedAt) shared.push('invalid_publication_window');
  if (post.offers !== null && typeof post.offers !== 'string') shared.push('unknown_offer_status');
  else if (csvToArray(post.offers).length) shared.push('offer_review_required');

  let syncWarnings = [];
  const emittedLocales = new Set();
  try {
    if (!transformPost) throw new Error('sync_validation_unavailable');
    const transformed = transformPost(bundle, cdn, { legacyTimezone: timezone });
    syncWarnings = transformed.warnings;
    for (const translation of transformed.translations) emittedLocales.add(translation.locale);
    if (publishedAt && !transformed.article.published_at) {
      shared.push('sync_publication_rejected');
      shared.push(...new Set(syncWarnings.filter(warning => warning.kind === 'publication').map(warning => warning.code)));
    }
  } catch {
    shared.push('sync_verdict_required');
  }

  const translations = bundle.translations.length ? bundle.translations : [null];
  return translations.map(row => {
    if (bundle.translations.length && !object(row)) throw new Error('invalid_translation');
    const locale = typeof row?.locale === 'string' ? authoredLanguage(row.locale) : null;
    const reasons = [...shared];
    if (!row) reasons.push('missing_translation');
    else if (!locale) reasons.push('unsupported_locale');
    else if (row.deleted_at === null && (row.locale !== locale || !emittedLocales.has(locale))) {
      reasons.push('sync_locale_mismatch');
    }
    if (row && row.deleted_at === undefined) reasons.push('unknown_translation_withdrawal_status');
    else if (row && row.deleted_at !== null) reasons.push('translation_withdrawn');
    if (row && (typeof row.title !== 'string' || !row.title.trim() || !readyContent(row.content))) {
      reasons.push('incomplete_translation');
    }
    if (syncWarnings.some(warning => warning.code === 'content_parse_failed' && warning.locale === row?.locale)) {
      reasons.push('content_parse_failed');
    }
    const clearance = rights.get(key(legacyPostId, locale));
    if (clearance !== 'cleared') reasons.push(clearance === 'conflict' ? 'rights_conflict' : 'rights_unresolved');

    const publicPath = locale && urlSlug && !defaulted
      ? '/' + locale + '/articles/' + pathCategory[category] + '/' + encodeURIComponent(urlSlug)
      : null;
    return {
      bundleIndex, legacyPostId, internalSlug, urlSlug, locale, publicPath, publishedAt, endsAt, reasons,
      // The mirror upsert falls back to the internal slug if the original URL is null.
      mirrorUrl: urlSlug ?? (post.url === null ? internalSlug : null),
    };
  });
}

function flagCollisions(rows, field, reason, instance = row => row.bundleIndex) {
  const identities = new Map();
  for (const row of rows) {
    const value = field(row);
    if (value == null) continue;
    if (!identities.has(value)) identities.set(value, new Set());
    identities.get(value).add(instance(row));
  }
  for (const row of rows) {
    if (identities.get(field(row))?.size > 1) row.reasons.push(reason);
  }
}

export function assessInventory(input, asOf = new Date().toISOString()) {
  const now = Date.parse(asOf);
  if (typeof asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(asOf) ||
      !Number.isFinite(now) || !timestamp(asOf.slice(0, 19).replace('T', ' '), 'UTC')) throw new Error('invalid_as_of');

  const { timezone, cdn, rights, bundles } = readExport(input);
  const rows = bundles.flatMap((bundle, index) => inspect(bundle, index, { timezone, cdn, rights, now }));
  flagCollisions(rows, row => row.legacyPostId, 'legacy_id_collision');
  flagCollisions(rows, row => row.internalSlug, 'internal_slug_collision');
  flagCollisions(rows, row => row.mirrorUrl, 'mirror_url_collision');
  flagCollisions(rows, row => row.publicPath, 'public_path_collision');
  flagCollisions(rows, row => row.locale && key(row.bundleIndex, row.locale), 'locale_collision', row => row);

  const decisions = rows.map(({ mirrorUrl: _mirrorUrl, ...row }) => ({
    ...row, decision: row.reasons.length ? 'hold' : 'ready',
  }));
  const ready = decisions.filter(row => row.decision === 'ready').length;
  return {
    mode: 'dry-run', asOf: new Date(now).toISOString(), legacyTimezone: timezone,
    counts: { bundles: bundles.length, ready, hold: decisions.length - ready }, decisions,
  };
}

function main() {
  try {
    const { values, positionals } = parseArgs({
      options: { 'as-of': { type: 'string' } }, allowPositionals: true,
    });
    if (positionals.length !== 1) throw new Error('arguments');
    const [source] = positionals;
    const input = JSON.parse(readFileSync(source === '-' ? 0 : source, 'utf8').replace(/^\uFEFF/, ''));
    process.stdout.write(JSON.stringify(assessInventory(input, values['as-of']), null, 2) + '\n');
  } catch {
    process.stderr.write('Expected an approved JSON export and a valid --as-of ISO instant when supplied.\n');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
