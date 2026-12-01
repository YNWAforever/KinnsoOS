import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {shouldWarmOffline} from '../lib/walks/offline.ts';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://walks.example';
const href = id => `${origin}/zh-HK/walks/${id}`;
const asset = path => origin + path;

function worker(route = href) {
  const rules = {failFetch:'', failPut:'', missingRead:'', brokenBody:'', offline:false};
  const stores = new Map(), handlers = new Map(), fetched = [];
  const urlOf = request => typeof request === 'string' ? request : request.url;
  const caches = {
    has: name => stores.has(name), delete: async name => stores.delete(name),
    async open(name) {
      if (!stores.has(name)) stores.set(name,new Map());
      const store = stores.get(name);
      return {
        async put(key, response) {
          if (urlOf(key) === rules.failPut) throw Error('quota');
          store.set(urlOf(key),response.clone());
        },
        async match(key) {
          if (urlOf(key) === rules.missingRead) return undefined;
          const copy = store.get(urlOf(key))?.clone();
          if (copy && urlOf(key) === rules.brokenBody) copy.arrayBuffer = async () => { throw Error('unreadable'); };
          return copy;
        },
      };
    },
    async match(key, {cacheName}) { return stores.get(cacheName)?.get(urlOf(key))?.clone(); },
  };
  const fetch = async request => {
    const url = urlOf(request);
    fetched.push(url);
    if (rules.offline) throw Error('offline');
    if (url === rules.failFetch) return new Response('Unavailable', {status:503});
    if (rules.withdrawn === url) return new Response('<script>"data-walk-unavailable"</script>',{status:404,headers:{'Content-Type':'text/html'}});
    if (rules.districtOutage === url) return new Response('<main data-district-read-failed="true">暫時未能載入</main>',{headers:{'Content-Type':'text/html'}});
    if (url.includes('/walks/') || url.includes('/days/')) {
      const id = url.split('/').at(-1);
      return new Response(`<link rel="stylesheet" href="/a.css"><script src="/_next/static/main.js"></script><main data-offline-walk="${id}">${id}</main><img src="/map.png"><script src="https://cdn.example/x.js"></script><script src="//cdn.example/y.js"></script>`, {headers:{'Content-Type':'text/html'}});
    }
    if (url.endsWith('.css')) return new Response('src:url(font.woff2)',{headers:{'Content-Type':'text/css'}});
    return new Response('test asset');
  };
  const self = {location:{origin}, clients:{get:async id => ({url:route(id)})}, addEventListener:(type,handler) => handlers.set(type,handler)};
  runInNewContext(source, {self, caches, fetch, URL, Response, crypto:{randomUUID}, AbortSignal});
  function prepare(id, options={}) {
    const requestId = randomUUID(), messages = [];
    let work;
    handlers.get('message')({data:{type:'prepare-walk', href:route(id), walkId:id, requestId, assets:[asset('/_next/static/lazy.js')], ...options},
      ports:[{postMessage:value=>messages.push(value), close(){}}], waitUntil:promise=>{work=promise;}});
    return work.then(() => {
      assert.equal(messages.length,1);
      const reply = messages[0];
      assert.equal(reply.type,'walk-prepared'); assert.equal(reply.walkId,id); assert.equal(reply.requestId,requestId);
      return reply.ok;
    });
  }
  function read(id, path) {
    let result;
    handlers.get('fetch')({request:{method:'GET',mode:path?'cors':'navigate',url:path?asset(path):route(id)}, clientId:id, respondWith:promise=>{result=promise;}});
    return result;
  }
  return {rules, fetched, prepare, read};
}

test('only the exact district edition is cached, survives outages, and is retired on confirmed withdrawal',async()=>{
  const route=id=>origin+'/zh-HK/days/west-kowloon/'+id;
  const w=worker(route), id=randomUUID();
  assert.equal(await w.prepare(id),true);
  for(const invalid of [origin+'/en/trips/'+id,origin+'/api/support',route(id)+'?preview=true',origin+'/zh-HK/days/xinyi/'+id])assert.equal(await w.prepare(id,{href:invalid}),false);
  w.rules.districtOutage=route(id);
  assert.match(await (await w.read(id)).text(),/data-offline-walk/);
  assert.equal(await w.prepare(id),false);
  w.rules.offline=true;assert.equal(await w.prepare(id,{verifyOnly:true}),true);
  w.rules.offline=false;w.rules.withdrawn=route(id);await w.read(id);
  w.rules.offline=true;assert.equal((await w.read(id)).status,410);
});

test('only walks saved on this device qualify', () => {
  assert.equal(shouldWarmOffline(key => key.endsWith(':harbour') ? 'generation' : null,'harbour'),true);
  assert.equal(shouldWarmOffline(() => null,'harbour'),false);
  assert.equal(shouldWarmOffline(() => { throw Error('blocked'); },'harbour'),false);
});

test('a complete document, its scripts, stylesheet, font and map survive an offline navigation', async () => {
  const w = worker();
  assert.equal(await w.prepare('harbour'),true);
  assert.ok(w.fetched.every(url => new URL(url).origin === origin));
  w.rules.offline = true;
  assert.equal(await w.prepare('harbour',{verifyOnly:true}),true);
  assert.match(await (await w.read('harbour')).text(),/data-offline-walk="harbour"/);
  for (const path of ['/_next/static/main.js','/_next/static/lazy.js','/a.css','/font.woff2','/map.png']) assert.equal((await w.read('harbour',path)).status,200,path);
  w.rules.missingRead = asset('/font.woff2');
  assert.equal(await w.prepare('harbour',{verifyOnly:true}),false);
});

for (const [issue, path] of [['failFetch','document'], ['failFetch','/map.png'], ['failPut','/a.css'], ['missingRead','/map.png'], ['brokenBody','/font.woff2']]) {
  test(`${issue} on ${path} reports failure and keeps the last complete download`, async () => {
    const w = worker();
    const target = path === 'document' ? href('harbour') : asset(path);
    w.rules[issue] = target;
    assert.equal(await w.prepare('harbour'),false);
    assert.equal(await w.prepare('harbour',{verifyOnly:true}),false);
    w.rules[issue] = '';
    assert.equal(await w.prepare('harbour'),true);
    w.rules[issue] = target;
    assert.equal(await w.prepare('harbour'),false);
    w.rules[issue] = ''; w.rules.offline = true;
    assert.match(await (await w.read('harbour')).text(),/data-offline-walk="harbour"/);
    assert.equal(await w.prepare('harbour',{verifyOnly:true}),true);
  });
}

test('concurrent requests reply only on their own channel and publish only the complete walk', async () => {
  const w = worker();
  w.rules.failFetch = href('museum');
  assert.deepEqual(await Promise.all([w.prepare('harbour'),w.prepare('museum')]),[true,false]);
  w.rules.offline = true;
  assert.equal((await w.read('harbour')).status,200);
  assert.equal((await w.read('museum')).status,503);
});

for (const method of ['prepare','read']) test(`a confirmed withdrawal during ${method} retires only that offline walk`,async()=>{
  const w=worker();
  await w.prepare('harbour'); await w.prepare('museum'); w.rules.withdrawn=href('harbour');
  await w[method]('harbour'); w.rules.offline=true;
  assert.equal((await w.read('harbour')).status,410);
  assert.equal(await w.prepare('harbour',{verifyOnly:true}),false);
  assert.equal((await w.read('museum')).status,200);
});
