import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {build} from 'esbuild';
import {actor, guideId, requestId} from './helpers/journey-api.mjs';

const require = createRequire(import.meta.url);
const origin = 'https://journeys.example';
const backend = 'https://backend.example';
const env = {
  KINNSO_SITE_URL: origin, KINNSO_SUPABASE_URL: backend, KINNSO_APPROVED_SUPABASE_ORIGIN: backend,
  KINNSO_LEGACY_AUTH_ORIGIN: backend, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  KINNSO_ENABLED_CAPABILITIES: 'creator',
};
const tokyo = '005bf5f4-35a4-5a6a-b206-039042ceec2c';
const paris = '2d1b3c25-5788-59b3-acdb-04e9e4803799';
const rows = [
  {id: tokyo, provider_place_id: 'wikidata:Q183536', status: 'active'},
  {id: paris, provider_place_id: 'wikidata:Q243', status: 'active'},
];
const draft = {
  version: 1, kind: 'guide', title: 'Towers', city: '東京', summary: 'Private overview',
  stops: [
    {name: 'Tower', note: 'First note', sourceUrl: 'https://www.kinnso.ai/en/places/tokyo-tower'},
    {name: 'Tower', note: 'Second note'},
  ],
};
const associations = [
  {stopIndex: 0, placeId: tokyo, title: 'Tokyo Tower', city: 'Tokyo', cityId: 'Q1490', country: 'Japan'},
  {stopIndex: 1, placeId: paris, title: 'Eiffel Tower', city: 'Paris', cityId: 'Q90', country: 'France'},
];
const command = {requestId, guideId, draft, associations};
const stopIds = ['22222222-2222-4222-8222-222222220001', '22222222-2222-4222-8222-222222220002'];
const legacyRecord = {guideId, ownerId: actor, origin: 'assistant-proposal', proposal: draft, associations};
const record = {...legacyRecord, stopIds};
const localizedAssociations = [
  {stopIndex: 0, placeId: tokyo, title: '東京鐵塔', city: '東京', cityId: 'Q1490', country: '日本'},
  {stopIndex: 1, placeId: paris, title: '艾菲爾鐵塔', city: '巴黎', cityId: 'Q90', country: '法國'},
];
const payload = {
  title: 'Towers', city: '東京', summary: 'Private overview',
  content: {days: [{offset: 0, title: '', stops: [
    {walkStopId: stopIds[0], title: 'Tower', description: 'First note', placeId: tokyo, startMinuteOfDay: null, durationMinutes: null},
    {walkStopId: stopIds[1], title: 'Tower', description: 'Second note', placeId: paris, startMinuteOfDay: null, durationMinutes: null},
  ]}]},
};
const savedReceipt = {id: guideId, revision: 1, status: 'draft', payload};
const resolved = {name: 'resolve_kinnso_agent_guide_proposal_receipt', args: {
  p_guide_id: guideId, p_request_id: requestId, p_proposal: draft, p_stop_ids: stopIds,
  p_associations: [{stopIndex: 0, placeId: tokyo}, {stopIndex: 1, placeId: paris}],
}};
const write = {name: 'create_kinnso_agent_guide_draft', args: {
  p_guide_id: guideId, p_request_id: requestId, p_payload: payload, p_proposal: draft,
  p_associations: associations, p_stop_ids: stopIds,
}};

async function bundle(path) {
  const result = await build({
    entryPoints: ['./app/api/creator/' + path + '/route.ts'], platform: 'node', format: 'cjs',
    bundle: true, write: false, packages: 'external', external: ['*/supabase/server', '*/telemetry/server'],
  });
  return new Function('require', 'module', 'process', 'fetch', result.outputFiles[0].text);
}

const create = await bundle('guide-proposals');
const read = await bundle('guides/[id]/proposal-import');

