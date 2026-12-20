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
const record = {guideId, ownerId: actor, origin: 'assistant-proposal', proposal: draft, associations};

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
  const client = {
    auth: {getUser: async () => ({data: {user: options.signedOut ? null : {id: actor}}})},
    async rpc(name, args) {
      if (name === 'kinnso_actor') return options.revoked
        ? {error: {message: 'unauthenticated'}}
        : {data: {id: actor, roles: options.roles ?? ['creator']}};
      calls.push({name, args});
      if (name === 'create_kinnso_agent_guide_draft') {
        if (options.error) return {error: {message: options.error}};
        return {data: {id: guideId, revision: 1, status: 'draft', payload: args.p_payload}};
      }
      if (name === 'get_kinnso_guide_draft') {
        const payload = calls.find(call => call.name === 'create_kinnso_agent_guide_draft').args.p_payload;
        return {data: {id: guideId, revision: 1, status: 'draft', payload, ...options.head}};
      }
      if (name === 'get_kinnso_agent_guide_import') {
        return {data: Object.hasOwn(options, 'record') ? options.record : record};
      }
      throw Error('Unexpected RPC');
    },
  };
  const transport = async (url, init) => {
    lookups.push({url: new URL(url), init});
    if (options.offline) throw Error('offline');
    return Response.json(options.rows ?? rows);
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
    calls, lookups,
    post: (body = command) => POST(new Request(origin + '/api/creator/guide-proposals', {
      method: 'POST', headers, body: JSON.stringify(body),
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
    {guideId: 'bad'}, {requestId: null}, {ownerId: actor}, {payload: {}}, {receiptId: guideId},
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
    assert.deepEqual(api.calls, []);
  }
  const api = setup();
  assert.equal((await api.post({...command, associations: [{stopIndex: 1, placeId: guideId}]})).status, 400);
  assert.deepEqual(api.calls, []);
});

test('rebuilds normalized content and public snapshots, then confirms the same private guide on retry', async () => {
  const api = setup();
  const body = {...command, draft: {...draft, title: ' Towers '}, associations: [
    {stopIndex: 1, placeId: paris}, {...associations[0], title: 'Invented', cityId: 'Q1'},
  ]};
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await api.post(body);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {ok: true, data: {id: guideId}});
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  assert.equal(api.lookups.length, 2);
  for (const {url, init} of api.lookups) {
    assert.equal(url.origin + url.pathname, backend + '/rest/v1/places');
    assert.equal(url.searchParams.get('id'), `in.(${tokyo},${paris})`);
    assert.equal(url.searchParams.get('status'), 'eq.active');
    assert.equal(init.body, undefined);
    assert.doesNotMatch(url.href, /Tower|note|overview/);
  }
  const payload = {
    title: 'Towers', city: '東京', summary: 'Private overview',
    content: {days: [{offset: 0, title: '', stops: [
      {title: 'Tower', description: 'First note', placeId: tokyo, startMinuteOfDay: null, durationMinutes: null},
      {title: 'Tower', description: 'Second note', placeId: paris, startMinuteOfDay: null, durationMinutes: null},
    ]}]},
  };
  const write = {name: 'create_kinnso_agent_guide_draft', args: {
    p_guide_id: guideId, p_request_id: requestId, p_payload: payload, p_proposal: draft, p_associations: associations,
  }};
  const readback = {name: 'get_kinnso_guide_draft', args: {p_draft_id: guideId}};
  assert.deepEqual(api.calls, [write, readback, write, readback]);
});

test('unlinked stops skip lookup and revisits keep both original positions', async () => {
  const api = setup();
  assert.equal((await api.post({...command, associations: []})).status, 200);
  assert.deepEqual(api.lookups, []);
  assert.equal(api.calls[0].args.p_payload.content.days[0].stops[0].placeId, null);
  const revisit = setup({rows: [rows[0]]});
  const revisits = [associations[0], {...associations[0], stopIndex: 1}];
  assert.equal((await revisit.post({...command, associations: revisits})).status, 200);
  assert.deepEqual(revisit.calls[0].args.p_associations, revisits);
  assert.equal(revisit.lookups[0].url.searchParams.get('id'), `in.(${tokyo})`);
});

test('a retry can open a newer saved revision without writing over those edits', async () => {
  const api = setup({head: {revision: 2, payload: {title: 'Edited later'}}});
  const response = await api.post();
  assert.deepEqual(await response.json(), {ok: true, data: {id: guideId}});
  assert.deepEqual(api.calls.map(call => call.name), ['create_kinnso_agent_guide_draft', 'get_kinnso_guide_draft']);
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
  assert.deepEqual(await response.json(), {ok: true, data: {origin: 'assistant-proposal', proposal: draft, associations}});
  assert.deepEqual(api.lookups, []);
  assert.deepEqual(await (await setup({record: null}).get()).json(), {ok: true, data: null});
  for (const patch of [{ownerId: requestId}, {guideId: requestId},
    {proposal: {...draft, stops: [{...draft.stops[0], sourceUrl: 'javascript:alert(1)'}]}}]) {
    const denied = await setup({record: {...record, ...patch}}).get();
    assert.equal(denied.ok, false);
    assert.doesNotMatch(await denied.text(), /Private overview|Tower|sourceUrl/);
  }
});
