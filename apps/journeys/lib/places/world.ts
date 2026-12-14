import inventory from './world-data.json' with {type:'json'};
import {categories, maxWorldPlaces, maxWorldCities, regions, type WorldQuery, type WorldCategory, type WorldPlace, type WorldRegion, type WorldResult} from './world-types.ts';
import {publicLanguage, publicLanguages, type PublicLanguage} from '../seo/public-language.ts';
import {backendTarget, type Environment} from '../contracts/capabilities.ts';
import {readPublicRows} from '../seo/public-http.ts';

type Labels = { en: string } & Partial<Record<PublicLanguage,string>>;
type City = {
  qid:string; names:Labels; aliases?:string[]; countryCode:string; region:WorldRegion; timezone:string;
};
type Entry = {
  id:string; qid:string; names:Labels; aliases?:string[]; cityId:string; category:WorldCategory; lat:number; lng:number;
};
// Keep the generated JSON's inferred types out of the search and directory code.
const {cities,places} = inventory as unknown as {cities:Record<string,City>;places:Entry[]};
const rpcLimit=7000; // public.active_world_places(uuid[])
const cityCount=Object.keys(cities).length;
let byId:Map<string,Entry>|undefined;
let bySlug:Map<string,Entry>|undefined;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const positive = /^[1-9]\d{0,4}$/;
const fields = new Set(['locale','q','region','category','page','limit','id','ids']);

