import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {mountSniperAnalysis} from '../../src/sniperanalysisui.js';
import {installReadOnlyControls} from '../../src/releasepolicy.js';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const initializer=main.slice(main.indexOf('function initializeRestoredDemoSniper()'),main.indexOf('function syncSniperUiControls()'));
function setup(scan){
 const dom=new JSDOM(readFileSync(new URL('../../index.html',import.meta.url),'utf8'));
 const doc=dom.window.document;
 const stop={latched:true,generation:7},settings={fixedLots:.01,netProfitTargetUsd:3};let calls=0;
 const context=vm.createContext({document:doc,window:dom.window,$:s=>doc.querySelector(s),INSTR:[{s:'XAU/USD',n:'Gold'},{s:'EUR/USD',n:'Euro'}],mountSniperAnalysis,
  scanSignalsPreferred:async symbols=>{calls++;return scan(symbols);},stop,settings,
  bridge:new Proxy({}, {get(){throw Error('Broker transport must never be accessed');}})});
 vm.runInContext(initializer+';this.init=initializeRestoredDemoSniper;',context);
 const controls=installReadOnlyControls(doc);
 return {context,dom,doc,stop,settings,calls:()=>calls,close(){controls();dom.window.close();}};
}
test('restored actual-page adapter is idempotent analysis-only, safely renders WAIT and cannot acknowledge STOP or arm',async()=>{
 const f=setup(async ([symbol])=>[{symbol,signal:'WAIT',ts:Date.now(),latest_candle_time:Date.now()/1000,source:'isolated candle fixture',wait_detail:'<img src=x onerror=alert(1)>'}]);
 try{
  const c=f.context.init();assert.equal(f.context.init(),c);
  assert.equal(f.doc.querySelectorAll('#sniperAnalysisSymbol option').length,2);
  assert.equal(f.doc.querySelector('#sniperDemoAcknowledgeRestart'),null);
  await c.run();assert.equal(f.calls(),1);
  const panel=f.doc.querySelector('#sniperReadOnlyAnalysis');
  assert.match(panel.textContent,/WAIT/);assert.equal(panel.querySelector('img'),null);
  assert.equal(f.doc.querySelector('#sniperExecToggle').disabled,true);
  assert.equal(f.doc.querySelector('#sniperDemoExecute').disabled,true);
  assert.deepEqual(f.stop,{latched:true,generation:7});assert.deepEqual(f.settings,{fixedLots:.01,netProfitTargetUsd:3});
 }finally{f.close();}
});
test('restored adapter ignores late provider results after page disposal and never replays them',async()=>{
 let resolve;const f=setup(()=>new Promise(r=>resolve=r));
 try{
  const c=f.context.init(),pending=c.run();await Promise.resolve();
  f.dom.window.dispatchEvent(new f.dom.window.Event('pagehide'));
  resolve([{symbol:'XAU/USD',signal:'BUY',ts:Date.now(),source:'isolated fixture'}]);await pending;
  assert.doesNotMatch(f.doc.querySelector('[data-analysis="result"]').textContent,/BUY/);
  assert.equal(f.context.initializeRestoredDemoSniper.controller,null);
  assert.deepEqual(f.stop,{latched:true,generation:7});assert.equal(f.calls(),1);
 }finally{f.close();}
});
