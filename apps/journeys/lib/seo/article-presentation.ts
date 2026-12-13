import type {Metadata} from 'next';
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
export function articlePageMetadata(article:PublicArticle):Metadata {
 const canonical=articleCanonical(article);
 const native=isNativeArticle(article);
 const title=native ? article.title : article.metadataTitle;
 // Only one authored translation was read; a translated shell is not evidence of alternatives.
 return {title:native ? {absolute:title} : title,description:article.description,robots:{index:false,follow:false},alternates:{canonical},authors:article.author?[{name:article.author}]:undefined,
  openGraph:{type:'article',url:canonical,title,description:article.description,publishedTime:article.publishedAt,modifiedTime:article.updatedAt??undefined,authors:article.author?[article.author]:undefined,images:article.shareImage?[{url:article.shareImage,alt:article.title}]:undefined},
  twitter:{card:article.shareImage?'summary_large_image':'summary',title,description:article.description,images:article.shareImage?[article.shareImage]:undefined}};
}
export function articleStructuredData(article:PublicArticle):string {
 const data={'@context':'https://schema.org','@type':'Article',url:articleCanonical(article),headline:article.title,description:article.description,inLanguage:article.locale,datePublished:article.publishedAt,
  ...(article.updatedAt?{dateModified:article.updatedAt}:{}),...(article.author?{creditText:article.author}:{}),...(article.coverImage?{image:[article.coverImage]}:{}),
 };
 return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
}
