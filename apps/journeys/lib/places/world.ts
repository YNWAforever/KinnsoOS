import inventory from './world-data.json' with {type:'json'};
import {categories, regions, type WorldQuery, type WorldCategory, type WorldPlace, type WorldRegion, type WorldResult} from './world-types.ts';
import {publicLanguage, type PublicLanguage} from '../seo/public-language.ts';
import {backendTarget, type Environment} from '../contracts/capabilities.ts';
import {readPublicRows} from '../seo/public-http.ts';

type Labels = { en: string } & Partial<Record<PublicLanguage,string>>;
type City = {
  qid:string; names:Labels; aliases?:string[]; countryCode:string; region:WorldRegion; timezone:string;
};
type Entry = {
  id:string; qid:string; names:Labels; aliases?:string[]; cityId:string; category:WorldCategory; lat:number; lng:number;
};
const cities = inventory.cities as Record<string, City>;
const places = inventory.places as Entry[];
const byId = new Map(places.map(p => [p.id,p]));
const bySlug = new Map(places.map(p => [p.qid.toLowerCase(),p]));
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const positive = /^[1-9]\d{0,4}$/;
const fields = new Set(['locale','q','region','category','page','limit','id','ids']);

function validQuery(query: WorldQuery) {
  const {locale,q='',region,category,page=1,limit=12,ids} = query;
  if (publicLanguage(locale)!==locale || typeof q!=='string' || q.length>240 ||
      Array.from(q).length>120 || /[\uFFFD\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(q)) return false;
  if (region!==undefined && !regions.includes(region)) return false;
  if (category!==undefined && !categories.includes(category)) return false;
  if (!Number.isSafeInteger(page) || page<1 || page>10000 ||
      !Number.isSafeInteger(limit) || limit<1 || limit>24) return false;
  return ids === undefined || (Array.isArray(ids) && ids.length>0 && ids.length<=40 &&
    new Set(ids).size===ids.length && ids.every(id=>uuid.test(id)) &&
    !q && !category && !region && page===1 && query.limit===undefined);
}

export function parseWorldQuery(params:URLSearchParams):WorldQuery|null {
  const seen = new Set<string>();
  for (const key of params.keys()) {
    if (!fields.has(key) || seen.has(key)) return null;
    seen.add(key);
  }
  const locale = publicLanguage(params.get('locale') ?? 'en');
  if (!locale) return null;
  if (params.has('id') || params.has('ids')) {
    if ([...seen].some(key=>!['id','ids','locale'].includes(key)) || (seen.has('id') && seen.has('ids'))) return null;
    const ids = params.has('id') ? [params.get('id')!] : params.get('ids')!.split(',');
    const query = {locale,ids:ids.map(id=>id.toLowerCase())};
    return validQuery(query) ? query : null;
  }
  const page = params.get('page') ?? '1', limit = params.get('limit') ?? '12';
  if (!positive.test(page) || !positive.test(limit)) return null;
  const query = {locale,q:params.get('q')??'',page:Number(page),limit:Number(limit),
    region: (params.get('region')||undefined) as WorldRegion|undefined,
    category: (params.get('category')||undefined) as WorldCategory|undefined};
  return validQuery(query) ? query : null;
}

const names = new Map<string,Intl.DisplayNames>();
function country(code:string,locale:PublicLanguage,style:'short'|'long'='short') {
  const id=locale+':'+style;
  let display=names.get(id);
  if (!display) {
    display=new Intl.DisplayNames([locale],{type:'region',style});
    names.set(id,display);
  }
  return display.of(code) ?? code;
}

function normalize(value:string){
  // Strip accents on Latin letters only. Marks on Thai, Japanese and other scripts can change meaning.
  return value.normalize('NFKC').toLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu,'$1').normalize('NFC')
    .replaceAll('臺','台').replace(/[\s\p{P}]+/gu,' ').trim();
}

function labelFields(place:Entry|City) {
  return [...Object.values(place.names),...(place.aliases??[])].map(normalize);
}

const aliases: Record<string,string[]> = {
  US:['USA','U.S.A.','U.S.','United States of America','America','美國','สหรัฐอเมริกา'],
  GB:['UK','U.K.','Britain','Great Britain','England','イギリス'],
  KR:['Republic of Korea','대한민국','Korea'], AE:['UAE','U.A.E.'],
};
function countryTerms(code:string,locale:PublicLanguage) {
  return [code,country(code,'en'),country(code,'en','long'),country(code,locale),
    country(code,locale,'long'),...(aliases[code]??[])].map(normalize);
}
const index = new Map(places.map(place=>{
  const city=cities[place.cityId];
  return [place.id,{
    title:labelFields(place),city:labelFields(city),
    other:[city.countryCode,city.region,place.category,country(city.countryCode,'en')].map(normalize),
  }];
}));

