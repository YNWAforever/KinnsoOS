import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {build} from 'esbuild';
import {actor, tripId} from './helpers/journey-api.mjs';

const origin = 'https://journeys.example';
const backend = 'https://backend.example';
const env = {
  KINNSO_SITE_URL: origin, KINNSO_SUPABASE_URL: backend, KINNSO_APPROVED_SUPABASE_ORIGIN: backend,
  KINNSO_LEGACY_AUTH_ORIGIN: backend, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  KINNSO_ENABLED_CAPABILITIES: 'creator',
};
const guideId = 'bbbbaaaa-2222-4222-8222-222222222222';
const requestId = 'ccccaaaa-3333-4333-8333-333333333333';
const item = {
  id: 'ddddaaaa-4444-4444-8444-444444444444', title: 'Map', basis: 'licensed',
  note: 'Private text with {"note": "quoted"} and \\', rightsNote: 'Private permission',
  url: 'https://example.org/private-map', stopIds: [tripId, actor], importedStopIndex: 0,
};
const write = {expectedRevision: 2, requestId, items: [item], dismissedImportStops: [1, 3]};
const sheet = {guideId, revision: 3, items: [item], dismissedImportStops: [1, 3]};
const empty = {guideId, revision: 0, items: [], dismissedImportStops: []};
const getCall = {name: 'get_kinnso_guide_completion', args: {p_guide_id: guideId}};
const saveCall = {name: 'save_kinnso_guide_completion', args: {
  p_guide_id: guideId, p_expected_revision: 2, p_request_id: requestId,
  p_items: [item], p_dismissed_import_stops: [1, 3],
}};
const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: ['./app/api/creator/guides/[id]/completion/route.ts'], platform: 'node', format: 'cjs',
  bundle: true, write: false, packages: 'external', external: ['*/supabase/server', '*/telemetry/server'],
});
const load = new Function('require', 'module', 'process', 'console', 'fetch', bundle.outputFiles[0].text);

function setup({id = guideId, signedOut, revoked, roles = ['creator'], headers, results = []} = {}) {
  const calls = [], sideEffects = [];
  const client = {
    auth: {getUser: async () => ({data: {user: signedOut ? null : {id: actor}}})},
    async rpc(name, args) {
      if (name === 'kinnso_actor') return revoked
        ? {error: {message: 'unauthenticated'}}
        : {data: {id: actor, roles}};
      calls.push({name, args});
      const result = results.shift();
      if (result instanceof Error) throw result;
      return result;
    },
  };
  const record = (...args) => sideEffects.push(args);
  const dependency = name => name.endsWith('/supabase/server') ? {serverClient: async () => client}
    : name.endsWith('/telemetry/server') ? {observeRequest: record}
    : name === 'server-only' ? {} : require(name);
  const module = {exports: {}};
  load(dependency, module, {env}, {log: record, warn: record, error: record, info: record}, record);
  const url = `${origin}/api/creator/guides/${id}/completion`;
  const context = {params: Promise.resolve({id})};
  const common = {host: 'journeys.example', origin, 'X-Kinnso-Intent-Actor': actor, ...headers};
  return {
    calls, sideEffects,
    get: () => module.exports.GET(new Request(url, {headers: common}), context),
    put: (body = write) => module.exports.PUT(new Request(url, {
      method: 'PUT', headers: {'Content-Type': 'application/json', ...common},
      body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
    }), context),
  };
}

