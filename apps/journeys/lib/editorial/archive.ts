import {readReleases} from '../newsroom/visibility.ts';
import starters from './starters.json' with {type:'json'};
import inventory from './archive-data.json' with {type:'json'};
import world from '../places/world-data.json' with {type:'json'};
import {authoredLanguage, publicLanguages, type PublicLanguage} from '../seo/public-language.ts';
import {archiveHolds, isReferenceHeld, heldArticle, referencesFor, reviewExpiresAt, withdrawalHolds} from '../agent-connect/references.ts';

export type Reading = {id:string; title:string; url:string; locale:PublicLanguage; category:string; date:string; cityIds:string[]; newsroom?:'original'|'imported'};
type Env = Record<string,string|undefined>;
const languages:Record<string,string[][]> = inventory.languages;
const pilot=new Map<string,number>(referencesFor('en').articles.map(a=>[a.slug,a.id]));
const knownIds=new Set([String(heldArticle.id),...Array.from(pilot.values(),String)]);
const origin='https://www.kinnso.ai';
const cities=world.cities as Record<string,{names:Record<string,string>;countryCode:string}>;
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replaceAll('臺','台').replace(/[\s\p{P}]+/gu,' ').trim();
type Indexed={reading:Reading;terms:string;prior:number|undefined};
const cache=new Map<PublicLanguage,Indexed[]>();
let cityByPlace:Map<string,string>|undefined;

export function cityForPlace(id:string) {
  cityByPlace ??= new Map(world.places.map(p=>[p.id,p.cityId]));
  return cityByPlace.get(id);
}

export function calendarDate(value:unknown):value is string {
  return typeof value==='string' && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10)===value;
}

// Only public listing metadata is retained. Neither URLs nor hostnames come from the feed.
export function indexRows(locale:PublicLanguage, rows:unknown[], checkedOn:string):Indexed[]{
  const result:Indexed[]=[];
  const language=authoredLanguage(locale);
  if(!language)return [];
  const singles=new Set<string>();
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==5||!row.every(field=>typeof field==='string'))continue;
    const [category,slug,title,date,group]=row;
    const cityIds:string[]=group?group.split(' '):[];
    if(!['destinations','shopping','dining'].includes(category)||slug===heldArticle.slug||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,115}$/.test(slug)||!title.trim()||title!==title.trim()||
      title.length>450||/[<>\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(title)||
      !calendarDate(date)||date>checkedOn||
      cityIds.length>32||!cityIds.every(id=>Object.hasOwn(cities,id))||new Set(cityIds).size!==cityIds.length)continue;
    const id=category+'/'+slug;
    if(singles.has(id))continue;
    singles.add(id);
    const plan=starters.find(plan=>plan.locale===locale && plan.id===id && (plan.original===title || plan.title===title));
    const reading={id,category,title:plan?.title ?? title,date,cityIds,locale,url:origin+'/'+language+'/articles/'+id};
    const terms=normalize([title,plan?.title,plan?.route,slug,category,...cityIds.flatMap(id=>Object.values(cities[id].names))].join(' '));
    result.push({reading,terms,prior:pilot.get(slug)});
  }
  result.sort((a,b)=>b.reading.date.localeCompare(a.reading.date)||a.reading.id.localeCompare(b.reading.id,'en'));
  return result;
}

export function bundledIndex(locale:PublicLanguage){
  if(!publicLanguages.includes(locale)||inventory.version!==1)return [];
  const previous=cache.get(locale);
  if(previous)return previous;
  const result=indexRows(locale,languages[locale]??[],inventory.checkedOn);
  cache.set(locale,result);
  return result;
}

export const bundledDate=inventory.checkedOn;
export function bundledIds(locale:PublicLanguage,category:string) {
  return (languages[locale]??[]).filter(row=>row[0]===category).map(row=>category+'/'+row[1]);
}

function published(locale:PublicLanguage,env:Env,index:Indexed[]):Indexed[]{
  if(!publicLanguages.includes(locale))return [];
  try {
    const prior=withdrawalHolds(env.KINNSO_AGENT_WITHDRAWALS);
    const language=authoredLanguage(locale)!;
    // Unknown legacy IDs cannot safely be matched to public slugs. Only
    // suppress the affected language until an editor resolves its mapping.
    for (const entry of prior) {
      const [id,scope]=entry.split(':');
      if ((!scope || scope===language) && /^\d+$/.test(id) && !knownIds.has(id)) return [];
    }
    const holds=archiveHolds(env.KINNSO_ARCHIVE_WITHDRAWALS);
    const timely=Date.now()<Date.parse(reviewExpiresAt);
    return index.filter(({reading:r,prior:id})=>
      (id===undefined || (timely && !isReferenceHeld(prior,id,language))) &&
      !isReferenceHeld(holds,r.id,language));
  } catch {return [];}
}

