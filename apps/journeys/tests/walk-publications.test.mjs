import test from 'node:test';
import assert from 'node:assert/strict';
import {publicationGroups} from '../lib/walks/publications.ts';

test('the operations queue separates approvals from revocations and keeps order', () => {
  const rows = [{status: 'revoked', id: 'r1'}, {status: 'approved', id: 'a1'}, {status: 'approved', id: 'a2'}];
  const groups = publicationGroups(rows);
  assert.deepEqual(groups.approved.map(row => row.id), ['a1', 'a2']);
  assert.deepEqual(groups.revoked.map(row => row.id), ['r1']);
  assert.deepEqual(publicationGroups([]), {approved: [], revoked: []});
});
