// Offline, explicit source package. With no arguments this only validates the reviewed data.
// --sql prints an idempotent, additive import. Review and run in a transaction in the selected database.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {regions,categories} from '../apps/journeys/lib/places/world-types.ts';

const urlNamespace = Buffer.from('6ba7b8119dad11d180b400c04fd430c8','hex');
const source = qid=>'https://www.wikidata.org/wiki/'+qid;
function placeIdentity(qid) {
  const bytes=createHash('sha1').update(urlNamespace).update(source(qid),'utf8').digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|0x50;
  bytes[8]=(bytes[8]&63)|0x80;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
}

function validateReference(entry){
  assert(/^Q[1-9]\d{0,10}$/.test(entry.qid));
  assert(Number.isSafeInteger(entry.revision)&&entry.revision>0);
  const names=entry.names;
  assert(names.en&&names['zh-HK']&&names['zh-tw']&&names['zh-cn']);
  for (const label of [...Object.values(names),...(entry.aliases??[])]){
    assert(typeof label==='string' && label.trim()===label && label.length>0 && label.length<=160);
    assert(!/[<>\p{Cc}\p{Cf}\p{Cs}]/u.test(label));
  }
}

export function validateWorld(data) {
  assert(data.version===1 && data.license==='CC0-1.0');
  assert(Array.isArray(data.places)&&data.places.length>0&&data.places.length<1000);
  const ids=new Set(),cities=new Set(),markets=new Set();
  for(const [key,city] of Object.entries(data.cities)){
    validateReference(city);
    assert(key===city.qid && regions.includes(city.region));
    assert(/^[A-Z]{2}$/.test(city.countryCode));
    assert(typeof city.timezone==='string' && city.timezone.trim().length>0);
    new Intl.DateTimeFormat('en',{timeZone:city.timezone});
    markets.add(city.countryCode);
  }
  for (const entry of data.places) {
    validateReference(entry);
    assert(categories.includes(entry.category)&&Object.hasOwn(data.cities,entry.cityId));
    assert(entry.id===placeIdentity(entry.qid) && !ids.has(entry.id),'duplicate or mismatched identity');
    assert(Number.isFinite(entry.lat)&&Math.abs(entry.lat)<=90&&Number.isFinite(entry.lng)&&Math.abs(entry.lng)<=180);
    ids.add(entry.id);
    cities.add(entry.cityId);
  }
  assert.equal(cities.size,Object.keys(data.cities).length);
  return {places:ids.size,cities:cities.size,countriesAndTerritories:markets.size};
}

export function importSql(data){
  validateWorld(data);
  const records=data.places.map(({id,qid,names,cityId,lat,lng})=>{
    const {countryCode,timezone}=data.cities[cityId];
    return {id,name:names.en,lat,lng,timezone,country:countryCode,external:'wikidata:'+qid,source:source(qid)};
  });
  // SQL input is a static, reviewed local file. Dollar-quote the JSON with a checked delimiter.
  const body=JSON.stringify(records);
  assert(!body.includes('$places$') && !body.includes('$import$'));
  return `do $import$
declare expected constant int := ${records.length}; verified int;
begin
  perform pg_advisory_xact_lock(hashtextextended('kinnso:curated-places:v1',0));
  create temporary table kinnso_selected_world_places on commit drop as
    select * from jsonb_to_recordset($places$${body}$places$::jsonb)
      as t(id uuid, name text, lat numeric(9,6), lng numeric(9,6), timezone text, country char(2), external text, source text);
  insert into public.places(id,name,country_code,lat,lng,timezone,provider,provider_place_id,status)
    select id,name,country,lat,lng,timezone,'manual',external,'active' from pg_temp.kinnso_selected_world_places
    on conflict do nothing;
  -- A pre-existing hidden row stays hidden. Never attach evidence to a user's manual place.
  select count(*) into verified from pg_temp.kinnso_selected_world_places s join public.places p
    on p.id=s.id and p.provider='manual' and p.provider_place_id=s.external and p.created_by_user_id is null
    and p.name=s.name and p.country_code=s.country and p.timezone=s.timezone and p.lat=s.lat and p.lng=s.lng;
  if verified<>expected then raise exception 'world_place_identity_or_data_conflict'; end if;
  insert into public.kinnso_place_facts(place_id,timezone,source_url,published)
    select s.id,s.timezone,s.source,true from pg_temp.kinnso_selected_world_places s
    join public.places p on p.id=s.id and p.status='active'
    on conflict(place_id) do nothing;
  if exists(select from pg_temp.kinnso_selected_world_places s join public.kinnso_place_facts f on f.place_id=s.id
    where f.timezone is distinct from s.timezone or f.source_url is distinct from s.source)
    then raise exception 'world_place_evidence_conflict'; end if;
end $import$;`;
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if (process.argv.length>3 || (process.argv[2] && process.argv[2]!=='--sql')) throw Error('expected --sql or no arguments');
  const inventory=JSON.parse(readFileSync(new URL('../apps/journeys/lib/places/world-data.json',import.meta.url),'utf8'));
  process.stdout.write((process.argv[2]==='--sql'?importSql(inventory):JSON.stringify(validateWorld(inventory)))+'\n');
}
