import test from 'node:test';
import assert from 'node:assert/strict';
import {readArchive} from '../lib/editorial/archive.ts';
import {readPublicArticle} from '../lib/seo/public-article.ts';
import {searchCatalog} from '../lib/agent-connect/catalog.ts';
import {articleCanonical} from '../lib/seo/article-presentation.ts';
import {readArticleListing,articleListQuery} from '../lib/seo/article-listing.ts';
import {command,onHold} from '../lib/newsroom/validation.ts';
import {serviceRpc} from '../lib/newsroom/service.server.ts';
import {publishedBlocks,importedDraft} from '../lib/newsroom/body.ts';
import {readReleases} from '../lib/newsroom/visibility.ts';

const origin='https://test.supabase.co';
const env={KINNSO_NEWSROOM_ENABLED:'false',KINNSO_EDITORIAL_RELEASES_ENABLED:'true',
 KINNSO_PUBLIC_DISCOVERY_ENABLED:'true',KINNSO_NATIVE_ARTICLES_ENABLED:'true',
 KINNSO_SUPABASE_URL:origin,KINNSO_LEGACY_AUTH_ORIGIN:origin,KINNSO_APPROVED_SUPABASE_ORIGIN:origin,
 KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',KINNSO_SUPABASE_SECRET_KEY:'sb_secret_test'};
const key={locale:'en',slug:'same-day-walk',category:'destinations'};
const title='A morning by the water';
const draft={title,author:'Editorial team',body:'## The ferry\n\n<script>ignored()</script> & sunrise',
  description:'Start at the waterfront.',photoId:null,alt:''};
const publishedAt='2026-01-02T17:00:00Z';
const release={withdrawn:false,draft,imported:false,publishedAt,updatedAt:publishedAt,photo:null};
const brief={...key,title,live:true,imported:false,publishedAt,updatedAt:publishedAt,revision:3,state:'published'};

test('publication is separate from authoring and rejects missing review intent',async()=>{
 assert.equal(readReleases({KINNSO_NEWSROOM_ENABLED:'true'}),false);
 assert.equal(readReleases({KINNSO_EDITORIAL_RELEASES_ENABLED:'false'}),false);
 assert.equal(readReleases(env),true);
 for(const extra of [{revision:0,confirm:true},{revision:2},{revision:2,confirm:'true'},{revision:2,confirm:true,draft}]){
  assert.throws(()=>command({...key,action:'publish',...extra}));
 }
 assert.throws(()=>command({...key,action:'save',revision:0,draft:{...draft,title:'<script>'}}));
 assert.throws(()=>command({...key,action:'save',revision:0,draft,imported:true}));
 assert.deepEqual(command({...key,action:'publish',confirm:true,revision:2}).input,{...key,revision:2,confirm:true});
 assert(onHold({...key,slug:'tips-travel-taiwan-taipei-101-info'},env));
 assert(onHold(key,{...env,KINNSO_ARCHIVE_WITHDRAWALS:'malformed'}));
 let sent=0;const never=async()=>{sent++;throw Error('unexpected')};
 await assert.rejects(serviceRpc('newsroom_photo_upload',{},env,never));
 await assert.rejects(serviceRpc('newsroom_edit',{},env,never));
 await assert.rejects(serviceRpc('newsroom_public',{},{...env,KINNSO_APPROVED_SUPABASE_ORIGIN:'https://other.supabase.co'},never));
 assert.equal(sent,0);
});

test('a write freeze never restores a withdrawn import, pilot reference or related place', async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-15T12:00Z')});
 const slug='cheap-things-to-do-taipei';
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(url.href,origin+'/rest/v1/rpc/newsroom_public');
  assert.equal(init.headers.get('apikey'),env.KINNSO_SUPABASE_SECRET_KEY);
  assert.equal(init.headers.has('cookie'),false);
  assert.equal(init.redirect,'error');
  const {p_input}=JSON.parse(init.body);
  if(p_input.slug)return Response.json({withdrawn:true});
  return Response.json({total:1,items:[{...brief,slug,title:'',live:false,state:'withdrawn',imported:true}]});
 });
 const library=await readArchive('en',env);
 assert.notEqual(library.source,'unavailable');
 assert(!library.search(slug).some(r=>r.id.endsWith('/'+slug)));
 assert.equal(await readPublicArticle('destinations',slug,'en',env),null);
 const options={locale:'en',q:'Taipei',limit:10};
 const articles=await searchCatalog('articles',options,env);
 assert(!articles.items.some(row=>row.sourceUrl.endsWith('/'+slug)));
 const places=await searchCatalog('places',{...options,q:'Raohe'},env);
 assert(!places.items.some(row=>row.sourceUrl.endsWith('/'+slug)));
});