async function expectFailure(response, status, code) {
  assert.equal(response.status, status);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  const error = await response.json();
  assert.match(error.requestId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(error, {ok: false, code, retryable: status === 503, requestId: error.requestId});
}

test('both methods require a live creator, the intended account and a valid guide ID', async () => {
  for (const [options, status, code] of [
    [{signedOut: true}, 401, 'AUTH_REQUIRED'], [{revoked: true}, 401, 'AUTH_REQUIRED'],
    [{headers: {'X-Kinnso-Intent-Actor': requestId}}, 401, 'AUTH_REQUIRED'],
    [{roles: ['traveller']}, 403, 'FORBIDDEN'], [{roles: 'creator'}, 403, 'FORBIDDEN'],
    [{id: 'not-a-guide'}, 400, 'INVALID'],
  ]) {
    const api = setup(options);
    await expectFailure(await api.get(), status, code);
    await expectFailure(await api.put(), status, code);
    assert.deepEqual(api.calls, []);
    assert.deepEqual(api.sideEffects, []);
  }
  const foreign = setup({headers: {origin: 'https://other.example'}});
  await expectFailure(await foreign.put(), 403, 'FORBIDDEN');
  assert.deepEqual(foreign.calls, []);
});

test('GET returns a private canonical empty sheet without writing or observing the request', async () => {
  const api = setup({id: guideId.toUpperCase(), results: [{data: empty}]});
  const response = await api.get();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  assert.deepEqual(await response.json(), {ok: true, data: empty});
  assert.deepEqual(api.calls, [getCall]);
  assert.deepEqual(api.sideEffects, []);
});

test('an absent draft denies GET, whole-guide PUT and replay, including disappearance during confirmation', async () => {
  const absent = {error: {message: 'guide_not_found'}};
  const whole = {id: item.id, title: item.title, basis: 'own', note: item.note, stopIds: []};
  const intent = {expectedRevision: 0, requestId, items: [whole], dismissedImportStops: []};
  const receipt = {data: {...empty, revision: 1, items: [whole]}};
  const api = setup({results: [absent, absent, {data: empty}, receipt, absent, absent]});
  await expectFailure(await api.get(), 404, 'NOT_FOUND');
  await expectFailure(await api.put(intent), 404, 'NOT_FOUND');
  assert.deepEqual(await (await api.get()).json(), {ok: true, data: empty});
  await expectFailure(await api.put(intent), 404, 'NOT_FOUND');
  await expectFailure(await api.put(intent), 404, 'NOT_FOUND');
  const save = {name: saveCall.name, args: {...saveCall.args, p_expected_revision: 0,
    p_items: [whole], p_dismissed_import_stops: []}};
  assert.deepEqual(api.calls, [getCall, save, getCall, save, getCall, save]);
  assert.deepEqual(api.sideEffects, []);
});

test('GET fails closed on a missing, malformed or wrong-guide response', async () => {
  for (const data of [
    null, {...sheet, guideId: actor}, {...sheet, ownerId: actor}, {...sheet, revision: 0},
    {...sheet, items: [{...item, url: 'http://example.org'}]}, {...sheet, dismissedImportStops: [0]},
  ]) {
    const api = setup({results: [{data}]});
    await expectFailure(await api.get(), 503, 'UNAVAILABLE');
    assert.deepEqual(api.calls, [getCall]);
  }
});

test('PUT rejects malformed JSON, duplicate decoded keys and invalid or extra fields before saving', async () => {
  const api = setup();
  const raw = JSON.stringify(write);
  for (const body of [
    '', '{', 'null', raw + '{}', raw.replace('{', '{"expectedRevision":1,'),
    raw.replace('"items"', '"it\\u0065ms":[], "items"'),
    raw.replace('"note"', '"note":"hidden", "n\\u006fte"'),
    raw.replace('"stopIds"', '"stopIds":{"nested":{"x":0,"x":1}},"stopIds"'),
    Buffer.concat([Buffer.from(raw.split('Private text')[0]), Buffer.from([0xff]), Buffer.from(raw.split('Private text')[1])]),
    {...write, requestId: 'bad'}, {...write, expectedRevision: -1}, {...write, guideId},
    {...write, items: [{...item, verified: true}]}, {...write, items: [{...item, rightsNote: ' '}]},
    {...write, items: [{...item, url: 'https://user@example.org/'}]}, {...write, dismissedImportStops: [0]},
  ]) await expectFailure(await api.put(body), 400, 'INVALID');
  assert.deepEqual(api.calls, []);
  assert.deepEqual(api.sideEffects, []);
});

test('PUT limits both declared and streamed JSON to one MiB of bytes', async () => {
  const limit = 1024 * 1024;
  const declared = setup({headers: {'content-length': String(limit + 1)}});
  await expectFailure(await declared.put(), 400, 'INVALID');
  assert.deepEqual(declared.calls, []);
  const api = setup({results: [{data: sheet}, {data: sheet}]});
  const raw = JSON.stringify({...write, items: [{...item, title: '　Map'}]});
  const atLimit = raw + ' '.repeat(limit - Buffer.byteLength(raw));
  await expectFailure(await api.put(atLimit + ' '), 400, 'INVALID');
  assert.deepEqual(api.calls, []);
  assert.equal((await api.put(atLimit)).status, 200);
  assert.deepEqual(api.calls, [saveCall, getCall]);
});

test('PUT sends only normalized fields and confirms the complete normalized readback', async () => {
  const input = {
    ...write, requestId: requestId.toUpperCase(), dismissedImportStops: [3, 1, 1],
    items: [{...item, id: item.id.toUpperCase(), title: ' Map　', rightsNote: ' Private permission ',
      stopIds: [actor.toUpperCase(), tripId, actor]}],
  };
  const api = setup({id: guideId.toUpperCase(), results: [
    {data: sheet}, {data: {...sheet, dismissedImportStops: [3, 1], items: input.items}},
  ]});
  const response = await api.put(input);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  assert.deepEqual(await response.json(), {ok: true, data: sheet});
  assert.deepEqual(api.calls, [saveCall, getCall]);
  assert.deepEqual(api.sideEffects, []);
});

test('equivalent HTTPS host spellings use identical RPC arguments and canonical readback on retry', async () => {
  const canonical = {...item, url: 'https://example.org/reference'};
  const stored = {...sheet, items: [canonical]};
  const expected = {...saveCall, args: {...saveCall.args, p_items: [canonical]}};
  const api = setup({results: [{data: stored}, {data: stored}, {data: stored}, {data: stored}]});
  for (const url of ['https://%65xample.org/reference', 'https://example。org/reference']) {
    const response = await api.put({...write, items: [{...item, url}]});
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {ok: true, data: stored});
  }
  assert.deepEqual(api.calls, [expected, getCall, expected, getCall]);
  assert.deepEqual(api.sideEffects, []);
});

