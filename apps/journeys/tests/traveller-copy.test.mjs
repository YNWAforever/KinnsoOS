import assert from 'node:assert/strict';
import {test} from 'node:test';
import {travellerLanguage, travellerCopy} from '../lib/studio/traveller-copy.ts';

test('Japanese presentation is bounded to the device trip', () => {
  assert.equal(travellerLanguage('en', 'ja'), 'ja');
  assert.equal(travellerLanguage('zh-HK'), 'zh-HK');
  assert.equal(travellerCopy((en, zh) => zh, 'ja')('Plan my trip', '規劃我的行程'), '旅程を計画');
  assert.equal(travellerCopy((en, zh) => zh)('Plan my trip', '規劃我的行程'), '規劃我的行程');
});
