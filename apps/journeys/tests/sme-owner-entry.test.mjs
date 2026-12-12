import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, runInContext} from 'node:vm';
import {transform} from 'esbuild';
import {safeReturnPath} from '../lib/auth/return-path.ts';
import {uuid} from '../lib/api/validation.ts';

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
    if (dependency.endsWith('/api/validation')) return {uuid};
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

const handoffSource = await readFile(new URL('../app/[locale]/merchant/smeassistant/SmeOwnerHandoff.tsx', import.meta.url), 'utf8');
const handoff = await transform(handoffSource, {loader:'tsx', format:'cjs', jsx:'automatic'});
const companies = [{id:first, name:'Old first company'}, {id:second, name:'Private second company'}];

function mountHandoff({ownerCompanies = companies, locale = 'en', companyName = 'Current first company'} = {}) {
  const slots = [], intervals = new Map(), writes = [];
  const props = {locale, actorId:actor.id, merchantId:first, companies:ownerCompanies};
  let cursor = 0, tree, dirty = false, getStatus = 200;
  let writeFailure = {status:503, code:'UNAVAILABLE'};

  function sameDeps(previous, deps) {
    return previous && deps.length === previous.deps.length && deps.every((value, index) => Object.is(value, previous.deps[index]));
  }
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) {
        const slot = {value:initial};
        slot.set = value => {
          const next = typeof value === 'function' ? value(slot.value) : value;
          if (!Object.is(next, slot.value)) {
            slot.value = next;
            dirty = true;
          }
        };
        slots[index] = slot;
      }
      return [slots[index].value, slots[index].set];
    },
    useRef(current) {return slots[cursor++] ??= {current};},
    useCallback(fn, deps) {
      const index = cursor++;
      if (!sameDeps(slots[index], deps)) slots[index] = {fn, deps};
      return slots[index].fn;
    },
    useEffect(run, deps) {
      const index = cursor++, previous = slots[index];
      if (!sameDeps(previous, deps)) slots[index] = {run, deps, pending:true, cleanup:previous?.cleanup};
    },
  };
  const module = {exports:{}};
  const jsx = (type, props) => typeof type === 'function' ? type(props) : {type, props};
  const events = {addEventListener() {}, removeEventListener() {}};
  runInContext(handoff.code, createContext({
    module, exports:module.exports, AbortController, AbortSignal, URLSearchParams, performance,
    document:{...events, hidden:false},
    window:{...events, setInterval(fn, ms) {intervals.set(ms, fn); return ms;}, clearInterval(ms) {intervals.delete(ms);}},
    fetch:async (url, options) => {
      assert.equal(options.headers['X-Kinnso-Intent-Actor'], actor.id);
      if (options.method === 'POST') {
        assert.equal(url, '/api/merchant/smeassistant');
        writes.push(JSON.parse(options.body));
        const {status, code} = writeFailure;
        return Response.json({ok:false, code}, {status});
      }
      assert.equal(url, '/api/merchant/smeassistant?merchantId=' + first);
      if (getStatus !== 200) return Response.json({ok:false, code:'UNAVAILABLE'}, {status:getStatus});
      return Response.json({ok:true, data:{
        actorId:actor.id, merchantId:first, companyName, enabled:true, branches:[], codes:[], receipts:[],
      }});
    },
    require: dependency => {
      if (dependency === 'react') return react;
      if (dependency === 'react/jsx-runtime') return {jsx, jsxs:jsx, Fragment:'fragment'};
      if (dependency === 'next/link') return {default:'a', __esModule:true};
      if (dependency.endsWith('/api/validation')) return {uuid};
      if (dependency.endsWith('/local-drafts')) return {subscribeAccountInvalidation:() => () => {}};
      if (dependency === './OwnerReceipt') return {translate:locale => (en, zh) => locale === 'en' ? en : zh};
      if (dependency.endsWith('.css')) return {};
      throw Error('Unexpected dependency ' + dependency);
    },
  }));

  function render() {
    for (let attempt = 0; attempt < 10; attempt++) {
      cursor = 0;
      dirty = false;
      tree = module.exports.SmeOwnerHandoff(props);
      for (const slot of slots) if (slot.pending) {
        slot.pending = false;
        slot.cleanup?.();
        slot.cleanup = slot.run();
      }
      if (!dirty) return;
    }
    throw Error('Handoff fixture did not settle');
  }
  async function settle() {
    await new Promise(done => setImmediate(done));
    render();
  }
  function byId(id) {
    function search(node) {
      if (!node || typeof node !== 'object') return undefined;
      if (node.props?.['data-testid'] === 'sme-owner-' + id) return node.props;
      return [node.props?.children].flat(Infinity).map(search).find(Boolean);
    }
    return search(tree);
  }
  function checkConsent() {
    byId('consent').onChange({currentTarget:{checked:true}});
    render();
  }
  render();
  return {
    byId, checkConsent, settle, writes, tree:() => tree,
    poll:() => intervals.get(30_000)(),
    setReadStatus: value => {getStatus = value;},
    setWriteFailure: (status, code) => {writeFailure = {status, code};},
  };
}