function projection(record:Entry,locale:PublicLanguage):WorldPlace {
  const city = cities[record.cityId], slug=record.qid.toLowerCase();
  const title=record.names[locale] ?? record.names.en;
  return {
    id:record.id, slug, title, originalName:record.names.en,
    language:record.names[locale] ? locale : 'en',
    city:city.names[locale] ?? city.names.en, countryCode:city.countryCode,
    country:country(city.countryCode,locale),region:city.region,category:record.category,
    timezone:city.timezone,lat:record.lat,lng:record.lng,
    url:'/'+locale+'/places/'+slug, sourceUrl:'https://www.wikidata.org/wiki/'+record.qid,
  };
}

// The checked-in list is an allowlist of reviewed identities and translated
// labels. Supabase controls visibility. A hidden or superseded ID must disappear
// immediately even if the build still includes provenance for that source.
async function activePlaces(env:Environment,transport:typeof fetch,selection?:string[]) {
  const target=backendTarget(env);
  if (!target) throw Error('places_unavailable');
  const ids=selection ? selection.map(id=>id.toLowerCase()).filter(id=>byId.has(id)) : [...byId.keys()];
  const requests=[];
  // Keep the encoded request target under 2 KiB, including PostgREST filters.
  const batchSize=45;
  for(let i=0;i<ids.length;i+=batchSize){
    const url=new URL('/rest/v1/places',target.origin);
    url.search=new URLSearchParams({
      select:'id,provider_place_id,status',provider:'eq.manual',status:'eq.active',
      id:'in.('+ids.slice(i,i+batchSize).join(',')+')',order:'id.asc',limit:String(batchSize),
    }).toString();
    requests.push(readPublicRows(url,target.key,transport,undefined,{maxBytes:40000}));
  }
  const rows=(await Promise.all(requests)).flat();
  const active=new Set<string>();
  for (const row of rows) {
    if (!row || typeof row!=='object') continue;
    const r=row as Record<string,unknown>;
    const record=typeof r.id==='string' ? byId.get(r.id) : undefined;
    if (record && r.provider_place_id==='wikidata:'+record.qid && r.status==='active') active.add(record.id);
  }
  return active;
}

export async function searchWorldPlaces(
  query:WorldQuery, env:Environment, transport:typeof fetch=fetch,
):Promise<WorldResult>{
  if (!validQuery(query)) return {status:'invalid'};
  const {locale,q='',page=1,limit=12,ids}=query;
  const key=normalize(q), terms=key.split(' ').filter(Boolean);
  if (q.trim() && !key) return {status:'ready',items:[],total:0,hasMore:false,page};
  try {
    const active=await activePlaces(env,transport,ids);
    if (ids) {
      const items=ids.flatMap(id=>{
        const record=byId.get(id.toLowerCase());
        return record && active.has(record.id) ? [projection(record,locale)] : [];
      });
      return {status:'ready',items,page:1,total:items.length,hasMore:false};
    }
    const countries=new Map<string,string[]>();
    if(key) for(const {countryCode:code} of Object.values(cities)){
      if(!countries.has(code)) countries.set(code,countryTerms(code,locale));
    }
    const exactCountry=Array.from(countries).find(([,labels])=>labels.includes(key))?.[0];
    const matches=places.flatMap(record=>{
      const city=cities[record.cityId];
      if (!active.has(record.id) || (query.region && city.region!==query.region) ||
          (query.category && record.category!==query.category)) return [];
      if (!key) return [{record,score:0}];
      const names=index.get(record.id)!;
      if (exactCountry && city.countryCode!==exactCountry) return [];
      const haystack=[...names.title,...names.city,...names.other,...countries.get(city.countryCode)!];
      if (!terms.every(term=>haystack.some(value=>value.includes(term)))) return [];
      const score=names.title.includes(key)?4:names.city.includes(key)?3:
        names.title.some(value=>value.startsWith(key))?2:1;
      return [{record,score}];
    }).sort((a,b)=>b.score-a.score);
    const start=(page-1)*limit;
    return {status:'ready',items:matches.slice(start,start+limit).map(m=>projection(m.record,locale)),
      total:matches.length,hasMore:matches.length>start+limit,page};
  } catch {
    return {status:'unavailable'};
  }
}

export async function readWorldPlace(
  slug:string,locale:PublicLanguage,env:Environment,transport:typeof fetch=fetch,
):Promise<WorldPlace|null>{
  const entry=bySlug.get(slug);
  if (!entry || publicLanguage(locale)!==locale) return null;
  const active=await activePlaces(env,transport,[entry.id]);
  return active.has(entry.id) ? projection(entry,locale) : null;
}
