import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {articlePageMetadata,articlePhoto,articleStructuredData} from '../lib/seo/article-presentation.ts';
import photos from '../lib/editorial/photos.json' with {type:'json'};
import copies from '../lib/editorial/copy-index.json' with {type:'json'};
import {publicLanguages} from '../lib/seo/public-language.ts';
import {readArchive} from '../lib/editorial/archive.ts';

test('licensed photos bind one immutable asset to its exact story, with localized captions and linked credits',async()=>{
 let total=0;
 for(const [id,asset] of Object.entries(photos)){
  const bytes=readFileSync(new URL('../public/photos/articles/'+id+'.jpg',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256);
  assert.equal(bytes.readUInt16BE(0),0xffd8);
  assert.ok(asset.creator&&asset.width>0&&asset.height>0);
  assert.match(asset.source,/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
  assert.match(asset.licenseUrl,/^https:\/\/creativecommons\.org\/(?:licenses\/(?:by|by-sa)\/[234]\.0|publicdomain\/zero\/1\.0)\/$/);
  for(const language of publicLanguages){
   const locale=language.toLowerCase();
   const [category,slug]=asset.id.split('/');
   if(copies[locale][asset.id]!==Number(id))continue;
   const row=(await readArchive(language,{})).search(slug).find(r=>r.id===asset.id);
   const article={id,category,slug,locale,originalUrl:row.url,title:row.title};
   const photo=articlePhoto(article);
   assert.equal(photo.path,'/photos/articles/'+id+'.jpg');
   assert.ok(photo.alt.length>3);
   assert.equal(articlePhoto({...article,slug:'other'}),null);
   assert.equal(articlePhoto({...article,originalUrl:undefined}),null);
   const metadata=articlePageMetadata(article);
   assert.equal(metadata.alternates.canonical,row.url);
   assert.equal(metadata.robots.index,false);
   assert.equal(metadata.openGraph.images[0].url,photo.url);
   const data=JSON.parse(articleStructuredData(article));
   assert.equal(data.url,row.url);
   assert.equal(data.image[0].license,asset.licenseUrl);
   assert.equal(data.image[0].creditText,asset.creator);
   total++;
  }
 }
 assert.equal(total,112);
});