test('a failed multi-company poll masks both names and clears consent until a fresh owner check', async () => {
  const h = mountHandoff();
  await h.settle();
  assert.ok(h.byId('company'));
  h.checkConsent();
  assert.equal(h.byId('issue').disabled, false);

  h.setReadStatus(503);
  h.poll();
  await h.settle();
  assert.ok(h.byId('read-error'));
  assert.equal(h.byId('company'), undefined);
  assert.equal(JSON.stringify(h.tree()).includes('Private second company'), false);
  assert.equal(JSON.stringify(h.tree()).includes('Current first company'), false);
  assert.equal(h.byId('consent'), undefined);
  assert.equal(h.byId('refresh').disabled, false);

  h.setReadStatus(200);
  h.poll();
  await h.settle();
  assert.ok(h.byId('recipient'));
  assert.equal(h.byId('company'), undefined);
  assert.equal(h.byId('consent').checked, false);
  assert.equal(h.byId('issue').disabled, true);
  assert.deepEqual(h.writes, []);

  const reload = h.byId('reload-companies');
  const url = new URL(reload.href, 'https://fixture.invalid');
  assert.equal(reload.href, '/en/merchant/smeassistant?company=' + first);
  const third = '44444444-4444-4444-8444-444444444444';
  const freshEntry = entry({...actor, merchantMemberships:[first, second, third]}, {data:[
    member(first, 'owner', 'Fresh first company'),
    member(second, 'clerk', 'Private second company'),
    member(third, 'owner', 'New owner company'),
  ]});
  const refreshed = find(await freshEntry.render({company:url.searchParams.get('company')}), 'Handoff');
  const reloaded = mountHandoff({ownerCompanies:refreshed.companies, companyName:'Fresh first company'});
  await reloaded.settle();
  assert.deepEqual(freshEntry.calls, ['get_kinnso_merchant_memberships']);
  assert.deepEqual(Array.from(reloaded.byId('company').children, option => option.props.children),
    ['Fresh first company', 'New owner company']);
});

for (const failure of [
  {status:503, code:'UNAVAILABLE', limit:false},
  {status:429, code:'OTHER', limit:false},
  {status:429, code:'CONFLICT', limit:true},
]) {
  test(`issuance failure ${failure.status} ${failure.code} keeps the right recovery available`, async () => {
    const h = mountHandoff();
    await h.settle();
    h.checkConsent();
    h.setWriteFailure(failure.status, failure.code);
    find(h.tree(), 'form').onSubmit({preventDefault() {}});
    await h.settle();

    assert.deepEqual(h.writes, [{action:'issue', merchantId:first, branchId:null}]);
    assert.equal(h.byId('recipient'), undefined);
    assert.equal(h.byId('refresh').disabled, false);
    assert.match(h.byId('write-error').children, failure.limit ? /code limit.*revoke.*try again later/i : /Could not confirm/);
    if (failure.limit) {
      assert.ok(h.byId('company'));
    } else {
      assert.equal(h.byId('company'), undefined);
      assert.ok(h.byId('reload-companies'));
    }
    h.byId('refresh').onClick();
    await h.settle();
    assert.equal(h.byId('consent').checked, false);
    if (!failure.limit) assert.equal(h.byId('company'), undefined);
  });
}
