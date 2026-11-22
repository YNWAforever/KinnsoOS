import test from 'node:test';
import assert from 'node:assert/strict';
import { walkProgress, savedWalkEntries, removeSavedWalk, walkStorageKey } from '../lib/walks/device-walks.ts';

const plan = { id:'west-kowloon-waterfront', title:'西九海濱散步路線', locale:'zh-hk',
  stops:[{id:'m-plus',name:'M+'},{id:'art-park',name:'藝術公園'},{id:'palace-museum',name:'故宮',reviewedId:'palace-reviewed'}] };
const store = entries => key => entries[key] ?? null;
const key = walkStorageKey(plan.id);

test('device progress counts only marks written by the current saved generation', () => {
  assert.deepEqual(walkProgress(plan, store({})), {saved:false, visited:0, total:3, complete:false});
  assert.deepEqual(walkProgress(plan, store({[key]:'g1', [`${key}:m-plus`]:'g1'})), {saved:true, visited:1, total:3, complete:false});
  assert.deepEqual(walkProgress(plan, store({[key]:'g1', [`${key}:m-plus`]:'g1', [`${key}:art-park`]:'g1'})),
    {saved:true, visited:2, total:3, complete:false});
  assert.deepEqual(walkProgress(plan, store({[key]:'g1', [`${key}:m-plus`]:'g0', [`${key}:art-park`]:'g1', [`${key}:palace-museum`]:'g1'})),
    {saved:true, visited:2, total:3, complete:false});
});

test('a reviewed alias keeps a previously marked stop visible on the hub', () => {
  const generation = 'g1';
  assert.deepEqual(walkProgress(plan, store({[key]:generation, [`${key}:m-plus`]:generation,
    [`${key}:art-park`]:generation, [`${key}:palace-reviewed`]:generation})),
  {saved:true, visited:3, total:3, complete:true});
});

test('the hub lists saved walks only and removing one clears its whole prefix', () => {
  const second = {id:'xinyi-taipei-101', title:'從捷運走到台北 101', locale:'zh-tw', stops:[{id:'city-hall',name:'市政府'}]};
  const data = {[key]:'g1', [`${key}:m-plus`]:'g1', [`${walkStorageKey(second.id)}`]:'g2', 'kinnso:walk:v1:other-stop:unrelated':'x'};
  const entries = savedWalkEntries([plan, second], store(data));
  assert.deepEqual(entries.map(entry => [entry.plan.id, entry.visited, entry.complete]), [['west-kowloon-waterfront',1,false],['xinyi-taipei-101',0,false]]);
  const removable = {
    keys:Object.keys(data),
    get length(){return this.keys.length},
    key(index){return this.keys[index] ?? null},
    removeItem(name){this.keys=this.keys.filter(key => key !== name); delete data[name]},
  };
  removeSavedWalk(removable, plan.id);
  assert.deepEqual(Object.keys(data).sort(), ['kinnso:walk:v1:other-stop:unrelated', walkStorageKey(second.id)]);
});

test('a blocked device store hides progress instead of breaking the page', () => {
  const throwing = () => { throw new Error('blocked') };
  assert.deepEqual(walkProgress(plan, throwing), {saved:false, visited:0, total:3, complete:false});
  const partial = name => { if (name === walkStorageKey(plan.id)) return 'g1'; throw new Error('blocked') };
  assert.equal(savedWalkEntries([plan], partial)[0].visited, 0);
});
