#!/usr/bin/env node
// Windows scheduled, read-only release discovery; apply only with local services stopped.
// Never restarts services/MT5, changes execution permission or resets STOP.
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,openSync,closeSync,unlinkSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {runLocalUpdate,validateAurumRoot} from './local-updater.mjs';
const REPO='frednjogu4/SHELRICKTECK-ANALYSIS';
const SHA=/^[a-f0-9]{7,40}$/;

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
export async function automaticUpdate({targetRoot,get=github,busy=localServicesBusy,update=runLocalUpdate}={}){
 const root=resolve(targetRoot);if(!validateAurumRoot(root))throw new Error('Invalid local installation');
 mkdirSync(join(root,'logs'),{recursive:true});
 const lock=join(root,'logs','auto-update.lock');let fd;
 try{fd=openSync(lock,'wx');}catch{return {status:'ALREADY_RUNNING_OR_STALE_LOCK'};}
 try{
  let installed;
  try{installed=JSON.parse(readFileSync(join(root,'logs','auto-update-receipt.json'),'utf8')).sha;}catch{
   try{installed=JSON.parse(readFileSync(join(root,'bridge','pwa','build.json'),'utf8')).git;}catch{}
  }
  if(!SHA.test(installed||''))return {status:'UNVERIFIED_IDENTITY'};
  const head=await get('commits/main');const candidate=head.sha;
  if(!/^[a-f0-9]{40}$/.test(candidate||''))return {status:'UNVERIFIED_IDENTITY'};
  if(installed===candidate)return {status:'CURRENT'};
  const comparison=await get(`compare/${installed}...${candidate}`);
  if(comparison.status!=='ahead')return {status:'NO_VERIFIED_FORWARD_UPDATE'};
  const runs=await get('actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=10');
  const ciPassed=runs.workflow_runs?.some(r=>r.head_sha===candidate&&r.conclusion==='success'&&r.event==='push'&&r.head_branch==='main')===true;
  const status=releaseDecision({installed,candidate,comparison:comparison.status,ciPassed,busy:ciPassed?await busy():true});
  if(status!=='APPLY')return {status};
  const result=await update({targetRoot:root,source:`https://codeload.github.com/${REPO}/zip/${candidate}`,skipRestart:true,
   inspectListeners:async()=>{if(await busy())throw new Error('Services started during update check; safely deferred');return [];}});
  if(!result.ok)throw new Error('Automatic update failed; inspect local updater rollback log');
  writeFileSync(join(root,'logs','auto-update-receipt.json'),JSON.stringify({sha:candidate,uiBuild:result.activeBuildId,appliedAt:new Date().toISOString()})+'\n');
  return {status:'APPLIED_NO_SERVICES_RESTARTED',sha:candidate};
 }finally{closeSync(fd);unlinkSync(lock);}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const index=process.argv.indexOf('--target');const root=index>=0?process.argv[index+1]:resolve(dirname(fileURLToPath(import.meta.url)),'..');
 automaticUpdate({targetRoot:root}).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('Automatic update deferred/failed; current services and private data were not intentionally changed. Check logs/local-update-*.log.');process.exitCode=1;});
}
