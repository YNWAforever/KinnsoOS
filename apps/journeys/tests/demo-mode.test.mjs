import test from 'node:test';
import assert from 'node:assert/strict';
import {demoModeEnabled} from '../lib/demo-mode.ts';

test('production hides demo mode while local, preview and development keep it',()=>{
  assert.equal(demoModeEnabled({VERCEL_ENV:'production'}),false);
  assert.equal(demoModeEnabled({VERCEL_ENV:'preview'}),true);
  assert.equal(demoModeEnabled({VERCEL_ENV:'development'}),true);
  assert.equal(demoModeEnabled({}),true);
});

test('an explicit operator override wins in either direction',()=>{
  assert.equal(demoModeEnabled({VERCEL_ENV:'production',KINNSO_ENABLE_DEMO:'true'}),true);
  assert.equal(demoModeEnabled({VERCEL_ENV:'preview',KINNSO_ENABLE_DEMO:'false'}),false);
  assert.equal(demoModeEnabled({VERCEL_ENV:'production',KINNSO_ENABLE_DEMO:' TRUE '}),true);
  assert.equal(demoModeEnabled({VERCEL_ENV:'production',KINNSO_ENABLE_DEMO:'yes'}),false);
});
