// Production v2 entrypoint extracted from canonical ZIP; private temporary storage.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,readdirSync,symlinkSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createServer} from 'node:net';
mkdirSync('.arena',{recursive:true});const dir=mkdtempSync(resolve('.arena/v2-package-'));
const report={scope:'Actual LOCAL ZIP, standalone new v2 production runtime; synthetic only. No credentials, broker/provider network or owner Windows.',checks:[]};
let child,logs='';
try{
 const result=spawnSync('python3',['-c','import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',resolve('FREDRICK_AURUM_LOCAL_UPDATE.zip'),dir],{encoding:'utf8'});assert.equal(result.status,0);
 const root=join(dir,readdirSync(dir)[0]);symlinkSync(resolve('node_modules'),join(root,'node_modules'),'dir');
 const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});}),base='http://127.0.0.1:'+port;
 async function boot(){logs='';child=spawn(process.execPath,['--import',resolve('scripts/test-network-guard.mjs'),'server/v2/server.js'],{cwd:root,env:{PATH:process.env.PATH,HOME:dir,NODE_ENV:'test',SNIPER_V2_PORT:String(port)},stdio:['ignore','pipe','pipe']});child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
 const deadline=Date.now()+10000;while(!logs.includes('Sniper v2 dashboard ready')){if(child.exitCode!==null||Date.now()>deadline)throw Error('V2_PACKAGE_BOOT_FAILED');await new Promise(r=>setTimeout(r,25));}}
 async function stop(){if(!child||child.exitCode!==null)return;const done=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await done;}
 let cookie,csrf;
 async function session(){const page=await fetch(base+'/v2/');assert.equal(page.status,200);cookie=page.headers.get('set-cookie').split(';')[0];const s=await status();csrf=s.csrf;return s;}
 async function status(){return (await fetch(base+'/api/v2/status',{headers:{cookie}})).json();}
 const post=(path,body)=>fetch(base+'/api/v2/'+path,{method:'POST',headers:{cookie,origin:base,'x-v2-csrf':csrf,'content-type':'application/json'},body:JSON.stringify(body)});
 await boot();assert.equal((await fetch(base+'/api/v2/status')).status,401);const initial=await session();assert.equal(initial.realLocked,true);assert.equal(initial.brokerDemoEnabled,false);assert.equal(initial.feed.status,'UNCONFIGURED');report.checks.push('Authenticated packaged startup; broker modes OFF, no automatic session');
 assert.equal((await post('mode',{mode:'REAL'})).status,409);assert.equal((await post('simulation',{confirmation:'AUTHORIZE SYNTHETIC AUTOMATION'})).status,200);
 let s;const deadline=Date.now()+4000;while(Date.now()<deadline){s=await status();if(s.gates.syntheticOrders===1)break;await new Promise(r=>setTimeout(r,50));}
 assert.equal(s.gates.syntheticOrders,1);assert.ok(s.position?.sl&&s.position?.tp1);const confirmed=s.events.find(e=>e.type==='ORDER_CONFIRMED');assert.ok(confirmed.body.elapsedMs<2000);report.pipelineMs=confirmed.body.elapsedMs;report.checks.push('Automatic synthetic pipeline, protected risk and SL/TP, durable confirmation');
 await stop();await boot();s=await session();assert.equal(s.session,null);assert.equal(s.reconciliationRequired,true);assert.equal(s.position.status,'RECONCILIATION_REQUIRED');assert.equal(s.gates.syntheticOrders,1);assert.equal((await post('simulation',{confirmation:'AUTHORIZE SYNTHETIC AUTOMATION'})).status,409);report.checks.push('Restart retains unresolved intent, locks new entries and never replays');
 assert.equal((await post('halt',{})).status,200);await stop();await boot();s=await session();assert.equal(s.halted,true);assert.equal(s.gates.brokerDemoDaysVerified,0);assert.equal((await fetch(base+'/api/deriv/confirm',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,404);report.checks.push('Halt survives restart; no legacy/broker mutation routes; synthetic cannot satisfy DEMO gate');await stop();
}finally{
 if(child&&child.exitCode===null){child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));}
 rmSync(dir,{recursive:true,force:true});mkdirSync('docs/verification',{recursive:true});writeFileSync('docs/verification/sniper-v2-package.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