function setup(options = {}) {
  const calls = [], lookups = [];
  const state = {
    committed: options.committed ?? null, replayOnCreate: options.replayOnCreate ?? null,
    loseCreateResponse: options.loseCreateResponse === true, offline: options.offline === true,
    rows: options.rows ?? rows,
  };
  const client = {
    auth: {getUser: async () => ({data: {user: options.signedOut ? null : {id: actor}}})},
    async rpc(name, args) {
      if (name === 'kinnso_actor') return options.revoked
        ? {error: {message: 'unauthenticated'}}
        : {data: {id: actor, roles: options.roles ?? ['creator']}};
      calls.push({name, args});
      if (name === 'resolve_kinnso_agent_guide_proposal_receipt') {
        if (options.resolveError) return {error: {message: options.resolveError}};
        return {data: state.committed};
      }
      if (name === 'create_kinnso_agent_guide_draft') {
        if (options.error) return {error: {message: options.error}};
        const receipt = state.replayOnCreate ?? {id: guideId, revision: 1, status: 'draft', payload: args.p_payload};
        state.committed = receipt;
        state.replayOnCreate = null;
        if (state.loseCreateResponse) {state.loseCreateResponse = false; throw Error('lost response');}
        return {data: receipt};
      }
      if (name === 'get_kinnso_guide_draft') {
        return {data: {id: guideId, revision: 1, status: 'draft', payload: state.committed?.payload, ...options.head}};
      }
      if (name === 'get_kinnso_agent_guide_import') {
        return {data: Object.hasOwn(options, 'record') ? options.record : record};
      }
      throw Error('Unexpected RPC');
    },
  };
  const transport = async (url, init) => {
    lookups.push({url: new URL(url), init});
    if (state.offline) throw Error('offline');
    return Response.json(state.rows);
  };
  function load(compiled) {
    const module = {exports: {}};
    const dependency = name => name === 'server-only' ? {} : name.endsWith('/supabase/server') ? {serverClient: () => client}
      : name.endsWith('/telemetry/server') ? {observeRequest: () => {}} : require(name);
    compiled(dependency, module, {env}, transport);
    return module.exports;
  }
  const {POST} = load(create);
  const {GET} = load(read);
  const headers = {origin, host: 'journeys.example', 'X-Kinnso-Intent-Actor': actor, ...options.headers};
  return {
    calls, lookups, state,
    post: (body = command, extraHeaders = {}) => POST(new Request(origin + '/api/creator/guide-proposals', {
      method: 'POST', headers: {...headers, ...extraHeaders}, body: JSON.stringify(body),
    })),
    get: () => GET(new Request(origin + '/api/creator/guides/' + guideId + '/proposal-import',
      {headers}), {params: Promise.resolve({id: guideId})}),
  };
}

test('both routes require the same live creator session before reading private data or looking up Places', async () => {
  for (const [options, status] of [
    [{signedOut: true}, 401], [{roles: ['traveller']}, 403], [{roles: 'non-creator'}, 403], [{revoked: true}, 401],
    [{headers: {'X-Kinnso-Intent-Actor': requestId}}, 401],
  ]) {
    const api = setup(options);
    for (const response of [await api.post(), await api.get()]) {
      assert.equal(response.status, status);
      assert.match(response.headers.get('cache-control'), /no-store/);
      assert.doesNotMatch(await response.text(), /Private overview|sourceUrl|Tower/);
    }
    assert.deepEqual(api.calls, []);
    assert.deepEqual(api.lookups, []);
  }
  const foreign = setup({headers: {origin: 'https://other.example'}});
  assert.equal((await foreign.post()).status, 403);
  assert.deepEqual(foreign.calls, []);
});

test('rejects unbounded or malformed proposals, client authority and ambiguous stop choices before lookup', async () => {
  const api = setup();
  for (const patch of [
    {guideId: 'bad'}, {requestId: null}, {ownerId: actor}, {payload: {}}, {receiptId: guideId}, {stopIds},
    {draft: {...draft, stops: [{...draft.stops[0], walkStopId: stopIds[0]}]}},
    {draft: {...draft, kind: 'trip'}}, {draft: {...draft, title: 'x'.repeat(70000)}},
    {draft: {...draft, stops: [{...draft.stops[0], placeId: tokyo}]}},
    {draft: {...draft, stops: [{...draft.stops[0], sourceUrl: 'https://other.example'}]}},
    {associations: [{stopIndex: 0, placeId: 'Tower'}]}, {associations: [associations[0], associations[0]]},
    {associations: [{stopIndex: 2, placeId: paris}]}, {associations: null},
  ]) assert.equal((await api.post({...command, ...patch})).status, 400);
  assert.deepEqual(api.calls, []);
  assert.deepEqual(api.lookups, []);
});

