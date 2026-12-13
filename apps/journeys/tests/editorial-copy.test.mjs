import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readPublicArticle,articleBlocks} from '../lib/seo/public-article.ts';
import {articleCanonical} from '../lib/seo/article-presentation.ts';
import {decodeCopy} from '../lib/editorial/copy.server.ts';
import {nativePath,copyId} from '../lib/editorial/copies.ts';
import {readArchive} from '../lib/editorial/archive.ts';
import {readArticleListing,articleListQuery} from '../lib/seo/article-listing.ts';
import {searchCatalog} from '../lib/agent-connect/catalog.ts';
import {publicLanguages} from '../lib/seo/public-language.ts';
import filters from '../lib/editorial/filters.json' with {type:'json'};
import native from '../lib/editorial/copy-index.json' with {type:'json'};

const origin='https://test.supabase.co';
const env={KINNSO_NATIVE_ARTICLES_ENABLED:'true', KINNSO_SUPABASE_URL:origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN:origin,KINNSO_LEGACY_AUTH_ORIGIN:origin,
  KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',KINNSO_SUPABASE_SECRET_KEY:'sb_secret_test',
  KINNSO_PUBLIC_DISCOVERY_ENABLED:'true'};
const locale='zh-HK',category='shopping',slug='tips-offer-shopping-japan-daiso-must-buy-info';
const sourceId=357;
const row=(await readArchive(locale,env)).search(slug)[0];
const payload={version:1,sourceId,url:row.url,title:row.title,description:'Article description',
  publishedAt:row.date+'T02:00:00Z',updatedAt:null,author:'Kinnso',
  content:[{id:'1',type:'text',content:'<p onclick="test()">Text</p><script>bad()</script>'}],faqs:[]};
function record(data=payload){
 const bytes=gzipSync(JSON.stringify(data));
 return {source_id:sourceId,payload:'\\x'+bytes.toString('hex'),digest:createHash('sha256').update(bytes).digest('hex')};
}
const read=(cfg,transport)=>readPublicArticle(category,slug,locale,cfg,transport);

test('editions are discoverable without replacing their source as canonical',async()=>{
 let total=0;
 for(const language of publicLanguages){
  const archive=await readArchive(language,env);
  const rows=new Map(archive.search('').map(r=>[r.id,r]));
  for(const [id,source] of Object.entries(native[language.toLowerCase()])){
   const r=rows.get(id);
   assert.ok(r,language+'/'+id);
   assert.equal(nativePath(r,env),'/'+language+'/articles/'+id);
   assert.equal(nativePath(r,{}),null);
   assert.notEqual(source,387);
   assert.equal(copyId(language,id),source);
   total++;
  }
  for(const group of ['destinations','dining','shopping']){
   const listing=await readArticleListing(language,group,articleListQuery(new URLSearchParams()),env);
   assert.equal(listing.items.length,12);
   assert.ok(listing.items.every(item=>item.href.startsWith('/'+language+'/articles/'+group+'/')));
  }
 }
 assert(total>7000);
 const result=await searchCatalog('articles',{q:slug,locale,limit:5},env,async()=>{throw Error()});
 assert.equal(result.items[0].sourceUrl,row.url);
 assert.equal(result.items[0].url,'https://kinnso-os.vercel.app'+nativePath(row,env));
});

test('regional and tag filters use exact publisher codes with independent search, totals and pagination',async()=>{
 const sources=new Set(Object.values(native).flatMap(index=>Object.values(index)));
 assert.equal(Object.keys(filters).length,sources.size);
 for(const source of sources){
  const [regions,tags]=filters[source];
  assert.ok(Array.isArray(regions)&&Array.isArray(tags));
  assert(!tags.some(tag=>tag.startsWith('llm1-')));
 }
 const listing=async params=>readArticleListing('en','shopping',articleListQuery(new URLSearchParams(params)),env);
 const selected={q:slug,region:'jp-tk',tag:'japan'};
 assert.equal((await listing(selected)).items[0].slug,slug);
 for(const invalid of [{region:'jp-t'},{region:'JP-TK'},{region:'Tokyo'},{tag:'japa'},{tag:'DAISO'},{tag:'beauty'},{region:'th-bkk'}]){
  assert.equal((await listing({...selected,...invalid})).total,0);
 }
 const expected=(await readArchive('en',env)).search('').filter(r=>r.category==='shopping'&&nativePath(r,env)&&filters[copyId('en',r.id)][0].includes('jp-tk'));
 const first=await listing({region:'jp-tk'}),second=await listing({region:'jp-tk',page:2});
 assert.equal(first.total,expected.length);
 assert.equal(second.total,expected.length);
 assert.deepEqual([...first.items,...second.items].map(r=>r.slug),expected.slice(0,24).map(r=>r.id.split('/')[1]));
});

