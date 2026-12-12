import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const require = createRequire(import.meta.url);
const retention = 'traveller-analytics-retention';
const sync = 'travelpayouts-sync';
const backend = 'https://project.invalid';
const site = 'https://journeys.invalid';
const deployment = 'journeys-release.vercel.app';
const secret = 'test-only-'.repeat(4);
const provider = 'https://api.travelpayouts.com/finance/v2/get_user_actions_affecting_balance';
const code = new Map();

// Bundle the actual handlers and SDK with synthetic configuration. Both the
// provider and the service client's fetch implementation use only this transport.
async function handler(job, transport, overrides = {}) {
  const entry = fileURLToPath(new URL('../app/api/cron/' + job + '/route.ts', import.meta.url));
  assert.ok(existsSync(entry), 'missing receiver for ' + job);
  if (!code.has(job)) {
    const compiled = await build({entryPoints:[entry], bundle:true, write:false, platform:'node', format:'cjs',
      external:['@supabase/supabase-js', 'next/server', 'next/headers']});
    code.set(job, new Function('require','module','exports','process','fetch',compiled.outputFiles[0].text));
  }
  const env = {
    KINNSO_SITE_URL:site, KINNSO_ENVIRONMENT:'production', VERCEL_ENV:'production', VERCEL_URL:deployment,
    KINNSO_SUPABASE_URL:backend, KINNSO_APPROVED_SUPABASE_ORIGIN:backend, KINNSO_LEGACY_AUTH_ORIGIN:backend,
    KINNSO_ENABLED_CAPABILITIES:'telemetry', KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic',
    KINNSO_SUPABASE_SECRET_KEY:'sb_secret_synthetic', CRON_SECRET:secret, TRAVELPAYOUTS_API_TOKEN:'fixture-only',
    KINNSO_TRAVELLER_ANALYTICS_RETENTION_OWNER:'journeys', KINNSO_TRAVELPAYOUTS_SYNC_OWNER:'journeys',
    ...overrides,
  };
  const calls = [];
  const module = {exports:{}};
  code.get(job)(require, module, module.exports, {env}, async (url, init) => {
    const request = new Request(url, init);
    calls.push(request);
    return transport(request, calls.length);
  });
  return {
    calls,
    invoke(origin = site, authorization = 'Bearer ' + secret, method = 'GET') {
      const request = new Request(origin + '/api/cron/' + job, {method, headers:authorization ? {authorization} : {}});
      return (module.exports[method] ?? module.exports.GET)(request);
    },
  };
}

for (const [job, flag] of [[retention, 'KINNSO_TRAVELLER_ANALYTICS_RETENTION_OWNER'], [sync, 'KINNSO_TRAVELPAYOUTS_SYNC_OWNER']]) {
  test(job + ' enforces the scheduler bearer, request origin and GET before doing work', async () => {
    const {invoke, calls} = await handler(job);
    for (const authorization of [null, 'Bearer invalid', secret]) {
      const response = await invoke(site, authorization);
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), {ok:false,error:'unauthorized'});
    }
    assert.equal((await invoke('https://untrusted.invalid')).status, 403);
    assert.equal((await invoke(site, undefined, 'HEAD')).status, 405);
    assert.equal(calls.length, 0);
  });

  test(job + ' is inactive without independent production ownership and an approved service', async () => {
    for (const overrides of [
      {[flag]:undefined}, {[flag]:'remix'}, {[flag]:'true'}, {VERCEL_ENV:'preview'},
      {KINNSO_ENVIRONMENT:'local'}, {KINNSO_SYNTHETIC_RUN:'true'}, {KINNSO_SYNTHETIC_RUN:' TRUE '},
      {KINNSO_ENABLE_DEMO:'true'}, {KINNSO_ENABLED_CAPABILITIES:''}, {KINNSO_SUPABASE_SECRET_KEY:undefined},
      {KINNSO_SUPABASE_SECRET_KEY:'sb_secret_'}, {KINNSO_SUPABASE_SECRET_KEY:'sb_secret_bad key'},
      {KINNSO_APPROVED_SUPABASE_ORIGIN:'https://unapproved.invalid'},
      {KINNSO_LEGACY_AUTH_ORIGIN:undefined}, {KINNSO_SUPABASE_SECRET_KEY:'sb_publishable_wrong'},
      ...(job === sync ? [{TRAVELPAYOUTS_API_TOKEN:undefined}, {TRAVELPAYOUTS_API_TOKEN:'  '}, {TRAVELPAYOUTS_API_TOKEN:'a\nb'}] : []),
    ]) {
      const {invoke, calls} = await handler(job, undefined, overrides);
      const response = await invoke();
      assert.equal(response.status, 503, JSON.stringify(overrides));
      assert.match(response.headers.get('cache-control') ?? '', /no-store/);
      assert.equal(calls.length, 0);
    }
  });
}

