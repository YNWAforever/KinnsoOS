import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseArgs, walkChecks, verifyLoop, cookieHeader} from '../scripts/check-walk-pilot-loop.mjs';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
delete process.env.KINNSO_WALK_NETWORK_DEMO;
const approved = '<p>營運已核對創作者版本</p><h1>西九海濱散步路線</h1><p>M+ 博物館</p><a href="/zh-HK/g/11111111-1111-4111-8111-111111111111?adopt=1&amp;flow=11111111-1111-4111-8111-111111111111&amp;version=1">加入我的行程</a>';
const approvedMarkets = {
  'zh-HK': '<p>營運已核對創作者版本</p><h1>西九海濱散步路線</h1><p>M+ 博物館</p><a href="/zh-HK/g/11111111-1111-4111-8111-111111111111?adopt=1&amp;flow=22222222-2222-4222-8222-222222222222&amp;version=1">加入我的行程</a>',
  'zh-tw': '<p>營運已核對創作者版本</p><h1>從捷運走到台北 101</h1><p>捷運市政府站</p><a href="/zh-tw/g/33333333-3333-4333-8333-333333333333?adopt=1&amp;flow=44444444-4444-4444-8444-444444444444&amp;version=1">加入我的行程</a>',
};
const reviewed = '<p>已審核示範路線 · 未連結營運核對的創作者版本</p><h1>西九海濱散步路線</h1>';
const page = body => async () => ({status: 200, text: async () => body});
const approvedPages = async url => ({status: 200, text: async () => approvedMarkets[url.includes('/zh-tw/') ? 'zh-tw' : 'zh-HK']});

test('the acceptance origin must be explicit and remote origins need --pilot', () => {
  assert.throws(() => parseArgs([]), /--origin/);
  assert.deepEqual(parseArgs(['--origin', 'http://127.0.0.1:3511']),
    {origin: 'http://127.0.0.1:3511', pilot: false, destinations: [], cookieJar: null});
  assert.throws(() => parseArgs(['--origin', 'https://kinnso.example']), /BLOCKED/);
  assert.equal(parseArgs(['--origin', 'https://kinnso.example', '--pilot']).pilot, true);
  assert.deepEqual(parseArgs(['--origin', 'http://localhost:1', '--destinations', 'zh-hk:west-kowloon,zh-tw:xinyi']).destinations,
    [{locale: 'zh-hk', slug: 'west-kowloon'}, {locale: 'zh-tw', slug: 'xinyi'}]);
});

test('preview protection cookies are read only for the requested host', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'kinnso-jar-')), 'jar.txt');
  writeFileSync(file, [
    '# Netscape HTTP Cookie File',
    'preview.example\tFALSE\t/\tTRUE\t0\t_vercel_jwt\ttoken-value',
    '#HttpOnly_other.example\tFALSE\t/\tTRUE\t0\tother\tignore-me',
  ].join('\n'), 'utf8');
  assert.equal(cookieHeader(file, 'preview.example'), '_vercel_jwt=token-value');
  assert.equal(cookieHeader(file, 'other.example'), 'other=ignore-me');
  assert.equal(cookieHeader(file, 'missing.example'), '');
  assert.equal(cookieHeader(null, 'preview.example'), '');
});

test('walk checks require the approved source, its stops and a credited adoption link', () => {
  const plan = {title: '西九海濱散步路線', stops: [{name: 'M+ 博物館'}], locale: 'zh-hk'};
  const checks = walkChecks(plan);
  assert.ok(checks.some(check => check.needle === '營運已核對創作者版本'));
  assert.ok(checks.some(check => check.forbidden === '已審核示範路線'));
  assert.ok(checks.some(check => check.label === 'adoption link' && check.pattern.test(approved)));
});

test('the loop passes on an approved page and fails when the reviewed pilot is served', async () => {
  const results = await verifyLoop('http://127.0.0.1:3511', [{locale: 'zh-hk', slug: 'west-kowloon'}, {locale: 'zh-tw', slug: 'xinyi'}], approvedPages);
  assert.deepEqual(results, ['zh-HK\twalk=approved\tdestination=composed(west-kowloon)',
    'zh-tw\twalk=approved\tdestination=composed(xinyi)']);
  await assert.rejects(() => verifyLoop('http://127.0.0.1:3511', {}, page(reviewed)), /missing approved source|unexpected reviewed fallback/);
});

test('a missing destination page fails the loop instead of passing silently', async () => {
  let calls = 0;
  const failing = async () => ({status: ++calls === 1 ? 200 : 404, text: async () => approved});
  await assert.rejects(() => verifyLoop('http://127.0.0.1:3511', [{locale: 'zh-hk', slug: 'west-kowloon'}, {locale: 'zh-tw', slug: 'xinyi'}], failing),
    /destination page .* returned 404/);
});