test('PUT normalizes raw JSON negative zero before saving and confirming import index zero', async () => {
  const api = setup({results: [{data: sheet}, {data: sheet}]});
  const raw = JSON.stringify(write).replace('"importedStopIndex":0', '"importedStopIndex":-0');
  assert.match(raw, /"importedStopIndex":-0/);
  const response = await api.put(raw);
  assert.equal(response.status, 200);
  assert.deepEqual(api.calls, [saveCall, getCall]);
  assert.deepEqual(await response.json(), {ok: true, data: sheet});
});

test('PUT never reports success for a different write, partial receipt or mismatched readback', async () => {
  for (const different of [
    null, {guideId, revision: 3}, {...sheet, guideId: actor}, {...sheet, revision: 4},
    {...sheet, dismissedImportStops: [1]}, {...sheet, items: []}, {...sheet, extra: true},
    ...[{note: 'Edited'}, {title: 'Edited'}, {rightsNote: 'Changed'}, {stopIds: [actor]},
      {url: 'https://example.org/other'}, {importedStopIndex: 2}].map(change => ({
      ...sheet, items: [{...item, ...change}],
    })),
  ]) {
    const mismatch = setup({results: [{data: sheet}, {data: different}]});
    await expectFailure(await mismatch.put(), 503, 'UNAVAILABLE');
    assert.deepEqual(mismatch.calls, [saveCall, getCall]);
    const wrongReceipt = setup({results: [{data: different}, {data: different}]});
    await expectFailure(await wrongReceipt.put(), 503, 'UNAVAILABLE');
    assert.deepEqual(wrongReceipt.calls, [saveCall, getCall]);
  }
});

test('a lost response or failed confirmation allows retry with exactly the original intent', async () => {
  for (const firstTry of [
    [new Error(item.note)], [{data: sheet}, new Error(item.rightsNote)],
    [{data: sheet}, {error: {message: 'invalid_completion'}}],
  ]) {
    const api = setup({results: [...firstTry, {data: sheet}, {data: sheet}]});
    await expectFailure(await api.put(), 503, 'UNAVAILABLE');
    assert.deepEqual(await (await api.put()).json(), {ok: true, data: sheet});
    assert.deepEqual(api.calls, [...[saveCall, getCall].slice(0, firstTry.length), saveCall, getCall]);
    assert.deepEqual(api.sideEffects, []);
  }
});

test('a session that expires or loses access during an RPC returns the authentication response', async () => {
  for (const [status, code] of [[401, 'AUTH_REQUIRED'], [403, 'FORBIDDEN']]) {
    const denied = {status, error: {message: item.note}};
    const api = setup({results: [denied, denied, {data: sheet}, denied]});
    await expectFailure(await api.get(), status, code);
    await expectFailure(await api.put(), status, code);
    await expectFailure(await api.put(), status, code);
    assert.deepEqual(api.calls, [getCall, saveCall, saveCall, getCall]);
    assert.deepEqual(api.sideEffects, []);
  }
});

test('RPC failures map to bounded categories and keep private data out of logs and responses', async () => {
  for (const [message, status, code] of [
    ['revision_conflict', 409, 'CONFLICT'], ['idempotency_conflict', 409, 'CONFLICT'],
    ['invalid_completion', 400, 'INVALID'], ['creator_required', 403, 'FORBIDDEN'],
    ['forbidden', 403, 'FORBIDDEN'], ['unauthenticated', 401, 'AUTH_REQUIRED'],
    ['guide_not_found', 404, 'NOT_FOUND'], [item.note, 503, 'UNAVAILABLE'],
  ]) {
    const error = {message, details: item.rightsNote, hint: item.url};
    const api = setup({results: [{error}, {error}]});
    await expectFailure(await api.put(), status, code);
    assert.deepEqual(api.calls, [saveCall]);
    if (status >= 500 || status === 401 || status === 403 || status === 404) {
      await expectFailure(await api.get(), status, code);
    }
    assert.deepEqual(api.sideEffects, []);
  }
});