test('one hidden, unknown, replaced or unavailable Place prevents the whole write', async () => {
  for (const [options, status] of [
    [{rows: [rows[0], {...rows[1], status: 'hidden'}]}, 400], [{rows: [rows[0]]}, 400],
    [{rows: [rows[0], {...rows[1], provider_place_id: 'wikidata:Q1'}]}, 400], [{offline: true}, 503],
  ]) {
    const api = setup(options);
    assert.equal((await api.post()).status, status);
    assert.deepEqual(api.calls, [resolved]);
    assert.equal(api.lookups.length, 1);
  }
  const unknown = setup();
  assert.equal((await unknown.post({...command, associations: [{stopIndex: 1, placeId: guideId}]})).status, 400);
  assert.deepEqual(unknown.calls.map(call => call.name), ['resolve_kinnso_agent_guide_proposal_receipt']);
  assert.equal(unknown.lookups.length, 0);
});

test('a new write requires Places and rebuilds normalized content and public snapshots', async () => {
  const api = setup();
  const body = {...command, draft: {...draft, title: ' Towers '}, associations: [
    {stopIndex: 1, placeId: paris}, {...associations[0], title: 'Invented', cityId: 'Q1'},
  ]};
  const response = await api.post(body);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {ok: true, data: {id: guideId}});
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(api.lookups.length, 1);
  for (const {url, init} of api.lookups) {
    assert.equal(url.origin + url.pathname, backend + '/rest/v1/places');
    assert.equal(url.searchParams.get('id'), `in.(${tokyo},${paris})`);
    assert.equal(url.searchParams.get('status'), 'eq.active');
    assert.equal(init.body, undefined);
    assert.doesNotMatch(url.href, /Tower|note|overview/);
  }
  const readback = {name: 'get_kinnso_guide_draft', args: {p_draft_id: guideId}};
  assert.deepEqual(api.calls, [resolved, write, readback]);
});

test('a lost-response retry confirms the original receipt without another lookup, even with changed labels and Places offline', async () => {
  const api = setup({loseCreateResponse: true});
  assert.equal((await api.post()).status, 503);
  assert.equal(api.lookups.length, 1);
  assert.deepEqual(api.calls.map(call => call.name), [
    'resolve_kinnso_agent_guide_proposal_receipt', 'create_kinnso_agent_guide_draft',
  ]);
  api.state.offline = true;
  const retryBody = {...command, associations: localizedAssociations};
  const retry = await api.post(retryBody, {'Accept-Language': 'zh-HK'});
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), {ok: true, data: {id: guideId}});
  assert.equal(api.lookups.length, 1);
  assert.deepEqual(api.calls, [resolved, write, resolved,
    {name: 'get_kinnso_guide_draft', args: {p_draft_id: guideId}}]);
});

test('a concurrent commit found during lookup returns the original receipt without a second write', async () => {
  const api = setup({replayOnCreate: savedReceipt});
  const response = await api.post({...command, associations: localizedAssociations}, {'Accept-Language': 'zh-HK'});
  assert.equal(response.status, 200);
  assert.equal(api.lookups.length, 1);
  const writes = api.calls.filter(call => call.name === 'create_kinnso_agent_guide_draft');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].args.p_associations, localizedAssociations);
  assert.deepEqual(writes[0].args.p_payload, payload);
  assert.equal(api.calls.filter(call => call.name === 'get_kinnso_guide_draft').length, 1);
});

test('receipt conflicts stop before any public Places lookup or new write', async () => {
  const api = setup({resolveError: 'idempotency_conflict'});
  const response = await api.post();
  assert.equal(response.status, 409);
  assert.deepEqual(api.calls, [resolved]);
  assert.deepEqual(api.lookups, []);
});

