import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {parseDistrictDay,districtHref} from '../lib/walks/district-day.ts';

function walk(id) {
  const stops=Array.from({length:3},(_,i)=>({id:`${id}-${i}`,walkStopId:randomUUID(),name:`Stop ${i+1}`,detail:'Meet by the sign.'}));
  const legs=stops.slice(1).map((s,i)=>({from:stops[i].walkStopId,to:s.walkStopId,minutes:4,directions:'Continue along the path.',arrival:'Gate',access:'unchecked',accessNote:''}));
  return {id,locale:'zh-hk',article:id,publicationId:randomUUID(),title:id,credit:{name:'Creator',version:1,guideId:randomUUID()},stops,fieldDirections:{checkedOn:'2025-01-01',meeting:'East gate',legs}};
}
function edition() {
  const first=walk('morning'),second=walk('afternoon');
  return {market:'west-kowloon',locale:'zh-hk',id:randomUUID(),title:'Harbour day',first,second,firstId:first.publicationId,secondId:second.publicationId,
    connection:{from:first.stops[2].walkStopId,to:second.stops[0].walkStopId,minutes:9,directions:'Follow the water.',arrival:'Park map',access:'Level pavement',checkedOn:'2025-01-01'}};
}

test('public and offline district sheets include only traveller fields',()=>{
  const source=edition();source.evidence='private reference';source.connection.reviewer='private reference';source.second.credit.email='private reference';source.first.stops[0].notes='private reference';
  const projected=parseDistrictDay(source,source.market);
  assert.equal(districtHref(projected),`/zh-HK/days/west-kowloon/${source.id}`);
  assert.equal(projected.second.fieldDirections.meeting,'East gate');
  assert.equal(JSON.stringify(projected).includes('private reference'),false);
});

test('rejects a mismatched approval, endpoint, locale, duplicate walk or impossible scouting date',()=>{
  for(const change of [d=>d.firstId=randomUUID(),d=>d.connection.to=d.second.stops[1].walkStopId,d=>d.second.locale='zh-tw',d=>d.second.article=d.first.article,d=>d.connection.checkedOn='2025-02-31']) {
    const d=edition();change(d);assert.throws(()=>parseDistrictDay(d,d.market));
  }
  assert.equal(parseDistrictDay(null,'west-kowloon'),null);
});
