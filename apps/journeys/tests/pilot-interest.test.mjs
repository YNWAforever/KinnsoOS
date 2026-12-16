import assert from 'node:assert/strict';
import test from 'node:test';
import { capabilities } from '../lib/contracts/capabilities.ts';
import { canonicalPilotInterestNoticeDigest, draftPilotInterestNotice, pilotInterestNotice } from '../lib/pilot-interest/notice.ts';
import { parsePilotInterestAction, parsePilotInterestLanguage, projectPilotInterestState } from '../lib/pilot-interest/contracts.ts';

const notice = draftPilotInterestNotice;
const enabled = {
  KINNSO_ENVIRONMENT: 'preview',
  KINNSO_ENABLED_CAPABILITIES: 'pilotInterest',
  KINNSO_PILOT_INTEREST_NOTICE_VERSION: notice.version,
};
const backend = {
  KINNSO_SUPABASE_URL: 'https://example.invalid',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://example.invalid',
  KINNSO_LEGACY_AUTH_ORIGIN: 'https://example.invalid',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
};
const join = { action: 'join', expectedRevision: 0, language: 'en', noticeVersion: notice.version, noticeDigest: notice.digest };

test('pilot interest requires an explicit supported language', () => {
  for (const language of ['en', 'zh-HK']) assert.equal(parsePilotInterestLanguage(language), language);
  for (const invalid of ['en-US', 'zh', 'zh-hk', ' en', '', null]) assert.equal(parsePilotInterestLanguage(invalid), null);
});

test('pilot interest notice digest covers both languages', () => {
  assert.match(notice.digest, /^[a-f0-9]{64}$/);
  assert.equal(canonicalPilotInterestNoticeDigest(notice), notice.digest);
  for (const language of ['en', 'zh-HK']) {
    const paragraphs = { ...notice.paragraphs, [language]: [...notice.paragraphs[language], 'Changed'] };
    assert.notEqual(canonicalPilotInterestNoticeDigest({ ...notice, paragraphs }), notice.digest);
  }
});

test('pilot interest resolves only a configured notice and excludes drafts in production', () => {
  assert.equal(pilotInterestNotice(enabled), notice);
  assert.equal(pilotInterestNotice({ ...enabled, KINNSO_ENVIRONMENT: 'production' }), null);
  assert.equal(pilotInterestNotice({ ...enabled, KINNSO_PILOT_INTEREST_NOTICE_VERSION: 'unknown' }), null);
  assert.equal(pilotInterestNotice({ ...enabled, KINNSO_ENABLED_CAPABILITIES: 'ops, pilotInterest' }), null);
});

test('pilot interest connects privately only with a backend and a valid enabled notice', () => {
  assert.deepEqual(capabilities({ ...backend, ...enabled }).pilotInterest, {
    mode: 'connected', visibility: 'private', session: true, dataOwner: 'backend', transactionOwner: 'backend',
  });
  for (const env of [{}, backend, enabled, { ...backend, ...enabled, KINNSO_ENVIRONMENT: 'production' }]) {
    assert.equal(capabilities(env).pilotInterest.mode, 'unavailable');
  }
  for (const name of ['pilot', 'telemetry', 'booking', 'payment']) {
    assert.deepEqual(capabilities({ ...backend, ...enabled })[name], capabilities(backend)[name]);
  }
});

test('pilot interest actions require exact fields and bounded values', () => {
  const withdraw = { action: 'withdraw', expectedRevision: 1 };
  assert.deepEqual(parsePilotInterestAction(join), join);
  assert.deepEqual(parsePilotInterestAction(withdraw), withdraw);
  const update = { ...join, action: 'updateLanguage', language: 'zh-HK', expectedRevision: Number.MAX_SAFE_INTEGER };
  assert.deepEqual(parsePilotInterestAction(update), update);
  for (const noticeVersion of ['x', 'x'.repeat(120)]) assert.deepEqual(parsePilotInterestAction({ ...join, noticeVersion }), { ...join, noticeVersion });
  for (const invalid of [
    null, [], Object.create(join), { ...join, action: 'update' }, { ...join, userId: 'other' },
    { ...join, [Symbol()]: true }, { ...withdraw, language: 'en' }, { ...withdraw, noticeDigest: notice.digest },
    { action: 'withdraw' }, { ...join, expectedRevision: -1 }, { ...join, expectedRevision: 1.5 },
    { ...join, expectedRevision: Number.MAX_SAFE_INTEGER + 1 }, { ...join, expectedRevision: '0' },
    { ...join, language: undefined }, { ...join, noticeVersion: '' }, { ...join, noticeVersion: ' draft' },
    { ...join, noticeVersion: 'x'.repeat(121) }, { ...join, noticeDigest: undefined },
    { ...join, noticeDigest: 'A'.repeat(64) }, { ...join, noticeDigest: 'a'.repeat(63) },
    { ...join, noticeDigest: 'a'.repeat(64) + '\n' },
  ]) assert.equal(parsePilotInterestAction(invalid), null);
});

test('pilot interest projects only safe fields of the verified account state', () => {
  const row = {
    status: 'interested', revision: 2, chosenLanguage: 'en', noticeVersion: notice.version,
    noticeDigest: notice.digest, userId: 'private', updatedAt: 'private', email: 'private',
  };
  const activeNotice = { version: notice.version, digest: notice.digest };
  assert.deepEqual(projectPilotInterestState(row, notice), {
    status: 'interested-current', revision: 2, chosenLanguage: 'en', noticeMatches: true, activeNotice,
  });
  for (const changed of [{ ...row, noticeVersion: 'earlier' }, { ...row, noticeDigest: 'f'.repeat(64) }]) {
    assert.deepEqual(projectPilotInterestState(changed, notice), {
      status: 'interested-stale', revision: 2, chosenLanguage: 'en', noticeMatches: false, activeNotice,
    });
  }
  assert.deepEqual(projectPilotInterestState(row, null), {
    status: 'interested-stale', revision: 2, chosenLanguage: 'en', noticeMatches: false,
  });
  assert.deepEqual(projectPilotInterestState({ ...row, status: 'withdrawn' }, null), {
    status: 'withdrawn', revision: 2, noticeMatches: false,
  });
  for (const empty of [null, { status: 'none', revision: 0 }]) {
    assert.deepEqual(projectPilotInterestState(empty, notice), { status: 'none', revision: 0, noticeMatches: false, activeNotice });
  }
});
