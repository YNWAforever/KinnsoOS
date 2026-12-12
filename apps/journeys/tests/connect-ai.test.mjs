import test from 'node:test';
import assert from 'node:assert/strict';
import {referencesFor} from '../lib/agent-connect/references.ts';
import {exampleDraft, previewDraft, parseImport} from '../app/[locale]/connect-ai/preview.ts';

for (const locale of ['en', 'zh-HK']) {
  test(locale + ' sample corresponds to a real public place and shows the full reviewed version', () => {
    const draft = parseImport(JSON.stringify(exampleDraft(locale)));
    const place = referencesFor(locale.toLowerCase()).places.find(p => p.title === draft.stops[0].name);
    assert.equal(draft.stops[0].sourceUrl, place.sourceUrl);
    const {text, templateId} = previewDraft(draft, locale);
    assert.equal(templateId, 'T1');
    assert.ok(text.includes(locale === 'en' ? 'Unverified' : '未經核實'));
    for (const field of [draft.title, draft.city, draft.summary, ...Object.values(draft.stops[0])])
      assert.ok(text.includes(field));
    assert.equal(previewDraft({...draft,kind:'guide'}, locale).templateId, 'C1');
  });
}

test('both file and inbox reject untrusted changes and oversized Studio text without clipping', () => {
  const draft = exampleDraft('en');
  for (const invalid of [{...draft,command:'publish'}, {...draft, stops:[{...draft.stops[0],sourceUrl:'https://example.org/'}]}]) {
    assert.throws(() => parseImport(JSON.stringify(invalid)));
    assert.throws(() => previewDraft(invalid, 'en'));
  }
  assert.throws(() => parseImport(' '.repeat(65536) + JSON.stringify(draft)));
  const stops = Array(10).fill({name:'🌸'.repeat(120),note:'🌸'.repeat(360)});
  assert.throws(() => previewDraft({...draft, stops}, 'en'), /preview_too_long/);
});

test('an oversized receipt remains readable in full and cannot enter Studio', () => {
  const stops = Array.from({length:10}, (_, i) => ({name:'🌸'.repeat(120),note:'🌸'.repeat(350)+'End '+i}));
  const draft = {...exampleDraft('en'), stops};
  const receipt = previewDraft(draft, 'en', 'inbox');
  assert.ok(receipt.text.length > 8000 && receipt.text.endsWith('End 9'));
  assert.equal(receipt.tooLong, true);
  assert.throws(() => previewDraft({...draft, extra:true}, 'en', 'inbox'));
});