test('one active exact language copy is bounded, re-sanitized and source attributed',async()=>{
 const result=await read(env,async (url,opts)=>{
  assert.equal(url.origin,origin);
  assert.equal(url.pathname,'/rest/v1/editorial_copies');
  for(const [key,value] of Object.entries({source_id:sourceId,edition:'zh-hk',category,slug,active:true}))
   assert.equal(url.searchParams.get(key),'eq.'+value);
  assert.equal(opts.cache,'no-store');assert.equal(opts.redirect,'error');
  assert.equal(opts.credentials,'omit');assert.equal(opts.headers.get('cookie'),null);
  assert.equal(opts.headers.get('apikey'),env.KINNSO_SUPABASE_SECRET_KEY);
  return Response.json([record()]);
 });
 assert.equal(result.title,row.title);
 assert.equal(nativePath({...row,title:'Replacement'},env),null);
 assert.equal(nativePath({...row,date:'2025-01-01'},env),null);
 assert.equal(result.blocks[0].html,'<p>Text</p>');
 assert.equal(articleCanonical(result),row.url);
 assert(!JSON.stringify(result).includes('sb_secret_'));
});

test('missing rows, withdrawals and wrong database origins never fall back to another publication',async()=>{
 assert.equal(await read(env,async()=>Response.json([])),null);
 let calls=0;
 const blocked=async()=>{calls++;throw Error('unexpected transport')};
 for(const holds of [JSON.stringify([row.id]),JSON.stringify([row.id+':zh-hk']),'[']){
  assert.equal(await read({...env,KINNSO_ARCHIVE_WITHDRAWALS:holds},blocked),null);
 }
 await assert.rejects(read({...env,KINNSO_APPROVED_SUPABASE_ORIGIN:'https://other.supabase.co'},blocked));
 await assert.rejects(read({...env,KINNSO_SUPABASE_SECRET_KEY:''},blocked));
 assert.equal(calls,0);
});

test('invalid digests, mismatched publications and oversized expansions fail before rendering',()=>{
 const check=raw=>assert.throws(()=>decodeCopy(row,sourceId,raw,articleBlocks));
 check({...record(),digest:'0'.repeat(64)});
 check({...record(),source_id:2});
 check(record({...payload,url:row.url.replace('zh-hk','zh-tw')}));
 check(record({...payload,title:'replacement'}));
 check(record({...payload,content:[]}));
 check(record({...payload,publishedAt:'2099-01-01'}));
 check(record({...payload,oversized:'x'.repeat(2000001)}));
});

test('only reviewed aliases share a withdrawal across discovery, lookup and agent search',async()=>{
 const key='tips-fnb-japan-711-must-buy';
 for(const language of ['zh-HK','zh-tw']) {
  const settings={...env,KINNSO_ARCHIVE_WITHDRAWALS:JSON.stringify(['destinations/'+key+':'+language])};
  const id='dining/'+key;
  assert(copyId(language,id));
  assert(!(await readArchive(language,settings)).search(key).some(r=>r.id===id));
  const network=async()=>{throw Error('held article reached network')};
  assert.equal(await readPublicArticle('dining',key,language,settings,network),null);
  const result=await searchCatalog('articles',{q:key,locale:language,limit:5},settings,network);
  assert(!result.items.some(item=>item.sourceUrl.endsWith('/'+key)));
 }
});
