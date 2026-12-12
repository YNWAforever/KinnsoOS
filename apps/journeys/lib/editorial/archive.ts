import inventory from './archive-data.json' with {type:'json'};
import world from '../places/world-data.json' with {type:'json'};
import {authoredLanguage, publicLanguage, type PublicLanguage} from '../seo/public-language.ts';
import {archiveHolds, isReferenceHeld, heldArticle, referencesFor, reviewExpiresAt, withdrawalHolds} from '../agent-connect/references.ts';

export type Reading = {id:string; title:string; url:string; locale:PublicLanguage; category:string; date:string; cityIds:string[]};
type Env = Record<string,string|undefined>;
const languages:Record<string,string[][]> = inventory.languages;
const pilot=new Map<string,number>(referencesFor('en').articles.map(a=>[a.slug,a.id]));
const knownIds=new Set([String(heldArticle.id),...Array.from(pilot.values(),String)]);
const origin='https://www.kinnso.ai';
const cities=world.cities as Record<string,{names:Record<string,string>;countryCode:string}>;
const cityByPlace=new Map(world.places.map(p=>[p.id,p.cityId]));
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replaceAll('臺','台').replace(/[\s\p{P}]+/gu,' ').trim();
type Indexed={reading:Reading;terms:string;prior:number|undefined};
const cache=new Map<string,Indexed[]>();

export function cityForPlace(id:string) {return cityByPlace.get(id);}

// Only public listing metadata is retained. The source host and language come from
// the deployment contract, never from arbitrary URLs in imported content.
function index(locale:PublicLanguage){
  const previous=cache.get(locale);
  if(previous)return previous;
  const result:Indexed[]=[];
  const language=authoredLanguage(locale);
  if(!language || inventory.version!==1)return [];
  const singles=new Set<string>();
  for(const row of languages[locale]??[]){
    if(!Array.isArray(row)||row.length!==5||!row.every(field=>typeof field==='string'))continue;
    const [category,slug,title,date,group]=row;
    const cityIds=group?group.split(' '):[];
    if(!['destinations','shopping','dining'].includes(category)||slug===heldArticle.slug||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,115}$/.test(slug)||!title.trim()||title!==title.trim()||
      title.length>450||/[<>\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(title)||
      !/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date||date>inventory.checkedOn||
      !cityIds.every(id=>Object.hasOwn(cities,id)))continue;
    const id=category+'/'+slug;
    if(singles.has(id))continue;
    singles.add(id);
    const reading={id,category,title,date,cityIds,locale,url:origin+'/'+language+'/articles/'+id};
    const terms=normalize([title,slug,category,...cityIds.flatMap(id=>Object.values(cities[id].names))].join(' '));
    result.push({reading,terms,prior:pilot.get(slug)});
  }
  result.sort((a,b)=>b.reading.date.localeCompare(a.reading.date)||a.reading.id.localeCompare(b.reading.id,'en'));
  cache.set(locale,result);
  return result;
}

function published(locale:PublicLanguage,env:Env):Indexed[]{
  if(publicLanguage(locale)!==locale)return [];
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
    return index(locale).filter(({reading:r,prior:id})=>
      (id===undefined || (timely && !isReferenceHeld(prior,id,language))) &&
      !isReferenceHeld(holds,r.id,language));
  } catch {return [];}
}

export function searchReadings(locale:PublicLanguage,query:string,env:Env=process.env):Reading[]{
  if(typeof query!=='string'||query.length>256||/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(query))return [];
  const q=normalize(query);
  if(query.trim()&&!q)return [];
  const terms=q.split(' ').filter(Boolean);
  const rows=published(locale,env).filter(row=>terms.every(t=>row.terms.includes(t))).map(row=>row.reading);
  // Keep newest-first browsing, but a copied slug must resolve before pagination.
  if(query.trim()){
    const slug=query.trim().toLowerCase();
    const exact=rows.findIndex(row=>row.id.slice(row.category.length+1).toLowerCase()===slug);
    if(exact>0)rows.unshift(...rows.splice(exact,1));
  }
  return rows;
}

export function readingsForCity(cityId:string,locale:PublicLanguage,env:Env=process.env):Reading[]{
  if(!Object.hasOwn(cities,cityId))return [];
  return published(locale,env).filter(row=>row.reading.cityIds.includes(cityId)).map(row=>row.reading);
}
