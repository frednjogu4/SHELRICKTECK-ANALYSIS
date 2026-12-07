import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {createPaperReplayStore} from '../lib/paperreplaystore.js';
import {createPaperReplayService,PAPER_SCENARIOS} from '../lib/paperreplay.js';
import {RELEASE_POLICY} from '../lib/releasepolicy.js';
import {createKillSwitch} from '../lib/killswitch.js';
const entries=r=>r.events.filter(e=>e.type==='PAPER_ENTRY');
function setup(t,options={}){
 const root=mkdtempSync(join(tmpdir(),'paper-replay-test-'));let at=1800000000000,globalStop=false;
 const store=createPaperReplayStore(join(root,'paper.sqlite'),{now:()=>at});const service=createPaperReplayService({store,now:()=>at,isStopped:()=>globalStop,...options});
 t.after(()=>{try{service.close();}catch{}rmSync(root,{recursive:true,force:true});});
 const review=(scenario='SAFE_CYCLE',targetUsd=3)=>service.review('local',{scenario,targetUsd});
 const execute=(proof=review(),more={})=>service.execute('local',{...proof.command,reviewId:proof.reviewId,confirmed:proof.confirmation,requestId:randomUUID(),...more});
 return {root,store,service,review,execute,time:n=>{at+=n;},stop:()=>{globalStop=true;}};
}
for(const target of [2,3,4,5,10,.37])test(`explicit synthetic target ${target}: durable cycle with protected risk, no broker activation`,async t=>{
 const s=setup(t),r=(await s.execute(s.review('SAFE_CYCLE',target))).run.report;
 assert.equal(r.result,'SYNTHETIC_CYCLE_COMPLETED');assert.equal(r.targetUsd,target);assert.equal(r.scriptedNetUsd,11.75);assert.equal(r.brokerDemoEnabled,false);assert.equal(r.realExecutionEnabled,false);assert.equal(entries(r).length,1);
 assert.equal(r.simulatedUnits*(100-r.scriptedExitPrice)-r.scriptedRoundTripCostsUsd,r.scriptedNetUsd);
 const auth=r.events.filter(e=>e.type==='PAPER_RISK_AUTHORIZED');assert.ok(auth.some(e=>e.action==='ENTER'));assert.ok(auth.some(e=>e.action==='CLOSE'));assert.ok(auth.every(e=>e.riskPct<=.25&&e.netRR>=2));
 const stored=s.service.history('local').runs;assert.equal(stored.length,1);assert.equal(stored[0].report.source,'BUILT_IN_SYNTHETIC_SCENARIO');
 const events=s.service.events('local',stored[0].id).events;
 assert.ok(events.findIndex(e=>e.type==='PAPER_JOURNAL'&&e.payload.pending==='ENTER')<events.findIndex(e=>e.type==='PAPER_ENTRY'));
 assert.ok(events.findIndex(e=>e.type==='PAPER_JOURNAL'&&e.payload.pending==='CLOSE')<events.findIndex(e=>e.type==='PAPER_CLOSE'));
 assert.equal(RELEASE_POLICY.executionAvailable,false);assert.equal(RELEASE_POLICY.realExecution,false);
});
for(const scenario of PAPER_SCENARIOS.filter(s=>!['SAFE_CYCLE','UNKNOWN_ENTRY'].includes(s)))test(`adversarial synthetic scenario ${scenario} cannot enter`,async t=>{
 const s=setup(t),r=(await s.execute(s.review(scenario))).run.report;assert.equal(r.result,'NO_SIMULATED_TRADE');assert.equal(entries(r).length,0);assert.equal(r.scriptedNetUsd,0);
});
test('target is a trigger, not guaranteed exact profit; target above script leaves reconciliation required',async t=>{
 const s=setup(t),r=(await s.execute(s.review('SAFE_CYCLE',20))).run.report;assert.equal(r.requiresReconciliation,true);assert.equal(s.service.status().available,false);assert.equal(s.service.status().blockedReason,'PAPER_RECONCILIATION_REQUIRED');assert.equal(r.simulatedCycles,0);assert.equal(r.scriptedNetUsd,0);
 await assert.rejects(s.execute(),/PAPER_RECONCILIATION_REQUIRED/);
});
for(const extra of [{accountId:'REAL_REJECTED'},{token:'NOT_A_REAL_SECRET'},{endpoint:'wss://production.invalid'},{environment:'real'},{broker:'deriv'},{fixture:{}},{scenario:'REAL'},{targetUsd:NaN},{targetUsd:0}])test('untrusted credentials/mode/endpoint/fixture/rules are rejected: '+Object.keys(extra).join(','),t=>{
 const s=setup(t);assert.throws(()=>s.service.review('local',{scenario:'SAFE_CYCLE',targetUsd:3,...extra}),/INVALID_PAPER_COMMAND/);assert.equal(s.store.history('local').length,0);
});
test('per-run authorization is single-use, short-lived, owner-bound and command-bound',async t=>{
 const s=setup(t),p=s.review();s.time(30001);await assert.rejects(s.execute(p),/PAPER_AUTHORIZATION/);
 const q=s.review();await assert.rejects(s.service.execute('other',{...q.command,reviewId:q.reviewId,requestId:randomUUID(),confirmed:q.confirmation}),/PAPER_AUTHORIZATION/);
 const r=s.review();await assert.rejects(s.execute(r,{targetUsd:5}),/PAPER_AUTHORIZATION/);
 const valid=s.review();await s.execute(valid);await assert.rejects(s.execute(valid),/PAPER_AUTHORIZATION/);
});
test('idempotent replay returns original report without virtual order replay; conflicting request is rejected',async t=>{
 const s=setup(t),p=s.review(),requestId=randomUUID();const r=await s.execute(p,{requestId});const duplicate=await s.execute(p,{requestId});assert.equal(duplicate.duplicate,true);assert.equal(duplicate.run.id,r.run.id);
 const ev=s.service.events('local',r.run.id).events;assert.equal(ev.filter(e=>e.type==='PAPER_ENTRY').length,1);
 await assert.rejects(s.execute(s.review('SAFE_CYCLE',5),{requestId}),/PAPER_IDEMPOTENCY_CONFLICT/);
});
test('STOP blocks new review and confirmation and persists reason/time without reset',async t=>{
 const s=setup(t),p=s.review();s.service.halt();assert.equal(s.service.status().stopped,true);assert.equal(s.service.status().stop.reason,'OWNER_PAPER_STOP');assert.ok(s.service.status().stop.at>0);
 assert.throws(()=>s.review(),/PAPER_STOPPED/);await assert.rejects(s.execute(p),/PAPER_STOPPED/);assert.equal(s.service.history('local').runs.length,0);
});
test('global durable STOP is checked independently; REAL policy remains unchanged',async t=>{
 const s=setup(t),p=s.review();s.stop();await assert.rejects(s.execute(p),/PAPER_STOPPED/);
 const stop=createKillSwitch({storage:join(s.root,'global-stop.json'),env:{}});stop.setTradingKilled(true);const reloaded=createKillSwitch({storage:join(s.root,'global-stop.json'),env:{}});assert.equal(reloaded.isTradingKilled(),true);
});
test('STOP observed after a virtual entry never generates an automatic close or replay',async t=>{
 let stopped=false;const s=setup(t,{isStopped:()=>stopped});const audit=s.store.audit;
 s.store.audit=(id,type,payload)=>{audit(id,type,payload);if(type==='PAPER_ENTRY')stopped=true;};
 await assert.rejects(s.execute(),/PAPER_STOPPED/);const run=s.store.history('local')[0];const events=s.store.events(run.id,'local');assert.equal(events.filter(e=>e.type==='PAPER_ENTRY').length,1);assert.equal(events.filter(e=>e.type==='PAPER_CLOSE').length,0);assert.equal(run.state,'INTERRUPTED');
});
test('durable audit failure before virtual mutation fails closed',async t=>{
 const s=setup(t),audit=s.store.audit;s.store.audit=(id,type,payload)=>{if(type==='PAPER_JOURNAL')throw Error('SYNTHETIC_DISK_FAILURE');return audit(id,type,payload);};
 await assert.rejects(s.execute());const run=s.store.history('local')[0];assert.equal(s.store.events(run.id,'local').filter(e=>e.type==='PAPER_ENTRY').length,0);
});
test('unknown entry is retained; restart does not resume or replay it',async t=>{
 const s=setup(t),p=s.review('UNKNOWN_ENTRY'),requestId=randomUUID();const r=await s.execute(p,{requestId});assert.equal(r.run.report.requiresReconciliation,true);
 s.service.close();const store=createPaperReplayStore(join(s.root,'paper.sqlite')),service=createPaperReplayService({store,isStopped:()=>false});
 try{const proof=service.review('local',{scenario:'SAFE_CYCLE',targetUsd:3});await assert.rejects(service.execute('local',{...proof.command,reviewId:proof.reviewId,requestId:randomUUID(),confirmed:proof.confirmation}),/PAPER_RECONCILIATION_REQUIRED/);
  assert.equal(service.events('local',r.run.id).events.filter(e=>e.type==='PAPER_ENTRY').length,1);
 }finally{service.close();}
});
test('exclusive process ownership cannot be stolen',t=>{
 const s=setup(t);assert.throws(()=>createPaperReplayStore(join(s.root,'paper.sqlite')),/EEXIST/);assert.equal(s.service.status().available,true);
});
test('newer or foreign SQLite schema is rejected without editing its contents',t=>{
 const root=mkdtempSync(join(tmpdir(),'paper-schema-'));t.after(()=>rmSync(root,{recursive:true,force:true}));const DB=process.getBuiltinModule('node:sqlite').DatabaseSync;
 for(const newer of [false,true]){const path=join(root,newer?'new.sqlite':'foreign.sqlite');const db=new DB(path);db.exec(newer?'PRAGMA user_version=99;':'CREATE TABLE owner_history(id INTEGER); INSERT INTO owner_history VALUES(7);');db.close();const before=readFileSync(path);
  assert.throws(()=>createPaperReplayStore(path),/PAPER_SCHEMA_UNSUPPORTED|PAPER_DATABASE_NAMESPACE/);assert.deepEqual(readFileSync(path),before);
 }
});
test('interrupted reserved run blocks future mutations after restart',t=>{
 const s=setup(t);s.store.reserve({id:randomUUID(),key:randomUUID(),operator:'local',command:JSON.stringify({scenario:'SAFE_CYCLE',targetUsd:3})});s.service.close();
 const store=createPaperReplayStore(join(s.root,'paper.sqlite'));try{assert.equal(store.history('local')[0].state,'INTERRUPTED');assert.throws(()=>store.reserve({id:randomUUID(),key:randomUUID(),operator:'local',command:'{}'}),/RECONCILIATION/);}finally{store.close();}
});
test('20-run rolling frequency limit blocks new synthetic exposure',async t=>{
 const s=setup(t);for(let i=0;i<20;i++){await s.execute();s.time(1);}await assert.rejects(s.execute(),/PAPER_FREQUENCY_LIMIT/);
});
test('paper module contains no network, credential-loading or broker submission imports',()=>{
 const source=readFileSync(new URL('../lib/paperreplay.js',import.meta.url),'utf8');assert.doesNotMatch(source,/\bfetch\s*\(|new\s+WebSocket|node:https|node:net|node:child_process|process\.env|order_send|derivBuy/);
 assert.deepEqual(RELEASE_POLICY.mode,'ANALYSIS_ONLY');
});

test('paper halt survives store/service restart and is never silently cleared',t=>{
 const s=setup(t);s.service.halt();const original=s.service.status().stop;s.service.close();
 const store=createPaperReplayStore(join(s.root,'paper.sqlite')),service=createPaperReplayService({store,isStopped:()=>false});
 try{assert.equal(service.status().stopped,true);assert.deepEqual(service.status().stop,original);assert.throws(()=>service.review('local',{scenario:'SAFE_CYCLE',targetUsd:3}),/PAPER_STOPPED/);}finally{service.close();}
});
test('paper audit rows reject update and deletion at the SQLite boundary',async t=>{
 const s=setup(t);await s.execute();const DB=process.getBuiltinModule('node:sqlite').DatabaseSync;const db=new DB(join(s.root,'paper.sqlite'));
 try{assert.throws(()=>db.exec("UPDATE paper_events SET type='forged'"),/append-only/);assert.throws(()=>db.exec('DELETE FROM paper_events'),/append-only/);}finally{db.close();}
});
