import type {Metadata} from 'next';
import registry from '../editorial/photos.json' with {type:'json'};
import {publicLanguage} from './public-language.ts';
import type {PublicArticle} from './public-article';
import {publicUrl,CONSOLIDATED_ORIGIN,PUBLIC_ORIGIN} from './migration-policy.ts';
export function isNativeArticle(article: PublicArticle): article is PublicArticle & {originalUrl: string} {
 return 'originalUrl' in article && typeof article.originalUrl === 'string' && !!article.originalUrl;
}
export function articleCanonical(article:PublicArticle):string {
 if (isNativeArticle(article)) {
  const url = publicUrl(article.originalUrl);
  const expected = `${PUBLIC_ORIGIN}/${article.locale}/articles/${article.category}/${encodeURIComponent(article.slug)}`;
  if (url !== expected) throw new Error('Article source mismatch');
  return url;
 }
 return publicUrl(`${CONSOLIDATED_ORIGIN}/${article.locale==='zh-hk'?'zh-HK':article.locale}/articles/${article.category}/${encodeURIComponent(article.slug)}`);
}
// A licence applies to one reviewed file and one story, across its language editions.
export function articlePhoto(article:PublicArticle) {
 const locale=publicLanguage(article.locale);
 if(article.newsroom&&article.editorialPhoto){
  const {id,credit,license,source,width,height,alt}=article.editorialPhoto;
  const path='/api/editorial/photos/'+id;
  return {path,url:CONSOLIDATED_ORIGIN+path,creator:credit,license,source,licenseUrl:'',alt,width,height};
 }
 if(!locale || !isNativeArticle(article) || !Object.hasOwn(registry,article.id))return null;
 const photo=registry[article.id as keyof typeof registry];
 if(photo.id!==article.category+'/'+article.slug)return null;
 const path='/photos/articles/'+article.id+'.jpg';
 return {...photo,alt:photo.caption[locale],path,url:CONSOLIDATED_ORIGIN+path};
}
export function articlePageMetadata(article:PublicArticle):Metadata {
 const canonical=articleCanonical(article);
 const native=isNativeArticle(article)||article.newsroom===true;
 const title=native ? article.title : article.metadataTitle;
 const photo=articlePhoto(article);
 const images=photo ? [{url:photo.url,alt:photo.alt,width:photo.width,height:photo.height}]
  : article.shareImage ? [{url:article.shareImage,alt:article.title}] : undefined;
 // Only one authored translation was read; a translated shell is not evidence of alternatives.
 return {title:native ? {absolute:title} : title,description:article.description,robots:{index:false,follow:false},alternates:{canonical},authors:article.author?[{name:article.author}]:undefined,
  openGraph:{type:'article',url:canonical,title,description:article.description,publishedTime:article.publishedAt,modifiedTime:article.updatedAt??undefined,authors:article.author?[article.author]:undefined,images},
  twitter:{card:images?'summary_large_image':'summary',title,description:article.description,images:images?.map(image=>image.url)}};
}
export function articleStructuredData(article:PublicArticle):string {
 const photo=articlePhoto(article);
 const image=photo ? [{'@type':'ImageObject',contentUrl:photo.url,caption:photo.alt,
   creditText:photo.creator,license:photo.licenseUrl||undefined,
   isBasedOn:photo.source.startsWith('https://')?photo.source:undefined,width:photo.width,height:photo.height}]
  : article.coverImage ? [article.coverImage] : undefined;
 const data={'@context':'https://schema.org','@type':'Article',url:articleCanonical(article),headline:article.title,description:article.description,inLanguage:article.locale,datePublished:article.publishedAt,
  ...(article.updatedAt?{dateModified:article.updatedAt}:{}),...(article.author?{creditText:article.author,author:{'@type':/^Kinnso( |$)/i.test(article.author)?'Organization':'Person',name:article.author}}:{}),image,
 };
 return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
}