test('retention accepts the production deployment host and only invokes the legacy purge', async () => {
  const {invoke, calls} = await handler(retention, () => new Response(null, {status:204}), {
    KINNSO_TRAVELPAYOUTS_SYNC_OWNER:undefined, TRAVELPAYOUTS_API_TOKEN:undefined,
  });
  const response = await invoke('https://' + deployment);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {ok:true});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, backend + '/rest/v1/rpc/purge_traveller_analytics_events');
  assert.deepEqual(await calls[0].json(), {});
});

const paid = {action_id:'100:123', campaign_id:100, action_state:'paid', sub_id:'kinnso_m_1_p_2_c_3',
  price:'100.50', profit:'8.25', currency:'HKD', booked_at:'2026-07-01', updated_at:'2026-07-02', private:'discard'};
const link = {sub_id:paid.sub_id, affiliate_network_program_id:'program', mission_id:'mission', mission_participant_id:'participant', creator_id:'creator'};
const rows = items => Response.json(items, {headers:{'content-range':'0-' + (items.length - 1) + '/' + items.length}});

test('sync reads Finance v2 and writes only normalized, locally attributed actions on the replay key', async () => {
  const {invoke, calls} = await handler(sync, request => {
    if (request.url.startsWith(provider)) return Response.json({actions:[
      paid, {...paid}, {action_id:null}, {action_id:456, campaign_id:200, sub_id:'unmatched', state:'canceled',
        price_usd:'90', paid_profit_usd:'0', date:'2026-06-30', creator_id:'untrusted'},
    ]});
    switch (new URL(request.url).pathname) {
      case '/rest/v1/affiliate_network_programs': return rows([{id:'program', external_program_id:'100'}]);
      case '/rest/v1/affiliate_partner_links': return rows([link, {...link}]);
      case '/rest/v1/affiliate_network_events': return new Response(null,{status:201});
      default: throw Error('Unexpected database operation');
    }
  }, {KINNSO_TRAVELLER_ANALYTICS_RETENTION_OWNER:undefined});
  const before = Date.now();
  const response = await invoke();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {ok:true,synced:2});
  assert.equal(calls.length, 4);
  const finance = calls[0];
  const url = new URL(finance.url);
  assert.equal(url.origin + url.pathname, provider);
  assert.equal(finance.method, 'GET');
  assert.equal(finance.headers.get('x-access-token'), 'fixture-only');
  assert.equal(finance.headers.has('authorization'), false);
  assert.equal(finance.redirect, 'error');
  assert.equal(finance.cache, 'no-store');
  const from = url.searchParams.get('from');
  assert.ok([before, Date.now()].some(now => new Date(now - 604800000).toISOString().slice(0,10) === from));
  assert.deepEqual(Object.fromEntries(url.searchParams), {currency:'usd', limit:'300', offset:'0', from});
  for (const req of calls.slice(1)) {
    assert.equal(new URL(req.url).origin, backend);
    assert.equal(req.headers.has('x-access-token'), false);
    assert.equal(req.headers.get('apikey'), 'sb_secret_synthetic');
    if (req.method === 'GET') assert.equal(new URL(req.url).searchParams.get('network'), 'eq.travelpayouts');
  }
  const lookup = calls.find(req => req.url.includes('affiliate_partner_links'));
  assert.equal(new URL(lookup.url).searchParams.get('external_status'), 'eq.success');
  const write = calls.at(-1);
  assert.equal(write.method, 'POST');
  assert.equal(new URL(write.url).searchParams.get('on_conflict'), 'network,external_action_id');
  assert.match(write.headers.get('prefer'), /resolution=merge-duplicates/);
  assert.deepEqual(await write.json(), [
    {network:'travelpayouts', external_action_id:'100:123', ...link, event_state:'paid', price_amount:100.5, profit_amount:8.25,
      currency:'hkd', booked_at:'2026-07-01', external_updated_at:'2026-07-02'},
    {network:'travelpayouts', external_action_id:'456', affiliate_network_program_id:null, mission_id:null,
      mission_participant_id:null, creator_id:null, sub_id:'unmatched', event_state:'cancelled', price_amount:90,
      profit_amount:0, currency:'usd', booked_at:'2026-06-30', external_updated_at:null},
  ]);
});

