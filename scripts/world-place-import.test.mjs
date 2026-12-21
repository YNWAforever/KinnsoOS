import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import data from '../apps/journeys/lib/places/world-data.json' with {type:'json'};
import {importBatches,importSql,validateWorld} from './world-place-import.mjs';

test('place inventory uses stable identities and additive SQL only',()=>{
  const cities=Object.values(data.cities);
  assert.deepEqual(validateWorld(data),{places:data.places.length,cities:cities.length,
    countriesAndTerritories:new Set(cities.map(c=>c.countryCode)).size});
  const sql=importSql(generatedInventory(1));
  assert.equal(sql.match(/on conflict(?:\(place_id\))? do nothing/g).length,3);
  assert.match(sql,/insert into public\.kinnso_world_place_cities\(place_id,place_qid,city_qid\)/);
  assert.match(sql,/world_place_city_conflict/);
  assert.match(sql,/insert into kinnso_internal\.world_place_titles\(place_id,locale,title\)/);
  assert.match(sql,/insert into kinnso_internal\.world_city_displays\(city_qid,locale,city,country_code,country\)/);
  assert.match(sql,/world_place_title_conflict/);
  assert.match(sql,/world_place_city_display_conflict/);
  assert(!/\b(delete|update|truncate)\b/i.test(sql.replace(/\$places\$.*?\$places\$/s,'')));
  assert.match(sql,/p\.status='active'/);
  assert.match(sql,/p\.created_by_user_id is null/);
  assert.match(sql,/p\.country_code is null or p\.country_code=s\.country/);
  assert.match(sql,/p\.lat is null or p\.lat=s\.lat/);
  assert.match(sql,/p\.lng is null or p\.lng=s\.lng/);
  assert(sql.includes('world_place_identity_or_data_conflict')&&sql.includes('world_place_evidence_conflict'));
});

test('broken IDs, missing location data and unsafe source labels fail before generating any SQL',()=>{
  for(const change of [
    item=>{item.id='00000000-0000-0000-0000-000000000001';},
    item=>{item.cityId=[item.cityId];},
    item=>{item.lat=91;},item=>{item.lng=null;},item=>{item.names.en='$import$';},
    item=>{item.names.en='x\nfoo';},item=>{item.cityId='missing';},item=>{item.qid='Q0';},item=>{delete item.names.en;},item=>{item.names.ja='';},
  ]){
    const value=generatedInventory(1);change(value.places[0]);
    assert.throws(()=>importSql(value));
  }
  const invalid=generatedInventory(1);
  const city=Object.values(invalid.cities)[0];
  city.countryCode=[city.countryCode];
  assert.throws(()=>importSql(invalid));
  const missing=generatedInventory(1);delete Object.values(missing.cities)[0].timezone;
  assert.throws(()=>importSql(missing));
  const input=generatedInventory(1);input.places.push(input.places[0]);assert.throws(()=>importSql(input));
});

// validateWorld verifies the UUIDv5 of every Q-ID, including these original sources.
test('all 180 original identities remain available to the importer',()=>{
  const original=`
Q183536 Q243 Q9202 Q45178 Q213360 Q79961 Q221716 Q540668 Q17541 Q724970 Q83125 Q482485 Q630135 Q48435 Q37200
Q1139081 Q722125 Q827401 Q321242 Q3107971 Q10566573 Q80290 Q125474 Q2302764 Q491203 Q1517698 Q83063 Q145151 Q2306339 Q1151254
Q43473 Q9141 Q836531 Q12946982 Q12495 Q1148353 Q12506 Q212065 Q10285 Q51252 Q52505 Q160112 Q215003 Q190804 Q82425
Q131330 Q204871 Q493117 Q131013 Q214619 Q901371 Q271466 Q201219 Q258348 Q739993 Q13848097 Q470763 Q44440 Q575901 Q589099
Q1126258 Q134883 Q1165566 Q181523 Q1954240 Q828336 Q1109031 Q4868435 Q1464509 Q2447822 Q2652153 Q615183 Q19675 Q160409 Q54495
Q289277 Q210722 Q270983 Q114918 Q1626931 Q1068311 Q6373 Q494407 Q3046409 Q212867 Q130958 Q524249 Q758657 Q831389 Q1191885
Q1140619 Q3847247 Q125445 Q1328025 Q15941172 Q2494268 Q1454288 Q687629 Q1356004 Q478181 Q1202019 Q654024 Q171857 Q456817 Q889902
Q22948398 Q4117959 Q91274 Q712311 Q185382 Q208633 Q189883 Q171517 Q272781 Q224124 Q313746 Q209937 Q193369 Q11819 Q421084
Q110289 Q750444 Q1783706 Q1061621 Q1395431 Q5564103 Q1661042 Q59521062 Q635559 Q29247 Q239303 Q1231423 Q649250 Q1352908 Q1146881
Q2536763 Q817594 Q152073 Q1871347 Q101433843 Q915603 Q4275602 Q746216 Q23402 Q160236 Q54489 Q2166975 Q714828 Q540794 Q2918611
Q873769 Q160659 Q69134 Q2744014 Q461371 Q2583681 Q478926 Q1151808 Q4132 Q18547 Q917630 Q170495 Q99309 Q154563 Q2465115
Q244347 Q131354 Q860621 Q4710973 Q57965 Q64436 Q9188 Q1202239 Q706761 Q528079 Q123738 Q6819812 Q287165 Q309458 Q1013399
`.trim().split(/\s+/);
  const current=new Set(data.places.map(p=>p.qid));
  assert.equal(new Set(original).size,180);
  for(const qid of original) assert(current.has(qid),qid);
});

