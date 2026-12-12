import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, runInContext} from 'node:vm';
import {transform} from 'esbuild';
import {safeReturnPath} from '../lib/auth/return-path.ts';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const actor = {id: '33333333-3333-4333-8333-333333333333', roles: ['merchant'], merchantMemberships: [first, second]};
const member = (merchantId, role, name) => ({merchantId, role, name});
const source = await readFile(new URL('../app/[locale]/merchant/smeassistant/page.tsx', import.meta.url), 'utf8');
const compiled = await transform(source, {loader: 'tsx', format: 'cjs', jsx: 'automatic'});

function entry(currentActor, membership) {
  const calls = [];
  const module = {exports: {}};
  const components = {OwnerAccessMessage: 'Access', SmeOwnerHandoff: 'Handoff'};
  const jsx = (type, props) => ({type, props});
  runInContext(compiled.code, createContext({module, exports: module.exports, process: {env:{}}, require: dependency => {
    if (dependency === 'react/jsx-runtime') return {jsx, jsxs: jsx};
    if (dependency === 'next/link') return {default:'a', __esModule:true};
    if (dependency === 'next/navigation') return {notFound: () => {throw Error('Not found');}};
    if (dependency.endsWith('/PicksHero')) return {PicksWordmark: 'Wordmark'};
    if (dependency.endsWith('/api/validation')) return {uuid: value => value === first || value === second};
    if (dependency.endsWith('/auth/actor')) return {currentActor: async () => currentActor};
    if (dependency.endsWith('/capabilities')) return {capabilities: () => ({merchant:{mode:'connected'}})};
    if (dependency.endsWith('/supabase/server')) return {serverClient: async () => ({
      rpc: async name => {calls.push(name); return membership;},
    })};
    if (dependency.endsWith('/SmeOwnerHandoff')) return components;
    if (dependency.endsWith('.css')) return {};
    throw Error('Unexpected dependency ' + dependency);
  }}));
  return {calls, dynamic: module.exports.dynamic, render: (query, locale = 'en') => module.exports.default({
    params: Promise.resolve({locale}), searchParams: Promise.resolve(query),
  })};
}

function find(node, type) {
  if (!node || typeof node !== 'object') return undefined;
  return node.type === type ? node.props : [node.props?.children].flat().map(child => find(child, type)).find(Boolean);
}

test('signed out handoff preserves only the safe local sign-in intent and reads no membership', async () => {
  const h = entry(null);
  const access = find(await h.render({company:first, code:'private fixture'}, 'zh-HK'), 'Access');
  assert.equal(h.dynamic, 'force-dynamic');
  assert.equal(access.reason, 'sign-in');
  assert.equal(access.returnPath, '/zh-HK/merchant/smeassistant?company=' + first);
  assert.equal(safeReturnPath(access.returnPath, 'zh-HK'), access.returnPath);
  assert.deepEqual(h.calls, []);
});

test('fresh owner membership gates authorized scope and the selector omits non-owner companies', async () => {
  const h = entry(actor, {data: [member(first, 'owner', 'Owner company'), member(second, 'clerk', 'Clerk company')]});
  const allowed = await h.render({company:first});
  const props = find(allowed, 'Handoff');
  assert.equal(props.actorId, actor.id);
  assert.equal(props.merchantId, first);
  assert.deepEqual(JSON.parse(JSON.stringify(props.companies)), [{id:first, name:'Owner company'}]);
  assert.equal(JSON.stringify(allowed).includes('Clerk company'), false);

  for (const company of [second, [first, second], 'invalid']) {
    const denied = await h.render({company});
    assert.equal(find(denied, 'Handoff'), undefined);
    assert.equal(find(denied, 'Access').reason, 'owner-only');
    assert.equal(JSON.stringify(denied).includes('Owner company'), false);
  }
  assert.equal(h.calls.length, 4);
  assert.ok(h.calls.every(name => name === 'get_kinnso_merchant_memberships'));
});

test('failed membership read is distinct from a successful empty owner scope', async () => {
  const failure = entry(actor, {error:{code:'offline'}});
  assert.equal(find(await failure.render({}), 'Access').reason, 'unavailable');
  const empty = entry(actor, {data:[]});
  assert.equal(find(await empty.render({}), 'Access').reason, 'owner-only');
});
