import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { transform } from 'esbuild';
import * as contracts from '../lib/content-honesty/contracts.ts';

const tick = () => new Promise(resolve => setImmediate(resolve));
const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function harness(fetchImpl, initial = {}) {
  const source = await readFile(new URL('../app/travel/DraftAttestation.tsx', import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' });
  const states = [], refs = [], effects = [], calls = [], attested = [];
  let cursor = 0, tree;
  const hooks = {
    useId: () => 'draft-attestation',
    useState(value) { const i = cursor++; if (!(i in states)) states[i] = typeof value === 'function' ? value() : value; return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(value) { const i = cursor++; return refs[i] ?? (refs[i] = { current: value }); },
    useEffect(work, deps) { const i = cursor++, old = effects[i]; if (!old || deps.some((value, j) => !Object.is(value, old.deps[j]))) effects[i] = { work, deps, pending: true }; },
  };
  const jsx = (type, props) => ({ type, props });
  const fetch = async (url, init) => { calls.push({ url, init }); return fetchImpl(url, init); };
  const module = { exports: {} };
  runInContext(compiled.code, createContext({
    module, exports: module.exports, crypto, fetch, console,
    require(name) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      if (name === './ui') return { useApp: () => ({ t: (en, zh) => initial.locale === 'zh-HK' ? zh : en }) };
      if (name === '../../lib/content-honesty/contracts') return contracts;
      throw Error(name);
    },
  }));
  function render() {
    cursor = 0;
    tree = module.exports.DraftAttestation({ guideId: initial.guideId ?? '11111111-1111-4111-8111-111111111111', draftRevision: initial.draftRevision ?? 2, onAttested: value => attested.push(value) });
    for (const effect of effects) if (effect?.pending) { effect.pending = false; effect.work(); }
  }
  const elements = (node = tree, seen = new Set()) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return [];
    seen.add(node);
    return [node, ...[node.props?.children].flat(Infinity).flatMap(child => elements(child, seen))];
  };
  const text = (node, seen = new Set()) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object' || seen.has(node)) return '';
    seen.add(node);
    return [node.props?.children].flat(Infinity).map(child => text(child, seen)).join(' ');
  };
  render(); await tick(); render(); await tick(); render();
  return { render, elements, text: () => text(tree), calls, attested, submit: () => elements().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }) };
}

test('a saved draft requires a rights statement before it is attested', async () => {
  const h = await harness(async (url, init) => {
    if (!init) return response(200, { ok: true, data: { draftAttestation: null } });
    return response(201, { ok: true, data: { draftRevision: 2, version: 1 } });
  });
  const select = h.elements().find(node => node.type === 'select');
  const statement = h.elements().find(node => node.type === 'textarea');
  assert.ok(select); assert.ok(statement);
  select.props.onChange({ target: { value: 'original' } });
  statement.props.onChange({ target: { value: 'x'.repeat(40) } });
  h.render();
  await h.submit();
  await tick(); h.render();
  assert.equal(h.calls.filter(call => call.init?.method === 'POST').length, 1);
  assert.deepEqual(JSON.parse(h.calls.find(call => call.init?.method === 'POST').init.body), { expectedRevision: 2, rightsBasis: 'original', statement: 'x'.repeat(40) });
  assert.match(h.text(), /Rights attestation recorded for this saved draft/);
  assert.equal(h.attested.at(-1), true);
});

test('an attestation for this exact revision is shown instead of a duplicate form', async () => {
  const h = await harness(async () => response(200, { ok: true, data: { draftAttestation: { draftRevision: 2, rightsBasis: 'original', attestedAt: '2026-11-17T00:00:00Z' } } }));
  assert.match(h.text(), /Rights attestation recorded for this saved draft/);
  assert.equal(h.elements().find(node => node.type === 'form'), undefined);
  assert.equal(h.attested.at(-1), true);
});

test('licensed content without a source is refused without recording an attestation', async () => {
  const h = await harness(async (url, init) => {
    if (!init) return response(200, { ok: true, data: { draftAttestation: null } });
    return response(422, { ok: false, code: 'SOURCE_REQUIRED' });
  });
  const select = h.elements().find(node => node.type === 'select');
  const statement = h.elements().find(node => node.type === 'textarea');
  select.props.onChange({ target: { value: 'licensed' } });
  statement.props.onChange({ target: { value: 'y'.repeat(50) } });
  h.render();
  await h.submit();
  await tick(); h.render();
  assert.match(h.text(), /Licensed content needs at least one source/);
  assert.doesNotMatch(h.text(), /Rights attestation recorded/);
});
