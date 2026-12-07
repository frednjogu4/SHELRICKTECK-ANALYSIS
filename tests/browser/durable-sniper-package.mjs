// One-shot deployment verification of the actual LOCAL ZIP on an isolated private directory.
// Production Node entrypoint, scanner forced OFF, empty broker environment: no live requests/orders.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,readdirSync,symlinkSync,existsSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
mkdirSync('.arena',{recursive:true});const directory=mkdtempSync(resolve('.arena/package-signal-smoke-'));
const token=randomBytes(32).toString('hex');let child,logs='';
const report={scope:'Isolated packaged production Node entrypoint; scanner forced OFF; no broker credentials/network acceptance or actual deployment.',checks:[]};
try{
 const unpack=spawnSync('python3',['-c','import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); z.extractall(sys.argv[2])',resolve('FREDRICK_AURUM_LOCAL_UPDATE.zip'),directory],{encoding:'utf8'});assert.equal(unpack.status,0,unpack.stderr);
 const root=join(directory,readdirSync(directory)[0]);symlinkSync(resolve('node_modules'),join(root,'node_modules'),'dir');
 const port=await new Promise(r=>{const socket=createServer();socket.listen(0,'127.0.0.1',()=>{const p=socket.address().port;socket.close(()=>r(p));});});
 const url='http://127.0.0.1:'+port;
 const env={PATH:process.env.PATH,HOME:directory,NODE_ENV:'test',PORT:String(port),HOST:'127.0.0.1',AURUM_LOCAL_API_TOKEN:token,AURUM_SIGNAL_SCANNER_ENABLED:'false'};
 async function boot(){
  logs='';child=spawn(process.execPath,['server/server.js'],{cwd:root,env,stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
  const deadline=Date.now()+15000;
  while(!logs.includes('[aurum-api] listening')){if(child.exitCode!==null||Date.now()>deadline)throw Error('PACKAGED_API_START_FAILED');await new Promise(r=>setTimeout(r,25));}
 }
 async function stop(){if(!child||child.exitCode!==null)return;const exited=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await exited;}
 const request=(path,options={})=>fetch(url+path,{...options,headers:{'x-aurum-local-api-token':token,...options.headers}});
 await boot();assert.equal((await fetch(url+'/api/sniper/signals/status')).status,401);
 const status=await(await request('/api/sniper/signals/status')).json();assert.equal(status.mode,'SIGNALS_ONLY');assert.equal(status.config.enabled,false);assert.equal(status.config.symbols.length,20);assert.equal(status.config.timeframes.length,6);assert.equal(status.executionEnabled,false);
 report.checks.push({name:'packaged Node worker/API boots with SQLite; default supported scope is complete',instruments:20,timeframes:6,forcedOff:true,authenticationEnforced:true});
 const build=await(await fetch(url+'/build.json')).json();report.build=build.id;
 const body={enabled:false,symbols:['EUR/USD'],timeframes:['M1'],intervalMs:30000};
 const save=await request('/api/sniper/signals/config',{method:'POST',headers:{'content-type':'application/json','if-match':String(status.config.revision)},body:JSON.stringify(body)});assert.equal(save.status,200);
 assert.ok(existsSync(join(root,'server/data/sniper-signals.sqlite')));
 await stop();await boot();const restored=await(await request('/api/sniper/signals/status')).json();assert.deepEqual(restored.config.symbols,['EUR/USD']);assert.equal(restored.config.enabled,false);
 assert.equal((await(await request('/api/sniper/signals/snapshot')).json()).signals.length,0);
 report.checks.push({name:'graceful process restart preserves private SQLite configuration/history with no fabricated signals',configurationPreserved:true});
 await stop();
}finally{
 if(child&&child.exitCode===null){child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));}
 rmSync(directory,{recursive:true,force:true});mkdirSync('docs/verification',{recursive:true});writeFileSync('docs/verification/durable-sniper-package.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
