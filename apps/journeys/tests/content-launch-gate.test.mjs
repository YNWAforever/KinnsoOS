import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as contracts from '../lib/content-honesty/contracts.ts';

const ready = {published: 2, verified: 1, unverified: 0, synthetic: 0, attested: 1,
  withSources: 2, withPlaceVerification: 2, attestedVersions: 2, articleRows: null, fixtureArticles: null};
const cases = [
  ['ready', ready, true],
  ['empty published corpus', {...ready, published: 0}, false],
  ['no verified guides', {...ready, verified: 0}, false],
  ['mixed verified and unverified', {...ready, unverified: 1}, false],
  ['sample guides', {...ready, synthetic: 1}, false],
];

async function load(relative, require, globals = {}) {
  const source = await readFile(new URL(relative, import.meta.url), 'utf8');
  const compiled = await transform(source, {loader: 'tsx', format: 'cjs', jsx: 'automatic'});
  const module = {exports: {}};
  runInContext(compiled.code, createContext({module, exports: module.exports, require, ...globals}));
  return module.exports;
}

async function panel(name, data, locale = 'en', props = {}) {
  const states = [], effects = []; let cursor = 0, tree;
  const hooks = {
    useId: () => ':test:', useRef: value => ({current: value}),
    useState(value) {
      const i = cursor++;
      if (!(i in states)) states[i] = typeof value === 'function' ? value() : value;
      return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }];
    },
    useEffect(work, deps) {
      const i = cursor++, old = effects[i];
      if (!old || deps.some((value, j) => !Object.is(value, old.deps[j]))) effects[i] = {work, deps, pending: true};
    },
  };
  const jsx = (type, props) => ({type, props});
  const component = await load(`../app/travel/${name}.tsx`, name => {
    if (name === 'react') return hooks;
    if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx};
    if (name === './ui') return {useApp: () => ({locale, t: (en, zh) => locale === 'zh-HK' ? zh : en})};
    if (name === '../../lib/content-honesty/contracts') return contracts;
    throw Error(name);
  }, {AbortController, fetch: async () => ({ok: true, status: 200, json: async () => ({ok: true, data})})});
  function render() {
    cursor = 0; tree = component[name](props);
    for (const effect of effects) if (effect?.pending) {effect.pending = false; effect.work();}
  }
  render(); await new Promise(resolve => setImmediate(resolve)); render();
  function elements(node) {
    if (arguments.length === 0) node = tree;
    return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(child => elements(child))];
  }
  const text = node => typeof node === 'string' || typeof node === 'number' ? String(node)
    : node && typeof node === 'object' ? [node.props?.children].flat(Infinity).map(text).join(' ') : '';
  return {find: id => elements().find(node => node.props?.['data-testid'] === id), text};
}

for (const [label, counts, expected] of cases) {
  test(`launch gate: ${label}`, () => assert.equal(contracts.isContentLaunchReady(counts), expected));
  test(`readiness panel gate: ${label}`, async () => {
    const h = await panel('ContentReadiness', counts);
    assert.equal(h.find('readiness-gate').props['data-verdict'], expected ? 'ready' : 'blocked');
    if (counts.published === 0) assert.match(h.text(h.find('readiness-blockers')), /No published guides/);
    if (counts.unverified > 0) assert.match(h.text(h.find('readiness-blockers')), /1 unverified guides are published/);
  });
  test(`health content gate: ${label}`, async () => {
    const route = await load('../app/api/ops/health/route.ts', name => {
      if (name.endsWith('/api/server')) return {
        apiContext: async () => ({actor: {roles: ['ops']}}),
        reply: body => Response.json(body), failure: () => {throw Error('unexpected failure');},
      };
      if (name.endsWith('/content-honesty/server')) return {contentReadiness: async () => counts};
      if (name.endsWith('/content-honesty/contracts')) return contracts;
      if (name.endsWith('/chat/server')) return {usage: async () => ({used: 0, limit: 10})};
      if (name.endsWith('/supabase/server')) return {serverClient: async () => ({rpc: async () => ({data: {}})})};
      throw Error(name);
    }, {process: {env: {}}, Response});
    const response = await route.GET(new Request('https://example.test/api/ops/health'));
    assert.equal(response.status, 200);
    const body = await response.json();
    const gate = body.data.checks.find(check => check.id === 'content-gate');
    assert.equal(gate.status, expected ? 'ok' : 'degraded');
    if (!expected) assert.equal(gate.detail, `published ${counts.published}, verified ${counts.verified}, unverified ${counts.unverified}, synthetic ${counts.synthetic}`);
  });
}

test('launch gate covers every combination of its four conditions without changing counts', () => {
  for (const published of [0, 2]) for (const verified of [0, 1])
    for (const unverified of [0, 1]) for (const synthetic of [0, 1]) {
      const counts = {published, verified, unverified, synthetic};
      const before = {...counts};
      assert.equal(contracts.isContentLaunchReady(counts), published > 0 && verified > 0 && unverified === 0 && synthetic === 0);
      assert.deepEqual(counts, before);
    }
});

for (const locale of ['en', 'zh-HK']) test(`creator requires current published version attestation (${locale})`, async () => {
  // The server nulls these existing fields when only an older version was attested.
  const h = await panel('CreatorContentStatus', {
    published: true, status: 'unverified', synthetic: false, rightsBasis: 'original', sourceCount: 1,
    placeVerifiedAt: '2026-11-01', attestedAt: null, latestAttestedVersion: null, sources: [],
  }, locale, {guideId: '12345678-1234-4234-8234-123456789abc', publishedVersion: 2});
  assert.ok(h.text(h.find('creator-missing')).includes(locale === 'en'
    ? 'Author rights attestation required for the current published version' : '目前已發布版本須提交作者權利聲明'));
  assert.equal(h.find('creator-attestation-recorded'), undefined);
  assert.equal(h.find('creator-attest-form').props['data-enabled'], 'true');
});
