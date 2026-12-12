import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanProfile,clearProfileDraft,draftSavedLabel,profileByteLength,profileWithinLimits,readProfileDraft,sameProfile,writeProfileDraft} from '../lib/creators/profile-draft.ts';

const actorA='11111111-1111-4111-8111-111111111111';
const actorB='22222222-2222-4222-8222-222222222222';
function storage(initial={}){const values=new Map(Object.entries(initial));return{values,getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};}
const profile=(patch={})=>({bio:'A creator profile',niches:['markets'],content_pillars:['walking'],tone:['warm'],languages:['en'],...patch});

test('profile cleaning bounds every field and discards unknown keys',()=>{
 const clean=cleanProfile({bio:'界'.repeat(5000),niches:[' markets ','',3,'x'.repeat(200)],content_pillars:'not-an-array',tone:Array.from({length:30},(_,index)=>'t'+index),languages:['en','zh-HK'],display_name:'must not persist'});
 assert.equal(clean.bio.length,4000);
 assert.deepEqual(clean.niches,['markets',(('x'.repeat(200))).slice(0,120)]);
 assert.deepEqual(clean.content_pillars,[]);
 assert.equal(clean.tone.length,20);
 assert.equal(clean.languages[1],'zh-HK');
 assert.deepEqual(Object.keys(clean),['bio','niches','content_pillars','tone','languages']);
});

test('a device draft round-trips with its save time and honest label',()=>{
 const store=storage(),now=new Date('2026-11-17T01:20:00.000Z'),saved=writeProfileDraft(store,actorA,profile(),now);
 assert.equal(saved.savedAt,'2026-11-17T01:20:00.000Z');
 assert.deepEqual(readProfileDraft(store,actorA),saved);
 assert.match(draftSavedLabel(saved.savedAt,'en'),/^Saved on this device:/);
 assert.match(draftSavedLabel(saved.savedAt,'zh-HK'),/^已儲存於此裝置：/);
 assert.equal(draftSavedLabel(null,'en'),null);
 assert.equal(draftSavedLabel('not-a-date','en'),null);
});

test('drafts are bound to one account and never leak to another account on the device',()=>{
 const store=storage();
 writeProfileDraft(store,actorA,profile());
 assert.equal(readProfileDraft(store,actorB),null);
 assert.equal(store.values.size,1);
 assert.equal(readProfileDraft(store,'not-an-account'),null);
 assert.throws(()=>writeProfileDraft(store,'not-an-account',profile()),/ACCOUNT_REQUIRED/);
 clearProfileDraft(store,actorB);
 assert.notEqual(readProfileDraft(store,actorA),null);
});

test('corrupt, mismatched or unavailable device storage fails closed',()=>{
 assert.equal(readProfileDraft(null,actorA),null);
 const broken={getItem(){throw new Error('denied')},setItem(){throw new Error('denied')},removeItem(){throw new Error('denied')}};
 assert.equal(readProfileDraft(broken,actorA),null);
 clearProfileDraft(broken,actorA);
 assert.throws(()=>writeProfileDraft(broken,actorA,profile()),/denied/);
 for(const raw of ['{','null','[]',JSON.stringify({version:2,profile:profile(),savedAt:new Date().toISOString()}),JSON.stringify({version:1,profile:profile(),savedAt:'nope'}),JSON.stringify({version:1,savedAt:new Date().toISOString()})]){
  const store=storage({['kinnso.creator.profileDraft.'+actorA]:raw});
  assert.equal(readProfileDraft(store,actorA),null,raw);
 }
});

test('oversized profiles are rejected before touching device storage',()=>{
 const store=storage();
 const huge=profile({bio:'界'.repeat(4000),niches:Array.from({length:20},()=> '界'.repeat(120))});
 assert.equal(profileWithinLimits(huge),false);
 assert(profileByteLength(huge)>16384);
 assert.throws(()=>writeProfileDraft(store,actorA,huge),/PROFILE_TOO_LARGE/);
 assert.equal(store.values.size,0);
});

test('profile comparison ignores cosmetic whitespace and array-only normalization',()=>{
 assert(sameProfile(profile({niches:[' markets ']}),profile({niches:['markets']})));
 assert(!sameProfile(profile(),profile({bio:'Different'})));
 assert.equal(sameProfile(cleanProfile({niches:['a',3,'b']}),cleanProfile({niches:['a','b']})),true);
});
