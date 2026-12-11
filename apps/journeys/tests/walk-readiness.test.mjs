import test from 'node:test';
import assert from 'node:assert/strict';
import {readinessSummary, walkReadiness} from '../lib/walks/readiness.ts';

const base = {status: 'approved', stale: false, destinationPublished: true, linkedBranches: 3, liveNotes: 1, stops: 3, views: 5};

test('a fully ready route passes every checklist item', () => {
  const items = walkReadiness(base);
  assert.deepEqual(items.map(item => item.key), ['approved', 'destination', 'version', 'coverage', 'notes', 'funnel']);
  assert.deepEqual(readinessSummary(items), {ready: 6, total: 6});
});

test('each missing step is named rather than averaged away', () => {
  const items = walkReadiness({...base, status: 'revoked', stale: true, destinationPublished: false, linkedBranches: 1, liveNotes: 0, views: 0});
  assert.deepEqual(items.filter(item => item.ok), []);
  assert.deepEqual(readinessSummary(items), {ready: 0, total: 6});
  const partial = walkReadiness({...base, linkedBranches: 2, liveNotes: 0});
  assert.equal(partial.find(item => item.key === 'coverage')?.ok, false);
  assert.equal(partial.find(item => item.key === 'notes')?.ok, false);
  assert.equal(partial.find(item => item.key === 'funnel')?.ok, true);
});

test('impossible counts cannot claim coverage', () => {
  assert.equal(walkReadiness({...base, linkedBranches: -4}).find(item => item.key === 'coverage')?.ok, false);
  assert.equal(walkReadiness({...base, stops: 0}).find(item => item.key === 'coverage')?.ok, true);
  assert.equal(walkReadiness({...base, linkedBranches: Number.NaN}).find(item => item.key === 'coverage')?.ok, false);
});
