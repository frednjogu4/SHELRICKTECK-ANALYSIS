import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApp,configFromEnv} from '../app.js';
import {createStore} from '../lib/store.js';
import {createPaperReplayStore} from '../lib/paperreplaystore.js';
import {createPaperReplayService} from '../lib/paperreplay.js';

async function setup(t,{missing=false}={}){
 const root=mkdtempSync(join(tmpdir(),'paper-api-'));const storage=missing?null:createPaperReplayStore(join(root,'paper.sqlite'));
 const service=storage?createPaperReplayService({store:storage,isStopped:()=>false}):null;
 const config={...configFromEnv({}),localApiToken:'SYNTHETIC-LOCAL-TEST-AUTH'};
 const legacy=createStore(join(root,'legacy.json'));const app=createApp({store:legacy,config,paperService:service});
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(async()=>{await new Promise(r=>server.close(r));service?.close();legacy.flush();rmSync(root,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`;
 const req=(path,body,headers={})=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json','x-aurum-local-api-token':config.localApiToken,...headers},body:body===undefined?undefined:JSON.stringify(body)});
 return {base,req,service};
}
test('production API enforces auth and origin before paper routes',async t=>{
 const {base,req}=await setup(t);assert.equal((await fetch(base+'/api/paper-replay/status')).status,401);
 assert.equal((await req('/api/paper-replay/review',{scenario:'SAFE_CYCLE',targetUsd:3},{Origin:'https://untrusted.invalid'})).status,403);
 const status=await(await req('/api/paper-replay/status')).json();assert.equal(status.mode,'PAPER_REPLAY');assert.equal(status.brokerDemoEnabled,false);assert.equal(status.realExecutionEnabled,false);
});
test('authenticated review/confirm/history/events execute a durable synthetic cycle but never enable broker endpoints',async t=>{
 const {req}=await setup(t);const proof=await(await req('/api/paper-replay/review',{scenario:'SAFE_CYCLE',targetUsd:3})).json();
 assert.equal(proof.simulationOnly,true);const body={...proof.command,reviewId:proof.reviewId,confirmed:proof.confirmation,requestId:randomUUID()};
 const response=await req('/api/paper-replay/execute',body);assert.equal(response.status,200);const r=await response.json();assert.equal(r.run.report.result,'SYNTHETIC_CYCLE_COMPLETED');
 assert.equal((await(await req('/api/paper-replay/execute',body)).json()).duplicate,true);
 const history=await(await req('/api/paper-replay/history')).json();assert.equal(history.runs.length,1);
 const events=await(await req('/api/paper-replay/runs/'+r.run.id+'/events')).json();assert.equal(events.events.filter(e=>e.type==='PAPER_ENTRY').length,1);
 assert.equal((await req('/api/deriv/confirm',{proposalId:'SYNTHETIC'})).status,403);
 const policy=await(await req('/api/release-policy')).json();assert.equal(policy.executionAvailable,false);assert.equal(policy.realExecution,false);
});
test('REAL credentials, endpoint, identity and mode cannot enter the API contract',async t=>{
 const {req}=await setup(t);for(const extra of [{token:'SYNTHETIC_REAL_CREDENTIAL'},{accountId:'SYNTHETIC_REAL'},{environment:'real'},{endpoint:'https://production.invalid'},{fixture:{}},{riskPct:100}]){
  const r=await req('/api/paper-replay/review',{scenario:'SAFE_CYCLE',targetUsd:3,...extra});assert.equal(r.status,400);assert.equal((await r.json()).error,'INVALID_PAPER_COMMAND');
 }
 assert.equal((await req('/api/paper-replay/execute',{confirmed:true})).status,409);
});
test('paper STOP is durable, no reset endpoint exists, no confirmation can bypass it',async t=>{
 const {req}=await setup(t);const p=await(await req('/api/paper-replay/review',{scenario:'SAFE_CYCLE',targetUsd:3})).json();
 assert.equal((await req('/api/paper-replay/stop',{})).status,200);
 const r=await req('/api/paper-replay/execute',{...p.command,reviewId:p.reviewId,confirmed:p.confirmation,requestId:randomUUID()});assert.equal(r.status,423);assert.equal((await r.json()).error,'PAPER_STOPPED');
 assert.equal((await req('/api/paper-replay/reset',{})).status,404);
});
test('missing durable service is unavailable rather than a volatile fallback',async t=>{
 const {req}=await setup(t,{missing:true});const r=await req('/api/paper-replay/status');assert.equal(r.status,503);assert.equal((await r.json()).error,'PAPER_REPLAY_UNAVAILABLE');
});
