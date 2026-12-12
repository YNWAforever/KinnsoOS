import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { transform } from 'esbuild';
import { migrationUrl } from './packaged-source.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
const actor = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const avatar = await import('../lib/creators/avatar.ts');

test('avatar paths are actor-bound, WebP-only and resolve through the public storage bucket', () => {
  const source = avatar.avatarSourcePath(actor, id);
  assert.equal(source, actor + '/' + id + '.source');
  assert.equal(avatar.avatarFinalPath(source), actor + '/' + id + '.webp');
  assert.equal(avatar.avatarSourceOwnedBy(source, actor), true);
  assert.equal(avatar.avatarSourceOwnedBy(source, id), false);
  assert.equal(avatar.avatarFinalPath(source), actor + '/' + id + '.webp');
  assert.equal(avatar.avatarPathOwnedBy(actor + '/' + id + '.webp', actor), true);
  assert.equal(avatar.avatarPathOwnedBy(actor + '/' + id + '.source', actor), false);
  assert.equal(avatar.creatorAvatarUrl('https://approved.supabase.co', actor + '/' + id + '.webp'), 'https://approved.supabase.co/storage/v1/object/public/kinnso-creator-avatars/' + actor + '/' + id + '.webp');
  assert.equal(avatar.creatorAvatarUrl('https://approved.supabase.co', 'https://tracker.example/a.webp'), null);
  assert.throws(() => avatar.avatarSourcePath('../' + actor, id), /invalid_avatar/);
  assert.throws(() => avatar.avatarFinalPath(actor + '/' + id + '.png'), /invalid_avatar/);
});

test('the avatar migration stores only a path and keeps uploads out of direct caller URLs', async () => {
  const sql = await readFile(migrationUrl('20261117160000_creator_avatar.sql', import.meta.url), 'utf8');
  assert.match(sql, /kinnso-creator-avatars/);
  assert.match(sql, /avatar_path text/);
  assert.match(sql, /v_path !~ \('\^' \|\| actor::text \|\| '\/\[0-9a-f-\]\{36\}\\\.webp\$'\)/);
  assert.match(sql, /grant execute on function public\.set_kinnso_creator_avatar/);
  assert.doesNotMatch(sql, /p_avatar_url/);
});

async function harness(fetchImpl, initialUrl = null, refreshOnMount = false) {
  const source = await readFile(new URL('../app/travel/CreatorAvatar.tsx', import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' });
  const states = [], refs = [], effects = [];
  let cursor = 0, tree;
  const hooks = {
    useState(value) { const i = cursor++; if (!(i in states)) states[i] = typeof value === 'function' ? value() : value; return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(value) { const i = cursor++; return refs[i] ?? (refs[i] = { current: value }); },
    useEffect(work, deps) { const i = cursor++, old = effects[i]; if (!old || deps.some((value, j) => !Object.is(value, old.deps[j]))) effects[i] = { work, deps, pending: true }; },
  };
  const jsx = (type, props) => ({ type, props });
  const module = { exports: {} };
  const calls = [];
  runInContext(compiled.code, createContext({
    module, exports: module.exports, console, crypto, File,
    fetch: async (url, init) => { calls.push({ url: String(url), init }); return fetchImpl(String(url), init); },
    require(name) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      if (name === './ui') return { useApp: () => ({ t: en => en }) };
      throw Error(name);
    },
  }));
  function render() {
    cursor = 0;
    tree = module.exports.CreatorAvatar({ initialUrl, displayName: 'Ada Lovelace', refreshOnMount });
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
  render(); await tick(); render();
  return { render, elements, text: () => text(tree), calls };
}

test('avatar upload uses the prepared path, normalized confirm and shows the returned image', async () => {
  const h = await harness(async url => {
    if (url === '/api/creator/avatar') return { ok: true, status: 200, json: async () => ({ ok: true, data: { path: actor + '/' + id + '.source', uploadUrl: 'https://storage.example/upload' } }) };
    if (url === 'https://storage.example/upload') return { ok: true, status: 200 };
    if (url === '/api/creator/avatar/confirm') return { ok: true, status: 200, json: async () => ({ ok: true, data: { avatarUrl: 'https://approved.supabase.co/avatar.webp' } }) };
    throw Error('unexpected ' + url);
  });
  assert.match(h.text(), /Ada Lovelace|Ad/);
  const input = h.elements().find(node => node.type === 'input' && node.props.type === 'file');
  assert.ok(input);
  input.props.onChange({ target: { files: [new File([new Uint8Array([0xff, 0xd8, 0xff])], 'a.jpg', { type: 'image/jpeg' })] } });
  for (let i = 0; i < 8; i++) { await tick(); h.render(); }
  assert.deepEqual(h.calls.map(call => call.url), ['/api/creator/avatar', 'https://storage.example/upload', '/api/creator/avatar/confirm']);
  assert.equal(h.calls[0].init.body, JSON.stringify({ mime: 'image/jpeg', size: 3 }));
  assert.equal(h.calls[1].init.method, 'PUT');
  assert.ok(h.elements().some(node => node.type === 'img' && node.props.src === 'https://approved.supabase.co/avatar.webp'));
  assert.match(h.text(), /Profile photo updated/);
});

test('a fresh panel picks up an avatar saved before it mounted', async () => {
  const h = await harness(async url => {
    if (url === '/api/creator/profile') return { ok: true, status: 200, json: async () => ({ ok: true, data: { avatarUrl: 'https://approved.supabase.co/saved.webp' } }) };
    throw Error('unexpected ' + url);
  }, null, true);
  for (let i = 0; i < 5; i++) { await tick(); h.render(); }
  assert.ok(h.elements().some(node => node.type === 'img' && node.props.src === 'https://approved.supabase.co/saved.webp'));
});

test('removing an avatar clears the image and reports the change', async () => {
  const h = await harness(async url => {
    if (url === '/api/creator/avatar') return { ok: true, status: 200, json: async () => ({ ok: true, data: { avatarUrl: null } }) };
    throw Error('unexpected ' + url);
  }, 'https://approved.supabase.co/old.webp');
  assert.ok(h.elements().some(node => node.type === 'img' && node.props.src === 'https://approved.supabase.co/old.webp'));
  const remove = h.elements().find(node => node.type === 'button' && node.props.children === 'Remove photo');
  assert.ok(remove);
  remove.props.onClick();
  for (let i = 0; i < 6; i++) { await tick(); h.render(); }
  assert.deepEqual(h.calls.map(call => [call.url, call.init?.method]), [['/api/creator/avatar', 'DELETE']]);
  assert.ok(!h.elements().some(node => node.type === 'img'));
  assert.match(h.text(), /Profile photo removed/);
});
