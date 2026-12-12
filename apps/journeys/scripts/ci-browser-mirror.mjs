import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {lstat,mkdir,readFile,realpath,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const targetPaths=['/etc/apt/apt-mirrors.txt','/etc/apt/sources.list','/etc/apt/sources.list.d/ubuntu.sources'];
const reason='CI_MIRROR_REQUIRES_OWNED_GITHUB_RUNNER';
export function assertCiRunner(platform,env){
 assert.equal(platform,'linux',reason);
 assert.equal(env.GITHUB_ACTIONS,'true',reason);
 assert.equal(env.KINNSO_CI_RUNNER_ENVIRONMENT,'github-hosted',reason);
 assert.equal(env.GITHUB_REPOSITORY?.toLowerCase(),'ynwaforever/kinnsoos',reason);
 for(const key of ['GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT'])assert.match(env[key]??'',/^[1-9][0-9]*$/,reason);
 assert.match(env.GITHUB_SHA??'',/^[0-9a-f]{40}$/,reason);
}
export function ubuntuRelease(text){
 const fields=Object.fromEntries(text.split(/\r?\n/).flatMap(line=>{const m=line.match(/^([A-Z_]+)=(.*)$/);return m?[[m[1],m[2].replace(/^"(.*)"$/,'$1')]]:[];}));
 const codename={'22.04':'jammy','24.04':'noble'}[fields.VERSION_ID];
 assert.ok(fields.ID==='ubuntu'&&codename&&fields.VERSION_CODENAME===codename,'CI_MIRROR_UNSUPPORTED_UBUNTU_IMAGE');
 return{id:fields.ID,version:fields.VERSION_ID,codename};
}
export function replaceAzureMirror(text){
 // Preserve suites, components, signing options, comments and every other host.
 return text.split('\n').map(line=>{
  const comment=line.indexOf('#'),body=comment<0?line:line.slice(0,comment),tail=comment<0?'':line.slice(comment);
  return body.replace(/(^|\s)https?:\/\/azure\.archive\.ubuntu\.com\/ubuntu(?=\/?(?:\s|$))/g,'$1https://archive.ubuntu.com/ubuntu')+tail;
 }).join('\n');
}
export function ubuntuPackageSource(rows){
 const modern=rows.find(row=>row.file===targetPaths[2]&&row.after.split(/\r?\n\s*\r?\n/).some(stanza=>
  !/^Enabled:\s*no\s*$/im.test(stanza)&&/^Types:[^\n]*\bdeb\b/im.test(stanza)&&/^URIs:\s*\S/im.test(stanza)));
 if(modern)return modern.file;
 const legacy=rows.find(row=>row.file===targetPaths[1]&&/^\s*deb\s+\S/m.test(row.after));
 assert.ok(legacy,'CI_MIRROR_UBUNTU_SOURCES_MISSING');
 return legacy.file;
}

const approvedInstallers=[
 ['npm','exec','playwright','install','--','--with-deps','chromium'],
 ['pnpm','--filter','@kinnso/e2e','e2e:install'],
];
function assertInstaller(command){
 assert.ok(approvedInstallers.some(args=>args.length===command.length&&args.every((arg,i)=>command[i]===arg)),'CI_MIRROR_UNKNOWN_INSTALLER');
}

export function withUbuntuSources(source,command,run){
 assert.ok(source===targetPaths[1]||source===targetPaths[2],'CI_MIRROR_UNKNOWN_SOURCE');
 assertInstaller(command);
 // Playwright invokes apt through sudo. A root-owned drop-in scopes its update
 // and install to the distribution source, preserving signing and cached vendor indexes.
 const config=String(run('sudo',['-n','mktemp','/etc/apt/apt.conf.d/99kinnso-browser-XXXXXXXX'],{encoding:'utf8'})).trim();
 assert.match(config,/^\/etc\/apt\/apt\.conf\.d\/99kinnso-browser-[0-9A-Za-z]{8}$/);
 try{
  const input='Dir::Etc::sourcelist "'+source+'";\nDir::Etc::sourceparts "-";\nAPT::Get::List-Cleanup "false";\n';
  run('sudo',['-n','tee',config],{input,stdio:['pipe','ignore','pipe']});
  run('sudo',['-n','chmod','0644',config],{stdio:'pipe'});
  run(command[0],command.slice(1),{stdio:'inherit'});
 }finally{
  run('sudo',['-n','rm','--',config],{stdio:'pipe'});
 }
}

async function prepare(){
 assertCiRunner(process.platform,process.env);
 const args=process.argv.slice(2),installer=args.slice(1);
 if(args.length){
  assert.equal(args[0],'--','CI_MIRROR_UNKNOWN_INSTALLER');
  assertInstaller(installer);
 }
 const distribution=ubuntuRelease(await readFile('/etc/os-release','utf8'));
 const sourceSha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 assert.equal(sourceSha,process.env.GITHUB_SHA,'CI_MIRROR_SOURCE_MISMATCH');
 const digest=value=>createHash('sha256').update(value).digest('hex');
 const rows=[];
 // Finish the complete target preflight before any privileged file write.
 for(const file of targetPaths){
  let stat;try{stat=await lstat(file);}catch(error){if(error.code==='ENOENT')continue;throw error;}
  assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===0,'CI_MIRROR_TARGET_NOT_ROOT_REGULAR_FILE');
  assert.equal(await realpath(file),file,'CI_MIRROR_TARGET_ALIAS');
  const before=await readFile(file,'utf8'),after=replaceAzureMirror(before);
  rows.push({file,before,after,applied:false});
 }
 assert.ok(rows.length,'CI_MIRROR_UBUNTU_SOURCES_MISSING');
 const receipt={version:1,sourceSha,runId:process.env.GITHUB_RUN_ID,runAttempt:process.env.GITHUB_RUN_ATTEMPT,
  environment:'owned GitHub-hosted Ubuntu runner only',distribution,status:'PREFLIGHT_COMPLETE',
  replacement:'Azure Ubuntu archive URI to official HTTPS Ubuntu archive; no suite/component/keyring/dependency changes',
  paths:rows.map(row=>({path:row.file,beforeSha256:digest(row.before),afterSha256:digest(row.after),changed:row.before!==row.after,applied:false}))};
 const out=fileURLToPath(new URL('../evidence/ci/browser-mirror.json',import.meta.url));await mkdir(path.dirname(out),{recursive:true});
 const save=()=>writeFile(out,JSON.stringify(receipt,null,2)+'\n');await save();
 try{
  for(const [index,row] of rows.entries()){
   if(row.before===row.after)continue;
   execFileSync('sudo',['-n','tee',row.file],{input:row.after,stdio:['pipe','ignore','pipe']});
   assert.equal(await readFile(row.file,'utf8'),row.after,'CI_MIRROR_WRITE_VERIFICATION_FAILED');
   row.applied=true;receipt.paths[index].applied=true;await save();
  }
  receipt.status=rows.some(row=>row.applied)?'APPLIED_OFFICIAL_MIRROR':'UNCHANGED_NO_AZURE_MIRROR';
  if(installer.length){
   receipt.browserPackageSource=ubuntuPackageSource(rows);
   await save();
   withUbuntuSources(receipt.browserPackageSource,installer,execFileSync);
  }
 }catch(error){receipt.status='FAILED';receipt.failureType=error.name;throw error;}finally{await save();}
 console.log(JSON.stringify(receipt));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{await prepare();}catch(error){console.error('CI browser mirror preflight failed: '+error.message);process.exitCode=1;}
}