test('a new release appears in its own language in the reader, library, categories and agent catalogue',async t=>{
 t.mock.method(globalThis,'fetch',async(_url,init)=>{
  const {p_input}=JSON.parse(init.body);
  if(p_input.slug)return Response.json(release);
  return Response.json(p_input.locale==='en'?{total:1,items:[brief]}:{total:0,items:[]});
 });
 const article=await readPublicArticle(key.category,key.slug,key.locale,env);
 assert.equal(article.title,title);
 assert.equal(article.blocks[0].title,'The ferry');
 assert(!article.blocks[1].html.includes('<script>'));
 const url='https://kinnso-os.vercel.app/en/articles/destinations/'+key.slug;
 assert.equal(articleCanonical(article),url);
 assert.equal((await readArchive('en',env)).search(key.slug)[0].url,url);
 assert.equal((await readArchive('ja',env)).search(key.slug).length,0);
 const listing=await readArticleListing('en',key.category,articleListQuery(new URLSearchParams({q:key.slug})),env);
 assert.equal(listing.total,1);
 const result=await searchCatalog('articles',{locale:'en',q:key.slug,limit:5},env);
 assert.equal(result.items[0].url,url);
 assert.equal(result.items[0].sourceUrl,url);
 assert(!JSON.stringify(result).includes('sb_secret'));
});

test('standalone media survive unrelated edits in their original order',()=>{
 const block={title:'',subtitle:'',html:'',fields:[],images:[],image:null,type:'text'};
 const img={...block,image:'https://cdn.kinnso.ai/top.jpg'};
 const gallery={...block,type:'multiple-image',images:[{url:'https://cdn.kinnso.ai/g.jpg',description:''}]};
 const inline={...block,html:'<img src="https://cdn.kinnso.ai/inline.jpg" />'};
 const base={title,description:'Intro',author:'Editor',blocks:[img,{...block,html:'<p>Intro</p>'},gallery,inline,{...block,html:'<p>End</p>'},img]};
 const original=importedDraft(base).body;
 const rows=publishedBlocks('Preface\n\n'+original+'\n\nAfter',base);
 assert.deepEqual(rows.map(r=>r.image||r.images[0]?.url||r.html),[
  '<p>Preface</p>',img.image,'<p>Intro</p>',gallery.images[0].url,inline.html,'<p>End</p>',img.image,'<p>After</p>',
 ]);
 assert.deepEqual(rows.map(r=>r.id),rows.map((_,i)=>String(i+1)));
 const changed=publishedBlocks('Changed\n\nEnd',base);
 assert.deepEqual(changed.map(r=>r.image||r.images[0]?.url||r.html),[
   img.image,'<p>Changed</p>',gallery.images[0].url,inline.html,'<p>End</p>',img.image,
 ]);
 assert.equal(publishedBlocks('New paragraph',{...base,blocks:[img]}).length,2);
});

test('metadata-only edits preserve source links, and changed blocks cannot add markup',()=>{
 const article={title,author:'Editor',description:'intro',blocks:[{title:'Visit',subtitle:'',fields:[],images:[],html:'<p>Read <a href="https://example.test">this</a>.</p>'}]};
 const text=importedDraft(article).body;
 assert.strictEqual(publishedBlocks(text,article),article.blocks);
 const changed=publishedBlocks(text+'\n\n<img src=x>',article);
 assert.equal(changed[0].html,article.blocks[0].html);
 assert.equal(changed[1].html,'<p>&lt;img src=x&gt;</p>');
});
