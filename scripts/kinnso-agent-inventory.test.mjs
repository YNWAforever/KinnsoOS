import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { assessInventory } from './kinnso-agent-inventory.mjs';

const asOf = '2026-12-12T00:00:00.000Z';
const locales = ['en', 'zh-hk', 'zh-tw', 'zh-cn', 'ja', 'ko', 'th'];
const translation = (locale, extra = {}) => ({
  locale, title: 'Fixture', content: '[{"type":"text","content":"Fixture"}]',
  meta_tags: null, analyze_tags: null, faq_title: null, labels: null, validated_at: null, deleted_at: null,
  ...extra,
});
const bundle = (id, url, extra = {}, translations = [translation('zh-hk')]) => ({
  post: {
    id, slug: 'internal-' + id, url, thumbnails: null, authors: null, regions: null,
    offers: null, rating: null, views: null, published_at: '2026-12-12 07:00:00',
    end_at: null, edit_at: null, source: 'fixture', deleted_at: null, updated_at: null,
    ...extra,
  },
  translations, faqs: [], authors: [], tags: [], categoryWeights: [{ category_slug: 'destination', weight: 1 }],
});
const input = (bundles, rights = []) => ({ legacyTimezone: '+08:00', cdnBase: 'https://cdn.kinnso.ai', bundles, rights });
const clearance = (legacyPostId, locale = 'zh-hk') => ({ legacyPostId, locale, status: 'cleared' });

test('inventory records locale-specific source paths separately from internal identity and holds unclear rights', () => {
  const report = assessInventory(input([bundle(1429, 'public-west-kowloon', {},
    [translation('zh-hk'), translation('en', { content: '[{"marker":"PRIVATE_EXPORT"}]' })])], [clearance(1429)]), asOf);
  const [hk, en] = report.decisions;
  assert.equal(report.mode, 'dry-run');
  assert.equal(hk.legacyPostId, 1429);
  assert.equal(hk.internalSlug, 'internal-1429');
  assert.equal(hk.publicPath, '/zh-hk/articles/destinations/public-west-kowloon');
  assert.equal(hk.publishedAt, '2026-12-11T23:00:00.000Z');
  assert.equal(hk.decision, 'hold');
  assert.equal(en.locale, 'en');
  assert.equal(en.publicPath, '/en/articles/destinations/public-west-kowloon');
  assert.equal(en.decision, 'hold');
  assert.ok(en.reasons.includes('rights_unresolved'));
  assert.ok(!JSON.stringify(report).includes('PRIVATE_EXPORT'));
});

test('withdrawal dominates readiness even for known publicly readable Taipei 101 paths', () => {
  const withdrawn = locales.map(locale => translation(locale, { deleted_at: '2025-01-01 00:00:00' }));
  const report = assessInventory(input([
    bundle(387, 'tips-travel-taiwan-taipei-101-info', {}, withdrawn),
    bundle(701, 'withdrawn-post', { deleted_at: '2025-01-01 00:00:00' }),
    bundle(702, 'other-ta ipei', { url: null }),
  ], locales.map(locale => clearance(387, locale))), asOf);
  assert.equal(report.decisions.filter(row => row.reasons.includes('translation_withdrawn')).length, 7);
  assert.ok(report.decisions.filter(row => row.legacyPostId === 387).every(row =>
    row.decision === 'hold' && row.publicPath.includes('/tips-travel-taiwan-taipei-101-info')));
  assert.ok(report.decisions[7].reasons.includes('post_withdrawn'));
  assert.equal(report.decisions[8].publicPath, null);
  assert.ok(report.decisions[8].reasons.includes('unverified_public_path'));
});

test('duplicate IDs, internal slugs, public paths and locale rows hold all conflicting records', () => {
  const report = assessInventory(input([
    bundle(11, 'same-path', {}, [translation('zh-hk'), translation('zh-hk')]),
    bundle(12, 'same-path'),
    bundle(11, 'another-path', { slug: 'internal-12' }),
    bundle(13, 'same-path', {}, [translation('ja')]),
  ]), asOf);
  const [first, duplicate, second, third, distinctLocale] = report.decisions;
  for (const row of [first, duplicate, third]) assert.ok(row.reasons.includes('legacy_id_collision'));
  for (const row of [first, duplicate]) assert.ok(row.reasons.includes('locale_collision'));
  for (const row of [first, duplicate, second]) assert.ok(row.reasons.includes('public_path_collision'));
  for (const row of [second, third]) assert.ok(row.reasons.includes('internal_slug_collision'));
  assert.ok(!distinctLocale.reasons.includes('public_path_collision'));
  assert.ok(distinctLocale.reasons.includes('mirror_url_collision'));
  assert.ok(report.decisions.every(row => row.decision === 'hold'));
});

