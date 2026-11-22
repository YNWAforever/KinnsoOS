import test from 'node:test';
import assert from 'node:assert/strict';
import {walkCoverage} from '../lib/walks/coverage.ts';

test('coverage counts linked branches and live notes against the route stops', () => {
  assert.deepEqual(walkCoverage({stops: 3, linkedBranches: 3, liveNotes: 3}),
    {total: 3, linked: 3, live: 3, gaps: 0, linkedWithoutLive: 0, complete: true});
  assert.deepEqual(walkCoverage({stops: 3, linkedBranches: 2, liveNotes: 1}),
    {total: 3, linked: 2, live: 1, gaps: 1, linkedWithoutLive: 1, complete: false});
  assert.deepEqual(walkCoverage({stops: 0, linkedBranches: 0, liveNotes: 0}),
    {total: 0, linked: 0, live: 0, gaps: 0, linkedWithoutLive: 0, complete: false});
});

test('coverage clamps impossible counts instead of inventing coverage', () => {
  assert.deepEqual(walkCoverage({stops: 3, linkedBranches: 5, liveNotes: 5}),
    {total: 3, linked: 3, live: 3, gaps: 0, linkedWithoutLive: 0, complete: true});
  assert.deepEqual(walkCoverage({stops: 3, linkedBranches: 1, liveNotes: 2}),
    {total: 3, linked: 1, live: 1, gaps: 2, linkedWithoutLive: 0, complete: false});
  assert.deepEqual(walkCoverage({stops: 3, linkedBranches: -2, liveNotes: -1}),
    {total: 3, linked: 0, live: 0, gaps: 3, linkedWithoutLive: 0, complete: false});
  assert.deepEqual(walkCoverage({stops: Number.NaN, linkedBranches: Number.NaN, liveNotes: Number.NaN}),
    {total: 0, linked: 0, live: 0, gaps: 0, linkedWithoutLive: 0, complete: false});
});
