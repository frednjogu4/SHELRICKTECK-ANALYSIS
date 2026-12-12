import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountSniperSimulationPanel} from '../../src/snipersimulationpanel.js';
import {installReadOnlyControls} from '../../src/releasepolicy.js';
const turns=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));};
const status={contract:'sniper-simulation-v1',executionMode:'SIMULATION',brokerVerification:'UNVERIFIED',accountMode:'UNKNOWN',liveExecutionAvailable:false,available:true,enabled:false,phase:'INACTIVE',market:'DISCONNECTED',engine:'INACTIVE',scanner:'ACTIVE',completedCycles:0,sessionProfitUsd:0};
function fixture(t){const dom=new JSDOM('<section id="sim"></section><button id="placeOrderBtn">Live</button><input id="sniperExecToggle" type="checkbox">');const root=dom.window.document.getElementById('sim');let value=structuredClone(status),time=1800000000000;const calls=[];
 const panel=mountSniperSimulationPanel({root,now:()=>time,schedule:()=>1,unschedule(){},request:async(path,options)=>{calls.push([path,options]);const data=options?{ok:true,data:{...value,enabled:path.endsWith('/start')}}:value;return {ok:true,json:async()=>data};}});
 t.after(()=>{panel.dispose();dom.window.close();});return {root,panel,calls,doc:dom.window.document,setTime:v=>time=v,setStatus:s=>value=s,q:k=>root.querySelector(`[data-sim="${k}"]`)};
}
test('SIMULATION/market/engine/scanner/broker/account statuses are separate; no cached account proof',async t=>{
 const f=fixture(t);await turns();assert.match(f.q('status').textContent,/EXECUTION MODE SIMULATION/);assert.match(f.q('status').textContent,/market DISCONNECTED/);assert.match(f.q('status').textContent,/broker UNVERIFIED/);assert.match(f.q('status').textContent,/account UNKNOWN/);
 f.setTime(1800000010001);f.panel.paint();assert.match(f.q('status').textContent,/unavailable\/stale/);assert.equal(f.q('start').disabled,true);
});
test('explicit unchecked simulation consent only; the automation release stays locked',async t=>{
 const f=fixture(t);const cleanup=installReadOnlyControls(f.doc);t.after(cleanup);await turns();assert.equal(f.q('consent').checked,false);assert.equal(f.q('start').disabled,true);assert.equal(f.doc.querySelector('#sniperExecToggle').disabled,true,'automation stays locked');assert.equal(f.doc.querySelector('#placeOrderBtn').disabled,false,'manual order control is live');
 f.q('consent').checked=true;f.q('consent').dispatchEvent(new f.doc.defaultView.Event('change'));assert.equal(f.q('start').disabled,false);f.q('start').click();await turns();
 const c=f.calls.find(c=>c[0].endsWith('/start'));assert.deepEqual(c[1].body,{consent:'SIMULATION_ONLY'});assert.equal(f.q('consent').checked,false);assert.ok(f.calls.every(c=>!c[0].includes('/deriv/')&&!c[0].includes('/loop/start')));
});
test('contradictory account/live proof is rejected rather than displayed',async t=>{
 const f=fixture(t);await turns();f.setStatus({...status,brokerVerification:'VERIFIED',accountMode:'REAL',liveExecutionAvailable:true});await f.panel.refresh();assert.match(f.q('status').textContent,/unavailable\/stale/);assert.equal(f.q('start').disabled,true);
});
