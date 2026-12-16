import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {snapshotPreservedState,collectCanonicalFiles,createTimestampedBackup} from '../../scripts/local-updater.mjs';
import {automaticUpdate,releaseDecision} from '../../scripts/auto-local-update.mjs';
const a='a'.repeat(40),b='b'.repeat(40);
function fixture(t){const root=fs.mkdtempSync(join(tmpdir(),'safe-updates-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 for(const [name,text] of Object.entries({'package.json':'{}','START_ALL_LOCAL.bat':'fixture','bridge/mt5_bridge.py':'# synthetic','bridge/pwa/build.json':JSON.stringify({id:'synthetic',git:a}),'server/data/sniper-signals.sqlite':'SYNTHETIC LOCKED DB','server/data/sniper-signals.sqlite-wal':'SYNTHETIC WAL','server/data/history.json':'[]','bridge/bridge_token.txt':'SYNTHETIC-ONLY'})){const p=join(root,name);fs.mkdirSync(join(p,'..'),{recursive:true});fs.writeFileSync(p,text);}return root;}

test('locked/changing runtime is never opened for integrity snapshot or code backup',t=>{
 const root=fixture(t);const read=fs.readFileSync,seen=[];
 fs.readFileSync=function(p,...args){seen.push(String(p));if(String(p).includes('server/data'))throw Object.assign(new Error('synthetic sharing violation'),{code:'EBUSY'});return read(p,...args);};syncBuiltinESMExports();
 try{const snap=snapshotPreservedState(root);assert.ok(snap.has('bridge/bridge_token.txt'));assert.ok(![...snap.keys()].some(k=>k.startsWith('server/data/')));
  const candidates=collectCanonicalFiles(root);assert.ok(!candidates.some(e=>e.rel.startsWith('server/data/')));
  const {backupManifest}=createTimestampedBackup(root,[...candidates,{rel:'server/data/sniper-signals.sqlite'},{rel:'src/private.sqlite-wal'}]);
  assert.ok(!Object.keys(backupManifest.sha256ByRelPath).some(k=>k.includes('sqlite')));
 }finally{fs.readFileSync=read;syncBuiltinESMExports();}
 assert.ok(!seen.some(p=>p.includes('server/data')));
});
test('databases and all SQLite sidecars outside default data folder are excluded',t=>{
 const root=fixture(t);for(const ext of ['sqlite','sqlite-wal','sqlite-shm','sqlite-journal','sqlite3','sqlite3-wal','db','db-shm']){fs.mkdirSync(join(root,'src'),{recursive:true});fs.writeFileSync(join(root,'src',`custom.${ext}`),'synthetic');}
 assert.ok(!collectCanonicalFiles(root).some(e=>/custom\./.test(e.rel)));
});
test('PowerShell updater excludes live data snapshots and protects database paths',()=>{
 const ps=fs.readFileSync('bridge/UPDATE_LOCAL_APP.ps1','utf8');assert.match(ps,/sqlite3\?/);assert.doesNotMatch(ps,/Get-FileSha256 \$df\.FullName/);assert.match(ps,/Runtime data excluded from reads/);assert.match(ps,/UPDATE_WOULD_REGRESS_CAPABILITY/);
});
for(const [name,changes,status] of [
 ['busy',{busy:true},'DEFERRED_SERVICES_RUNNING_OR_UNKNOWN'],['unknown busy',{busy:null},'DEFERRED_SERVICES_RUNNING_OR_UNKNOWN'],
 ['CI failed',{ciPassed:false},'WAITING_FOR_CI'],['downgrade',{comparison:'behind'},'NO_VERIFIED_FORWARD_UPDATE'],
 ['diverged',{comparison:'diverged'},'NO_VERIFIED_FORWARD_UPDATE'],['missing identity',{installed:null},'UNVERIFIED_IDENTITY'],
 ['forward idle',{},'APPLY']
])test(`automatic release gate: ${name}`,()=>assert.equal(releaseDecision({installed:a,candidate:b,comparison:'ahead',ciPassed:true,busy:false,...changes}),status));
function getter({comparison='ahead',ci=true}={}){return async path=>{
 if(path==='commits/main')return {sha:b};if(path.startsWith('compare/'))return {status:comparison};
 return {workflow_runs:ci?[{head_sha:b,conclusion:'success',event:'push',head_branch:'main'}]:[]};
};}
test('automatic apply pins verified SHA, rechecks idle and records success only after updater success',async t=>{
 const root=fixture(t);let busyChecks=0,sends=0;
 const result=await automaticUpdate({targetRoot:root,get:getter(),busy:()=>{busyChecks++;return false;},update:async options=>{
  sends++;assert.equal(options.skipRestart,true);assert.equal(options.source,`https://codeload.github.com/frednjogu4/SHELRICKTECK-ANALYSIS/zip/${b}`);await options.inspectListeners();return {ok:true,activeBuildId:'synthetic-new'};
 }});
 assert.equal(result.status,'APPLIED_NO_SERVICES_RESTARTED');assert.equal(busyChecks,2);assert.equal(sends,1);
 assert.equal(JSON.parse(fs.readFileSync(join(root,'logs/auto-update-receipt.json'))).sha,b);
});
for(const [name,args,status] of [['running',{busy:()=>true},'DEFERRED_SERVICES_RUNNING_OR_UNKNOWN'],['behind',{get:getter({comparison:'behind'})},'NO_VERIFIED_FORWARD_UPDATE'],['CI pending',{get:getter({ci:false})},'WAITING_FOR_CI']])test(`automatic install makes zero apply calls when ${name}`,async t=>{
 const root=fixture(t);let sends=0;const result=await automaticUpdate({targetRoot:root,get:getter(),busy:()=>false,update:async()=>{sends++;},stage:null,...args});assert.equal(result.status,status);assert.equal(sends,0);
});
test('failed or rolled-back update never advances receipt and releases lock',async t=>{
 const root=fixture(t);await assert.rejects(automaticUpdate({targetRoot:root,get:getter(),busy:()=>false,update:async()=>({ok:false})}));
 assert.equal(fs.existsSync(join(root,'logs/auto-update-receipt.json')),false);assert.equal(fs.existsSync(join(root,'logs/auto-update.lock')),false);
});
test('services starting during check prevent copy',async t=>{
 const root=fixture(t);let checks=0;await assert.rejects(automaticUpdate({targetRoot:root,get:getter(),busy:()=>++checks>1,update:async o=>{await o.inspectListeners();throw new Error('unreachable');}}),/safely deferred/);
});
test('website publication accepts only successful same-repository main push CI and pins the tested commit',()=>{
 const y=fs.readFileSync('.github/workflows/deploy-cloudflare-staging.yml','utf8');assert.match(y,/workflow_run:/);assert.match(y,/conclusion == 'success'/);assert.match(y,/workflow_run.event == 'push'/);assert.match(y,/head_repository.full_name == github.repository/);assert.match(y,/ref:.*workflow_run.head_sha/);assert.match(y,/CURRENT.*!=.*TESTED/);assert.match(y,/cancel-in-progress: false/);
});