function validQuery(query: WorldQuery) {
  const {locale,q='',region,category,page=1,limit=12,ids} = query;
  if (publicLanguage(locale)!==locale || typeof q!=='string' || q.length>240 ||
      Array.from(q).length>120 || /[\uFFFD\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(q)) return false;
  if (region!==undefined && !regions.includes(region)) return false;
  if (category!==undefined && !categories.includes(category)) return false;
  if (!Number.isSafeInteger(page) || page<1 || page>maxWorldPlaces ||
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
const countryLabels = new Map<string,string>();
function country(code:string,locale:PublicLanguage,style:'short'|'long'='short') {
  const id=locale+':'+style;
  const cached=countryLabels.get(id+code);
  if (cached) return cached;
  let display=names.get(id);
  if (!display) {
    display=new Intl.DisplayNames([locale],{type:'region',style});
    names.set(id,display);
  }
  const label=display.of(code) ?? code;
  countryLabels.set(id+code,label);
  return label;
}

function normalize(value:string){
  // Strip accents on Latin letters only. Marks on Thai, Japanese and other scripts can change meaning.
  return value.normalize('NFKC').toLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu,'$1').normalize('NFC')
    .replaceAll('臺','台').replace(/[\s\p{P}]+/gu,' ').trim();
}

// Only normalize labels on text searches. Shared city labels are indexed once.
const normalizedLabels=new WeakMap<Entry|City,string[]>();
function labelFields(place:Entry|City) {
  let labels=normalizedLabels.get(place);
  if (!labels) {
    labels=[...new Set([...Object.values(place.names),...(place.aliases??[])].map(normalize))];
    normalizedLabels.set(place,labels);
  }
  return labels;
}

const aliases: Record<string,string[]> = {
  US:['USA','U.S.A.','U.S.','United States of America','America','美國','สหรัฐอเมริกา'],
  GB:['UK','U.K.','Britain','Great Britain','England','イギリス'],
  KR:['Republic of Korea','대한민국','Korea','South Korea'], AE:['UAE','U.A.E.'],
  MO:['Macau','Macao'], HK:['Hongkong'], TW:['Taiwan'], TH:['ประเทศไทย'],
  VN:['Viet Nam'], TR:['Turkey','Türkiye'], NL:['Holland'], CN:['PRC','P.R.C.'],
};
let countryIndex:Map<string,string[]>|undefined;
function countryTerms() {
  if (!countryIndex) {
    countryIndex=new Map();
    for(const {countryCode:code} of Object.values(cities)){
      if(countryIndex.has(code)) continue;
      const labels=publicLanguages.flatMap(locale=>[country(code,locale),country(code,locale,'long')]);
      countryIndex.set(code,[...new Set([code,...labels,...(aliases[code]??[])].map(normalize))]);
    }
  }
  return countryIndex;
}

type DirectoryPlace = WorldPlace & {cityId:string};
function projection(record:Entry,locale:PublicLanguage):DirectoryPlace {
  const city = cities[record.cityId], slug=record.qid.toLowerCase();
  const title=record.names[locale] ?? record.names.en;
  return {
    id:record.id, slug, title, originalName:record.names.en,
    language:record.names[locale] ? locale : 'en',
    cityId:record.cityId,city:city.names[locale] ?? city.names.en, countryCode:city.countryCode,
    country:country(city.countryCode,locale),region:city.region,category:record.category,
    timezone:city.timezone,lat:record.lat,lng:record.lng,
    url:'/'+locale+'/places/'+slug, sourceUrl:'https://www.wikidata.org/wiki/'+record.qid,
  };
}

// The checked-in list is an allowlist of reviewed identities and translated
// labels. Supabase controls visibility. A hidden or superseded ID must disappear
// immediately even if the build still includes provenance for that source.
async function activePlaces(env:Environment,transport:typeof fetch,requested:Entry[],exact=false):Promise<Entry[]> {
  const target=backendTarget(env);
  if (!target || places.length>maxWorldPlaces || cityCount>maxWorldCities) throw Error('places_unavailable');
  if (!requested.length) return [];
  if (!exact && places.length>45) {
    const url=new URL('/rest/v1/rpc/active_world_places',target.origin);
    const chunks:Entry[][]=[];
    for(let i=0;i<requested.length;i+=rpcLimit) chunks.push(requested.slice(i,i+rpcLimit));
    // At most three concurrent calls. Verify only against the responding chunk.
    // Promise.all preserves order and rejects the entire read on any outage.
    const verified=await Promise.all(chunks.map(async chunk=>{
      const rows=await readPublicRows(url,target.key,transport,{p_ids:chunk.map(p=>p.id)},{maxBytes:64*chunk.length+64});
      const row=rows[0];
      if (rows.length!==1 || !row || typeof row!=='object') throw Error('places_schema');
      const {active}=row as Record<string,unknown>;
      if (!active || typeof active!=='object' || Array.isArray(active)) throw Error('places_schema');
      const sources=active as Record<string,unknown>;
      return chunk.filter(p=>{
        const source=sources[p.id];
        if (source!==undefined && typeof source!=='string') throw Error('places_schema');
        return source===p.qid;
      });
    }));
    return verified.flat();
  }

  // Keep exact selections and small inventories within a single 2 KiB GET.
  const url=new URL('/rest/v1/places',target.origin);
  url.search=new URLSearchParams({
    select:'id,provider_place_id,status',provider:'eq.manual',status:'eq.active',
    id:'in.('+requested.map(p=>p.id).join(',')+')',order:'id.asc',limit:String(requested.length),
  }).toString();
  const rows=await readPublicRows(url,target.key,transport,undefined,{maxBytes:40000});
  const active=new Map<string,string>();
  for (const row of rows) {
    if (!row || typeof row!=='object') continue;
    const r=row as Record<string,unknown>;
    if (r.status==='active' && typeof r.id==='string' && typeof r.provider_place_id==='string') {
      active.set(r.id,r.provider_place_id);
    }
  }
  return requested.filter(p=>active.get(p.id)==='wikidata:'+p.qid);
}

export async function activeWorldDirectory(
  locale:PublicLanguage,env:Environment,transport:typeof fetch=fetch,cityId?:string,
):Promise<DirectoryPlace[]> {
  if (publicLanguage(locale)!==locale) throw Error('invalid_locale');
  // Verify the requested city without transferring the global directory.
  const requested=cityId===undefined ? places : places.filter(place=>place.cityId===cityId);
  const active=await activePlaces(env,transport,requested);
  return active.map(record=>projection(record,locale));
}

export async function searchWorldPlaces(
  query:WorldQuery, env:Environment, transport:typeof fetch=fetch,
):Promise<WorldResult>{
  if (!validQuery(query)) return {status:'invalid'};
  const {locale,q='',page=1,limit=12,ids}=query;
  const key=normalize(q), terms=key.split(' ').filter(Boolean);
  if (q.trim() && !key) return {status:'ready',items:[],total:0,hasMore:false,page};
  try {
    if (ids) {
      const lookup=byId ??= new Map(places.map(p=>[p.id,p]));
      const requested=ids.map(id=>lookup.get(id.toLowerCase())).filter(p=>p!==undefined);
      const active=await activePlaces(env,transport,requested,true);
      const items=active.map(record=>projection(record,locale));
      return {status:'ready',items,page:1,total:items.length,hasMore:false};
    }
    // Narrow the allowlist locally, but never page or count until visibility is verified.
    const countries=key ? countryTerms() : undefined;
    const exactCountry=countries && Array.from(countries).find(([,labels])=>labels.includes(key))?.[0];
    const candidates=!key && !query.region && !query.category ? places : places.filter(record=>{
      const city=cities[record.cityId];
      if ((query.region && city.region!==query.region) || (query.category && record.category!==query.category) ||
          (exactCountry && city.countryCode!==exactCountry)) return false;
      if (!key || exactCountry) return true;
      const title=labelFields(record),cityNames=labelFields(city),countryNames=countries!.get(city.countryCode)!;
      return terms.every(term=>title.some(value=>value.includes(term)) ||
          cityNames.some(value=>value.includes(term)) || countryNames.some(value=>value.includes(term)) ||
          city.region.includes(term) || record.category.includes(term));
    });
    if (!candidates.length) {
      // Preserve the catalogue's partial/outage signal even for zero local matches.
      await activePlaces(env,transport,places.slice(0,1));
      return {status:'ready',items:[],page,total:0,hasMore:false};
    }
    const active=await activePlaces(env,transport,candidates);
    // Four stable ranks: exact title, exact city, title prefix, then other matches.
    const ranks:Entry[][]=[[],[],[],[]];
    if (key) for (const record of active) {
      const title=labelFields(record),cityNames=labelFields(cities[record.cityId]);
      const rank=title.includes(key)?0:cityNames.includes(key)?1:title.some(value=>value.startsWith(key))?2:3;
      ranks[rank].push(record);
    }
    const start=(page-1)*limit;
    const matches=key?ranks.flat():active;
    return {status:'ready',items:matches.slice(start,start+limit).map(record=>projection(record,locale)),
      total:matches.length,hasMore:matches.length>start+limit,page};
  } catch {
    return {status:'unavailable'};
  }
}

/** Reviewed labels and place-city membership for a bounded planning selection. */
export function worldPlanningSelection(cityId:string, placeId:string|undefined, locale:PublicLanguage):
  {label:string; place?:{id:string; qid:string}}|null {
  const city = cities[cityId];
  if (!city) return null;
  const cityName = city.names[locale] ?? city.names.en;
  if (!placeId) return {label:cityName};
  bySlug ??= new Map(places.map(place => [place.qid.toLowerCase(), place]));
  const place = bySlug.get(placeId.toLowerCase());
  if (!place || place.cityId !== cityId) return null;
  // Use the reviewed short name when the English label adds “Temple”.
  const shortName = place.aliases?.find(alias => place.names.en === alias + ' Temple');
  const placeName = locale === 'en' ? shortName ?? place.names.en : place.names[locale] ?? place.names.en;
  return {label:placeName + ' · ' + cityName, place:{id:place.id, qid:place.qid}};
}

export async function readWorldPlace(
  slug:string,locale:PublicLanguage,env:Environment,transport:typeof fetch=fetch,
):Promise<WorldPlace|null>{
  bySlug ??= new Map(places.map(p=>[p.qid.toLowerCase(),p]));
  const entry=bySlug.get(slug);
  if (!entry || publicLanguage(locale)!==locale) return null;
  const active=await activePlaces(env,transport,[entry],true);
  return active.length ? projection(entry,locale) : null;
}
