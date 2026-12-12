import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as validation from '../lib/api/validation.ts';
import * as capabilities from '../lib/contracts/capabilities.ts';

const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const id=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0'); // Legacy UUIDs need no RFC version bits.
const row=i=>({id:id(i),creator_id:owner,slug:'walk-'+i,city:'Hong Kong',summary:'Owned description '+i,
  cover_url:'https://images.test/cover-'+i,published_at:i===1?null:'2026-07-01T00:00:00Z',internal:'never project'});
const guide=i=>({id:id(i),title:'My guide '+i,status:i===1?'draft':'published',synthetic:false,rightsBasis:'original',sourceCount:0});
const draft=i=>({guideId:id(i),revision:2,payload:{title:'Private draft '+i,content:{days:[]}},updatedAt:'2026-10-02T00:00:00Z'});
const base=()=>({version:1,exportedAt:'2026-12-01T00:00:00Z',spaces:[{id:'space',chats:[{messages:[{body:'Own message'}]}]}],
  guides:[guide(1),guide(2)],drafts:[draft(2)],attestations:[{guideId:id(2),version:1,statement:'Original'}],privacyRequests:[{note:'My request'}]});
const compiled={};
for(const [name,path] of Object.entries({route:'../app/api/privacy/data/route.ts',server:'../lib/api/server.ts'})){
  compiled[name]=(await transform(await readFile(new URL(path,import.meta.url),'utf8'),{loader:'ts',format:'cjs'})).code;
}

// Real route and apiContext, including the same-origin, capability and actor checks.
// Only the authenticated storage transport and telemetry sink are fixtures.
function fixture({user=owner,roles=['traveller','creator'],finalRoles=roles,finalOwner=user,enabled='conversation,creator',
  data=base(),rows=[row(1),row(2)],visible=[id(2)],fail='',pages,messages={}}={}){
  const calls=[],queries=[];
  let sessions=0,clients=0;
  const env={KINNSO_SUPABASE_URL:'https://offline.test',KINNSO_APPROVED_SUPABASE_ORIGIN:'https://offline.test',
    KINNSO_LEGACY_AUTH_ORIGIN:'https://offline.test',KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_offline',
    KINNSO_ENABLED_CAPABILITIES:enabled,KINNSO_SITE_URL:'https://journeys.test'};
  const client={
    auth:{getUser:async()=>({data:{user:user?{id:user}:null}})},
    async rpc(name,args){
      calls.push({name,args});
      if(fail===name)return{error:{message:'confidential upstream details'}};
      if(name==='kinnso_actor')return{data:++sessions===1?{id:user,roles}:{id:finalOwner,roles:finalRoles}};
      if(name==='kinnso_export_account_data')return{data:structuredClone(data)};
      if(name==='list_kinnso_guide_drafts')return{data:pages?pages(args):{items:visible.map(id=>({id,revision:2,payload:{title:'Never substitute editor content'}})),nextCursor:null}};
      if(name==='kinnso_delete_ai_conversations')return{data:{spaces:1}};
      throw Error('Unexpected RPC '+name);
    },
    from(table){
      const q={table};queries.push(q);
      if(table==='agent_messages'||table==='copilot_messages'){
        const entries=messages[table]??[];
        q.filters=[];
        return {
          select(fields,options){q.fields=fields;assert.equal(options.count,'exact');return this},
          eq(key,value){q.filters.push([key,value]);return this},
          order(){return this},limit(n){q.limit=n;return this},
          abortSignal(){return {data:entries.slice(0,q.limit),count:entries.length}},
        };
      }
      return {
        select(fields){q.fields=fields;return this},
        eq(key,value){q.owner=[key,value];return this},
        in(key,ids){q.filter=key;q.ids=[...ids];return this},
        limit(n){q.limit=n;return this},
        then(resolve){
          // Include any deliberately malformed/foreign row even if the filter was correct.
          resolve(fail==='guides'?{error:{message:'confidential upstream details'}}:
            {data:rows.filter(r=>!q.ids||q.ids.includes(r.id)||r.unexpected)});
        },
      };
    },
  };
  const modules={};
  function load(name){
    if(modules[name])return modules[name];
    const module={exports:{}};
    runInContext(compiled[name],createContext({module,exports:module.exports,URL,Request,Response,URLSearchParams,Buffer,
      performance,crypto,TextEncoder,process:{env},require:spec=>{
        if(spec.endsWith('/api/server'))return load('server');
        if(spec.endsWith('/supabase/server'))return{serverClient:async()=>{clients++;return client}};
        if(spec.endsWith('/telemetry/server'))return{observeRequest(){}};
        if(spec.endsWith('/contracts/capabilities'))return capabilities;
        if(spec.endsWith('/api/validation')||spec==='./validation')return validation;
        throw Error('Unexpected dependency '+spec);
      }}));
    return modules[name]=module.exports;
  }
  async function invoke({actor=owner,body,origin='https://journeys.test',previous=false}={}){
    const method=body?'POST':'GET';
    const response=await load('route')[method](new Request('https://journeys.test/api/privacy/data?creator_id='+other+(previous?'&scope=previous-chats':''),
      {method,headers:{'X-Kinnso-Intent-Actor':actor,origin,host:'journeys.test'},body:body&&JSON.stringify(body)}));
    assert.match(response.headers.get('cache-control'),/private, no-store/);
    assert.equal(response.headers.get('vary'),'Cookie');
    return{status:response.status,...await response.json()};
  }
  return{invoke,calls,queries,clients:()=>clients};
}

