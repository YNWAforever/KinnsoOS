// Offline, explicit source package. With no arguments this only validates the reviewed data.
// --sql prints the full additive DO statement. --sql --batch N prints one
// transaction, numbered from 1 in inventory order, with at most 150 places.
import {existsSync,readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const libraryRoot=existsSync(new URL('../apps/journeys/lib/',import.meta.url))
  ? new URL('../apps/journeys/lib/',import.meta.url)
  : new URL('../../lib/',import.meta.url);
const {publicLanguages}=await import(new URL('seo/public-language.ts',libraryRoot).href);
const {regions,categories,maxWorldPlaces,maxWorldCities}=await import(new URL('places/world-types.ts',libraryRoot).href);

const batchSize=150;
const cityLocales=['zh-HK','zh-tw','zh-cn'];
const regionNames=new Map(publicLanguages.map(locale=>[locale,new Intl.DisplayNames([locale],{type:'region',style:'short'})]));

// The release package may extend the established inventory, never reorder or replace it.
function checkRelease(data) {
  const originalCount=5474;
  assert(data.places.length===originalCount || data.places.length===maxWorldPlaces,'incomplete world inventory');
  const ids=data.places.slice(0,originalCount).map(p=>p.id).join('\n');
  assert.equal(createHash('sha256').update(ids).digest('hex'),
    '8ac24cab7e9c1fcc393e28f7d7250597bc26e360e965053ec563d4d8641a2d04','changed original world identities');
}

const urlNamespace = Buffer.from('6ba7b8119dad11d180b400c04fd430c8','hex');
const source = qid=>'https://www.wikidata.org/wiki/'+qid;
function placeIdentity(qid) {
  const bytes=createHash('sha1').update(urlNamespace).update(source(qid),'utf8').digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|0x50;
  bytes[8]=(bytes[8]&63)|0x80;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
}

function validateReference(entry){
  assert(typeof entry.qid==='string');
  assert(/^Q[1-9]\d{0,10}$/.test(entry.qid));
  assert(Number.isSafeInteger(entry.revision)&&entry.revision>0);
  const names=entry.names;
  assert(names.en && Object.keys(names).every(locale=>publicLanguages.includes(locale)));
  assert(entry.aliases===undefined || (Array.isArray(entry.aliases) && entry.aliases.length<=64));
  for (const label of [...Object.values(names),...(entry.aliases??[])]){
    assert(typeof label==='string' && label.trim()===label && label.length>0 && label.length<=160);
    assert(!label.includes('$import$') && !label.includes('$places$') && !label.includes('$cities$'));
    assert(!/[<>\p{Cc}\p{Cf}\p{Cs}]/u.test(label));
  }
}

export function validateWorld(data) {
  assert(data.version===1 && data.license==='CC0-1.0');
  assert(Array.isArray(data.places)&&data.places.length>0&&data.places.length<=maxWorldPlaces,'invalid world inventory size');
  const cityCount=Object.keys(data.cities).length;
  assert(cityCount>0 && cityCount<=Math.min(maxWorldCities,data.places.length),'invalid world city count');
  const ids=new Set(),cities=new Set(),markets=new Set(),timezones=new Set();
  for(const [key,city] of Object.entries(data.cities)){
    validateReference(city);
    const fallback=city.fallbackLocales??[];
    assert(Array.isArray(fallback) && fallback.every(locale=>cityLocales.includes(locale)));
    for(const locale of cityLocales){
      assert(city.names[locale] && (city.names[locale]!==city.names.en || fallback.includes(locale)),
        'missing or unmarked city label '+key+' '+locale);
    }
    assert(key===city.qid && regions.includes(city.region));
    assert(typeof city.countryCode==='string' && /^[A-Z]{2}$/.test(city.countryCode));
    assert(typeof city.timezone==='string' && city.timezone.trim().length>0);
    if(!timezones.has(city.timezone)){
      new Intl.DateTimeFormat('en',{timeZone:city.timezone});
      timezones.add(city.timezone);
    }
    markets.add(city.countryCode);
  }
  for (const entry of data.places) {
    validateReference(entry);
    assert(categories.includes(entry.category)&&typeof entry.cityId==='string'&&Object.hasOwn(data.cities,entry.cityId));
    assert(entry.id===placeIdentity(entry.qid) && !ids.has(entry.id),'duplicate or mismatched identity');
    assert(Number.isFinite(entry.lat)&&Math.abs(entry.lat)<=90&&Number.isFinite(entry.lng)&&Math.abs(entry.lng)<=180);
    ids.add(entry.id);
    cities.add(entry.cityId);
  }
  assert.equal(cities.size,cityCount);
  return {places:ids.size,cities:cities.size,countriesAndTerritories:markets.size};
}

export function importSql(data,batch=undefined){
  if (batch!==undefined) {
    assert(Number.isSafeInteger(batch) && batch>=1 && batch<=Math.ceil(data.places.length/batchSize),
      'invalid world place batch');
  }
  // Check the entire source, including potential conflicts outside this batch.
  validateWorld(data);
  return renderSql(data,batch);
}

// Generate the complete ordered set offline without revalidating 20,000 rows per batch.
export function importBatches(data){
  validateWorld(data);
  return Array.from({length:Math.ceil(data.places.length/batchSize)},(_,i)=>renderSql(data,i+1));
}

function renderSql(data,batch){
  const batched=batch!==undefined;
  const selected=batched ? data.places.slice((batch-1)*batchSize,batch*batchSize) : data.places;
  const records=selected.map(({id,qid,names,cityId,lat,lng})=>{
    const {countryCode,timezone}=data.cities[cityId];
    const titles=Object.fromEntries(publicLanguages.map(locale=>[locale,names[locale]??names.en]));
    return {id,name:names.en,lat,lng,timezone,country:countryCode,external:'wikidata:'+qid,source:source(qid),city_id:cityId,titles};
  });
  const cities=[...new Set(selected.map(({cityId})=>cityId))].map(cityId=>{
    const city=data.cities[cityId];
    return {
      city_id:cityId,country_code:city.countryCode,
      names:Object.fromEntries(publicLanguages.map(locale=>[locale,city.names[locale]??city.names.en])),
      countries:Object.fromEntries(publicLanguages.map(locale=>[locale,regionNames.get(locale).of(city.countryCode)??city.countryCode])),
    };
  });
  // SQL input is a static, reviewed local file. Dollar-quote the JSON with a checked delimiter.
  const body=JSON.stringify(records);
  const citiesBody=JSON.stringify(cities);
  assert(!body.includes('$places$') && !body.includes('$import$') && !body.includes('$cities$'));
  assert(!citiesBody.includes('$places$') && !citiesBody.includes('$import$') && !citiesBody.includes('$cities$'));
  const statement=`do $import$
declare expected constant int := ${records.length}; verified int;
begin
  perform pg_advisory_xact_lock(hashtextextended('kinnso:curated-places:v1',0));
  create temporary table kinnso_selected_world_places on commit drop as
    select * from jsonb_to_recordset($places$${body}$places$::jsonb)
      as t(id uuid, name text, lat numeric(9,6), lng numeric(9,6), timezone text, country char(2), external text, source text, city_id text, titles jsonb);
  create temporary table kinnso_selected_world_cities on commit drop as
    select * from jsonb_to_recordset($cities$${citiesBody}$cities$::jsonb)
      as t(city_id text, country_code char(2), names jsonb, countries jsonb);
  insert into public.places(id,name,country_code,lat,lng,timezone,provider,provider_place_id,status)
    select id,name,country,lat,lng,timezone,'manual',external,'active' from pg_temp.kinnso_selected_world_places
    on conflict do nothing;
  -- A pre-existing hidden row stays hidden. Never attach evidence to a user's manual place.
  -- Reviewed pilot attractions may already exist with null location fields; keep those
  -- public rows untouched, but reject any present field that disagrees.
  select count(*) into verified from pg_temp.kinnso_selected_world_places s join public.places p
    on p.id=s.id and p.provider='manual' and p.provider_place_id=s.external and p.created_by_user_id is null
    and p.name=s.name and p.timezone=s.timezone
    and (p.country_code is null or p.country_code=s.country)
    and (p.lat is null or p.lat=s.lat)
    and (p.lng is null or p.lng=s.lng);
  if verified<>expected then raise exception 'world_place_identity_or_data_conflict'; end if;
  insert into public.kinnso_world_place_cities(place_id,place_qid,city_qid)
    select s.id,substr(s.external,10),s.city_id from pg_temp.kinnso_selected_world_places s
    on conflict(place_id) do nothing;
  if exists(select from pg_temp.kinnso_selected_world_places s join public.kinnso_world_place_cities c on c.place_id=s.id
    where c.place_qid is distinct from substr(s.external,10) or c.city_qid is distinct from s.city_id)
    then raise exception 'world_place_city_conflict'; end if;
  insert into kinnso_internal.world_place_titles(place_id,locale,title)
    select s.id,label.key,label.value from pg_temp.kinnso_selected_world_places s
    cross join lateral jsonb_each_text(s.titles) label
    on conflict(place_id,locale) do nothing;
  if exists(select from pg_temp.kinnso_selected_world_places s
    cross join lateral jsonb_each_text(s.titles) label
    left join kinnso_internal.world_place_titles t on t.place_id=s.id and t.locale=label.key
    where t.place_id is null or t.title is distinct from label.value)
    then raise exception 'world_place_title_conflict'; end if;
  insert into kinnso_internal.world_city_displays(city_qid,locale,city,country_code,country)
    select c.city_id,label.key,label.value,c.country_code,country.value
    from pg_temp.kinnso_selected_world_cities c
    cross join lateral jsonb_each_text(c.names) label
    join lateral jsonb_each_text(c.countries) country on country.key=label.key
    on conflict(city_qid,locale) do nothing;
  if exists(select from pg_temp.kinnso_selected_world_cities c
    cross join lateral jsonb_each_text(c.names) label
    join lateral jsonb_each_text(c.countries) country on country.key=label.key
    left join kinnso_internal.world_city_displays d on d.city_qid=c.city_id and d.locale=label.key
    where d.city_qid is null or d.city is distinct from label.value
      or d.country_code is distinct from c.country_code or d.country is distinct from country.value)
    then raise exception 'world_place_city_display_conflict'; end if;
  insert into public.kinnso_place_facts(place_id,timezone,source_url,published)
    select s.id,s.timezone,s.source,true from pg_temp.kinnso_selected_world_places s
    join public.places p on p.id=s.id and p.status='active'
    on conflict(place_id) do nothing;
  if exists(select from pg_temp.kinnso_selected_world_places s join public.kinnso_place_facts f on f.place_id=s.id
    where f.timezone is distinct from s.timezone or f.source_url is distinct from s.source)
    then raise exception 'world_place_evidence_conflict'; end if;
end $import$;`;
  return batched ? `begin;\n${statement}\ncommit;` : statement;
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);
  const batched=args.length===3 && args[1]==='--batch' && /^[1-9]\d{0,2}$/.test(args[2]);
  if (args.length && (args[0]!=='--sql' || (args.length!==1 && !batched))) {
    throw Error('expected no arguments, --sql or --sql --batch N');
  }
  const path=new URL('../apps/journeys/lib/places/world-data.json',import.meta.url);
  assert(statSync(path).size<=16*1024*1024,'world inventory file too large');
  const inventory=JSON.parse(readFileSync(path,'utf8'));
  checkRelease(inventory);
  const output=args.length ? importSql(inventory,batched?Number(args[2]):undefined) : JSON.stringify(validateWorld(inventory));
  process.stdout.write(output+'\n');
}
