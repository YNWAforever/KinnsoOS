import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {alignFieldDirections, publicFieldDirections, marketToday} from '../lib/walks/field-directions.ts';
import {walkSheetText} from '../lib/walks/walk-sheet.ts';

const stops=['First','Second','Third'].map(name=>({walkStopId:randomUUID(),name,detail:'Station directions'}));
const blank=alignFieldDirections(stops);
const field={meeting:'Station sign',checkedOn:'2025-01-31',legs:blank.legs.map((leg,i)=>({...leg,minutes:i+3,directions:'Cross here',arrival:'Blue gate',access:i?'barrier':'unchecked',accessNote:i?'Steps at gate':''}))};

test('published directions and the street sheet preserve arrival, access uncertainty and walking times',()=>{
  const checked=publicFieldDirections(field,stops);
  assert.deepEqual(checked,field);
  const sheet=walkSheetText({title:'Walk',stops,fieldDirections:checked});
  for(const text of ['Station sign','步行約 7 分鐘','2025-01-31','Blue gate','通行狀況未核實','Steps at gate']) assert.ok(sheet.includes(text));
});
test('reordering stops invalidates affected legs and a changed meeting point',()=>{
  const reordered=alignFieldDirections([stops[1],stops[2],stops[0]],field);
  assert.equal(reordered.meeting,'');
  assert.deepEqual(reordered.legs[0],field.legs[1]);
  assert.equal(reordered.legs[1].minutes,null);
});
test('private fields, excessive text, future dates and mismatched stop pairs fail the public projection',()=>{
  for(const patch of [{observer:'private'}, {meeting:'X'.repeat(241)}, {checkedOn:'2999-01-01'}, {checkedOn:'2025-02-30'},
    {legs:[{...field.legs[0],accessNote:'uncertain private note'},field.legs[1]]}, {legs:field.legs.toReversed()}]) {
    assert.throws(()=>publicFieldDirections({...field,...patch},stops),/guide_schema/);
  }
  assert.equal(marketToday(Date.parse('2025-01-31T16:00:00Z')),'2025-02-01');
});
