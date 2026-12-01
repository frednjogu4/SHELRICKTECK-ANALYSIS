import test from 'node:test';
import assert from 'node:assert/strict';
import {brokerAccountEvidence} from '../../src/moduleevidence.js';
import {sniperWorkflow,SNIPER_STATES} from '../../src/sniperstate.js';
import {evaluatePositionProfitTarget} from '../../src/sniperengine.js';
const now=Date.now();
const broker=()=>({type:'mt5',account:{login:'••••1234',environment:'demo',server:'Exness-Mock',currency:'USD',ts:now/1000,terminal_connected:true,identity_verified:true}});
test('shared evidence rejects transport-only, cached, expired, unknown currency and failed verification',()=>{
 for(const patch of [a=>delete a.ts,a=>a.ts=(now-46000)/1000,a=>a.ts=(now+1000)/1000,a=>a.currency=null,a=>a.terminal_connected=false,a=>a.identity_verified=false]){const b=broker();patch(b.account);assert.equal(brokerAccountEvidence({broker:b,transport:'connected',now}).authenticated,false);}
 assert.equal(brokerAccountEvidence({broker:broker(),transport:'error',now}).authenticated,false);
 assert.equal(brokerAccountEvidence({broker:broker(),transport:'connected',snapshotFailed:true,now}).authenticated,false);
 assert.equal(brokerAccountEvidence({broker:broker(),transport:'connected',now}).authenticated,true);
});
test('Deriv never manufactures freshness from browser reads and rejects revoked session',()=>{
 const b={type:'deriv',account:{account_id:'MOCK1234',currency:'USD'},environment:'demo',verifiedAt:now};
 assert.equal(brokerAccountEvidence({broker:b,now}).authenticated,true);
 assert.equal(brokerAccountEvidence({broker:b,now:now+46000}).code,'BROKER_EVIDENCE_EXPIRED');
 b.verificationFailed=true;assert.equal(brokerAccountEvidence({broker:b,now}).authenticated,false);
});
test('all workflow states are non-executing and emergency overrides every input',()=>{
 const e={authenticated:true,environment:'demo',code:'ACCOUNT_VERIFIED'};
 const fixtures=[{}, {evidence:{code:'AUTHENTICATING'}},{evidence:e},{evidence:e,scanning:true},{evidence:e,setup:true},{evidence:e,reviewRequested:true},{evidence:e,validating:true},{evidence:e,reviewRequested:true,validation:{complete:true}},{evidence:{...e,environment:'real'}},{evidence:e,validation:{rejected:true}},{evidence:{code:'BROKER_EVIDENCE_EXPIRED'}},{emergency:true}];
 assert.deepEqual(new Set(fixtures.map(v=>sniperWorkflow(v).state)),new Set(SNIPER_STATES));
 for(const f of fixtures){assert.equal(sniperWorkflow(f).entryAuthorized,false);assert.equal(sniperWorkflow({...f,emergency:true}).state,'EMERGENCY_STOP');assert.equal(sniperWorkflow(f).autoCloseAuthorized,false);}
});
test('net targets use verified accrued costs, not realized history or guessed FX',()=>{
 for(const target of [2,3,4,5,10,4.25]){
  const pos={ticket:target,profit:target+1,commission:-.4,swap:-.3,fee:-.3,currency:'USD',costs_verified:true,realized_profit:999};
  const r=evaluatePositionProfitTarget(pos,{autoProfitCloseEnabled:true,netProfitTargetUsd:target});assert.equal(r.netProfit,target);assert.equal(r.eligible,true);
  assert.equal(evaluatePositionProfitTarget({...pos,currency:'KES'},{autoProfitCloseEnabled:true,netProfitTargetUsd:target}).eligible,false);
  assert.equal(evaluatePositionProfitTarget({...pos,costs_verified:false},{autoProfitCloseEnabled:true,netProfitTargetUsd:target}).eligible,false);
 }
});
test('actual app session loss never calls its action or credential flow twice',async()=>{
 const {bootModuleApp}=await import('../helpers/module-app.mjs');const f=await bootModuleApp();try{
  f.qa.state.broker={type:'deriv',mode:'pat_server',sid:'MOCKSESSION',account:{account_id:'MOCK123',currency:'USD'},environment:'demo',verifiedAt:Date.now()};
  let attempts=0;await assert.rejects(f.qa.patCall(async()=>{attempts++;throw Object.assign(new Error('Session expired'),{code:'no_session'});}));
  assert.equal(attempts,1);assert.equal(f.qa.getActiveBrokerIdentity().connected,false);assert.equal(f.requests.filter(r=>r.path.includes('/api/deriv/pat/session')).length,0);
  assert.doesNotMatch(JSON.stringify({...f.w.sessionStorage}),/MOCKSESSION/);assert.deepEqual(f.errors,[]);await new Promise(r=>setTimeout(r,300));
 }finally{f.close();}
});
