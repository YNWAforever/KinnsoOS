import {test} from 'node:test';
import assert from 'node:assert/strict';
import data from '../apps/journeys/lib/places/world-data.json' with {type:'json'};
import {importSql,validateWorld} from './world-place-import.mjs';

test('place inventory uses stable identities and additive SQL only',()=>{
  assert.deepEqual(validateWorld(data),{places:180,cities:71,countriesAndTerritories:50});
  const sql=importSql(data);
  assert.equal(sql.match(/on conflict(?:\(place_id\))? do nothing/g).length,2);
  assert(!/\b(delete|update|truncate)\b/i.test(sql));
  assert(sql.includes('world_place_identity_or_data_conflict')&&sql.includes('world_place_evidence_conflict'));
});

test('broken IDs, missing location data and unsafe source labels fail before generating any SQL',()=>{
  for(const change of [
    item=>{item.id='00000000-0000-0000-0000-000000000001';},
    item=>{item.lat=91;},item=>{item.lng=null;},item=>{item.names.en='$import$';},
    item=>{item.names.en='x\nfoo';},item=>{item.cityId='missing';},item=>{item.qid='Q243';},
  ]){
    const value=globalThis.structuredClone(data);change(value.places[0]);
    assert.throws(()=>importSql(value));
  }
  const missing=globalThis.structuredClone(data);delete Object.values(missing.cities)[0].timezone;
  assert.throws(()=>importSql(missing));
  const input=globalThis.structuredClone(data);input.places.push(input.places[0]);assert.throws(()=>importSql(input));
});
