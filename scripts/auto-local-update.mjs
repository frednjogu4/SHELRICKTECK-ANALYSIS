#!/usr/bin/env node
// Automatic local updates: detect → download → verify → back up → install → health-check → roll back on failure.
// Installs only while every local service is stopped (at app launch, or while the app is closed).
// Never restarts services/MT5, changes execution permission, resets STOP or touches broker accounts.
import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync,writeSync,mkdirSync,openSync,closeSync,unlinkSync,readdirSync,renameSync,rmSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {runLocalUpdate,validateAurumRoot,verifyReleaseTree,downloadFile,extractZipCrossPlatform,isPreservedRel} from './local-updater.mjs';
import {readSettings,readState,patchState,appendHistory,checkDue,redact,installedIdentity,runLockPath,runLockState,STALE_LOCK_MS} from '../server/lib/updatestore.js';
export {installedIdentity,STALE_LOCK_MS};
import {sha256,fileSha256,sha256Manifest,checkSha256Manifest,verifyAgainstGitTree,policyScan,compatibilityProblems} from './lib/update-verify.mjs';
import {snapshotRuntimeData,findPython} from './lib/update-backup.mjs';
import {sandboxHealth,frontendMarkers} from './lib/update-health.mjs';
const REPO='frednjogu4/SHELRICKTECK-ANALYSIS';
const SHA=/^[a-f0-9]{7,40}$/;
export const VERIFICATION_SCHEMA='shelricktech-update-verification-v1';

