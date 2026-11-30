import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as pilotReportContract from '../lib/ops/pilot-report.ts';

const source = await readFile(new URL('../app/api/ops/pilot-report/route.ts', import.meta.url), 'utf8');
const compiled = await transform(source, {loader:'ts', format:'cjs', target:'es2022'});

const report = {from:'2026-11-13', to:'2026-11-26', windowDays:14, generatedAt:'2026-11-26T00:00:00Z', markets:[
  {destinationSlug:'west-kowloon', destinationName:'West Kowloon', firstApprovedAt:'2026-11-20T00:00:00Z',
    publishedWalks:1, approvedInWindow:1, creatorsInWindow:1, approvalLatency:{sample:1, medianHours:4},
    branchesWithCurrentNote:1, savedSessions:2, firstStopAfterSaveSessions:1, unattributedSavedSessions:0}]};

function harness({roles = ['ops'], rpc = async () => ({data: report, error: null})} = {}) {
  const calls = [];
  const module = {exports: {}};
  const server = {
    apiContext: async () => ({client: {rpc: async (...args) => { calls.push(args); return rpc(...args); }}, actor: {roles}}),
    failure: (code, status) => Response.json({ok: false, code}, {status}),
    reply: (data, status = 200) => Response.json(data, {status}),
    backendFailure: error => Response.json({ok: false, code: 'UNAVAILABLE', error: error?.message}, {status: 503}),
  };
  runInContext(compiled.code, createContext({module, exports: module.exports, Response, URL, JSON, require: name => {
    if (name === '../../../../lib/api/server') return server;
    if (name === '../../../../lib/ops/pilot-report') return pilotReportContract;
    throw new Error('Unexpected dependency ' + name);
  }}));
  return {module, calls};
}

const get = (query, options) => harness(options).module.exports.GET(new Request('https://local.test/api/ops/pilot-report' + query));

test('the report route passes a valid UTC window to the ops RPC', async () => {
  const {module, calls} = harness();
  const response = await module.exports.GET(new Request('https://local.test/api/ops/pilot-report?from=2026-11-13&to=2026-11-26'));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'get_kinnso_pilot_report');
  assert.equal(calls[0][1].p_from, '2026-11-13');
  assert.equal(calls[0][1].p_to, '2026-11-26');
});

test('impossible, reversed and oversized windows are rejected before the database call', async () => {
  for (const query of ['?from=2026-02-31&to=2026-03-01', '?from=2026-11-26&to=2026-11-13',
    '?from=2024-01-01&to=2025-01-01', '?from=2025-01-01&to=2026-11-13',
    '?from=13-11-2026&to=2026-11-26', '?from=', '?to=', '?from=9999-01-01']) {
    const {module, calls} = harness();
    const response = await module.exports.GET(new Request('https://local.test/api/ops/pilot-report' + query));
    assert.equal(response.status, 400, query);
    assert.equal((await response.json()).code, 'INVALID');
    assert.equal(calls.length, 0);
  }
});

test('only operations may read the cohort report', async () => {
  const response = await get('', {roles: ['creator']});
  assert.equal(response.status, 403);
});