test('previous chats require opt-in, scope each account and exclude tools and archived records',async()=>{
  const message={role:'user',content:'My previous chat',created_at:'2026-07-01T00:00:00Z',tool_calls:'private'};
  const messages={agent_messages:[{...message,traveler_user_id:owner}],copilot_messages:[{...message,creator_id:owner,archived:false}]};
  const h=fixture({messages});
  const result=await h.invoke({previous:true});
  assert.equal(result.status,200);
  const visible=[{role:'user',content:message.content,createdAt:message.created_at}];
  assert.deepEqual(result.data,{version:1,travel:visible,copilot:visible});
  assert.deepEqual(h.queries.map(q=>q.filters),[[['traveler_user_id',owner]],[['creator_id',owner],['archived',false]]]);
  assert.ok(!h.calls.some(c=>c.name==='kinnso_export_account_data'));
  const traveller=fixture({messages,roles:['traveller']});
  assert.deepEqual((await traveller.invoke({previous:true})).data.copilot,[]);
  assert.deepEqual(traveller.queries.map(q=>q.table),['agent_messages']);
  for(const [options,status] of [[{finalOwner:other},401],[{finalRoles:['traveller']},403],
    [{messages:{agent_messages:[{...message,traveler_user_id:other}]}},503],
    [{messages:{copilot_messages:[{...message,creator_id:owner,archived:true}]}},503],
    [{messages:{agent_messages:Array(501).fill(messages.agent_messages[0])}},413]]){
    const denied=await fixture(options).invoke({previous:true});
    assert.equal(denied.status,status);
    assert.equal(denied.data,undefined);
  }
});

test('legacy guide metadata joins by owner and ID, preserving existing drafts, chats and attestations',async()=>{
  const h=fixture({rows:[row(2),row(1)]});
  const result=await h.invoke();
  assert.equal(result.status,200);
  assert.equal(h.clients(),1);
  const expected=base();
  expected.guides=expected.guides.map((g,index)=>{
    const {slug,city,summary,cover_url,published_at}=row(index+1);
    return{...g,slug,city,summary,coverUrl:cover_url,publishedAt:published_at};
  });
  assert.deepEqual(result.data,expected);
  assert.deepEqual(h.queries[0].owner,['creator_id',owner]);
  assert.equal(h.queries[0].table,'guides');
  assert.equal(h.queries[0].filter,'id');
  assert.deepEqual(h.queries[0].ids,[id(1),id(2)]);
  assert.equal(h.queries[0].fields,'id,creator_id,slug,city,summary,cover_url,published_at');
});

test('a summary-only guide with no cover or publication date stays recoverable without inventing an editor draft',async()=>{
  const data={...base(),guides:[guide(1)],drafts:[],attestations:[]};
  const h=fixture({data,rows:[{...row(1),cover_url:null}]}),result=await h.invoke();
  assert.equal(result.status,200);
  assert.equal(result.data.guides[0].coverUrl,null);
  assert.equal(result.data.guides[0].publishedAt,null);
  assert.equal(result.data.guides[0].summary,'Owned description 1');
  assert.deepEqual(result.data.drafts,[]);
  assert.equal(h.calls.some(c=>c.name==='list_kinnso_guide_drafts'),false);
});

test('malformed creator roles and a concurrent draft revision never produce a download',async()=>{
  for(const [options,status] of [[{roles:'not-a-creator'},403],[{finalRoles:'not-a-creator'},403],
    [{pages:()=>({items:[{id:id(2),revision:3}],nextCursor:null})},503]]){
    const result=await fixture(options).invoke();
    assert.equal(result.status,status);
    assert.equal(result.data,undefined);
  }
});

