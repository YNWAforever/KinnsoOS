import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {publicLanguages} from '../lib/seo/public-language.ts';

const host = 'kinnso-os.vercel.app';
const origin = 'https://' + host;
const production = {NODE_ENV:'production', VERCEL_ENV:'production', KINNSO_PUBLIC_DISCOVERY_ENABLED:'true'};
const closed = {index:false, follow:false};
const blocked = {rules:{userAgent:'*', disallow:'/'}};
const input = {locale:'en', path:'/places', title:'Places', description:'Browse places', eligible:true};
const places = (cityId, count) => Array.from({length:count}, (_, i) => ({id:cityId + '-' + i, cityId}));
const readings = (locale, count, ...cityIds) => Array.from({length:count}, (_, i) => {
  const id = 'destinations/post-' + i;
  return {
    id, locale, cityIds, title:'Story ' + i, category:'destinations', date:'2026-01-01',
    url:'https://www.kinnso.ai/' + locale.toLowerCase() + '/articles/' + id,
  };
});

// Bundle the server entry points together, replacing every request/data boundary.
const {outputFiles} = await build({
  stdin:{
    contents:[
      "export * from './lib/seo/discovery-index';",
      "export {default as sitemap} from './app/sitemap';",
      "export {default as robots} from './app/robots';",
    ].join('\n'),
    resolveDir:fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle:true, write:false, platform:'node', format:'cjs',
  plugins:[{name:'discovery-fixtures', setup(builder) {
    builder.onResolve({filter:/^(next\/headers|\.\.\/(places\/world|editorial\/archive))$/},
      ({path}) => ({path, external:true}));
  }}],
});
function fixture({
  env = production, request = {host}, directory = () => places('Q90', 12),
  archive = () => [],
} = {}) {
  const calls = {directory:[], archive:[]};
  const dependencies = {
    'next/headers':{headers:async () => {
      if (!request) throw Error('no request context');
      return new Headers(request);
    }},
    '../places/world':{activeWorldDirectory:async locale => {
      calls.directory.push(locale);
      return directory();
    }},
    '../editorial/archive':{
      async readArchive(locale) {
        return {search(query) {
          calls.archive.push([locale, query]);
          return archive(locale);
        }};
      },
    },
  };
  const module = {exports:{}};
  new Function('module', 'require', 'process', outputFiles[0].text)(
    module, name => dependencies[name], {env},
  );
  return {...module.exports, calls};
}

test('default, preview, alternate hosts and ambiguous forwarding all stay closed before reading data', async () => {
  for (const options of [
    {env:{}}, {env:{...production, KINNSO_PUBLIC_DISCOVERY_ENABLED:undefined}},
    {env:{...production, KINNSO_PUBLIC_DISCOVERY_ENABLED:'1'}},
    {env:{...production, VERCEL_ENV:undefined}}, {env:{...production, VERCEL_ENV:'preview'}},
    {env:{...production, VERCEL_TARGET_ENV:'staging'}}, {env:{...production, NODE_ENV:'development'}},
    {request:null}, {request:{}}, {request:{'x-forwarded-host':host}},
    {request:{host:'localhost:3000'}}, {request:{host:host+'.example.org'}},
    {request:{host:'preview.vercel.app', 'x-forwarded-host':host}},
    {request:{host, 'x-forwarded-host':host+', proxy'}}, {request:{host, 'x-forwarded-proto':'http'}},
  ]) {
    const api = fixture(options);
    assert.equal(await api.discoveryEnabled(), false);
    assert.deepEqual(await api.robots(), blocked);
    assert.deepEqual(await api.sitemap(), []);
    const meta = await api.discoveryMetadata(input);
    assert.deepEqual(meta.robots, closed);
    assert.equal(meta.alternates, undefined);
    assert.equal(meta.openGraph, undefined);
    assert.equal(meta.twitter, undefined);
    assert.deepEqual(api.calls, {directory:[], archive:[]});
  }
});

test('only clean eligible discovery routes get canonical URLs and supplied localized alternatives', async () => {
  const api = fixture({request:{host, 'x-forwarded-host':host, 'x-forwarded-proto':'https'}});
  assert.equal(await api.discoveryEnabled(), true);
  for (const locale of publicLanguages) {
    const meta = await api.discoveryMetadata({...input, locale});
    assert.equal(meta.openGraph.url, origin + '/' + locale + '/places');
    assert.equal(meta.openGraph.title, input.title);
    assert.equal(meta.twitter.description, input.description);
    assert.equal(meta.title, input.title);
    assert.equal(meta.description, input.description);
    assert.deepEqual(meta.robots, {index:true, follow:true});
    assert.deepEqual(meta.alternates, {canonical:origin+'/'+locale+'/places'});
  }
  const path = '/places/cities/q90';
  const city = await api.discoveryMetadata({...input, path, languages:['en','ja','zh-hk','bad','ja']});
  assert.deepEqual(city.alternates, {canonical:origin+'/en'+path, languages:{en:origin+'/en'+path, ja:origin+'/ja'+path}});
  assert.equal((await api.discoveryMetadata({...input, path:'/readings'})).alternates.canonical, origin+'/en/readings');
  for (const extra of [
    {eligible:false}, {eligible:'true'}, ...[null, 'zh-hk', 'en/', 'EN', 'fr'].map(locale => ({locale})),
    ...['/', '/articles', '/account', '/places/q90', '/places/cities/Q90', '/places/cities/q0',
      '/places/cities/q01', '/places/cities/q90/', '/places/cities/q90?page=2', '/places?x=',
      '/readings?q=', '/readings#top', '//example.org', '/places/../readings'].map(path => ({path})),
  ]) {
    const meta = await api.discoveryMetadata({...input, ...extra});
    assert.deepEqual(meta.robots, closed);
    assert.equal(meta.alternates, undefined);
  }
});

test('a city needs five distinct active places of its own and a verified local reading', () => {
  const api = fixture();
  const cityEligible = (id, locale, group) => api.cityEligible(id, locale, group,
    api.readingCities(readings('en', 1, 'Q90'), locale));
  const city = places('Q90', 5);
  assert.equal(cityEligible('Q90','en',city), true);
  assert.equal(cityEligible('Q90','en',city.slice(1)), false);
  assert.equal(cityEligible('Q90','en',[...city.slice(1),city[1]]), false);
  assert.equal(cityEligible('Q90','en',[...city.slice(1),...places('Q1',1)]), false);
  assert.equal(cityEligible('Q90','ja',city), false);
  assert.equal(cityEligible('Q90','zh-hk',city), false);
  assert.equal(cityEligible('Q90',null,city), false);
  assert.equal(cityEligible('Q1','en',places('Q1',5)), false);
  assert.equal(api.cityEligible('Q90','en',city,{has() {throw Error();}}), false);
});

test('robots and sitemap use exactly the same locale-specific inventory with one visibility read per request', async () => {
  const api = fixture({
    directory:() => [...places('Q90',5), ...places('Q1',4), ...places('Q2',3)],
    archive:locale => ({
      en:readings('en',12,'Q90','Q1'), ja:readings('ja',11,'Q90'),
      'zh-HK':readings('zh-HK',12,'Q1'), th:readings('en',12,'Q90'),
    })[locale] ?? [],
  });
  const paths = [...publicLanguages.map(locale => '/'+locale+'/places'),
    '/en/readings','/zh-HK/readings','/en/places/cities/q90','/ja/places/cities/q90'];
  const map = await api.sitemap();
  assert.deepEqual(map.map(entry => entry.url).sort(), paths.map(path => origin+path).sort());
  assert.deepEqual(api.calls.directory, ['en']);
  assert.deepEqual(api.calls.archive, publicLanguages.map(locale => [locale,'']));
  for (const entry of map) {
    const suffix = new URL(entry.url).pathname.split('/').slice(2).join('/');
    const siblings = paths.filter(path => path.endsWith('/'+suffix));
    assert.deepEqual(entry.alternates.languages, Object.fromEntries(siblings.map(path => [path.split('/')[1], origin+path])));
  }
  const robots = await api.robots();
  assert.equal(robots.rules.userAgent, '*');
  assert.equal(robots.rules.disallow, '/');
  assert.deepEqual(robots.rules.allow.sort(), [...paths.map(path => path+'$'), '/sitemap.xml$'].sort());
  assert(robots.rules.allow.includes(new URL(robots.sitemap).pathname + '$'));
  assert(!robots.rules.allow.some(path=>path.startsWith('/sitemap') && path!=='/sitemap.xml$'));
  assert.equal(robots.sitemap, origin+'/sitemap.xml');
  assert.deepEqual(api.calls.directory, ['en','en']);
});

test('a Places outage preserves only qualifying localized archives on the canonical host', async () => {
  const options = {
    directory:() => {throw Error('places_unavailable');},
    archive:locale => ({
      en:readings('en',12,'Q90'), 'zh-HK':readings('zh-HK',13,'Q90'),
      ja:readings('ja',11,'Q90'), th:readings('en',12,'Q90'),
    })[locale] ?? [],
  };
  const api = fixture(options);
  const languages = {en:origin+'/en/readings', 'zh-HK':origin+'/zh-HK/readings'};
  assert.deepEqual(await api.sitemap(), Object.values(languages).map(url => ({url, alternates:{languages}})));
  assert.deepEqual(await api.robots(), {
    rules:{userAgent:'*', disallow:'/', allow:['/sitemap.xml$', '/en/readings$', '/zh-HK/readings$']},
    sitemap:origin+'/sitemap.xml',
  });
  assert.deepEqual(api.calls.directory, ['en','en']);
  assert.deepEqual((await api.discoveryMetadata({...input, path:'/readings?city=q90'})).robots, closed);

  const alternate = fixture({...options, request:{host:'preview.vercel.app'}});
  assert.deepEqual(await alternate.sitemap(), []);
  assert.deepEqual(await alternate.robots(), blocked);
  assert.deepEqual(alternate.calls, {directory:[], archive:[]});
});

test('offsite and wrong-language original links never qualify a city or archive', async () => {
  for (const prefix of ['https://www.kinnso.ai.example/en/', 'https://www.kinnso.ai/ja/']) {
    const archive = () => readings('en',12,'Q90').map(row => ({...row, url:prefix+'articles/'+row.id}));
    const api = fixture({directory:() => places('Q90',5), archive});
    assert.equal(api.cityEligible('Q90','en',places('Q90',5),api.readingCities(archive(),'en')), false);
    assert.deepEqual(await api.sitemap(), []);
    assert.deepEqual(await api.robots(), blocked);
  }
});

test('small directories, missing translations and failures never widen the crawl allowlist', async () => {
  const small = fixture({directory:() => places('Q90',11), archive:() => readings('en',11,'Q90')});
  assert.deepEqual(await small.sitemap(), [{url:origin+'/en/places/cities/q90'}]);
  const fail = () => {throw Error('unavailable');};
  for (const options of [{directory:fail}, {archive:fail}, {directory:() => []}]) {
    const api = fixture(options);
    assert.deepEqual(await api.sitemap(), []);
    assert.deepEqual(await api.robots(), blocked);
  }
});
