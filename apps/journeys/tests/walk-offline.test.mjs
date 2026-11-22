import test from 'node:test';
import assert from 'node:assert/strict';
import {offlineCacheName, isCacheableAsset, warmAssets, offlineWarmPlan, shouldWarmOffline} from '../lib/walks/offline.ts';

test('only static assets are kept for offline reading', () => {
  assert.equal(offlineCacheName, 'kinnso-walk-offline-v1');
  assert.equal(isCacheableAsset('/_next/static/chunks/main.js'), true);
  assert.equal(isCacheableAsset('/styles/travel/workbench.css'), true);
  assert.equal(isCacheableAsset('/fonts/inter.woff2'), true);
  assert.equal(isCacheableAsset('/zh-HK/walks/west-kowloon-waterfront'), false);
  assert.equal(isCacheableAsset('/api/telemetry/pilot'), false);
  assert.equal(isCacheableAsset('/zh-HK/g/11111111-1111-4111-8111-111111111111'), false);
});

test('the warm plan keeps the walk document and its same-origin assets once each', () => {
  const html = [
    '<link rel="stylesheet" href="/_next/static/css/app.css"/>',
    '<link rel="stylesheet" href="/_next/static/css/app.css"/>',
    '<script src="/_next/static/chunks/main.js"></script>',
    '<script src="https://cdn.example/third-party.js"></script>',
    '<img src="/photos/m-plus.webp"/>',
    '<a href="/zh-HK/destinations">目的地</a>',
  ].join('');
  assert.deepEqual(warmAssets(html), ['/_next/static/css/app.css', '/_next/static/chunks/main.js', '/photos/m-plus.webp']);
  assert.deepEqual(offlineWarmPlan('/zh-HK/walks/west-kowloon-waterfront', html), [
    '/zh-HK/walks/west-kowloon-waterfront', '/_next/static/css/app.css', '/_next/static/chunks/main.js', '/photos/m-plus.webp',
  ]);
});

test('only a saved walk warms an offline copy, and blocked storage never warms', () => {
  const storage = data => key => data[key] ?? null;
  assert.equal(shouldWarmOffline(storage({}), 'west-kowloon-waterfront'), false);
  assert.equal(shouldWarmOffline(storage({'kinnso:walk:v1:west-kowloon-waterfront': 'generation'}), 'west-kowloon-waterfront'), true);
  assert.equal(shouldWarmOffline(storage({'kinnso:walk:v1:another-walk': 'generation'}), 'west-kowloon-waterfront'), false);
  assert.equal(shouldWarmOffline(() => { throw new Error('blocked'); }, 'west-kowloon-waterfront'), false);
});
