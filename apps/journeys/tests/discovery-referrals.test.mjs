import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as events from '../lib/telemetry/events.ts';
import * as referral from '../lib/discovery-metrics/referral.ts';

const origin = 'https://kinnso-os.vercel.app';
const base = {source:'google', locale:'en', surface:'places', event:'landing'};

test('only exact search and assistant origins qualify, never campaign claims', () => {
  for (const [host, source] of Object.entries({
    'www.google.com.hk':'google', 'www.google.co.jp':'google', 'www.bing.com':'bing',
    'search.yahoo.co.jp':'yahoo', 'm.baidu.com':'baidu', 'duckduckgo.com':'duckduckgo',
    'yandex.ru':'yandex', 'search.naver.com':'naver', 'chat.openai.com':'chatgpt',
    'chatgpt.com':'chatgpt', 'www.perplexity.ai':'perplexity', 'claude.ai':'claude',
    'gemini.google.com':'gemini', 'copilot.microsoft.com':'copilot', 'grok.com':'grok',
    'chat.deepseek.com':'deepseek', 'www.meta.ai':'meta',
  })) assert.equal(referral.referralSource('https://' + host + '/?q=discard'), source);
  for (const ref of ['', 'not a URL', origin, 'https://www.kinnso.ai', 'https://www.facebook.com',
    'https://fakegoogle.com', 'https://google.com.evil.org', 'https://chatgpt.com@evil.org',
    'https://evil.org@chatgpt.com', 'https://sites.google.com', 'https://mail.google.com',
    'https://tenant.chatgpt.com', 'https://google.example', 'https://google.com:444',
    'javascript:google.com', 'https://google.com/aclk?adurl=x', 'https://www.google.com/?gclid=x',
    'https://evil.org/?utm_source=chatgpt.com']) assert.equal(referral.referralSource(ref), null, ref);
});

test('entry allowlist covers seven languages, rejects private routes, paid links and QA', () => {
  for (const locale of ['en','zh-HK','zh-tw','zh-cn','ja','ko','th']) {
    for (const [path, surface] of Object.entries({'':'home','/places':'places','/places/q243':'place',
      '/places/cities/q1490':'city','/readings':'readings','/explore':'explore',
      '/g/22222222-2222-4222-8222-222222222222':'guide'})) {
      assert.deepEqual(referral.publicEntry('/'+locale+path), {locale,surface});
    }
  }
  assert.deepEqual(referral.publicEntry('/zh-hk/connect-ai'),{locale:'zh-HK',surface:'connect'});
  for (const path of ['/en/ops','/en/studio/guides/new','/en/sign-in','/en/requests','/en/trips/123',
    '/share/token','/en/merchant','/en/demo','/en/places/private','/en/g/a/edit','/en/places/q0',
    '/en/places/q2/edit','/en/places/cities/q123456789012','/fr/places','/th/connect-ai']) {
    assert.equal(referral.publicEntry(path),null,path);
  }
  for (const search of ['?GCLID=x','?msclkid=1','?gbraid=x','?wbraid=x','?fbclid=x','?utm_medium=Paid_Search',
    '?utm_medium=organic&utm_medium=cpc','?utm_medium=ppc','?utm_source=googleads','?synthetic=true',
    '?qa=1','?_rsc=x','?token=secret','?preview=1']) assert.equal(referral.excludedQuery(search),true,search);
  assert.equal(referral.excludedQuery('?q=ignored&utm_medium=organic'),false);
});

test('only explicit public links qualify, even inside the booking panel', () => {
  function click(href, {panel=false,form=false}={}) {
    const link = {href,closest:selector => selector.includes('form') ? (form ? {} : null) : panel ? {} : null};
    return referral.clickAction(link);
  }
  assert.equal(click('https://www.kinnso.ai/zh-hk/articles/dining/post-1'),'open_article');
  assert.equal(click(origin+'/en/studio/guides/new?place=discard'),'start_guide');
  assert.equal(click(origin+'/zh-HK/workroom/plan'),'plan_studio');
  assert.equal(click(origin+'/en/sign-in?next=discard',{panel:true}),'booking_entry');
  assert.equal(click(origin+'/en/requests',{panel:true}),'booking_entry');
  for (const url of [origin+'/en/requests',origin+'/en/trips/123',origin+'/en/sign-in',
    origin+'/en/studio/guides/123/edit',origin+'/en/payments',origin+'/en/requests/123',
    'https://www.kinnso.ai.evil.org/en/articles/shopping/post','https://evil.org/en/workroom/plan',
    'https://www.kinnso.ai/en/articles/secret/not-an-article']) assert.equal(click(url), null,url);
  assert.equal(click(origin+'/en/workroom/plan',{form:true}),null);
  assert.equal(click(origin+'/en/requests',{panel:true,form:true}),null);
});

