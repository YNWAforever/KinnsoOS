import test from 'node:test';
import assert from 'node:assert/strict';
import { walkProgress, savedWalkEntries, removeSavedWalk, resetSavedWalk, walkStorageKey } from '../lib/walks/device-walks.ts';

const plan = { id:'west-kowloon-waterfront', title:'西九海濱散步路線', locale:'zh-hk',
  stops:[{id:'m-plus',name:'M+'},{id:'art-park',name:'藝術公園'},{id:'palace-museum',name:'故宮',reviewedId:'palace-reviewed'}] };
const store = entries => key => entries[key] ?? null;
const key = walkStorageKey(plan.id);
const progress = (saved, visited, complete, nextStop) => ({saved, visited, total:3, complete, nextStop});

test('device progress names the next unvisited stop for a saved walk', () => {
  assert.deepEqual(walkProgress(plan, store({})), progress(false, 0, false, null));
  assert.deepEqual(walkProgress(plan, store({[key]:'g1'})), progress(true, 0, false, 'M+'));
  assert.deepEqual(walkProgress(plan, store({[key]:'g1', [`${key}:m-plus`]:'g1'})), progress(true, 1, false, '藝術公園'));
  assert.deepEqual(walkProgress(plan, store({[key]:'g1', [`${key}:m-plus`]:'g1', [`${key}:art-park`]:'g1'})),
    progress(true, 2, false, '故宮'));
  assert.deepEqual(walkProgress(plan, store({[key]:'g1', [`${key}:m-plus`]:'g1', [`${key}:art-park`]:'g0'})),
    progress(true, 1, false, '藝術公園'));
});

test('a reviewed alias keeps a previously marked stop visible on the hub', () => {
  const generation = 'g1';
  assert.deepEqual(walkProgress(plan, store({[key]:generation, [`${key}:m-plus`]:generation,
    [`${key}:art-park`]:generation, [`${key}:palace-reviewed`]:generation})), progress(true, 3, true, null));
});

test('the hub lists saved walks only and removing one clears its whole prefix', () => {
  const second = {id:'xinyi-taipei-101', title:'從捷運走到台北 101', locale:'zh-tw', stops:[{id:'city-hall',name:'市政府'}]};
  const data = {[key]:'g1', [`${key}:m-plus`]:'g1', [walkStorageKey(second.id)]:'g2', 'kinnso:walk:v1:other-stop:unrelated':'x'};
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

test('restarting a walk clears its visits but keeps the saved route', () => {
  const data = {[key]:'g1', [`${key}:m-plus`]:'g1', [`${key}:palace-reviewed`]:'g1', [walkStorageKey('another-walk')]:'g2'};
  const removable = {
    keys:Object.keys(data),
    get length(){return this.keys.length},
    key(index){return this.keys[index] ?? null},
    removeItem(name){this.keys=this.keys.filter(key => key !== name); delete data[name]},
  };
  resetSavedWalk(removable, plan.id);
  assert.deepEqual(Object.keys(data).sort(), [walkStorageKey('another-walk'), key]);
  assert.deepEqual(walkProgress(plan, store(data)), progress(true, 0, false, 'M+'));
});

test('a blocked device store hides progress instead of breaking the page', () => {
  const throwing = () => { throw new Error('blocked') };
  assert.deepEqual(walkProgress(plan, throwing), progress(false, 0, false, null));
  const partial = name => { if (name === walkStorageKey(plan.id)) return 'g1'; throw new Error('blocked') };
  assert.equal(savedWalkEntries([plan], partial)[0].visited, 0);
});
