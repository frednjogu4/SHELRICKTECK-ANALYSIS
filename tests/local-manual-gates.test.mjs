import test from 'node:test';
import assert from 'node:assert/strict';
import {manualExecutionCommand,manualExecutionStatus,disconnectBridge} from '../src/bridge.js';
import {BROKER_SCOPE} from '../server/lib/brokerscope.js';
import {MUTATING_BRIDGE_COMMANDS,RELEASE_POLICY} from '../src/releasepolicy.js';

test('new manual SDK actions cannot enable execution or send network traffic',async()=>{
 let calls=0;const oldFetch=globalThis.fetch,oldWS=globalThis.WebSocket;
 globalThis.fetch=async()=>{calls++;throw Error('must not call');};
 globalThis.WebSocket=class{constructor(){calls++;throw Error('must not connect');}};
 try{
  for(const [stage,payload] of [['grant',{consent:'EXNESS_REAL_MANUAL_PER_ORDER_V1',proof:'mock-factor'}],['preview',{grant:'mock',request:{symbol:'EURUSD'}}],['submit',{grant:'mock',preview_id:'mock',confirmed:true}]])
   await assert.rejects(()=>manualExecutionCommand(stage,payload),{code:'FINANCIAL_TRANSACTIONS_DISABLED'});
  assert.equal(calls,0);assert.equal(BROKER_SCOPE.financialTransactions,false);assert.equal(RELEASE_POLICY.realExecution,false);
 }finally{disconnectBridge();globalThis.fetch=oldFetch;globalThis.WebSocket=oldWS;}
});

test('SDK forbids type injection, unknown operations and client activation parameters',async()=>{
 for(const [stage,payload] of [['enable',{}],['submit',{type:'order'}],['grant',{enabled:true}],['preview',{policy:{}}],['revoke',{grant:'unexpected'}],['submit',[]],['submit',null]])
  await assert.rejects(()=>manualExecutionCommand(stage,payload),{code:'MANUAL_REQUEST_INVALID'});
});

test('SDK status cannot claim readiness without a verified account session',async()=>{
 disconnectBridge();await assert.rejects(()=>manualExecutionStatus(),{code:'SESSION_AUTHENTICATION_REQUIRED'});
});

test('new mutation names remain inside the general release guard',()=>{
 for(const name of ['manual_grant','manual_preview','manual_submit'])assert.equal(MUTATING_BRIDGE_COMMANDS.has(name),true);
 assert.equal(MUTATING_BRIDGE_COMMANDS.has('manual_revoke'),false);
});

test('revoke never opens a transport or authenticates implicitly',async()=>{
 disconnectBridge();await assert.rejects(()=>manualExecutionCommand('revoke'),{code:'BRIDGE_TRANSPORT_UNAVAILABLE'});
});