export function releaseDecision({installed,candidate,comparison,ciPassed,busy}) {
 if(!SHA.test(installed||'')||!/^[a-f0-9]{40}$/.test(candidate||''))return 'UNVERIFIED_IDENTITY';
 if(installed===candidate)return 'CURRENT';
 if(comparison!=='ahead')return 'NO_VERIFIED_FORWARD_UPDATE';
 if(!ciPassed)return 'WAITING_FOR_CI';
 if(busy!==false)return 'DEFERRED_SERVICES_RUNNING_OR_UNKNOWN';
 return 'APPLY';
}
async function github(path){
 const r=await fetch(`https://api.github.com/repos/${REPO}/${path}`,{headers:{Accept:'application/vnd.github+json','User-Agent':'Shelricktech-safe-updater'},signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw new Error('Release metadata unavailable; installation unchanged');return r.json();
}
export function localServicesBusy(){
 if(process.platform!=='win32')return true;
 // Failure to inspect is busy, not permission to replace a running service.
 const ps="$ErrorActionPreference='Stop'; $ports=@(8788,8787,4100); $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $ports -contains $_.LocalPort }); $services=@(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.CommandLine -match 'mt5_bridge\\.py|server[\\\\/]server\\.js' }); if ($listeners.Count -gt 0 -or $services.Count -gt 0) { 'BUSY' } else { 'IDLE' }";
 const r=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',ps],{encoding:'utf8',timeout:20000,windowsHide:false});
 return r.status!==0||r.stdout.trim()!=='IDLE';
}

const stagedRoot=root=>join(root,'updates','staged');
const short=s=>String(s||'').slice(0,12);
function findTree(extractDir){
 const tops=readdirSync(extractDir,{withFileTypes:true}).filter(d=>d.isDirectory());
 if(tops.length===1&&existsSync(join(extractDir,tops[0].name,'bridge','app.html')))return join(extractDir,tops[0].name);
 if(existsSync(join(extractDir,'bridge','app.html')))return extractDir;
 throw new Error('Archive layout not recognised (no bridge/app.html)');
}

/**
 * Download the SHA-pinned archive and verify it completely (nothing in it is run).
 * Result is kept in updates/staged/<sha>/ (verification.json + extracted tree).
 */
export async function stageRelease({root,sha,get=github,download=downloadFile,now=()=>new Date()}){
 if(!/^[a-f0-9]{40}$/.test(sha||''))throw new Error('UNVERIFIED_IDENTITY');
 const dir=join(stagedRoot(root),sha),vPath=join(dir,'verification.json'),treeHome=join(dir,'extract');
 if(existsSync(vPath)){
  try{
   const v=JSON.parse(readFileSync(vPath,'utf8'));
   if(v.schema===VERIFICATION_SCHEMA&&v.sha===sha){
    if(!v.ok)return {verification:v,treeDir:null,reused:true};
    const treeDir=findTree(treeHome);
    if(checkSha256Manifest(treeDir,v.files).length===0)return {verification:v,treeDir,reused:true};
   }
  }catch{/* re-stage below */}
 }
 mkdirSync(stagedRoot(root),{recursive:true});
 for(const old of readdirSync(stagedRoot(root)))rmSync(join(stagedRoot(root),old),{recursive:true,force:true});
 mkdirSync(dir,{recursive:true});
 const zip=join(dir,'release.zip');
 await download(`https://codeload.github.com/${REPO}/zip/${sha}`,zip);
 const bytes=readFileSync(zip);
 const archiveSha256=sha256(bytes);
 // Fetched outside the verdict below: a network fault must not be cached as a rejected package.
 const listing=await get(`git/trees/${sha}?recursive=1`);
 const v={schema:VERIFICATION_SCHEMA,sha,archiveSha256,archiveBytes:bytes.length,verifiedAt:now().toISOString(),buildId:null,version:null,builtAt:null,problems:[],findings:[],compatibility:[],files:{},fileCount:0,ok:false};
 let treeDir=null;
 try{
  extractZipCrossPlatform(zip,treeHome);
  if(sha256(readFileSync(zip))!==archiveSha256)throw new Error('archive changed while being extracted');
  treeDir=findTree(treeHome);
  const m=verifyReleaseTree(treeDir);
  v.buildId=String(m.id);v.version=m.version||null;v.builtAt=m.builtAt||null;
  v.problems=verifyAgainstGitTree(treeDir,listing);
  v.findings=policyScan(root,treeDir);
  v.compatibility=compatibilityProblems(root,treeDir);
  v.files=sha256Manifest(treeDir);v.fileCount=Object.keys(v.files).length;
 }catch(e){v.problems=[...v.problems,redact(e.message)];}
 v.ok=v.problems.length===0&&v.findings.length===0&&v.compatibility.length===0&&!!v.buildId;
 rmSync(zip,{force:true});
 if(!v.ok){rmSync(treeHome,{recursive:true,force:true});treeDir=null;}
 writeFileSync(vPath,JSON.stringify(v,null,1)+'\n');
 return {verification:v,treeDir,reused:false};
}

export function verificationSummary(v){
 if(!v)return 'not verified';
 const parts=[...v.problems.map(p=>'content: '+p),...v.findings.map(f=>`policy ${f.rule}: ${f.file} (${f.detail})`),...v.compatibility.map(c=>'compatibility: '+c)];
 return parts.length?parts.slice(0,6).join('; '):`${v.fileCount} files match GitHub commit ${short(v.sha)}; archive SHA-256 ${v.archiveSha256.slice(0,16)}…`;
}
const failedChecks=h=>(h?.checks||[]).filter(c=>c.critical&&!c.ok).map(c=>`${c.label}: ${c.detail}`).join('; ');

/**
 * Install a staged, verified release with verified backup, sandbox health
 * checks before and after, automatic rollback, and verification of the restore.
 */
export async function verifiedInstall({targetRoot,sha,get=github,inspectListeners=async()=>[],stage=stageRelease,health=sandboxHealth,backupData=snapshotRuntimeData,python,update=runLocalUpdate}={}){
 const root=resolve(targetRoot);
 let staged;
 try{staged=await stage({root,sha,get});}catch(e){return {ok:false,rolledBack:false,phase:'download',status:'DOWNLOAD_FAILED',error:redact(e.message)};}
 const v=staged.verification;
 if(!v.ok||!staged.treeDir)return {ok:false,rolledBack:false,phase:'verification',status:'REJECTED_VERIFICATION',error:verificationSummary(v),verification:v};
 const tamper=checkSha256Manifest(staged.treeDir,v.files);
 if(tamper.length)return {ok:false,rolledBack:false,phase:'verification',status:'REJECTED_VERIFICATION',error:'staged files changed after verification: '+tamper.slice(0,3).join('; '),verification:v};
 const py=python===undefined?findPython(root):python;
 const markers=frontendMarkers(root);
 const previous=installedIdentity(root);
 let backup=null,preHealth=null,postHealth=null,phase='backup';
 let result;
 try{
  result=await update({targetRoot:root,source:staged.treeDir,skipRestart:true,inspectListeners,
   afterBackup:async({backupDir})=>{
    phase='backup';
    backup=backupData(root,backupDir,{python:py});
    writeFileSync(join(backupDir,'update-record.json'),JSON.stringify({schema:'shelricktech-update-backup-v1',createdAt:new Date().toISOString(),previous,next:{sha,buildId:v.buildId,version:v.version},
     code:'files/ (SHA-256 verified copies of every file the update replaces)',data:backup.groups.map(g=>({name:g.name,source:g.source,files:g.files,manifestSha256:g.manifestSha256,verified:g.verified})),
     credentials:'not copied; never written by the updater; SHA-256 compared before and after installation'},null,1)+'\n');
    phase='pre-install health';
    preHealth=await health({installRoot:root,codeRoot:staged.treeDir,expectedBuildId:v.buildId,markers,backup,python:py});
    if(!preHealth.ok)throw new Error('PRE_INSTALL_HEALTH_FAILED: '+failedChecks(preHealth));
    phase='install';
   },
   postInstallVerify:async()=>{
    phase='post-install verification';
    const mismatch=checkSha256Manifest(root,v.files,{exact:false});
    if(mismatch.length)throw new Error('INSTALLED_FILES_MISMATCH: '+mismatch.slice(0,3).join('; '));
    postHealth=await health({installRoot:root,codeRoot:root,expectedBuildId:v.buildId,markers,backup,python:py});
    if(!postHealth.ok)throw new Error('POST_INSTALL_HEALTH_FAILED: '+failedChecks(postHealth));
   }});
 }catch(e){
  // Thrown during install/verification means the automatic restore itself failed.
  if(phase==='install'||phase==='post-install verification')return {ok:false,rolledBack:false,phase,status:'ROLLBACK_NEEDS_ATTENTION',error:redact('ROLLBACK_FAILED: '+e.message),verification:v,backup,preHealth,postHealth};
  // Raised before any installed file was replaced (backup / pre-install checks / idle recheck).
  return {ok:false,rolledBack:false,phase,status:phase==='backup'?'BACKUP_FAILED':'NOT_INSTALLED',error:redact(e.message),verification:v,backup,preHealth};
 }
 if(result.ok)return {...result,status:'INSTALLED',verification:v,backup,preHealth,postHealth};
 // Rolled back: verify the restored installation the same way.
 let restoredHealth=null;
 const restoreProblems=verifyRestored(root,result.backupDir,result.restoredBuildId);
 try{restoredHealth=await health({installRoot:root,codeRoot:root,expectedBuildId:result.restoredBuildId,markers,backup,python:py});}catch(e){restoredHealth={ok:false,checks:[{id:'restore',label:'Restored build',ok:false,critical:true,detail:redact(e.message)}]};}
 return {...result,phase,status:restoredHealth.ok&&restoreProblems.length===0?'ROLLED_BACK':'ROLLBACK_NEEDS_ATTENTION',restoreProblems,verification:v,backup,preHealth,postHealth,restoredHealth};
}

/** Independent check of a rollback: every backed-up file is back byte-for-byte, files the update added are gone, and the previous build id is on disk. */
export function verifyRestored(root,backupDir,expectedBuildId){
 const problems=[];
 let m;try{m=JSON.parse(readFileSync(join(backupDir,'backup-manifest.json'),'utf8'));}catch{return ['backup manifest unreadable'];}
 for(const [rel,want] of Object.entries(m.sha256ByRelPath||{})){
  if(isPreservedRel(rel))continue;
  let got=null;try{got=fileSha256(join(root,...rel.split('/')));}catch{}
  if(got!==want)problems.push(`${rel} differs from the backup`);
 }
 for(const rel of m.addedIfApplied||[]){if(!isPreservedRel(rel)&&existsSync(join(root,...rel.split('/'))))problems.push(`${rel} (added by the update) is still present`);}
 let id=null;try{id=JSON.parse(readFileSync(join(root,'bridge','pwa','build.json'),'utf8')).id;}catch{}
 if(expectedBuildId&&expectedBuildId!=='none'&&id!==expectedBuildId)problems.push(`build id on disk is ${id||'missing'}, expected ${expectedBuildId}`);
 return problems.slice(0,20);
}

/** Exclusive run lock. A lock whose run was killed or crashed (see runLockState) is replaced. */
function lockOrNull(root,nowMs=Date.now()){
 mkdirSync(join(root,'logs'),{recursive:true});
 const path=runLockPath(root);
 const take=()=>{const fd=openSync(path,'wx');try{writeSync(fd,JSON.stringify({pid:process.pid,at:new Date(nowMs).toISOString()}));}catch{}return fd;};
 try{return {fd:take(),stale:null};}catch{}
 const old=runLockState(root,nowMs);
 if(old.state!=='abandoned')return null;
 // Move it aside first: two runs starting together must not both replace it. A lock that
 // another run has just written is put back.
 const aside=`${path}.abandoned-${process.pid}`;
 try{
  renameSync(path,aside);
  if(readFileSync(aside,'utf8')!==old.raw){renameSync(aside,path);return null;}
  rmSync(aside,{force:true});
  return {fd:take(),stale:old.reason};
 }catch{return null;}
}
/** Do not retry automatically a release that already failed verification or was rolled back; a newer release, or Check now, retries. */
const NO_AUTO_RETRY=new Set(['REJECTED_VERIFICATION','ROLLED_BACK','ROLLBACK_NEEDS_ATTENTION','INSTALL_FAILED']);

export async function automaticUpdate({targetRoot,get=github,busy=localServicesBusy,update=verifiedInstall,stage=stageRelease,mode='now',now=()=>new Date()}={}){
 const root=resolve(targetRoot);if(!validateAurumRoot(root))throw new Error('Invalid local installation');
 const settings=readSettings(root),state=readState(root);
 if(mode!=='now'&&!settings.autoCheck)return {status:'AUTOMATIC_UPDATES_OFF'};
 if(!checkDue(settings,state,mode,now().getTime()))return {status:'NOT_DUE'};
 const held=lockOrNull(root,now().getTime());if(held===null)return {status:'ALREADY_RUNNING_OR_STALE_LOCK'};
 const fd=held.fd,lock=runLockPath(root);
 if(held.stale)appendHistory(root,{event:'STALE_LOCK_CLEARED',status:'OK',detail:`a previous update run stopped without releasing its lock (${held.stale})`},now());
 const at=()=>now().toISOString();
 const check=(status,extra={})=>{patchState(root,{lastCheckAt:at(),lastCheck:{status,mode,...extra}});return {status,...extra};};
 try{
  const id=installedIdentity(root);
  const installed={sha:id.sha,buildId:id.buildId,version:id.version};
  if(!SHA.test(id.sha||''))return check('UNVERIFIED_IDENTITY',{installed});
  let head,candidate;
  try{head=await get('commits/main');candidate=head.sha;}catch(e){return check('CHECK_FAILED',{installed,error:redact(e.message)});}
  if(!/^[a-f0-9]{40}$/.test(candidate||''))return check('UNVERIFIED_IDENTITY',{installed});
  if(id.sha===candidate)return check('CURRENT',{installed});
  let comparison,runs;
  try{comparison=await get(`compare/${id.sha}...${candidate}`);}catch(e){return check('CHECK_FAILED',{installed,error:redact(e.message)});}
  if(comparison.status!=='ahead')return check('NO_VERIFIED_FORWARD_UPDATE',{installed,candidate:{sha:candidate},comparison:String(comparison.status||'unknown')});
  try{runs=await get('actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=10');}catch(e){return check('CHECK_FAILED',{installed,error:redact(e.message)});}
  const ciPassed=runs.workflow_runs?.some(r=>r.head_sha===candidate&&r.conclusion==='success'&&r.event==='push'&&r.head_branch==='main')===true;
  const cand={sha:candidate,commits:Number(comparison.ahead_by)||null};
  if(state.announced!==candidate){appendHistory(root,{event:'UPDATE_AVAILABLE',status:ciPassed?'CI_PASSED':'WAITING_FOR_CI',from:short(id.sha),to:short(candidate),detail:`GitHub main is ${cand.commits??'some'} commit(s) ahead of the installed build`},now());patchState(root,{announced:candidate});}
  const status=releaseDecision({installed:id.sha,candidate,comparison:comparison.status,ciPassed,busy:ciPassed?await busy():true});
  if(status==='WAITING_FOR_CI')return check(status,{installed,candidate:cand});
  const stageOnly=async(reason)=>{
   // Launch checks never download while services run (keeps startup fast); scheduled/manual runs stage it.
   if(!settings.autoDownload||!stage||mode==='launch')return check(reason,{installed,candidate:cand});
   let s;
   try{s=await stage({root,sha:candidate,get});}catch(e){appendHistory(root,{event:'DOWNLOAD_FAILED',status:'FAILED',to:short(candidate),detail:e.message},now());return check(reason,{installed,candidate:cand,stageError:redact(e.message)});}
   const v=s.verification;
   if(!s.reused)appendHistory(root,{event:v.ok?'VERIFIED_AND_STAGED':'PACKAGE_REJECTED',status:v.ok?'OK':'REJECTED',to:short(candidate),detail:verificationSummary(v)},now());
   patchState(root,{staged:{sha:candidate,buildId:v.buildId,version:v.version,ok:v.ok,verifiedAt:v.verifiedAt,archiveSha256:v.archiveSha256,summary:verificationSummary(v)}});
   return check(reason,{installed,candidate:{...cand,buildId:v.buildId,version:v.version},staged:v.ok});
  };
  if(status==='DEFERRED_SERVICES_RUNNING_OR_UNKNOWN')return await stageOnly(status);
  if(!settings.autoInstall)return await stageOnly('AUTO_INSTALL_OFF');
  const prior=state.lastInstall;
  if(mode!=='now'&&prior&&prior.to?.sha===candidate&&NO_AUTO_RETRY.has(prior.status))return check('PREVIOUS_ATTEMPT_FAILED',{installed,candidate:cand,previous:prior.status});
  check('INSTALLING',{installed,candidate:cand});
  appendHistory(root,{event:'INSTALL_STARTED',status:'STARTED',from:short(id.sha),to:short(candidate),detail:`mode ${mode}`},now());
  const result=await update({targetRoot:root,source:`https://codeload.github.com/${REPO}/zip/${candidate}`,sha:candidate,get,skipRestart:true,
   inspectListeners:async()=>{if(await busy())throw new Error('Services started during update check; safely deferred');return [];}});
  // Nothing was installed or judged, so this is not a failed release: the next check tries again.
  if(result?.status==='DOWNLOAD_FAILED'){
   appendHistory(root,{event:'DOWNLOAD_FAILED',status:'FAILED',from:short(id.sha),to:short(candidate),detail:result.error},now());
   return check('DOWNLOAD_FAILED',{installed,candidate:cand,error:result.error});
  }
  const checks=[...(result?.postHealth?.checks||result?.preHealth?.checks||[])];
  if(!result||!result.ok){
   const st=result?.status||(result?.rolledBack?'ROLLED_BACK':'INSTALL_FAILED');
   appendHistory(root,{event:st==='REJECTED_VERIFICATION'?'PACKAGE_REJECTED':result?.rolledBack?'ROLLED_BACK':'INSTALL_FAILED',status:st,from:short(id.sha),to:short(candidate),detail:result?.error||'updater reported failure',backupDir:result?.backupDir,checks:result?.restoredHealth?.checks||checks},now());
   patchState(root,{lastInstall:{status:st,at:at(),from:installed,to:cand,phase:result?.phase||null,error:redact(result?.error||'failed'),backupDir:result?.backupDir||null,checks:checks.slice(0,30)},lastCheck:{status:st,mode,installed,candidate:cand}});
   throw Object.assign(new Error('Automatic update failed; inspect local updater rollback log'),{result});
  }
  writeFileSync(join(root,'logs','auto-update-receipt.json'),JSON.stringify({sha:candidate,uiBuild:result.activeBuildId,appliedAt:at()})+'\n');
  const backupInfo=result.backup?{dir:result.backupDir,at:at(),previousBuildId:result.previousBuildId||id.buildId,previousSha:id.sha,verified:true,data:result.backup.groups.map(g=>({name:g.name,files:g.files,manifestSha256:g.manifestSha256}))}:{dir:result.backupDir||null,at:at(),previousBuildId:result.previousBuildId||id.buildId,previousSha:id.sha,verified:true};
  appendHistory(root,{event:'INSTALLED',status:'OK',from:short(id.sha),to:short(candidate),detail:`build ${result.activeBuildId}; ${result.changedCount??'?'} file(s) changed; all critical health checks passed`,backupDir:result.backupDir,checks},now());
  patchState(root,{lastSuccessAt:at(),lastInstall:{status:'INSTALLED',at:at(),from:installed,to:{...cand,buildId:result.activeBuildId},backupDir:result.backupDir||null,checks:checks.slice(0,30)},lastBackup:backupInfo,
   rollback:result.backupDir?{available:true,backupDir:result.backupDir,previousBuildId:backupInfo.previousBuildId,previousSha:id.sha}:null,staged:null,lastCheck:{status:'INSTALLED',mode,installed:{sha:candidate,buildId:result.activeBuildId},candidate:null}});
  return {status:'APPLIED_NO_SERVICES_RESTARTED',sha:candidate,buildId:result.activeBuildId};
 }finally{closeSync(fd);unlinkSync(lock);}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const arg=n=>{const i=process.argv.indexOf(n);return i>=0?process.argv[i+1]:undefined;};
 const root=arg('--target')||resolve(dirname(fileURLToPath(import.meta.url)),'..');
 const mode=['scheduled','launch','now'].includes(arg('--mode'))?arg('--mode'):'scheduled';
 const say=m=>{if(mode==='launch')console.log('[updates] '+m);};
 const TEXT={CURRENT:'This installation is up to date.',APPLIED_NO_SERVICES_RESTARTED:'A verified update was installed and passed every health check.',NOT_DUE:'Not due yet.',AUTOMATIC_UPDATES_OFF:'Automatic updates are switched off (Settings - System updates).',
  WAITING_FOR_CI:'A newer release exists but its tests have not passed yet.',DEFERRED_SERVICES_RUNNING_OR_UNKNOWN:'Local services are running; a verified update installs the next time the app starts.',AUTO_INSTALL_OFF:'An update is available; automatic installation is off.',
  CHECK_FAILED:'Could not reach GitHub; nothing changed.',DOWNLOAD_FAILED:'The update could not be downloaded completely; nothing changed. The current version starts now and the next start tries again.',PREVIOUS_ATTEMPT_FAILED:'This release already failed once and is not retried automatically (Settings - System updates - Check now retries).',NO_VERIFIED_FORWARD_UPDATE:'No verified newer release (never downgrades).',ALREADY_RUNNING_OR_STALE_LOCK:'Another update run holds logs/auto-update.lock.',UNVERIFIED_IDENTITY:'Installed build identity is unknown; automatic updates are paused.'};
 if(mode==='launch')say('Checking for a verified update before starting...');
 // Launch mode exit codes: 0 = start the services as they are; 10 = installation files changed
 // (or a background run just finished), so START_ALL_LOCAL.bat restarts itself before starting anything.
 const RESTART=10;
 const waitForBackgroundRun=async()=>{
  // An abandoned lock is still here only when it could not be replaced: start the app instead of restarting in a loop.
  if(runLockState(root).state==='abandoned')return false;
  say('A background update is running; waiting for it to finish before starting...');
  const until=Date.now()+15*60_000;
  while(runLockState(root).state==='held'&&Date.now()<until)await new Promise(r=>setTimeout(r,2000));
  return runLockState(root).state!=='held';
 };
 automaticUpdate({targetRoot:root,mode}).then(async r=>{
  say(TEXT[r.status]||r.status);console.log(JSON.stringify(r));
  if(mode!=='launch')return;
  if(r.status==='APPLIED_NO_SERVICES_RESTARTED'){process.exitCode=RESTART;return;}
  if(r.status==='ALREADY_RUNNING_OR_STALE_LOCK'&&await waitForBackgroundRun())process.exitCode=RESTART;
 }).catch(e=>{const r=e.result;say(r?.rolledBack?`The update failed (${r.phase}) and was rolled back to ${r.restoredBuildId}. Your data was not changed. Details: Settings - System updates.`:`The update did not install (${r?.status||'error'}). The current version keeps running. Details: Settings - System updates.`);
   console.error('Automatic update deferred/failed; current services and private data were not intentionally changed. Check logs/local-update-*.log.');
   process.exitCode=mode==='launch'?(r&&(r.rolledBack||['ROLLBACK_NEEDS_ATTENTION','INSTALL_FAILED'].includes(r.status))?RESTART:0):1;});
}
