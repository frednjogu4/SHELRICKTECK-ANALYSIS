import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountPaperReplayPanel} from '../../src/paperreplaypanel.js';
const flush=()=>new Promise(r=>setImmediate(r));
function setup(t,options={}){
 const dom=new JSDOM('<section id="root"></section>'),root=dom.window.document.querySelector('#root'),calls=[];let time=1800000000000;
 const request=async(path,init={})=>{calls.push({path,...init});if(options.failExecute&&path.endsWith('/execute'))throw Error('SYNTHETIC_TRANSPORT_FAILURE');
  const data=path.endsWith('/status')?{available:true,stopped:false,limits:{maxRiskPct:.25,maxDailyLossPct:1,minNetRR:2},scenarios:['SAFE_CYCLE','STALE_QUOTE']}
   :path.endsWith('/review')?{reviewId:'SYNTHETIC_REVIEW',expiresAt:time+30000,command:init.body,confirmation:'I_AUTHORIZE_ONE_SYNTHETIC_REPLAY'}
   :path.endsWith('/execute')?{run:{id:'SYNTHETIC_RUN',report:{result:'SYNTHETIC_CYCLE_COMPLETED'}}}
   :path.endsWith('/history')?{runs:options.rows||[]}:{};
  return {ok:!options.unavailable,status:options.unavailable?503:200,json:async()=>data};
 };
 const panel=mountPaperReplayPanel({root,request,now:()=>time,uuid:()=> 'a'.repeat(36)});t.after(()=>{panel.dispose();dom.window.close();});
 return {root,calls,q:key=>root.querySelector(`[data-paper="${key}"]`),advance:n=>{time+=n;}};
}
test('paper panel explicitly separates synthetic replay from disabled broker DEMO/REAL and sends no order on mount',async t=>{
 const s=setup(t);await flush();assert.match(s.root.textContent,/BROKER DEMO: OFF/);assert.match(s.root.textContent,/REAL: OFF/);assert.match(s.root.textContent,/not.*live quotes/i);assert.equal(s.calls.filter(c=>c.method==='POST').length,0);assert.equal(s.q('review').disabled,false);assert.equal(s.q('execute').disabled,true);
 assert.deepEqual([...s.q('preset').options].map(o=>o.value),['2','3','4','5','10','custom']);
});
test('review and checkbox are separate; one click issues one explicit replay and never broker credentials',async t=>{
 const s=setup(t);await flush();await s.q('review').onclick();assert.equal(s.calls.filter(c=>c.path.endsWith('/execute')).length,0);assert.equal(s.q('confirmBox').hidden,false);
 s.q('confirm').checked=true;s.q('confirm').onchange();assert.equal(s.q('execute').disabled,false);await s.q('execute').onclick();
 const executions=s.calls.filter(c=>c.path.endsWith('/execute'));assert.equal(executions.length,1);assert.equal(executions[0].body.confirmed,'I_AUTHORIZE_ONE_SYNTHETIC_REPLAY');assert.deepEqual(Object.keys(executions[0].body).sort(),['confirmed','requestId','reviewId','scenario','targetUsd']);
 assert.match(s.q('result').textContent,/SYNTHETIC ONLY/);assert.match(s.q('result').textContent,/broker DEMO OFF/);await s.q('execute').onclick();assert.equal(s.calls.filter(c=>c.path.endsWith('/execute')).length,1);
});
test('rule edits and expiry revoke review; no silent authorization from saved settings',async t=>{
 const s=setup(t);await flush();await s.q('review').onclick();s.q('preset').value='custom';s.q('preset').onchange();assert.equal(s.q('confirmBox').hidden,true);assert.equal(s.q('custom').disabled,false);
 await s.q('review').onclick();s.advance(30001);s.q('confirm').checked=true;s.q('confirm').onchange();assert.equal(s.q('execute').disabled,true);await s.q('execute').onclick();assert.equal(s.calls.filter(c=>c.path.endsWith('/execute')).length,0);
});
test('uncertain execution response is never retried or silently reported as a fill',async t=>{
 const s=setup(t,{failExecute:true});await flush();await s.q('review').onclick();s.q('confirm').checked=true;s.q('confirm').onchange();await s.q('execute').onclick();
 assert.match(s.q('result').textContent,/Do not resubmit/);assert.equal(s.calls.filter(c=>c.path.endsWith('/execute')).length,1);assert.equal(s.q('execute').disabled,true);
});
test('unsupported runtime remains unavailable; history uses text not HTML',async t=>{
 const s=setup(t,{unavailable:true});await flush();assert.match(s.q('status').textContent,/UNAVAILABLE/);assert.equal(s.q('review').disabled,true);
 const html='<img src=x onerror=alert(1)>';const x=setup(t,{rows:[{id:'synthetic-run',state:html,report:{scenario:html,targetUsd:3,result:html,simulatedCycles:1,scriptedNetUsd:11.75}}]});await flush();assert.equal(x.q('rows').querySelector('img'),null);assert.match(x.q('rows').textContent,/<img/);
});