test('unlinked stops skip lookup and revisits keep both original positions', async () => {
  const api = setup();
  assert.equal((await api.post({...command, associations: []})).status, 200);
  assert.deepEqual(api.lookups, []);
  assert.equal(api.calls[1].args.p_payload.content.days[0].stops[0].placeId, null);
  const revisit = setup({rows: [rows[0]]});
  const revisits = [associations[0], {...associations[0], stopIndex: 1}];
  assert.equal((await revisit.post({...command, associations: revisits})).status, 200);
  assert.deepEqual(revisit.calls[1].args.p_associations, revisits);
  assert.equal(revisit.lookups[0].url.searchParams.get('id'), `in.(${tokyo})`);
});

test('a retry can open a newer saved revision without writing over those edits', async () => {
  const api = setup({committed: savedReceipt, head: {revision: 2, payload: {title: 'Edited later'}}});
  const response = await api.post();
  assert.deepEqual(await response.json(), {ok: true, data: {id: guideId}});
  assert.deepEqual(api.calls.map(call => call.name), ['resolve_kinnso_agent_guide_proposal_receipt', 'get_kinnso_guide_draft']);
  assert.deepEqual(api.lookups, []);
});

test('a replay cannot confirm missing, duplicated or reordered creation identities even after later edits', async () => {
  for (const ids of [[], [stopIds[0]], [stopIds[0], stopIds[0]], [stopIds[1], stopIds[0]]]) {
    const committed = structuredClone(savedReceipt);
    const day = committed.payload.content.days[0];
    day.stops = day.stops.map((stop, index) => ({...stop, walkStopId: ids[index]}));
    const api = setup({committed, head: {revision: 2, payload: {title: 'Edited later'}}});
    const response = await api.post();
    assert.equal(response.status, 503);
    assert.deepEqual(api.calls, [resolved]);
    assert.deepEqual(api.lookups, []);
  }
});

test('losing authority at commit, conflicts and unconfirmed readback cannot report success', async () => {
  for (const [options, status] of [
    [{error: 'unauthenticated'}, 401], [{error: 'creator_required'}, 403],
    [{error: 'idempotency_conflict'}, 409], [{head: {id: requestId}}, 503], [{head: {payload: {}}}, 503],
  ]) {
    const response = await setup(options).post();
    assert.equal(response.status, status);
    assert.equal((await response.json()).ok, false);
  }
});

test('private import returns only validated references for this owner and guide', async () => {
  const api = setup();
  const response = await api.get();
  assert.deepEqual(api.calls, [{name: 'get_kinnso_agent_guide_import', args: {p_guide_id: guideId}}]);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  assert.deepEqual(await response.json(), {ok: true, data: {origin: 'assistant-proposal', proposal: draft, associations, stopIds}});
  assert.deepEqual(api.lookups, []);
  assert.deepEqual(await (await setup({record: null}).get()).json(), {ok: true, data: null});
  for (const patch of [{ownerId: requestId}, {guideId: requestId},
    {proposal: {...draft, stops: [{...draft.stops[0], sourceUrl: 'javascript:alert(1)'}]}}]) {
    const denied = await setup({record: {...record, ...patch}}).get();
    assert.equal(denied.ok, false);
    assert.doesNotMatch(await denied.text(), /Private overview|Tower|sourceUrl/);
  }
});

test('private reads preserve recorded order and leave legacy imports without inferred stop matches', async () => {
  for (const stored of [legacyRecord, {...legacyRecord, stopIds: []}, {...legacyRecord, stopIds: [paris, tokyo]}]) {
    const api = setup({record: stored});
    const response = await api.get();
    assert.deepEqual(await response.json(), {ok: true, data: {
      origin: 'assistant-proposal', proposal: draft, associations, stopIds: stored.stopIds ?? [],
    }});
    assert.deepEqual(api.calls, [{name: 'get_kinnso_agent_guide_import', args: {p_guide_id: guideId}}]);
  }
});

test('malformed nonlegacy import identities fail closed', async () => {
  for (const invalid of [null, 'bad', [tokyo], [tokyo, paris, guideId], [tokyo, tokyo], [tokyo.toUpperCase(), paris],
    [null, paris], ['bad', paris]]) {
    const response = await setup({record: {...record, stopIds: invalid}}).get();
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /Private overview|Tower|sourceUrl|stopIds/);
  }
});
