import test from 'node:test';import assert from 'node:assert/strict';import {testTargetConfiguration,verifyTestTarget} from '../scripts/verify-test-target.mjs';
import {rehearsalFixture,runtimeFixture} from './helpers/target-runtime.mjs';
test('configured test label cannot authorize a different actual database URL',()=>{const env={KINNSO_TEST_TARGET:'local',KINNSO_TEST_PROJECT:'kinnsoos-b1-20261002',KINNSO_TEST_API_ORIGIN:'http://127.0.0.1:58421',KINNSO_TEST_DB_CONTAINER:'supabase_db_kinnsoos-b1-20261002',SUPABASE_URL:'https://unknown.supabase.co'};assert.throws(()=>verifyTestTarget(env));assert.equal(verifyTestTarget({...env,SUPABASE_URL:env.KINNSO_TEST_API_ORIGIN},runtimeFixture(env.KINNSO_TEST_PROJECT).run).environment,'local')});

test('the named pilot target is accepted only with its exact container and original loopback binding',()=>{
 const env={KINNSO_TEST_TARGET:'local',KINNSO_TEST_PROJECT:'kinnsoos-pilot-20261013',KINNSO_TEST_API_ORIGIN:'http://127.0.0.1:58421',KINNSO_TEST_DB_CONTAINER:'supabase_db_kinnsoos-pilot-20261013',SUPABASE_URL:'http://127.0.0.1:58421'};
 assert.equal(verifyTestTarget(env,runtimeFixture().run).projectRef,env.KINNSO_TEST_PROJECT);
 for(const change of [{KINNSO_TEST_DB_CONTAINER:'supabase_db_kinnsoos-b1-20261002'},{KINNSO_TEST_TARGET:'hosted'},{SUPABASE_URL:'https://production.supabase.co'},{KINNSO_SUPABASE_URL:'https://production.supabase.co'},{KINNSO_TEST_API_ORIGIN:'http://127.0.0.1:58422'},{KINNSO_TEST_PROJECT:'unrelated-local-project'}])assert.throws(()=>verifyTestTarget({...env,...change}));
});

test('the candidate-specific public integration stack is accepted only on its exact loopback ports',()=>{
 const env={KINNSO_TEST_TARGET:'local',KINNSO_TEST_PROJECT:'kinnsoos-public-it-20261106',KINNSO_TEST_API_ORIGIN:'http://127.0.0.1:59721',KINNSO_TEST_DB_CONTAINER:'supabase_db_kinnsoos-public-it-20261106',SUPABASE_URL:'http://127.0.0.1:59721',KINNSO_SUPABASE_URL:'http://127.0.0.1:59721',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:59721',KINNSO_APPROVED_SUPABASE_ORIGIN:'http://127.0.0.1:59721',KINNSO_LEGACY_AUTH_ORIGIN:'http://127.0.0.1:59721'};
 assert.equal(testTargetConfiguration(env).projectRef,env.KINNSO_TEST_PROJECT);
 for(const change of [{KINNSO_TEST_PROJECT:'kinnsoos-public-it'},{KINNSO_TEST_API_ORIGIN:'http://127.0.0.1:59722'},{KINNSO_TEST_DB_CONTAINER:'supabase_db_kinnsoos-pilot-20261013'},{NEXT_PUBLIC_SUPABASE_URL:'https://production.supabase.co'}])assert.throws(()=>testTargetConfiguration({...env,...change}));
});

test('named rehearsals are accepted only with the worktree owner marker and exact loopback origin',()=>{
 const f=rehearsalFixture();
 try{
  assert.equal(testTargetConfiguration(f.env,{worktreeRoot:f.root,ambientEnv:{}}).projectRef,f.env.KINNSO_TEST_PROJECT);
  assert.throws(()=>testTargetConfiguration(f.env,{worktreeRoot:f.root,ambientEnv:{DOCKER_CONFIG:'elsewhere'}}),/BLOCKED/);
  for(const change of [
   {KINNSO_TEST_REHEARSAL_DIR:undefined},
   {KINNSO_TEST_REHEARSAL_DIR:f.root},
   {KINNSO_TEST_API_ORIGIN:'http://127.0.0.1:58421',SUPABASE_URL:'http://127.0.0.1:58421'},
   {KINNSO_TEST_API_ORIGIN:'http://127.0.0.1:59422',SUPABASE_URL:'http://127.0.0.1:59422'},
   {KINNSO_TEST_PROJECT:'kinnsoos-rehearsal-test',KINNSO_TEST_DB_CONTAINER:'supabase_db_kinnsoos-rehearsal-test'},
   {KINNSO_TEST_PROJECT:'kinnsoos-rehearsal-c8e12a44e63g',KINNSO_TEST_DB_CONTAINER:'supabase_db_kinnsoos-rehearsal-c8e12a44e63g'},
   {KINNSO_TEST_TARGET:'hosted'},
   {DOCKER_HOST:'tcp://remote.example:2376'},
   {DOCKER_CONTEXT:'remote'},
   {DOCKER_TLS_VERIFY:'1'},
   {DOCKER_CONFIG:'elsewhere'},
  ])assert.throws(()=>testTargetConfiguration({...f.env,...change},{worktreeRoot:f.root,ambientEnv:{}}),/BLOCKED/);
  for(const mutateMarker of [
   marker=>({...marker,project:'kinnsoos-rehearsal-000000000000'}),
   marker=>({...marker,workdir:f.dir+'\\other'}),
   marker=>({...marker,repository:f.root+'\\other'}),
   marker=>({...marker,purpose:'other rehearsal'}),
   marker=>({...marker,extra:true}),
  ]){
   const invalid=rehearsalFixture({mutateMarker});
   try{assert.throws(()=>testTargetConfiguration(invalid.env,{worktreeRoot:invalid.root,ambientEnv:{}}),/BLOCKED/)}
   finally{invalid.cleanup()}
  }
 }finally{f.cleanup()}
});