test('scheduling, expiry, bad dates, unsupported locales and offers are explicit holds', () => {
  const report = assessInventory(input([
    bundle(1, 'scheduled', { published_at: '2026-12-12 09:00:00' }),
    bundle(2, 'expired', { end_at: '2026-12-12 07:59:59' }),
    bundle(3, 'invalid', { published_at: '2026-02-30 00:00:00' }),
    bundle(4, 'unpublished', { published_at: null }),
    bundle(5, '../private', {}, [translation('fr')]),
    bundle(6, 'offers', { offers: 'fixture-offer' }),
  ]), asOf);
  for (const [index, reason] of ['not_yet_published', 'expired', 'invalid_publication_time',
    'unpublished', 'unsupported_locale', 'offer_review_required'].entries()) {
    assert.equal(report.decisions[index].decision, 'hold');
    assert.ok(report.decisions[index].reasons.includes(reason));
  }
  assert.equal(report.decisions[4].publicPath, null);
});

test('CLI reads approved JSON via stdin and emits only the dry-run report', () => {
  const args = ['--experimental-strip-types', 'scripts/kinnso-agent-inventory.mjs', '--as-of', asOf, '-'];
  const run = spawnSync(process.execPath, args, { input: JSON.stringify(input([bundle(1429, 'public-west-kowloon')])), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).decisions[0].decision, 'hold');
  const bad = spawnSync(process.execPath, args, { input: '{"secretFixture":', encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.doesNotMatch(bad.stderr, /secretFixture/);
});

function eligibleBundle(locale) {
  const good = bundle(92, 'eligible', { authors: 'public-editor' }, [translation(locale, {
    content: JSON.stringify(Array.from({ length: 3 }, () => ({ type: 'text', content: 'fixture word '.repeat(26) }))),
  })]);
  good.authors.push({
    slug: 'public-editor', language: locale, name: 'Public Editor', image: null,
    job_title: null, description: null, show_in_author_page: 1, labels: null,
  });
  return good;
}

test('only the canonical Hong Kong translation emitted by sync can use the cleared public path', () => {
  for (const locale of ['zh-hk', 'zh-HK']) {
    const [row] = assessInventory(input([eligibleBundle(locale)], [clearance(92)]), asOf).decisions;
    assert.equal(row.publicPath, '/zh-hk/articles/destinations/eligible');
    assert.equal(row.decision, locale === 'zh-hk' ? 'ready' : 'hold', locale);
    assert.deepEqual(row.reasons, locale === 'zh-hk' ? [] : ['sync_locale_mismatch']);
  }
});

test('rights clearance cannot bypass the actual sync publication verdict', () => {
  const bad = bundle(91, 'shallow', {}, [translation('zh-hk', { content: '[{"type":"text"}]' })]);
  const good = eligibleBundle('en');
  const unsafe = globalThis.structuredClone(good);
  Object.assign(unsafe.post, { id: 93, slug: 'bad-link', url: 'bad-link' });
  const blocks = JSON.parse(unsafe.translations[0].content);
  blocks[0].content += '<a href="http://localhost/PRIVATE_MARKER">link</a>';
  unsafe.translations[0].content = JSON.stringify(blocks);
  const report = assessInventory(input([bad, good, unsafe], [clearance(91), clearance(92, 'en'), clearance(93, 'en')]), asOf);
  const [held, ready, link] = report.decisions;
  assert.equal(held.decision, 'hold');
  for (const reason of ['invalid_author', 'translation_too_shallow', 'translation_too_short']) {
    assert.ok(held.reasons.includes(reason), reason);
  }
  assert.equal(ready.decision, 'ready');
  assert.equal(link.decision, 'hold');
  assert.ok(link.reasons.includes('invalid_external_link'));
  assert.ok(!JSON.stringify(report).includes('PRIVATE_MARKER'));
});
