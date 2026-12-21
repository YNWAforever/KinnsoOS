import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export const pilot = 'kinnsoos-pilot-20261013';
export function targetEnv(project = pilot) {
 return {KINNSO_TEST_TARGET:'local',KINNSO_TEST_PROJECT:project,KINNSO_TEST_API_ORIGIN:'http://127.0.0.1:58421',
  KINNSO_TEST_DB_CONTAINER:'supabase_db_'+project,SUPABASE_URL:'http://127.0.0.1:58421'};
}
export function runtimeFixture(project = pilot, {
 apiPort = '58421', dbPort = null, dockerHost = 'unix:///var/run/docker.sock', auxiliaryOwners = {},
} = {}) {
 const network='supabase_network_'+project;
 const containers=['db','kong','rest','auth'].map((kind,index)=>({
  Id:String(index+1).repeat(64),Name:'/supabase_'+kind+'_'+project,State:{Running:true,Health:{Status:'healthy'}},
  Config:{Labels:{'com.supabase.cli.project':project,'com.docker.compose.project':project},Env:
   kind==='kong'?['KONG_DECLARATIVE_CONFIG=/home/kong/kong.yml']:
   kind==='rest'?['PGRST_DB_URI=postgresql://role:secret@supabase_db_'+project+':5432/postgres']:
   kind==='auth'?['GOTRUE_DB_DATABASE_URL=postgresql://role:secret@supabase_db_'+project+':5432/postgres']:[]},
  NetworkSettings:{Networks:{[network]:{NetworkID:'a'.repeat(64)}},Ports:
   kind==='kong'?{'8000/tcp':[{HostIp:'0.0.0.0',HostPort:apiPort}]}:
   kind==='db'&&dbPort?{'5432/tcp':[{HostIp:'0.0.0.0',HostPort:dbPort}]}:{}},
  Mounts:kind==='db'?[{Type:'volume',Name:'supabase_db_'+project,Destination:'/var/lib/postgresql/data'}]:[],
 }));
 let config=`services:
  - name: auth-v1
    url: http://supabase_auth_${project}:9999/
    routes:
      - name: auth-v1-all
        paths:
          - /auth/v1/
  - name: rest-v1
    url: http://supabase_rest_${project}:3000/
    routes:
      - name: rest-v1-all
        paths:
          - /rest/v1/
`;
 let owners=containers[1].Id+' supabase_kong_'+project+'\n';
 const auxiliary={'59620':'','59623':'','59624':'','59627':'','59629':'',...auxiliaryOwners};
 const resources={
  network:{Name:network,Id:'a'.repeat(64),Scope:'local',Driver:'bridge',Labels:{...containers[0].Config.Labels}},
  volume:{Name:'supabase_db_'+project,Scope:'local',Driver:'local',Labels:{...containers[0].Config.Labels}},
 };
 const calls=[];
 const run=(command,args)=>{
  calls.push([command,...args]);
  if(command!=='docker')throw Error('Unexpected command');
  if(args[0]==='context')return dockerHost;
  if(args[0]==='--host')args=args.slice(2);
  if(args[0]==='inspect')return JSON.stringify(containers);
  if(args[0]==='network'||args[0]==='volume')return JSON.stringify([resources[args[0]]]);
  if(args[0]==='ps'){
   const published=args.find(arg=>arg.startsWith('publish='))?.slice('publish='.length);
   if(published&&dbPort&&published===dbPort&&apiPort!==dbPort)return containers[0].Id+' supabase_db_'+project+'\n';
   if(published&&Object.hasOwn(auxiliary,published))return auxiliary[published];
   return owners;
  }
  if(args[0]==='exec')return config;
  throw Error('Unexpected Docker action');
 };
 return {containers,resources,run,calls,setConfig:value=>{config=value},config:()=>config,setOwners:value=>{owners=value}};
}

export function rehearsalFixture({
  project = 'kinnsoos-rehearsal-0123456789ab',
  purpose = 'December 15 Journeys traveller pilot local connected tests',
  mutateMarker = marker => marker,
  origin = 'http://127.0.0.1:59421',
} = {}) {
 const root=mkdtempSync(join(tmpdir(),'kinnso-rehearsal-guard-'));
 const dir=join(root,'.local-private','rehearsals',project);
 mkdirSync(dir,{recursive:true});
 const marker=mutateMarker({workdir:dir,project,repository:root,purpose});
 writeFileSync(join(dir,'OWNER.json'),JSON.stringify(marker));
 const env={KINNSO_TEST_TARGET:'local',KINNSO_TEST_PROJECT:project,
  KINNSO_TEST_API_ORIGIN:origin,KINNSO_TEST_DB_CONTAINER:'supabase_db_'+project,
  KINNSO_TEST_REHEARSAL_DIR:dir,SUPABASE_URL:origin,KINNSO_SUPABASE_URL:origin,
  NEXT_PUBLIC_SUPABASE_URL:origin,KINNSO_APPROVED_SUPABASE_ORIGIN:origin,
  KINNSO_LEGACY_AUTH_ORIGIN:origin};
 return {root,dir,env,cleanup:()=>rmSync(root,{recursive:true,force:true})};
}

export function integrationFixture({
  project = 'kinnsoos-integration-0123456789ab',
  purpose = 'December 21 Journeys integration and internal dogfooding',
  mutateMarker = marker => marker,
  origin = 'http://127.0.0.1:59621',
} = {}) {
 const root=mkdtempSync(join(tmpdir(),'kinnso-integration-guard-'));
 const dir=join(root,'.local-private','rehearsals',project);
 mkdirSync(dir,{recursive:true});
 const marker=mutateMarker({workdir:dir,project,repository:root,purpose});
 writeFileSync(join(dir,'OWNER.json'),JSON.stringify(marker));
 const env={KINNSO_TEST_TARGET:'local',KINNSO_TEST_PROJECT:project,
  KINNSO_TEST_API_ORIGIN:origin,KINNSO_TEST_DB_CONTAINER:'supabase_db_'+project,
  KINNSO_TEST_REHEARSAL_DIR:dir,SUPABASE_URL:origin,KINNSO_SUPABASE_URL:origin,
  NEXT_PUBLIC_SUPABASE_URL:origin,KINNSO_APPROVED_SUPABASE_ORIGIN:origin,
  KINNSO_LEGACY_AUTH_ORIGIN:origin};
 return {root,dir,env,cleanup:()=>rmSync(root,{recursive:true,force:true})};
}
