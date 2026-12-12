import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {referencesFor} from '../lib/agent-connect/references.ts';
import {exampleDraft, previewDraft, parseImport} from '../app/[locale]/connect-ai/preview.ts';

for (const locale of ['en', 'zh-HK']) {
  test(locale + ' sample corresponds to a real public place and shows the full reviewed version', () => {
    const draft = parseImport(JSON.stringify(exampleDraft(locale)));
    const place = referencesFor(locale.toLowerCase()).places.find(p => p.title === draft.stops[0].name);
    assert.equal(draft.stops[0].sourceUrl, place.sourceUrl);
    const {text, templateId} = previewDraft(draft, locale);
    assert.equal(templateId, 'T1');
    assert.ok(text.includes(locale === 'en' ? 'Unverified' : '未經核實'));
    for (const field of [draft.title, draft.city, draft.summary, ...Object.values(draft.stops[0])])
      assert.ok(text.includes(field));
    assert.equal(previewDraft({...draft,kind:'guide'}, locale).templateId, 'C1');
  });
}

test('both file and inbox reject untrusted changes and oversized Studio text without clipping', () => {
  const draft = exampleDraft('en');
  for (const invalid of [{...draft,command:'publish'}, {...draft, stops:[{...draft.stops[0],sourceUrl:'https://example.org/'}]}]) {
    assert.throws(() => parseImport(JSON.stringify(invalid)));
    assert.throws(() => previewDraft(invalid, 'en'));
  }
  assert.throws(() => parseImport(' '.repeat(65536) + JSON.stringify(draft)));
  const stops = Array(10).fill({name:'🌸'.repeat(120),note:'🌸'.repeat(360)});
  assert.throws(() => previewDraft({...draft, stops}, 'en'), /preview_too_long/);
});

test('an oversized receipt remains readable in full and cannot enter Studio', () => {
  const stops = Array.from({length:10}, (_, i) => ({name:'🌸'.repeat(120),note:'🌸'.repeat(350)+'End '+i}));
  const draft = {...exampleDraft('en'), stops};
  const receipt = previewDraft(draft, 'en', 'inbox');
  assert.ok(receipt.text.length > 8000 && receipt.text.endsWith('End 9'));
  assert.equal(receipt.tooLong, true);
  assert.throws(() => previewDraft({...draft, extra:true}, 'en', 'inbox'));
});

test('Connect AI owner checks distinguish lost identity from auth and actor outages', async t => {
  const bundle = await build({
    entryPoints:[fileURLToPath(new URL('../app/[locale]/connect-ai/session/route.ts', import.meta.url))],
    bundle:true, platform:'node', format:'esm', write:false, logLevel:'silent',
    plugins:[{name:'session-fixture',setup(b) {
      b.onResolve({filter:/\/(supabase|telemetry)\/server$/},()=>({path:'fixture',namespace:'fake'}));
      b.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:
        'export const serverClient=()=>globalThis.connectSessionClient; export function observeRequest(){}'}));
    }}],
  });
  const {GET} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  t.after(()=>{delete globalThis.connectSessionClient;});
  const id='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
  const request = new Request('https://kinnso.test/en/connect-ai/session',{headers:{'X-Kinnso-Intent-Actor':id}});
  const user={data:{user:{id,email:'ignored@example.test'}}};
  const facts={data:{id,roles:['creator','ops'],merchantMemberships:['ignored']}};
  const client=(auth=user, actor=facts)=>({auth:{getUser:()=>auth},rpc:name=>name==='kinnso_actor'?actor:null});
  for (const backend of [null,client({error:{status:503}}),client({error:{name:'AuthRetryableFetchError'}}),
    client(user,{error:{message:'internal diagnostic'}}),client(user,{data:null}),
    client(user,{data:{id:other,roles:[]}}),{auth:{getUser(){throw Error('network');}}}]) {
    globalThis.connectSessionClient=backend;
    const response=await GET(request);
    assert.equal(response.status,503);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    const body=await response.json();
    assert.equal(body.retryable,true);
    assert.equal(body.code,'UNAVAILABLE');
    assert.equal(body.data,undefined);
  }
  for (const backend of [client({data:{user:null}}),client({error:{name:'AuthSessionMissingError',status:400}}),
    client({error:{status:401}}),client({error:{code:'session_expired'}}),
    client(user,{error:{message:'unauthenticated'}}),client({data:{user:{id:other}}})]) {
    globalThis.connectSessionClient=backend;
    assert.equal((await GET(request)).status,401);
  }
  globalThis.connectSessionClient=client();
  assert.equal((await GET(new Request(request.url))).status,401);
  const response=await GET(request);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true,data:{id,roles:['creator']}});
});
