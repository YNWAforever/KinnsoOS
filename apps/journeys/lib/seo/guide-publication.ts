import type {Metadata} from 'next';
import {backendTarget,type Environment} from '../contracts/capabilities.ts';
import {readPublicGuide,type PublicGuide,type GuidePublication} from './public-guide.ts';
import {publicContentMetadata} from './public-presentation.ts';
import {publicLanguage} from './public-language.ts';
import {readActiveCreatorIds} from './public-guides.ts';

function record(value:unknown):Record<string,unknown> {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('guide_schema');
 return value as Record<string,unknown>;
}
function optionalText(value:unknown):string|null {
 if(value===null)return null;
 if(typeof value!=='string')throw new Error('guide_schema');
 return value.trim()?value:null;
}
function publicCover(value:unknown):string|null {
 const source=optionalText(value);if(!source)return null;
 try {
  const url=new URL(source);
  if(url.origin!=='https://cdn.kinnso.ai'||url.username||url.password||url.search||url.hash)return null;
  return url.href;
 } catch {return null;}
}
/** Existing published-guide fields only. No creator profile, draft, private media or invented dimensions. */
export function publication(guide:PublicGuide,value:unknown):GuidePublication {
 const row=record(value);
 if(typeof row.id!=='string'||row.id.toLowerCase()!==guide.id.toLowerCase()||row.title!==guide.title)throw new Error('guide_schema');
 const publishedAt=optionalText(row.published_at);
 if(publishedAt&&!Number.isFinite(Date.parse(publishedAt)))throw new Error('guide_schema');
 const authorHandle=optionalText(row.creator_handle);
 if(authorHandle&&!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(authorHandle))throw new Error('guide_schema');
 const city = optionalText(row.city ?? null);
 const summary = optionalText(row.summary ?? null);
 return {author:optionalText(row.creator_name),authorHandle,publishedAt,coverUrl:publicCover(row.cover_url),
  ...(city ? {city} : {}), ...(summary ? {summary} : {})};
}
/** Anonymous reads deliberately exclude any incoming actor/session from both publication checks. */
export async function readPublicGuidePage(id:string,env:Environment,transport:typeof fetch=fetch):Promise<PublicGuide|null> {
 const guide=await readPublicGuide(id,env,transport);if(!guide)return null;
 const target=backendTarget(env);if(!target)throw new Error('guide_unconfigured');
 if(guide.kind==='itinerary'){
  const active=await readActiveCreatorIds([guide.creator.id],target,transport);
  if(!active.has(guide.creator.id))return null;
 }
 const url=new URL('/rest/v1/guides',target.origin);
 url.search=new URLSearchParams({select:'id,title,creator_name,creator_handle,creator_id,published_at,cover_url,city,summary',id:'eq.'+id,status:'eq.published',limit:'1'}).toString();
 const response=await transport(url,{method:'GET',headers:{apikey:target.key},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw new Error('guide_unavailable');
 const rows:unknown=await response.json();
 if(!Array.isArray(rows)||rows.length>1)throw new Error('guide_schema');
 if(!rows.length)return null; // Publication withdrawn between the two anonymous reads.
 if(guide.kind==='summary'){
  const creatorId=record(rows[0]).creator_id;
  if(typeof creatorId!=='string')return null;
  const active=await readActiveCreatorIds([creatorId],target,transport);
  if(!active.has(creatorId))return null;
 }
 return {...guide,publication:publication(guide,rows[0])};
}
export function guidePageMetadata(guide:PublicGuide,locale='en'):Metadata {
 if(!publicLanguage(locale))throw new Error('guide_locale');
 const author=guide.kind==='itinerary'?guide.creator.name:guide.publication?.author;
 const publishedAt=guide.kind==='itinerary'?guide.publishedAt:guide.publication?.publishedAt;
 const description=guide.kind==='summary'?guide.summary:guide.publication?.summary;
 const images=guide.publication?.coverUrl?[{url:guide.publication.coverUrl,alt:guide.title}]:[];
 const base=publicContentMetadata({locale,path:`/g/${encodeURIComponent(guide.id)}`,title:guide.title,description:description??'',type:'article'});
 return {...base,
  authors:author?[{name:author}]:undefined,
  openGraph:{title:guide.title,description,type:'article',images,authors:author?[author]:undefined,publishedTime:publishedAt??undefined},
  twitter:{card:images.length?'summary_large_image':'summary',title:guide.title,description,images}};
}
/** Published prose only. Credits do not guess Person/Organization; sections do not claim visits, places or bookings. */
export function guideStructuredData(guide:PublicGuide):string {
 const credit=guide.kind==='itinerary'?guide.creator.name:guide.publication?.author;
 const publishedAt=guide.kind==='itinerary'?guide.publishedAt:guide.publication?.publishedAt;
 const cover=guide.publication?.coverUrl?publicCover(guide.publication.coverUrl):null;
 const value={'@context':'https://schema.org','@type':'CreativeWork',name:guide.title,
  ...(guide.kind==='summary'?{description:guide.summary}:{version:guide.version,hasPart:guide.days.map((day,index)=>({
   '@type':'CreativeWork',name:day.title,position:index+1,hasPart:day.stops.map((stop,position)=>({
    '@type':'CreativeWork',name:stop.title,description:stop.description,position:position+1,
   })),
  }))}),
  ...(credit?.trim()?{creditText:credit}:{}),...(publishedAt?{datePublished:publishedAt}:{}),...(cover?{image:cover}:{}),
 };
 // Native JSON-LD script is inert; escape HTML delimiters and Unicode separators without changing authored text.
 return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
}