function generatedInventory(count){
  const template=data.places[0],cityId=template.cityId;
  const places=Array.from({length:count},(_,i)=>{
    const qid='Q'+(90000000000+i);
    const hash=createHash('sha1').update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8','hex'))
      .update('https://www.wikidata.org/wiki/'+qid).digest('hex');
    const variant=((parseInt(hash[16],16)&3)|8).toString(16);
    const id=[hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),variant+hash.slice(17,20),hash.slice(20,32)].join('-');
    return {...template,id,qid,names:{en:'Fixture '+i}};
  });
  return {...data,places,cities:{[cityId]:globalThis.structuredClone(data.cities[cityId])}};
}

const records=sql=>JSON.parse(sql.split('$places$')[1]);
test('7,000 English-only records validate and batch output is bounded, transactional and consecutive',()=>{
  const inventory=generatedInventory(7000);
  assert.deepEqual(validateWorld(inventory),{places:7000,cities:1,countriesAndTerritories:1});
  for(const batch of [1,2,47]){
    const sql=importSql(inventory,batch);
    assert.match(sql,/^begin;[\s\S]+end \$import\$;\s*commit;$/i);
    assert.deepEqual(records(sql).map(r=>({id:r.id,cityId:r.city_id})),
      inventory.places.slice((batch-1)*150,batch*150).map(({id,cityId})=>({id,cityId})));
    assert(sql.includes('world_place_identity_or_data_conflict')&&sql.includes('world_place_evidence_conflict'));
  }
  for(const invalid of [0,-1,1.5,48,null,Infinity]) assert.throws(()=>importSql(inventory,invalid));
  assert.throws(()=>importSql({...inventory,places:Array(20001)},1),/size/);
  inventory.places.at(-1).names.en='$places$';
  assert.throws(()=>importSql(inventory,1));
});

test('20,000 entries and 2,000 cities retain the original ordered IDs and bounded final batch',()=>{
  const prefix=data.places.slice(0,5474);
  assert.equal(createHash('sha256').update(prefix.map(p=>p.id).join('\n')).digest('hex'),
    '8ac24cab7e9c1fcc393e28f7d7250597bc26e360e965053ec563d4d8641a2d04');
  const inventory=generatedInventory(20000-prefix.length);
  const city=Object.values(inventory.cities)[0];
  for(const p of prefix) inventory.cities[p.cityId]=data.cities[p.cityId];
  for(let i=Object.keys(inventory.cities).length;i<2000;i++){
    const qid='Q'+(20000000+i);
    inventory.cities[qid]={...city,qid};
    inventory.places[i].cityId=qid;
  }
  inventory.places=[...prefix,...inventory.places];
  const batches=importBatches(inventory).map(records);
  assert.equal(batches.length,134);
  assert(batches.slice(0,-1).every(batch=>batch.length===150));
  assert.equal(batches.at(-1).length,50);
  assert.deepEqual(batches.flat().map(r=>r.id),inventory.places.map(p=>p.id));
  assert.throws(()=>importSql(inventory,135),/batch/);
  inventory.cities.Q22222222={...city,qid:'Q22222222'};
  inventory.places.at(-1).cityId='Q22222222';
  assert.throws(()=>validateWorld(inventory),/city count/);
});

test('city translations require explicit English fallback and valid source revisions',()=>{
  const inventory=generatedInventory(1);
  const city=Object.values(inventory.cities)[0];
  delete city.names['zh-tw'];
  assert.throws(()=>validateWorld(inventory));
  city.names['zh-tw']=city.names.en;
  assert.throws(()=>validateWorld(inventory));
  city.fallbackLocales=['zh-tw'];
  assert.equal(validateWorld(inventory).cities,1);
  city.revision=0;
  assert.throws(()=>validateWorld(inventory));
});

test('CLI validates by default and only emits batches behind explicit valid switches',()=>{
  const run=(...args)=>spawnSync(process.execPath,['--experimental-strip-types',
    fileURLToPath(new URL('./world-place-import.mjs',import.meta.url)),...args],{encoding:'utf8',maxBuffer:16*1024*1024});
  const cities=Object.values(data.cities);
  assert.deepEqual(JSON.parse(run().stdout),{places:data.places.length,cities:cities.length,
    countriesAndTerritories:new Set(cities.map(c=>c.countryCode)).size});
  const full=run('--sql').stdout.trim();
  assert.equal(full,importSql(data));
  const last=Math.ceil(data.places.length/150);
  for(const n of [2,last]){
    const sql=run('--sql','--batch',String(n)).stdout.trim();
    assert.deepEqual(records(sql).map(r=>r.id),data.places.slice((n-1)*150,n*150).map(p=>p.id));
  }
  for(const args of [['--batch','1'],['--sql','--batch'],['--sql','--batch','0'],['--sql','--batch','1x'],
    ['--sql','--batch',String(last+1)],['--sql','--batch','01'],['--sql','--batch','135'],['--sql','--batch','1','extra']]){
    const result=run(...args);
    assert.notEqual(result.status,0);
    assert.equal(result.stdout,'');
  }
});