test('invisible and foreign guides cannot expose titles, recoveries, attestations or unrelated public rows',async()=>{
  const data=base();
  data.guides.push(guide(3));
  data.drafts.push(draft(3));
  data.attestations.push({guideId:id(3),statement:'Restricted'});
  const h=fixture({data,rows:[row(1),{...row(2),creator_id:other},{...row(9),unexpected:true}],visible:[id(2),id(3)]});
  const result=await h.invoke();
  assert.equal(result.status,200);
  assert.deepEqual(result.data.guides.map(g=>g.id),[id(1)]);
  assert.deepEqual(result.data.drafts,[]);
  assert.deepEqual(result.data.attestations,[]);
  assert.doesNotMatch(JSON.stringify(result),/Restricted|Private draft|walk-9|My guide [23]|never project/);
});

test('public metadata does not grant private draft access when Studio denies the source',async()=>{
  const result=await fixture({visible:[]}).invoke();
  assert.equal(result.status,200);
  assert.deepEqual(result.data.drafts,[]);
  assert.doesNotMatch(JSON.stringify(result),/Private draft/);
  assert.equal(result.data.guides[1].slug,'walk-2');
});

test('suspended or unavailable creator access keeps the owner’s Spaces and privacy requests only',async()=>{
  for(const options of [{roles:['traveller','ops']},{enabled:'conversation'}]){
    const h=fixture(options),result=await h.invoke();
    assert.equal(result.status,200);
    assert.deepEqual(result.data,{...base(),guides:[],drafts:[],attestations:[]});
    assert.equal(h.queries.length,0);
    assert.equal(h.calls.some(c=>c.name==='list_kinnso_guide_drafts'),false);
  }
});

test('anonymous, different account, disabled capability and stale membership cannot download private data',async()=>{
  for(const [options,status] of [[{user:null},401],[{user:other},401],[{enabled:'creator'},503],
    [{finalOwner:other},401],[{finalRoles:['traveller']},403]]){
    const result=await fixture(options).invoke();
    assert.equal(result.status,status);
    assert.equal(result.data,undefined);
    assert.doesNotMatch(JSON.stringify(result),/My guide|Own message|Private draft/);
  }
});

test('owner lookup is batched and the editor cursor preserves authorized revisions beyond the first page',async()=>{
  const data={...base(),guides:Array.from({length:51},(_,i)=>guide(i+1)),drafts:[draft(2),draft(51)]};
  const h=fixture({data,rows:data.guides.map((_,index)=>row(index+1)),pages:({p_after})=>{
    const after=Number(p_after?.slice(-12)??0);
    const items=data.guides.slice(after,after+20).map(({id})=>({id,revision:2}));
    return{items,nextCursor:after+20<51?items.at(-1).id:null};
  }});
  const result=await h.invoke();
  assert.equal(result.status,200);
  assert.equal(result.data.guides[50].slug,'walk-51');
  assert.deepEqual(result.data.drafts,data.drafts);
  assert.deepEqual(h.queries.map(q=>q.ids.length),[50,1]);
  for(const q of h.queries){assert.ok(q.limit<=50);assert.deepEqual(q.owner,['creator_id',owner])}
});

test('invalid pages, metadata failures and oversized exports fail closed without raw details or partial success',async()=>{
  for(const options of [{fail:'guides'},{fail:'list_kinnso_guide_drafts'},{fail:'kinnso_export_account_data'},
    {pages:()=>({items:[{id:id(1),revision:2}],nextCursor:id(1)})},
    {data:{...base(),guides:[{id:'invalid'}]}},
    {data:{...base(),guides:Array.from({length:501},(_,i)=>guide(i+1))}},
    {data:{...base(),spaces:[{name:'x'.repeat(4*1024*1024)}]}}]){
    const h=fixture(options),result=await h.invoke();
    assert.ok([413,503].includes(result.status));
    assert.equal(result.data,undefined);
    assert.doesNotMatch(JSON.stringify(result),/confidential|My guide|Own message/);
    assert.ok(h.calls.length<10);
  }
});

test('deletion still requires same-origin confirmation and the intended actor',async()=>{
  const h=fixture(),body={scope:'ai_conversations',confirm:true};
  assert.equal((await h.invoke({body,origin:'https://other.test'})).status,403);
  assert.equal((await h.invoke({body,actor:other})).status,401);
  assert.equal((await h.invoke({body:{...body,confirm:false}})).status,400);
  assert.equal((await h.invoke({body})).status,200);
  assert.equal(h.calls.filter(c=>c.name==='kinnso_delete_ai_conversations').length,1);
});
