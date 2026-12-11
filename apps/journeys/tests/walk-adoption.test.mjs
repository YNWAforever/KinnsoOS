import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {enabledPilotPlan} from '../lib/walks/plans.ts';
import {walkAdoptionPath} from '../lib/walks/adoption.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
const guideId = '11111111-1111-4111-8111-111111111111';
const flowId = '22222222-2222-4222-8222-222222222222';
const approved = (locale, patch = {}) => ({...enabledPilotPlan(locale),
  credit:{guideId, name:'陳小明', version:3}, ...patch});

test('an approved walk adopts its pinned guide version in the Chinese trip workspace', () => {
  for (const locale of ['zh-hk','zh-tw']) {
    const href = walkAdoptionPath(approved(locale), flowId);
    assert.equal(href, `/zh-HK/g/${guideId}?adopt=1&flow=${flowId}&version=3`);
    const url = new URL(href, 'https://kinnso.test');
    assert.equal(url.searchParams.get('adopt'), '1');
    assert.equal(url.searchParams.get('version'), '3');
  }
  assert.equal(walkAdoptionPath(enabledPilotPlan('zh-hk'), flowId), null);
  assert.equal(walkAdoptionPath(approved('zh-hk', {credit:{guideId:'not-a-guide', name:'x', version:1}}), flowId), null);
  assert.equal(walkAdoptionPath(approved('zh-hk', {credit:{guideId, name:'x', version:0}}), flowId), null);
  assert.equal(walkAdoptionPath(approved('zh-hk'), 'not-a-flow'), null);
});

const source = await readFile(fileURLToPath(new URL('../lib/walks/WalkTripAdoption.tsx', import.meta.url)), 'utf8');
test('the walk page offers adoption only with a creator credit', async () => {
  const bundled = await build({stdin:{contents:source,resolveDir:fileURLToPath(new URL('../lib/walks/',import.meta.url)),loader:'tsx'},
    bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',packages:'external'});
  const module = {exports:{}};
  const Link = ({href, className, children}) => React.createElement('a', {href, className}, children);
  runInContext(bundled.outputFiles[0].text, createContext({module, exports:module.exports, URLSearchParams,
    require:name => {
      if(name==='next/link')return Link;
      if(name==='react')return React;
      if(name==='react/jsx-runtime')return {jsx:React.createElement,jsxs:React.createElement,Fragment:React.Fragment};
      throw new Error('Unexpected dependency '+name);
    }}));
  const html = renderToStaticMarkup(module.exports.WalkTripAdoption({walk:approved('zh-hk'), flowId}));
  assert.match(html, new RegExp(`href="/zh-HK/g/${guideId}\\?adopt=1&amp;flow=${flowId}&amp;version=3"`));
  assert.match(html, /加入我的行程/);
  assert.match(html, /陳小明 第 3 版/);
  assert.equal(renderToStaticMarkup(module.exports.WalkTripAdoption({walk:enabledPilotPlan('zh-hk'), flowId})), '');
});
