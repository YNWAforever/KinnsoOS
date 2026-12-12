import test from 'node:test';
import assert from 'node:assert/strict';
import {actorDisplayName,actorInitials,actorRoles,actorWorkspaces,ROLE_LABELS,ROLE_ORDER} from '../lib/account/identity.ts';

const base={id:'11111111-1111-4111-8111-111111111111',roles:['traveller'],merchantMemberships:[]};

test('display name falls back to the email local part and initials stay stable',()=>{
  assert.equal(actorDisplayName({...base,email:'traveler@example.test'}),'traveler');
  assert.equal(actorDisplayName({...base,displayName:'  Mei Lin  ',email:'x@example.test'}),'Mei Lin');
  assert.equal(actorDisplayName({...base,displayName:'   ',email:'x@example.test'}),'x');
  assert.equal(actorDisplayName(null),'');
  assert.equal(actorInitials({...base,displayName:'Mei Lin'}),'ML');
  assert.equal(actorInitials({...base,displayName:'Kinnso'}),'KI');
  assert.equal(actorInitials({...base,email:'traveler@example.test'}),'TR');
  assert.equal(actorInitials(null),'K');
});

test('roles are ordered, deduplicated by the canonical list, and unknown roles are ignored',()=>{
  assert.deepEqual(actorRoles({...base,roles:['ops','creator','traveller','unknown','ops']}),['traveller','creator','ops']);
  assert.deepEqual(actorRoles(null),[]);
  assert.deepEqual(ROLE_ORDER,['traveller','creator','merchant','ops']);
  assert.deepEqual(ROLE_LABELS.ops,['Operations','營運']);
});

test('workspaces are derived only from real roles and keep the primary order',()=>{
  assert.deepEqual(actorWorkspaces({...base,roles:['traveller']}),[]);
  assert.deepEqual(actorWorkspaces({...base,roles:['traveller','ops','creator']}).map(link=>link.path),['studio','ops']);
  assert.deepEqual(actorWorkspaces({...base,roles:['merchant']}).map(link=>link.path),['merchants/dashboard']);
  assert.deepEqual(actorWorkspaces(null),[]);
});
