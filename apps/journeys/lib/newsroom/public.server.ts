import {serviceRpc} from './service.server.ts';
import {onHold,parseDraft,parseKey} from './validation.ts';
import {authoredLanguage,type PublicLanguage} from '../seo/public-language.ts';
import {uuid} from '../api/validation.ts';
import {publishedBlocks} from './body.ts';
import type {PublicArticle} from '../seo/public-article.ts';
import type {Environment} from '../contracts/capabilities.ts';
import type {Key,PublicBrief,Published} from './contracts.ts';

export async function releaseIndex(locale:PublicLanguage,env:Environment,transport:typeof fetch=fetch) {
  const rows:PublicBrief[]=[];
  const ids=new Set<string>();
  let expected:number|undefined;
  for(let page=0;page<100;page++) {
    const result=await serviceRpc('newsroom_public',{p_input:{locale,limit:500,offset:rows.length}},env,transport) as {items:PublicBrief[],total:number};
    if(!Array.isArray(result?.items)||result.items.length>500||!Number.isSafeInteger(result.total)||
       result.total<0||(expected!==undefined&&expected!==result.total))throw Error('newsroom_index');
    expected=result.total;
    for(const entry of result.items){
      const key=parseKey({...entry});
      if(key.locale!==locale||ids.has(key.slug)||typeof entry.live!=='boolean'||typeof entry.imported!=='boolean'||
        typeof entry.title!=='string'||(entry.live&&(!entry.title.trim()||entry.title.length>620||
          !entry.publishedAt||!Number.isFinite(Date.parse(entry.publishedAt)))))throw Error('newsroom_record');
      ids.add(key.slug);
      rows.push(entry);
    }
    if(rows.length===expected)return rows;
    if(!result.items.length||rows.length>expected)break;
  }
  throw Error('newsroom_pagination');
}

export async function publishedEdition(key: Key,env:Environment,transport:typeof fetch,original:()=>Promise<PublicArticle|null>,isCopy:boolean) {
  if(onHold(key,env))return null;
  const data=await serviceRpc('newsroom_public',{p_input:key},env,transport) as Published|null;
  if(data===null)return undefined;
  if(!data||data.withdrawn!==false||data.imported!==isCopy)return null;
  const base=isCopy?await original():null;
  if(isCopy&&!base)return null;
  const draft=parseDraft(data.draft,true);
  if(!Number.isFinite(Date.parse(data.updatedAt))||!Number.isFinite(Date.parse(data.publishedAt)))throw Error('newsroom_dates');
  const photo=data.photo;
  if(photo && (!uuid(photo.id)||photo.id!==draft.photoId||photo.retired||!draft.alt||
    !Number.isSafeInteger(photo.width)||!Number.isSafeInteger(photo.height)))throw Error('newsroom_photo');
  const article:PublicArticle={
    ...base,id:base?.id??key.slug,category:key.category,slug:key.slug,locale:authoredLanguage(key.locale)!,
    title:draft.title,metadataTitle:draft.title,summary:'',description:draft.description,author:draft.author,
    publishedAt:base?.publishedAt??data.publishedAt,updatedAt:data.updatedAt,
    coverImage:null,shareImage:null,newsroom:true,
    editorialPhoto:photo?{id:photo.id,credit:photo.credit,source:photo.source,license:photo.license,
      width:photo.width,height:photo.height,alt:draft.alt}:undefined,
    blocks:publishedBlocks(draft.body,base),faqs:base?.faqs??[],
  };
  return article;
}
