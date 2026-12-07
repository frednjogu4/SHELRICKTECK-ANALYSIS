// Actual update ZIP, production Node entrypoint, private disposable runtime. No broker credentials.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,readdirSync,symlinkSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
mkdirSync('.arena',{recursive:true});const dir=mkdtempSync(resolve('.arena/paper-package-'));
const report={scope:'Actual LOCAL ZIP, production Node API + SQLite + journals; SYNTHETIC PAPER REPLAY only. Scanner forced OFF, no broker credentials/transport acceptance.',checks:[]};
let child,logs='';const token=randomBytes(32).toString('hex');
try{
 const extract=spawnSync('python3',['-c','import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',resolve('FREDRICK_AURUM_LOCAL_UPDATE.zip'),dir],{encoding:'utf8'});assert.equal(extract.status,0);
 const root=join(dir,readdirSync(dir)[0]);symlinkSync(resolve('node_modules'),join(root,'node_modules'),'dir');
 const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});}),base='http://127.0.0.1:'+port;
 async function boot(){logs='';child=spawn(process.execPath,['--import',resolve('scripts/test-network-guard.mjs'),'server/server.js'],{cwd:root,env:{PATH:process.env.PATH,HOME:dir,NODE_ENV:'test',PORT:String(port),HOST:'127.0.0.1',AURUM_LOCAL_API_TOKEN:token,AURUM_SIGNAL_SCANNER_ENABLED:'false'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
  const deadline=Date.now()+15000;while(!logs.includes('[aurum-api] listening')){if(child.exitCode!==null||Date.now()>deadline)throw Error('PACKAGED_API_BOOT_FAILED');await new Promise(r=>setTimeout(r,25));}}
 async function stop(){if(!child||child.exitCode!==null)return;const done=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await done;}
 const request=(path,body)=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'x-aurum-local-api-token':token,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 await boot();assert.equal((await fetch(base+'/api/paper-replay/status')).status,401);const status=await(await request('/api/paper-replay/status')).json();assert.equal(status.available,true);assert.equal(status.brokerDemoEnabled,false);assert.equal(status.realExecutionEnabled,false);assert.equal(status.limits.maxRiskPct,.25);
 report.build=JSON.parse(readFileSync(join(root,'dist/build.json'))).id;report.checks.push({name:'Production package boots authenticated PAPER runtime with protected limits, broker modes OFF'});
 const proof=await(await request('/api/paper-replay/review',{scenario:'SAFE_CYCLE',targetUsd:3})).json(),command={...proof.command,reviewId:proof.reviewId,requestId:randomUUID(),confirmed:proof.confirmation};
 const response=await request('/api/paper-replay/execute',command);assert.equal(response.status,200);const result=await response.json();assert.equal(result.run.report.simulatedCycles,1);assert.equal(result.run.report.simulationOnly,true);
 assert.equal((await request('/api/deriv/confirm',{})).status,403);assert.ok(existsSync(join(root,'server/data/paper-replay.sqlite')));assert.ok(readdirSync(join(root,'server/data/paper-replay-runs')).some(n=>n.endsWith('.jsonl')));
 report.checks.push({name:'Confirmed synthetic cycle writes actual packaged SQLite history and fsynced virtual-order journal; broker mutation denied'});
 await stop();await boot();const duplicate=await(await request('/api/paper-replay/execute',command)).json();assert.equal(duplicate.duplicate,true);assert.equal(duplicate.run.id,result.run.id);
 const events=await(await request('/api/paper-replay/runs/'+result.run.id+'/events')).json();assert.equal(events.events.filter(e=>e.type==='PAPER_ENTRY').length,1);
 const unconfirmed=await request('/api/paper-replay/execute',{...command,requestId:randomUUID()});assert.equal(unconfirmed.status,409);
 report.checks.push({name:'Restart restores history but invalidates authorization; idempotent retry reads old report without replay'});
 await request('/api/paper-replay/stop',{});await stop();await boot();const halted=await(await request('/api/paper-replay/status')).json();assert.equal(halted.stopped,true);assert.equal(halted.available,false);assert.equal(halted.stop.reason,'OWNER_PAPER_STOP');
 assert.equal((await request('/api/paper-replay/review',{scenario:'SAFE_CYCLE',targetUsd:3})).status,423);report.checks.push({name:'Durable paper STOP survives production restart and denies new authority; no reset/rebind'});await stop();
}finally{
 if(child&&child.exitCode===null){child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));}
 rmSync(dir,{recursive:true,force:true});mkdirSync('docs/verification',{recursive:true});writeFileSync('docs/verification/paper-replay-package.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
