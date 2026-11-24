import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as validation from '../lib/api/validation.ts';
import * as plans from '../lib/walks/plans.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
delete process.env.KINNSO_WALK_NETWORK_DEMO;

const source = await readFile(new URL('../app/api/ops/walks/route.ts', import.meta.url), 'utf8');
const compiled = await transform(source, {loader:'ts', format:'cjs', target:'es2022'});

function harness({roles=['ops'], rpc, body}={}) {
  const calls = [];
  const module = {exports:{}};
  const server = {
    apiContext: async () => roles === null ? {response:new Response('{}',{status:401})} : {client:{rpc:async (...args) => { calls.push(args); return rpc(...args); }}, actor:{roles}},
    failure: (code, status) => Response.json({ok:false, code}, {status}),
    reply: (data, status = 200) => Response.json(data, {status}),
    backendFailure: error => Response.json({ok:false, code:'UNAVAILABLE', error:error?.message}, {status:503}),
    boundedBody: async request => body === undefined ? request.json() : body,
  };
  runInContext(compiled.code, createContext({module, exports:module.exports, Response, URL, JSON, require:name => {
    if (name === '../../../../lib/api/server') return server;
    if (name === '../../../../lib/api/validation') return validation;
    if (name === '../../../../lib/walks/plans') return plans;
    throw new Error('Unexpected dependency ' + name);
  }}));
  return {module, calls};
}

const publications = [{id:'p1', walkId:'west-kowloon-waterfront', destinationSlug:'west-kowloon', locale:'zh-hk', guideId:'11111111-1111-4111-8111-111111111111',
  guideVersion:2, status:'approved', reason:'', approvedAt:'2026-11-22T00:00:00Z', stale:false, staleReason:null, destinationPublished:true, linkedBranches:1, liveNotes:1}];
const metrics = {day:'2026-11-22', walks:[{walkId:'west-kowloon-waterfront', views:4, sessions:3, saves:2, firstStops:2, completed:1, tripCopies:1}]};

test('the operations walk read merges live approvals, reviewed route readiness and the funnel', async () => {
  const h = harness({rpc: async name => name === 'get_kinnso_ops_walks'
    ? {data:{publications, candidates:[]}, error:null}
    : {data:metrics, error:null}});
  const response = await h.module.exports.GET(new Request('https://local.test/api/ops/walks'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(h.calls.length, 2);
  assert.equal(body.data.publications[0].reviewed.title, '西九海濱散步路線');
  assert.equal(body.data.publications[0].reviewed.articleSlug, 'kj-tips-must-go-hong-kong-west-kowloon-cultural-district');
  assert.equal(body.data.publications[0].reviewed.demo, false);
  assert.deepEqual(body.data.publications[0].linkedBranches, 1);
  assert.deepEqual(body.data.metrics, metrics);
  assert.deepEqual(body.data.reviewedWalks.map(row => row.walkId).sort(), ['west-kowloon-waterfront','xinyi-taipei-101']);
});

test('operations walks refuse non-operations accounts and surface backend failures', async () => {
  const denied = harness({roles:['traveller']});
  assert.equal((await denied.module.exports.GET(new Request('https://local.test/api/ops/walks'))).status, 403);
  assert.equal(denied.calls.length, 0);
  const failed = harness({rpc: async () => ({data:null, error:{message:'boom'}})});
  assert.equal((await failed.module.exports.GET(new Request('https://local.test/api/ops/walks'))).status, 503);
});

test('the approval command is validated and forwarded as an idempotent request', async () => {
  const requestId = '22222222-2222-4222-8222-222222222222';
  const command = {type:'approve', walkId:'west-kowloon-waterfront', destinationSlug:'west-kowloon', locale:'zh-hk',
    guideId:'11111111-1111-4111-8111-111111111111', guideVersion:2};
  const h = harness({rpc: async () => ({data:{status:'approved'}, error:null})});
  const response = await h.module.exports.POST(new Request('https://local.test/api/ops/walks', {method:'POST',
    headers:{'content-type':'application/json'}, body:JSON.stringify({requestId, command})}));
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0])), ['admin_apply_kinnso_walk_command', {p_request_id:requestId, p_command:command}]);
  const invalid = harness({rpc: async () => ({data:null, error:null})});
  assert.equal((await invalid.module.exports.POST(new Request('https://local.test/api/ops/walks', {method:'POST',
    headers:{'content-type':'application/json'}, body:JSON.stringify({requestId:'not-a-uuid', command})}))).status, 400);
  const extra = harness({rpc:async()=>({data:null,error:null}), body:{requestId, command:{...command, secret:'x'}}});
  assert.equal((await extra.module.exports.POST(new Request('https://local.test/api/ops/walks', {method:'POST'}))).status, 400);
  assert.equal(extra.calls.length, 0);
  const unauthenticated = harness({roles:null});
  assert.equal((await unauthenticated.module.exports.POST(new Request('https://local.test/api/ops/walks', {method:'POST'}))).status, 401);
});
