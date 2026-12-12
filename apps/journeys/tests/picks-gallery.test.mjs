import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {build} from 'esbuild';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../app/travel/PicksGallery.tsx', import.meta.url))],
  bundle: true, platform: 'node', packages: 'external', format: 'cjs', jsx: 'automatic', write: false,
});
const compiled = {exports: {}};
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const gallery = (guides, locale = 'en') => renderToStaticMarkup(createElement(compiled.exports.PicksGallery, {guides, locale}));
const guide = {id: 'g1', title: 'Evening walk', city: 'Hong Kong', creator: 'Traveller', creatorHandle: 'pilot-traveller', cover: null};
const demo = {...guide, id: 'sample', creatorHandle: 'pilot-zhhk'};

test('Picks links real guides, including non-demo pilot handles, to their localized pages', () => {
  const html = gallery([demo, guide, {...guide, id: 'g2', city: 'Kyoto', cover: 'https://cdn.kinnso.ai/example.jpg'}], 'zh-HK');
  assert.match(html, /href="\/zh-HK\/g\/g1"/);
  assert.match(html, /href="\/zh-HK\/c\/pilot-traveller"/);
  assert.match(html, /src="\/photos\/westKowloon.jpg"/);
  assert.match(html, /src="https:\/\/cdn.kinnso.ai\/example.jpg"/);
  assert.match(html, /aria-pressed="true">全部/);
  assert.match(html, /aria-pressed="false">Kyoto/);
  assert.doesNotMatch(html, /\/g\/sample/);
});

test('A demo-only catalogue keeps a path to discovery without featuring a demonstration', () => {
  for (const guides of [[demo], []]) {
    const html = gallery(guides, 'ja');
    assert.match(html, /href="\/ja\/explore"/);
    assert.doesNotMatch(html, /picks-card|\/g\/sample/);
  }
});
