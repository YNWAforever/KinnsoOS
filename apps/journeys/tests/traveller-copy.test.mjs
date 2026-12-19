import assert from 'node:assert/strict';
import {test} from 'node:test';
import {travellerLanguage, travellerCopy} from '../lib/studio/traveller-copy.ts';

test('Japanese presentation is bounded to the device trip', () => {
  assert.equal(travellerLanguage('en', 'ja'), 'ja');
  assert.equal(travellerLanguage('zh-HK'), 'zh-HK');
  assert.equal(travellerCopy((en, zh) => zh, 'ja')('Plan my trip', '規劃我的行程'), '旅程を計画');
  assert.equal(travellerCopy((en, zh) => zh)('Plan my trip', '規劃我的行程'), '規劃我的行程');
});

test('Japanese reviewed route controls use traveller copy', () => {
  const t = travellerCopy((en, zh) => zh, 'ja');
  assert.equal(t('Saved device trips', '已儲存的裝置行程'), '保存した端末の旅程');
  assert.equal(t('Source', '資料來源'), '出典');
  assert.equal(t('Opens in a new tab', '在新分頁開啟'), '新しいタブで開く');
  assert.equal(t('Adjust route and stop names (optional)', '調整路線及站點名稱（可選）'), 'ルートの日名と立ち寄り先を調整（任意）');
});