test('only public actions available on the landing surface can reach the observer', () => {
  const allowed = {
    home:['plan_studio'], places:[], city:['open_article','plan_studio'], place:['open_article','start_guide','plan_studio'],
    readings:['open_article','plan_studio'], guide:['booking_entry'], explore:[], connect:[],
  };
  for (const [surface,actions] of Object.entries(allowed)) {
    for (const event of ['landing','open_article','start_guide','plan_studio','booking_entry']) {
      const data={...base,surface,event};
      assert.deepEqual(referral.parseReferral(data),event==='landing'||actions.includes(event)
        ? {...data,outcome:'ok',content:''} : null,surface+' '+event);
    }
  }
  assert.equal(referral.parseReferral({...base,surface:'home',locale:'ja',event:'plan_studio'}),null);
  const page=visit({initial:referral.expiresAt()});
  page.click();
  assert.deepEqual(page.calls,[base], 'the Places directory cannot start a guide');
});

// Run the actual POST and byte limiter with no Next runtime, credentials, or external observer.
function load(file, dependencies={}, browser={}) {
  const source = readFileSync(new URL(file, import.meta.url),'utf8');
  const {outputText} = ts.transpileModule(source,{fileName:file,compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,
  }});
  const exports = {};
  const env = {KINNSO_DISCOVERY_METRICS_ENABLED:'true',NODE_ENV:'production',VERCEL_ENV:'production'};
  new Function('exports','require','process',...Object.keys(browser),outputText)(exports, id=>dependencies[id.split('/').pop()]??{}, {env},...Object.values(browser));
  return {exports,env};
}

