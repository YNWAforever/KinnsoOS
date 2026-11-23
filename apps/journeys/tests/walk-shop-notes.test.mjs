import test from 'node:test';
import assert from 'node:assert/strict';
import {withShopNotes} from '../lib/walks/shop-notes.ts';

const env = {KINNSO_WALK_SHOP_NOTES: 'true', KINNSO_ENVIRONMENT: 'local',
  KINNSO_SUPABASE_URL: 'http://127.0.0.1:58421', KINNSO_APPROVED_SUPABASE_ORIGIN: 'http://127.0.0.1:58421',
  KINNSO_LEGACY_AUTH_ORIGIN: 'http://127.0.0.1:58421', KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'};
const walk = {id: 'west-kowloon-waterfront', locale: 'zh-hk', title: '西九海濱散步路線',
  stops: [{id: '["guide","name","M+ 博物館"]', reviewedId: 'm-plus', name: 'M+ 博物館', detail: '沿公共通道前行。'}]};
const row = {stop_id: 'm-plus', branch_name: '西九海濱示範店', note: '今日海濱有市集。',
  expires_at: new Date(Date.now() + 3600_000).toISOString()};
const respond = rows => async () => new Response(JSON.stringify(rows), {status: 200, headers: {'content-type': 'application/json'}});

test('an approved stop picks up the shop note of its reviewed stop', async () => {
  const applied = await withShopNotes(walk, env, respond([row]));
  assert.equal(applied.stops[0].shopNote?.branchName, '西九海濱示範店');
});

test('no note, ambiguous notes or expired notes leave the stop unchanged', async () => {
  assert.equal((await withShopNotes(walk, env, respond([]))).stops[0].shopNote, undefined);
  const ambiguous = [row, {...row, stop_id: '["guide","name","M+ 博物館"]'}];
  assert.equal((await withShopNotes(walk, env, respond(ambiguous))).stops[0].shopNote, undefined);
  assert.equal((await withShopNotes(walk, env, respond([{...row, expires_at: '2020-01-01T00:00:00.000Z'}]))).stops[0].shopNote, undefined);
});

test('the flag and a public backend are both required', async () => {
  const disabled = await withShopNotes(walk, {...env, KINNSO_WALK_SHOP_NOTES: 'false'}, respond([row]));
  assert.equal(disabled.stops[0].shopNote, undefined);
  const noBackend = await withShopNotes(walk, {...env, KINNSO_SUPABASE_URL: 'https://other.example'}, respond([row]));
  assert.equal(noBackend.stops[0].shopNote, undefined);
});