test('sync completes pagination before persisting, resolving newer duplicate actions once', async () => {
  const first = Array.from({length:300}, (_,i) => ({action_id:i, state:'processing', updated_at:'2026-07-01'}));
  const {invoke,calls} = await handler(sync, (request,n) => {
    if (request.url.startsWith(provider)) return Response.json({actions:n === 1 ? first : [
      {action_id:27,state:'paid',updated_at:'2026-07-03'}, {action_id:27,state:'canceled',updated_at:'2026-07-02'},
    ]});
    return new Response(null,{status:201});
  });
  const response = await invoke();
  assert.deepEqual(await response.json(), {ok:true,synced:300});
  assert.equal(calls.length, 3);
  assert.equal(new URL(calls[1].url).searchParams.get('offset'), '300');
  const events = await calls[2].json();
  assert.equal(events.length,300);
  assert.equal(events.find(row => row.external_action_id === '27').event_state, 'paid');
});

test('sync ignores empty pages and absent action identities without database calls', async () => {
  for (const actions of [[], [{action_id:null}, {}, {action_id:''}]]) {
    const {invoke, calls} = await handler(sync, () => Response.json({actions}));
    assert.deepEqual(await (await invoke()).json(), {ok:true,synced:0});
    assert.equal(calls.length, 1);
  }
});

test('sync does not write or expose invalid, incomplete or failed provider responses', async () => {
  for (const failure of [
    () => {throw Error('private provider exception');}, () => new Response('private provider body',{status:401}),
    () => Response.json({error:'no access'}), () => Response.json({actions:[null]}),
    () => Response.json({actions:[{...paid,profit:'not a number'}]}),
    () => Response.json({actions:[{...paid,action_state:['paid']}]}),
    () => Response.json({actions:[], error:'provider refused'}),
    () => Response.json({actions:[{...paid,sub_id:'x,y)'}]}),
    () => Response.json({actions:[paid, {...paid, action_state:'cancelled'}]}),
    () => Response.json({actions:Array(301).fill(paid)}),
    () => Response.json({actions:[], padding:'x'.repeat(2_000_001)}),
  ]) {
    const {invoke,calls} = await handler(sync, failure);
    const response = await invoke();
    assert.equal(response.status,502);
    assert.deepEqual(await response.json(), {ok:false,error:'fetch failed'});
    assert.equal(calls.length,1);
  }
  const {invoke,calls} = await handler(sync, () => Response.json({actions:Array(300).fill(paid)}));
  assert.equal((await invoke()).status,502);
  assert.equal(calls.length,10);
  assert.ok(calls.every(request => request.url.startsWith(provider)));
});

test('failed or ambiguous attribution never produces a write, and upsert errors remain private', async () => {
  for (const failure of ['programs','links','ambiguous','mismatch','truncated','events']) {
    const {invoke,calls} = await handler(sync, request => {
      if (request.url.startsWith(provider)) return Response.json({actions:[paid]});
      const path = new URL(request.url).pathname;
      if (path.endsWith('_' + failure)) return Response.json({message:'private database error'}, {status:400});
      if (path.endsWith('_programs')) return rows([{id:'program',external_program_id:'100'}]);
      if (failure === 'truncated') return Response.json([link],{headers:{'content-range':'0-0/2'}});
      if (failure === 'ambiguous') return rows([link,{...link,creator_id:'different'}]);
      if (failure === 'mismatch') return rows([{...link,affiliate_network_program_id:'other'}]);
      return rows([link]);
    });
    const response = await invoke();
    assert.equal(response.status,500,failure);
    assert.deepEqual(await response.json(), {ok:false,error:'sync failed'});
    assert.equal(calls.filter(req => req.method === 'POST').length, failure === 'events' ? 1 : 0);
  }
});

test('long sub IDs use bounded lookups and an unknown campaign preserves a successful local link', async () => {
  const ids = ['a'.repeat(4000), 'b'.repeat(4000)];
  const {invoke, calls} = await handler(sync, request => {
    if (request.url.startsWith(provider)) return Response.json({actions:ids.map((sub_id, i) =>
      ({action_id:i + 1, campaign_id:100, sub_id, state:'processing'}))});
    const url = new URL(request.url);
    if (url.pathname.endsWith('_programs')) return Response.json([],{headers:{'content-range':'*/0'}});
    if (url.pathname.endsWith('_links')) {
      const subId = url.searchParams.get('sub_id');
      return subId === 'in.(' + ids[0] + ')' ? rows([{...link, sub_id:ids[0]}]) : Response.json([],{headers:{'content-range':'*/0'}});
    }
    return new Response(null, {status:201});
  });
  assert.deepEqual(await (await invoke()).json(), {ok:true,synced:2});
  const lookups = calls.filter(req => req.url.includes('affiliate_partner_links'));
  assert.equal(lookups.length, 2);
  assert.ok(lookups.every(req => req.url.length < 8000));
  const events = await calls.at(-1).json();
  assert.equal(events[0].affiliate_network_program_id, null);
  assert.equal(events[0].creator_id, 'creator');
  assert.equal(events[1].creator_id, null);
});