test('dedicated consent and event POST enforce origin, denial, expiry and strict anonymous payloads', async () => {
  const observed = [];
  const {exports:{POST},env} = load('../app/api/telemetry/discovery/route.ts', {
    referral, server:load('../lib/api/server.ts').exports,
    'observe.server':{observeDiscovery:(req,events)=>observed.push([req,events])},
  });
  const post = (data, headers={}, url=origin+'/api/telemetry/discovery') => POST(new Request(url,{
    method:'POST', headers:{host:new URL(origin).host,origin,'sec-fetch-site':'same-origin',
      'user-agent':'Mozilla/5.0','content-type':'application/json',...headers},
    body:typeof data==='string'?data:JSON.stringify(data),
  }));
  const opt = {'x-kinnso-discovery':'consent'};
  const consent = {'x-kinnso-analytics-consent':'accepted'};
  const accepted = await post({accepted:true},opt);
  assert.ok(accepted.ok);
  const header = accepted.headers.get('set-cookie');
  assert.match(header,/HttpOnly/i);
  assert.match(header,/Secure/i);
  assert.match(header,/SameSite=Lax/i);
  assert.match(header,/Path=\//);
  assert.doesNotMatch(header,/Domain=|journey|kinnso-analytics-consent/i);
  assert.ok(Number(header.match(/Max-Age=(\d+)/i)[1])<=604800);
  const cookie = header.split(';')[0];
  const valid = {...consent,cookie};
  const withdrawal = await post({accepted:false},{...opt,cookie});
  const denied = withdrawal.headers.get('set-cookie').split(';')[0];
  assert.match(denied,/denied/);
  for (const patch of [{origin:'https://evil.org'},{origin:'null'},{origin:''},{host:'evil.org'},
    {'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},{dnt:'1'},{'sec-gpc':'1'},
    {'x-kinnso-qa':'1'},{'x-kinnso-synthetic':'true'},{purpose:'prefetch'},{rsc:'1'},
    {'user-agent':'Mozilla/5.0 GPTBot'},{'user-agent':'Meta-ExternalAgent'},{'x-forwarded-host':'elsewhere.test'},{'content-type':'text/plain'},
    {cookie:denied},{cookie:cookie+'; '+denied},{cookie:cookie+'; kinnso-analytics-consent=v1%3Adenied'}]) {
    assert.ok(!(await post(base,{...valid,...patch})).ok,JSON.stringify(patch));
    assert.ok(!(await post({accepted:true},{...opt,cookie,...patch})).ok,JSON.stringify(patch));
  }
  assert.ok(!(await post(base,valid,'https://other.test/api/telemetry/discovery')).ok);
  assert.ok(!(await post(base,valid,origin+'/api/telemetry/discovery?q=private')).ok);
  for (const headers of [{cookie}, consent, {...consent,cookie:cookie.split('=')[0]+'=v1:accepted:1'},
    {...consent,cookie:'kinnso-analytics-consent=v1:accepted'}]) assert.ok(!(await post(base,headers)).ok);
  for (const data of [null,[],{...base,source:'unknown'},{...base,source:['google']},{...base,locale:'none'},
    {...base,surface:'catalog'},{...base,event:'mcp_search'},{...base,content:''},{...base,path:'private'},
    {...base,q:'private'},{...base,id:'private'},'{',' '.repeat(512)+JSON.stringify(base)]) {
    assert.ok(!(await post(data,valid)).ok);
  }
  env.KINNSO_DISCOVERY_METRICS_ENABLED='false';
  assert.ok(!(await post(base,valid)).ok);
  env.KINNSO_DISCOVERY_METRICS_ENABLED='true';
  assert.equal(observed.length,0);
  const response = await post(base,valid);
  assert.equal(response.status,204);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.equal(observed.length,1);
  assert.ok(observed[0][0] instanceof Request);
  assert.deepEqual(observed[0][1],[{...base,outcome:'ok',content:''}]);
});

// Exercise the client with a fresh document per case. All transport stays in memory.
function visit({path='/en/places?q=private', referrer='https://www.google.com/?q=private',
  stored=null, initial='unknown', generalEnabled=false, privacy={}, storage=new Map(), blocked=false}={}) {
  const listeners = new Map(), hooks = [], calls = [];
  let next, cleanup, effect;
  const react = {
    useState(value) {
      const index=next++;
      if (!(index in hooks)) hooks[index]=value;
      return [hooks[index],v=>{hooks[index]=v;}];
    },
    useRef(value) { return hooks[next++] ??= {current:value}; },
    useEffect(fn) { effect=fn; },
  };
  const jsx = (type,props)=>({type,props});
  const location = new URL(path,origin);
  const document = {visibilityState:'visible',referrer,
    addEventListener:(key,fn)=>listeners.set(key,fn), removeEventListener:key=>listeners.delete(key)};
  class Link {
    href=origin+'/en/studio/guides/new?place=private';
    closest(selector) { return selector==='a[href]'?this:null; }
  }
  const nav = {name:location.href,type:'navigate',responseStatus:200};
  const browser = {document,window:document,location,navigator:privacy,Element:Link,HTMLAnchorElement:Link,
    localStorage:{
      getItem:key=>key==='kinnso.analytics.consent.v1'?stored:storage.get(key)??null,
      setItem:(key,value)=>storage.set(key,value), removeItem:key=>storage.delete(key),
    },
    performance:{getEntriesByType:()=>[nav]},
    fetch:async (url,options)=>{
      assert.equal(url,'/api/telemetry/discovery');
      assert.equal(options.referrerPolicy,'origin');
      assert.equal(options.mode,'same-origin');
      calls.push(JSON.parse(options.body));
      return {ok:!browser.fail};
    }};
  const {exports:{DiscoveryReferral}} = load('../app/travel/DiscoveryReferral.tsx',{
    react,referral,events,'jsx-runtime':{jsx,jsxs:jsx},
    navigation:{usePathname:()=>location.pathname,useSearchParams:()=>location.search},
  },browser);
  function render(props={}) {
    next=0;
    const ui=DiscoveryReferral({initial,generalEnabled,blocked,...props});
    cleanup?.();
    cleanup=effect();
    return ui;
  }
  function click(trusted=true) { listeners.get('click')?.({target:new Link(),isTrusted:trusted}); }
  render();
  return {render,click,calls,location,browser,nav,listeners};
}

test('the first grant counts only that landing and subsequent trusted links, withdrawal stops immediately', async () => {
  const {calls,render,click,browser}=visit({path:'/en/places/q243'});
  const landing={...base,surface:'place'};
  const prompt=render();
  click();
  assert.deepEqual(calls,[]);
  prompt.props.children[0].props.children[1].props.onClick();
  await Promise.resolve();
  const active=render();
  render();
  click(false);
  click();
  assert.deepEqual(calls,[{accepted:true},landing,{...landing,event:'start_guide'}]);
  browser.fail=true;
  active.props.children[1].props.onClick();
  click();
  await Promise.resolve();
  const retry=render();
  assert.equal(retry.props.children[2].props.role,'alert');
  browser.fail=false;
  retry.props.children[1].props.onClick();
  await Promise.resolve();
  assert.equal(render(),null);
  click();
  assert.deepEqual(calls.slice(3),[{accepted:false},{accepted:false}]);
});

test('stop takes effect across tabs before the storage event, including offline withdrawal and reload', async () => {
  for (const fail of [false,true]) {
    const storage=new Map();
    const options={storage,path:'/en/places/q243',initial:referral.expiresAt()};
    const first=visit(options),second=visit(options);
    const landing={...base,surface:'place'};
    second.click();
    assert.deepEqual(second.calls,[landing,{...landing,event:'start_guide'}]);
    first.browser.fail=fail;
    first.render().props.children[1].props.onClick();
    second.click();
    assert.equal(second.calls.length,2, 'no attempt while the storage event is pending');
    assert.equal(storage.size,1);
    const [[key,value]]=storage;
    assert.equal(key,'kinnso.discovery.denial.v1');
    assert.equal(value,'denied:'+referral.expiresAt());
    assert.ok(referral.expiresAt()<=Date.now()+7*86400000);
    assert.equal(referral.expiresAt()%3600000,0);
    second.listeners.get('storage')?.({key,newValue:value});
    assert.equal(second.render(),null);
    await Promise.resolve();
    const reloaded=visit(options);
    reloaded.click();
    assert.deepEqual(reloaded.calls,[]);
    assert.equal(reloaded.render(),null);
    assert.equal(visit({storage}).render(),null);
    const restored=visit({initial:options.initial,path:'/en/ops',storage});
    restored.location.pathname='/en/places/q243';
    restored.render();
    assert.equal(restored.render(),null);
    assert.deepEqual(restored.calls,[]);
    storage.set(key,'denied:'+(referral.expiresAt()-168*3600000));
    const expired=visit({storage});
    assert.equal(storage.size,0);
    assert.ok(expired.render());
    assert.deepEqual(expired.calls,[], 'expiry never grants consent');
    second.click();
    assert.equal(second.calls.length,2);
  }
});

test('a blocked RSC render or private navigation cannot lose public withdrawal or restart attribution', async () => {
  const initial=referral.expiresAt();
  const blocked=referral.excludedHeaders(new Headers({rsc:'1','next-router-prefetch':'1'}));
  for (const path of ['/en/ops','/en/places/q243']) {
    const page=visit({path,initial,blocked});
    page.location.pathname='/en/requests';
    assert.equal(page.render(),null);
    page.location.pathname='/en/readings';
    const withdraw=page.render().props.children[1];
    assert.equal(withdraw.props.children,'Stop anonymous referral counts');
    withdraw.props.onClick();
    await Promise.resolve();
    assert.deepEqual(page.calls,[{accepted:false}]);
    assert.equal(page.render(),null);
  }
  const page=visit({path:'/en/places/q243',initial});
  page.location.pathname='/en/trips';
  assert.equal(page.render(),null);
  page.location.pathname='/en/places/q243';
  assert.ok(page.render({blocked:true,initial:'unknown'}));
  assert.ok(page.render());
  page.click();
  assert.deepEqual(page.calls,[{...base,surface:'place'}]);
  const stale=visit({path:'/en/ops'});
  stale.location.pathname='/en/readings';
  assert.ok(stale.render({blocked:true,initial}));
  const retained=stale.render({initial:'unknown'});
  assert.equal(retained.props.children[1].props.children,'Stop anonymous referral counts');
  stale.click();
  assert.deepEqual(stale.calls,[]);
});

test('no transfer of attribution across navigation or storage, privacy and other exclusions', () => {
  const initial=referral.expiresAt();
  const page=visit({initial});
  page.location.search='?q=different';
  page.click();
  page.render();
  page.location.search='?q=private';
  page.render();
  page.click();
  assert.deepEqual(page.calls,[base]);
  for (const options of [{initial:'denied'},{initial:Date.now()-1},{stored:'denied'},
    {stored:'accepted',generalEnabled:true},{privacy:{globalPrivacyControl:true}},
    {privacy:{doNotTrack:'1'}},{privacy:{webdriver:true}},{path:'/en/places?gclid=test'},
    {path:'/en/ops'},{path:'/en/trips/123'},{referrer:''},{referrer:origin+'/en'}]) {
    const excluded=visit({initial,...options});
    excluded.click();
    assert.deepEqual(excluded.calls,[]);
  }
  const prior=visit({initial});
  prior.browser.navigator.globalPrivacyControl=true;
  prior.click();
  assert.deepEqual(prior.calls,[base]);
  assert.equal(visit({path:'/en',generalEnabled:true}).render(),null);
  assert.equal(visit({stored:'denied'}).render(),null);
  assert.equal(visit({referrer:''}).render(),null);
  for (const lang of ['en','zh-HK','zh-cn','zh-tw','ja','ko','th']) {
    assert.equal(visit({path:'/'+lang+'/readings'}).render().props.lang,lang);
  }
});

test('Plan attribution shares the landing decision and rechecks browser privacy before a send',()=>{
  const storage=new Map();
  const visitOptions={path:'/en/places/q243',initial:referral.expiresAt(),storage};
  const {browser}=visit(visitOptions);
  assert.equal(referral.planningSource(),'google');
  browser.navigator.globalPrivacyControl=true;
  assert.equal(referral.planningSource(),'unknown');
  browser.navigator.globalPrivacyControl=false;
  storage.set('kinnso.discovery.denial.v1','denied:'+referral.expiresAt());
  assert.equal(referral.planningSource(),'unknown');
  for(const initial of ['denied','unknown',Date.now()-1]){
    visit({...visitOptions,initial,storage:new Map()});
    assert.equal(referral.planningSource(),'unknown');
  }
});
