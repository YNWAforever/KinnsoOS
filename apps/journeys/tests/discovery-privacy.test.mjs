import test from 'node:test';
import assert from 'node:assert/strict';
import {crawlerEvent, toolSource, measurable} from '../lib/discovery-metrics/sources.ts';
import {knownPage, safeEvents, sendCounters} from '../lib/discovery-metrics/write.ts';

const host='https://kinnso-os.vercel.app';
const proj='https://localtest.supabase.co';
const env={NODE_ENV:'production',VERCEL_ENV:'production',KINNSO_DISCOVERY_METRICS_ENABLED:'true',
  KINNSO_SUPABASE_URL:proj,KINNSO_LEGACY_AUTH_ORIGIN:proj,KINNSO_APPROVED_SUPABASE_ORIGIN:proj,
  KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_example',KINNSO_SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture'};
const req=(path,ua='ChatGPT-User/1.0',headers={},method='GET')=>new Request(host+path,{method,headers:{'user-agent':ua,accept:'text/html',...headers}});
const base={event:'ai_retrieval',source:'chatgpt',surface:'city',locale:'zh-HK',content:'q1490',outcome:'ok'};

test('user-triggered retrieval is distinct from AI crawling, traditional search and unknown clients',()=>{
  assert.deepEqual(crawlerEvent(req('/zh-HK/places/cities/q1490')),base);
  for(const [ua,source,event] of [
    ['Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)','openai','ai_crawl'],
    ['GPTBot/1.2','openai','ai_crawl'],['Claude-SearchBot/1.0','anthropic','ai_crawl'],
    ['Claude-User/1.0','claude','ai_retrieval'],['Perplexity-User/1.0','perplexity','ai_retrieval'],
    ['Googlebot/2.1','google','search_crawl'],['bingbot/2.0','bing','search_crawl'],
  ]){
    const r=crawlerEvent(req('/ja/readings',ua));
    assert.equal(r.source,source); assert.equal(r.event,event);assert.equal(r.content,'');
  }
  for(const ua of ['Mozilla/5.0','fakeGPTBot','https://evil.invalid/Googlebot','ChatGPT-UserFake','Google-Extended','Google-InspectionTool/1.0']){
    assert.equal(crawlerEvent(req('/en/places',ua)),null);
  }
  assert.equal(toolSource(req('/mcp','custom-client/1')),'unknown');
});

test('private, malformed, preview, automated test and prefetch traffic never become observations',()=>{
  for(const path of ['/zh-HK/ops','/en/merchant/smeassistant','/en/sign-in','/mcp/inbox','/api/agent-connections',
    '/en/studio/guides/new','/en/readings?secret=hidden','/en/places/q1/edit',
    '/en/places/%71243','/en/g/private-text','/fr/places','/ja/connect-ai','/en/places?q=private'])assert.equal(crawlerEvent(req(path)),null,path);
  for(const h of [{'sec-gpc':'1'},{dnt:'1'},{'next-router-prefetch':'1'},{purpose:'prefetch'},{rsc:'1'},
    {'x-kinnso-synthetic':'1'},{'x-middleware-prefetch':'1'},{'sec-purpose':'prefetch;prerender'}, {'x-kinnso-qa':'1'}, {'x-purpose':'prefetch'},
    {'next-router-segment-prefetch':'/en'}, {'x-vercel-screenshot':'1'}, {'x-kinnso-synthetic-run':'1'}]){
    assert(!measurable(req('/en',undefined,h),env));
  }
  assert(!measurable(new Request('https://elsewhere.example/en'),env));
  for(const change of [{VERCEL_ENV:'preview'},{NODE_ENV:'development'},{KINNSO_SYNTHETIC_RUN:'true'},{KINNSO_DISCOVERY_METRICS_ENABLED:'1'},{KINNSO_ENVIRONMENT:'local'}]){
    assert(!measurable(req('/en'),{...env,...change}));
  }
  assert.equal(crawlerEvent(req('/en','GPTBot',{},'HEAD')),null);
  // Normalized Next Flight probes can arrive without the original RSC headers.
  for (const path of ['/en','/en/places','/sitemap.xml','/robots.txt']){
    assert.equal(crawlerEvent(req(path,'Googlebot',{accept:'*/*'})),null);
    assert.equal(crawlerEvent(req(path,'Googlebot',{accept:'text/x-component'})),null);
  }
  assert.equal(crawlerEvent(req('/robots.txt','GPTBot',{accept:'text/plain'})).locale,'none');
  assert.equal(crawlerEvent(req('/sitemap.xml','Googlebot',{accept:'application/xml'})).surface,'sitemap');
  assert.equal(crawlerEvent(req('/en/places/q243','GPTBot')).content,'q243');
});

test('write boundary accepts only fixed, aggregate-safe, server-selected fields',async()=>{
  assert.equal(await knownPage(crawlerEvent(req('/en/places/cities/q99999999999'))),false);
  assert.equal(await knownPage(crawlerEvent(req('/en/places/q12345678910'))),false);
  const sent=[];
  for(const bad of [{...base,extra:'search words'},{...base,content:'q123?secret'},{...base,source:'raw-agent'},
    {...base,surface:'studio'},{...base,locale:'de'},{...base,event:'private'},{...base,outcome:'found'}]){
    assert.equal(safeEvents([base,bad]),null);
  }
  assert.equal(safeEvents(Array(12).fill(base)),null);
  await sendCounters([base],env,async(url,options)=>{
    assert.equal(String(url),proj+'/rest/v1/rpc/record_discovery_metrics');
    assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
    sent.push(JSON.parse(options.body));return Response.json(1);
  });
  assert.deepEqual(sent,[{p_events:[base]}]);
  for(const change of [{KINNSO_SUPABASE_SERVICE_ROLE_KEY:''},{KINNSO_APPROVED_SUPABASE_ORIGIN:'https://other.test'}]){
    await sendCounters([base],{...env,...change},async()=>{sent.push('bad')});
  }
  assert.equal(sent.length,1);
  await sendCounters([base],env,async()=>{throw Error('network error')});
});

test('starter counts are search-only across writer and report',()=>{
  const search = {event:'api_search', source:'unknown', surface:'starters', locale:'ja', outcome:'ok', content:''};
  for(const event of ['api_search','mcp_search']){
    const row={...search,event};
    for(const outcome of ['partial','invalid']){
      assert.equal(safeEvents([{...row,outcome}]),null,event+' '+outcome);
    }
    for(const outcome of ['ok','empty','unavailable']){
      const accepted={...row,outcome};
      assert.deepEqual(safeEvents([accepted]),[accepted],event+' '+outcome);
    }
    assert.equal(safeEvents([{...row,content:'starter:nara-kofukuji-yakushiji-rail:ja'}]),null);
    assert.equal(safeEvents([{...row,locale:'none'}]),null);
    assert.equal(safeEvents([{...row,query:'private'}]),null);
  }
  assert.deepEqual(safeEvents([search]), [search]);
  assert.equal(safeEvents([{...search, content:'starter:nara-kofukuji-yakushiji-rail:ja'}]), null);
  assert.equal(safeEvents([{...search, event:'api_result'}]), null);
  for(const event of ['landing','open_article','start_guide','plan_studio','booking_entry',
    'ai_crawl','ai_retrieval','search_crawl','mcp_init','mcp_list','mcp_result','api_result']){
    assert.equal(safeEvents([{...search,event}]),null,event);
  }
  assert.equal(safeEvents([search,{...search,event:'api_result',content:'q123'}]),null);
});
