import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {createSignalLease,signalLeaseState} from '../../src/signallease.js';
import {installReadOnlyControls} from '../../src/releasepolicy.js';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
function cut(start,end){return main.slice(main.indexOf(start),main.indexOf(end,main.indexOf(start)));}
test('actual static ticket withdraws unsupported live/REAL/early-exit claims and hides one-click control',()=>{
 const dom=new JSDOM(html),doc=dom.window.document,dispose=installReadOnlyControls(doc);
 try{
  assert.match(doc.querySelector('#ticketExecutionStatus').textContent,/DEMO BLOCKED/);
  assert.equal(doc.querySelector('#ticketOneClickRow').hidden,true);
  assert.equal(doc.querySelector('#ticketOneClickRow').hasAttribute('inert'),true);
  for(const id of ['ticketOneClickChk','oneClickChk','placeOrderBtn'])assert.equal(doc.getElementById(id).disabled,true);
  assert.doesNotMatch(html,/Manual live \(<b>REAL and DEMO|maximum loss is exactly your stake|to enable manual REAL and DEMO/);
 }finally{dispose();dom.window.close();}
});
test('one-click has no effective state while release blocked; stored preferences are preserved even on programmatic calls',()=>{
 const dom=new JSDOM('<input id="oneClickChk"><input id="ticketOneClickChk"><span id="ticketOneClickSub"></span>');let saves=0;
 const ctx={$:q=>dom.window.document.querySelector(q),state:{settings:{oneClick:true}},RELEASE_POLICY:{executionAvailable:false},isCloudflareReadonlyMode:()=>false,updateTradeHeader(){},save(){saves++;},toast(){throw Error('Must not claim enabled');}};
 vm.createContext(ctx);vm.runInContext(cut('function syncOneClickUI(){',"\n{ const oc1=$('#oneClickChk')")+';this.sync=syncOneClickUI;this.set=setOneClickMode;',ctx);
 ctx.sync();ctx.set(true);assert.equal(saves,0);assert.equal(ctx.state.settings.oneClick,true);
 assert.equal(ctx.$('#oneClickChk').checked,false);assert.equal(ctx.$('#ticketOneClickChk').checked,false);assert.equal(ctx.$('#ticketOneClickChk').disabled,true);assert.match(ctx.$('#ticketOneClickSub').textContent,/blocked/);dom.window.close();
});
test('risk cannot label public-price/notional/balance approximation as broker risk or zero equity percent',()=>{
 const dom=new JSDOM('<b id="riskTxt"></b>');const ctx={$:q=>dom.window.document.querySelector(q)};
 vm.createContext(ctx);vm.runInContext(cut('function updateRisk(){',"\n['orderAmount','orderSL'")+';this.update=updateRisk;',ctx);ctx.update();
 assert.match(ctx.$('#riskTxt').textContent,/UNVERIFIED/);assert.doesNotMatch(ctx.$('#riskTxt').textContent,/0\.0%|\$0|unlimited/);dom.window.close();
});
test('early-exit presentation never treats symbol-family or a price feed as verified resale/close capability',()=>{
 const dom=new JSDOM('<div id="resaleNote"></div>');const ctx={$:q=>dom.window.document.querySelector(q)};
 vm.createContext(ctx);vm.runInContext(cut('function renderResaleNote(I){','\nfunction syncSide(){')+';this.paint=renderResaleNote;',ctx);
 for(const I of [{c:'indices',resale:'usually'},{c:'forex',resale:'rarely'},null]){ctx.paint(I);assert.match(ctx.$('#resaleNote').textContent,/UNVERIFIED/);assert.doesNotMatch(ctx.$('#resaleNote').textContent,/stop anytime|Close always tries|live-tested|usually allowed/);}dom.window.close();
});
function autoFixture(patch){
 const dom=new JSDOM('<div id="levelsNote"></div><input id="orderSL" value="old"><input id="orderTP" value="old"><input id="orderTP2" value="old">');
 const reading={symbol:'EUR/USD',signal:'BUY',confidence:90,entry:100,stop_loss:99,tp1:103,tp2:104,ts:Date.now(),tf:'5m',source:'isolated provider fixture',...patch};
 const ctx={$:q=>dom.window.document.querySelector(q),loadCalendar:async()=>{},levelsRequestSeq:0,levelsForSym:null,state:{chart:{sym:'EUR/USD'},side:'BUY',mktScan:{}},isCloudflareHostedApp:async()=>false,
 api:async()=>({ok:true,json:async()=>({results:[reading]})}),withheldReading:()=>null,updateChartLevels(){},signalState:()=>null,updateRisk(){},createSignalLease,signalLeaseState,bySym:{'EUR/USD':{d:2}},syncSide(){throw Error('Async reading must not choose side');}};
 vm.createContext(ctx);vm.runInContext(cut('async function autofillLevels(sym){','\nfunction setChartDisplayMode(')+';this.run=autofillLevels;',ctx);return {dom,ctx,close:()=>dom.window.close()};
}
test('WAIT, incomplete, expired and contradictory automatic readings clear old references and never flip BUY/SELL',async()=>{
 for(const patch of [{signal:'WAIT'},{analysis_status:'INCOMPLETE'},{ts:Date.now()-300001},{signal:'SELL',stop_loss:101,tp1:97}]){
  const f=autoFixture(patch);try{await f.ctx.run('EUR/USD');assert.equal(f.ctx.state.side,'BUY');assert.equal(f.ctx.$('#orderSL').value,'');assert.equal(f.ctx.$('#orderTP').value,'');if(patch.ts)assert.match(f.ctx.$('#levelsNote').textContent,/EXPIRED/);}finally{f.close();}
 }
});
test('fresh matching analytical references render without claiming a direction switch or execution authority',async()=>{
 const f=autoFixture({});try{await f.ctx.run('EUR/USD');assert.equal(f.ctx.$('#orderSL').value,'99.00');assert.equal(f.ctx.$('#orderTP').value,'103.00');assert.equal(f.ctx.state.side,'BUY');assert.match(f.ctx.$('#levelsNote').textContent,/no order authorized/);}finally{f.close();}
});