function search(index:Indexed[],query:string):Reading[]{
  if(typeof query!=='string'||query.length>256||/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(query))return [];
  const q=normalize(query);
  if(query.trim()&&!q)return [];
  if(!q)return index.map(row=>row.reading);
  const terms=q.split(' ').filter(Boolean);
  const rows=index.filter(row=>terms.every(t=>row.terms.includes(t))).map(row=>row.reading);
  // Keep newest-first browsing, but a copied slug must resolve before pagination.
  if(query.trim()){
    const slug=query.trim().toLowerCase();
    const exact=rows.findIndex(row=>row.id.slice(row.category.length+1).toLowerCase()===slug);
    if(exact>0)rows.unshift(...rows.splice(exact,1));
  }
  return rows;
}

export function searchReadings(locale:PublicLanguage,query:string,env:Env=process.env):Reading[]{
  return search(published(locale,env,bundledIndex(locale)),query);
}

export function readingsForCity(cityId:string,locale:PublicLanguage,env:Env=process.env):Reading[]{
  if(!Object.hasOwn(cities,cityId))return [];
  return searchReadings(locale,'',env).filter(row=>row.cityIds.includes(cityId));
}

// A request projects holds and expiry over one snapshot. Never merge missing articles back in.
export async function readSourceArchive(locale:PublicLanguage,env:Env=process.env) {
  const enabled=publicLanguages.includes(locale) && env.KINNSO_EDITORIAL_SYNC_ENABLED==='true' &&
    env.NODE_ENV==='production' && (!env.VERCEL_ENV || env.VERCEL_ENV==='production') &&
    (!env.VERCEL_TARGET_ENV || env.VERCEL_TARGET_ENV==='production');
  const snapshot=enabled ? await (await import('./feed.server.ts')).currentSnapshot(locale)
    : {index:bundledIndex(locale),checkedOn:bundledDate};
  const source=!snapshot ? 'unavailable' : enabled ? 'feed' : 'bundled';
  const visible=published(locale,env,snapshot?.index??[]);
  return {source, checkedOn:snapshot?.checkedOn, entries:visible, search:(query:string)=>search(visible,query)} as const;
}

// Keep original source eligibility independent of private editorial state. A
// draft never enters discovery and a withdrawn edition never falls back to its
// imported copy. The public projection contains titles, not working revisions.
export async function readArchive(locale:PublicLanguage,env:Env=process.env) {
  const source=await readSourceArchive(locale,env);
  if(!readReleases(env)||!publicLanguages.includes(locale))return source;
  try{
    const {releaseIndex}=await import('../newsroom/public.server.ts');
    const {onHold}=await import('../newsroom/validation.ts');
    const releases=await releaseIndex(locale,env);
    if(!releases.length)return source;
    const byId=new Map(source.entries.map(item=>[item.reading.id,item]));
    for(const item of releases){
      const id=item.category+'/'+item.slug;
      const old=byId.get(id);
      byId.delete(id);
      if(!item.live||onHold(item,env)||item.imported!==!!old)continue;
      const date=old?.reading.date??new Date(Date.parse(item.publishedAt!)+8*3600000).toISOString().slice(0,10);
      const names=old?.reading.cityIds??[];
      const terms=normalize([item.title,item.slug,item.category,...names.flatMap(c=>Object.values(cities[c].names))].join(' '));
      const url=old?.reading.url??'https://kinnso-os.vercel.app/'+locale+'/articles/'+id;
      const reading:Reading={id,title:item.title,date,category:item.category,url,cityIds:names,locale,
        newsroom:item.imported?'imported':'original'};
      byId.set(id,{reading,terms,prior:old?.prior});
    }
    const entries=Array.from(byId.values()).sort((a,b)=>b.reading.date.localeCompare(a.reading.date)||
      a.reading.id.localeCompare(b.reading.id,'en'));
    // Originals remain readable without reviving imports during an upstream outage.
    const status=source.source==='unavailable' && entries.length ? 'workspace' as const : source.source;
    return {...source,source:status,entries,search:(query:string)=>search(entries,query)};
  }catch{
    return {...source,source:'unavailable' as const,entries:[],search:(_query:string):Reading[]=>[]};
  }
}
