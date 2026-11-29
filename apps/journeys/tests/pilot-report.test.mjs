import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotReport} from '../lib/ops/pilot-report.ts';

const market = {destinationSlug: 'west-kowloon', destinationName: '西九龍', firstApprovedAt: '2026-11-20T00:00:00Z',
  publishedWalks: 2, approvedInWindow: 1, approvalLatency: {sample: 1, medianHours: 10}, creatorsInWindow: 1,
  branchesWithCurrentNote: 1, savedSessions: 3, firstStopAfterSaveSessions: 1, unattributedSavedSessions: 0};
const report = {from: '2026-11-13', to: '2026-11-26', windowDays: 14, generatedAt: '2026-11-26T00:00:00Z', markets: [market]};

test('a valid pilot report is accepted and keeps its window', () => {
  const parsed = pilotReport(report);
  assert.equal(parsed?.windowDays, 14);
  assert.deepEqual(parsed?.markets, [market]);
  assert.equal(pilotReport({...report, markets: []})?.markets.length, 0);
});

test('malformed, impossible or identifying report values are rejected', () => {
  for (const bad of [null, [], {...report, from: '13-11-2026'}, {...report, windowDays: 0},
    {...report, extra: true}, {...report, markets: [{...market, savedSessions: -1}]},
    {...report, markets: [{...market, firstStopAfterSaveSessions: 4}]},
    {...report, markets: [{...market, creatorsInWindow: -1}]},
    {...report, markets: [{...market, unattributedSavedSessions: -1}]},
    {...report, markets: [{...market, unattributedSavedSessions: undefined}]},
    {...report, markets: [{...market, approvalLatency: {sample: 0, medianHours: 2}}]},
    {...report, markets: [{...market, scoreDigest: 'session-a1'}]}]) {
    assert.equal(pilotReport(bad), null);
  }
});
