import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import test from 'node:test';
import data from '../../lib/places/world-data.json' with {type:'json'};
import {publicLanguages} from '../../lib/seo/public-language.ts';
import {verifyTestTarget} from '../../scripts/verify-test-target.mjs';

const packaged=existsSync(new URL('../../SOURCE_METADATA.json',import.meta.url));
const importer=packaged
  ?new URL('../contracts/world-place-import.mjs',import.meta.url)
  :new URL('../../../../scripts/world-place-import.mjs',import.meta.url);
const {importSql}=await import(importer.href);

const target=verifyTestTarget();
const args=[
  ...(target.dockerHost?['--host',target.dockerHost]:[]),
  'exec','-i',target.identity.dbId,'psql','-X','-U','postgres','-d','postgres',
  '-v','ON_ERROR_STOP=1','-Atq',
];
const namespace=Buffer.from('6ba7b8119dad11d180b400c04fd430c8','hex');
function placeIdentity(qid){
  const bytes=createHash('sha1').update(namespace).update('https://www.wikidata.org/wiki/'+qid,'utf8').digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|0x50;
  bytes[8]=(bytes[8]&63)|0x80;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
}
const template=data.places[0],templateCity=data.cities[template.cityId];
const cityId='Q990000001';
const city={...templateCity,qid:cityId,names:{...templateCity.names}};
function place(qid,names){
  return {id:placeIdentity(qid),qid,revision:1,names,cityId,category:template.category,lat:template.lat,lng:template.lng};
}
function inventory(places){
  return {version:1,license:'CC0-1.0',cities:{[cityId]:city},places};
}
const lit=value=>`'${String(value).replaceAll("'","''")}'`;
function fullPlaceSql(entry,status='active'){
  return `insert into public.places(id,name,country_code,lat,lng,timezone,provider,provider_place_id,status)
    values (${lit(entry.id)},${lit(entry.names.en)},${lit(city.countryCode)},${entry.lat},${entry.lng},${lit(city.timezone)},'manual',${lit('wikidata:'+entry.qid)},${lit(status)});`;
}
function pilotPlaceSql(entry){
  return `insert into public.places(id,name,timezone,provider,provider_place_id,status)
    values (${lit(entry.id)},${lit(entry.names.en)},${lit(city.timezone)},'manual',${lit('wikidata:'+entry.qid)},'active');`;
}
function run(script,expectedError){
  const result=spawnSync('docker',args,{input:script,encoding:'utf8',windowsHide:true});
  if(result.error)throw result.error;
  if(expectedError){
    assert.notEqual(result.status,0,'expected SQL failure');
    assert.match(result.stderr,new RegExp(expectedError));
  }else{
    assert.equal(result.status,0,result.stderr||result.stdout);
  }
  return result;
}

test('bounded import preserves null pilot fields, keeps hidden rows hidden and repeats without duplicates',()=>{
  const full=place('Q990000011',{en:'Reviewed full'});
  const pilot=place('Q990000012',{en:'Reviewed pilot','zh-HK':'審查試點'});
  const hidden=place('Q990000013',{en:'Reviewed hidden'});
  const fresh=place('Q990000014',{en:'Reviewed new'});
  const entries=[full,pilot,hidden,fresh];
  const sql=importSql(inventory(entries));
  const ids=entries.map(entry=>lit(entry.id)).join(',');
  const check=label=>`do $check$ begin
    if (select count(*) from public.places where id in (${ids}) and provider='manual')<>4
      then raise exception '${label}: place count'; end if;
    if not exists(select from public.places where id=${lit(full.id)} and country_code=${lit(city.countryCode)}
      and lat=${full.lat} and lng=${full.lng} and timezone=${lit(city.timezone)} and status='active')
      then raise exception '${label}: full reviewed row changed'; end if;
    if not exists(select from public.places where id=${lit(pilot.id)} and name='Reviewed pilot'
      and timezone=${lit(city.timezone)} and status='active' and country_code is null and lat is null and lng is null)
      then raise exception '${label}: null pilot row changed'; end if;
    if not exists(select from public.places where id=${lit(hidden.id)} and status='hidden')
      then raise exception '${label}: hidden row was published'; end if;
    if not exists(select from public.places where id=${lit(fresh.id)} and status='active'
      and provider_place_id=${lit('wikidata:'+fresh.qid)} and country_code=${lit(city.countryCode)}
      and lat=${fresh.lat} and lng=${fresh.lng} and timezone=${lit(city.timezone)})
      then raise exception '${label}: new row missing'; end if;
    if (select count(*) from public.kinnso_world_place_cities where city_qid=${lit(cityId)})<>4
      then raise exception '${label}: mapping count'; end if;
    if (select count(*) from kinnso_internal.world_place_titles where place_id in (${ids}))<>${entries.length*publicLanguages.length}
      then raise exception '${label}: title count'; end if;
    if (select count(*) from kinnso_internal.world_place_titles where place_id=${lit(pilot.id)} and locale='zh-HK' and title='審查試點')<>1
      then raise exception '${label}: localized pilot title'; end if;
    if (select count(*) from kinnso_internal.world_city_displays where city_qid=${lit(cityId)})<>${publicLanguages.length}
      then raise exception '${label}: city display count'; end if;
    if (select count(*) from public.kinnso_place_facts f join public.kinnso_world_place_cities m on m.place_id=f.place_id
      where m.city_qid=${lit(cityId)})<>3
      or (select count(*) from public.kinnso_place_facts f join public.kinnso_world_place_cities m on m.place_id=f.place_id
      where m.city_qid=${lit(cityId)} and f.published)<>2
      or not exists(select from public.kinnso_place_facts where place_id=${lit(full.id)} and published=false)
      or exists(select from public.kinnso_place_facts where place_id=${lit(hidden.id)})
      then raise exception '${label}: published facts'; end if;
  end $check$;`;
  run(`begin;
    ${fullPlaceSql(full)}
    insert into public.kinnso_place_facts(place_id,timezone,source_url,published)
    values (${lit(full.id)},${lit(city.timezone)},${lit('https://www.wikidata.org/wiki/'+full.qid)},false);
    ${fullPlaceSql(hidden,'hidden')}
    ${pilotPlaceSql(pilot)}
    ${sql}
    ${check('first import')}
    drop table pg_temp.kinnso_selected_world_places;
    drop table pg_temp.kinnso_selected_world_cities;
    ${sql}
    ${check('repeat import')}
    rollback;`);
});

for(const [label,mutate] of [
  ['country',row=>fullPlaceSql(row).replace(lit(city.countryCode),lit('ZZ'))],
  ['latitude',row=>fullPlaceSql({...row,lat:Number((row.lat+1).toFixed(6))})],
  ['longitude',row=>fullPlaceSql({...row,lng:Number((row.lng+1).toFixed(6))})],
]){
  test(`import rejects a conflicting populated ${label} on an existing reviewed row`,()=>{
    const row=place('Q990000021',{en:'Reviewed conflict'});
    run(`begin;
      ${mutate(row)}
      ${importSql(inventory([row]))}
      rollback;`,'world_place_identity_or_data_conflict');
  });
}
