import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {createSignalLease,signalLeaseState} from '../../src/signallease.js';
import {installReadOnlyControls} from '../../src/releasepolicy.js';
import {atrUnitFromReading,riskTemplateLevels,templateEntry,TEMPLATE_STOP_ATR} from '../../src/levelstemplate.js';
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
 localMarketScan:async()=>reading,setTimeout:()=>0,clearTimeout(){},withheldReading:()=>null,updateChartLevels(){},signalState:()=>null,updateRisk(){},createSignalLease,signalLeaseState,bySym:{'EUR/USD':{d:2}},syncSide(){throw Error('Async reading must not choose side');},
 atrUnitFromReading,riskTemplateLevels,templateEntry,TEMPLATE_STOP_ATR};
 vm.createContext(ctx);vm.runInContext(cut('function clearTicketLevels(){','\nfunction setChartDisplayMode(')+';this.run=autofillLevels;',ctx);return {dom,ctx,close:()=>dom.window.close()};
}
test('a WAIT whose volatility cannot be verified clears old references and never flips BUY/SELL',async()=>{
 /* entry 100, stop 99, tp1 103: not the WAIT contract (stop and tp1 one ATR apart), so no unit is read from it. */
 const f=autoFixture({signal:'WAIT'});try{await f.ctx.run('EUR/USD');assert.equal(f.ctx.state.side,'BUY');assert.equal(f.ctx.$('#orderSL').value,'');assert.equal(f.ctx.$('#orderTP').value,'');assert.match(f.ctx.$('#levelsNote').textContent,/No confirmed setup.*enter SL\/TP yourself/);}finally{f.close();}
});
test('WAIT with a verifiable ATR auto-fills a risk template for the chosen side, labelled as not a signal',async()=>{
 for(const side of ['BUY','SELL']){
  const f=autoFixture({signal:'WAIT',entry:100,stop_loss:99,tp1:101,tp2:102});f.ctx.state.side=side;
  try{await f.ctx.run('EUR/USD');assert.equal(f.ctx.state.side,side);
   /* stop 1.5 ATR, TP1 2.5R, TP2 4R around the reading price */
   assert.deepEqual([f.ctx.$('#orderSL').value,f.ctx.$('#orderTP').value,f.ctx.$('#orderTP2').value],side==='BUY'?['98.50','103.75','106.00']:['101.50','96.25','94.00']);
   assert.match(f.ctx.$('#levelsNote').textContent,new RegExp(side+' risk template.*Not a signal'));assert.doesNotMatch(f.ctx.$('#levelsNote').textContent,/authorized|guarantee/);
  }finally{f.close();}
 }
});
test('incomplete, expired and contradictory readings give a template for the chosen side and never flip BUY/SELL',async()=>{
 for(const patch of [{analysis_status:'INCOMPLETE'},{ts:Date.now()-300001},{signal:'SELL',stop_loss:101.5,tp1:97}]){
  const f=autoFixture({stop_loss:98.5,...patch});try{await f.ctx.run('EUR/USD');assert.equal(f.ctx.state.side,'BUY');
   assert.ok(Number(f.ctx.$('#orderSL').value)<100&&Number(f.ctx.$('#orderTP').value)>100,'BUY protection below / target above: '+f.ctx.$('#orderSL').value+' / '+f.ctx.$('#orderTP').value);
   assert.match(f.ctx.$('#levelsNote').textContent,/risk template/);if(patch.ts)assert.match(f.ctx.$('#levelsNote').textContent,/EXPIRED/);}finally{f.close();}
 }
});
test('levels the trader typed are never replaced by the template',async()=>{
 const f=autoFixture({signal:'WAIT',entry:100,stop_loss:99,tp1:101});f.ctx.levelsForSym='__manual__';f.ctx.$('#orderSL').value='97';
 try{await f.ctx.run('EUR/USD');assert.equal(f.ctx.$('#orderSL').value,'97');assert.match(f.ctx.$('#levelsNote').innerHTML,/kept/);}finally{f.close();}
});
test('fresh matching analytical references render without claiming a direction switch or execution authority',async()=>{
 const f=autoFixture({});try{await f.ctx.run('EUR/USD');assert.equal(f.ctx.$('#orderSL').value,'99.00');assert.equal(f.ctx.$('#orderTP').value,'103.00');assert.equal(f.ctx.state.side,'BUY');assert.match(f.ctx.$('#levelsNote').textContent,/no order authorized/);}finally{f.close();}
});
test('when the request fails, the ticket uses the fresh reading the chart already shows',async()=>{
 const f=autoFixture({});f.ctx.localMarketScan=async()=>({symbol:'EUR/USD',error:'FEED_ERROR',detail:'Signal service is busy',data_source:'unavailable'});
 f.ctx.state.mktScan['EUR/USD']={symbol:'EUR/USD',signal:'BUY',confidence:90,entry:100,stop_loss:99,tp1:103,tp2:104,ts:Date.now(),tf:'5m',source:'isolated provider fixture'};
 try{await f.ctx.run('EUR/USD');assert.equal(f.ctx.$('#orderSL').value,'99.00');assert.equal(f.ctx.$('#orderTP').value,'103.00');}finally{f.close();}
});
test('a failed reading says so and is retried in 30 seconds instead of leaving the ticket empty for good',async()=>{
 const f=autoFixture({});const timers=[];f.ctx.setTimeout=(fn,ms)=>{timers.push(ms);return 1;};
 f.ctx.localMarketScan=async()=>({symbol:'EUR/USD',error:'FEED_ERROR',detail:'Signal service is busy',data_source:'unavailable'});
 try{await f.ctx.run('EUR/USD');assert.match(f.ctx.$('#levelsNote').textContent,/trying again in 30 seconds/);assert.deepEqual(timers,[30000]);}finally{f.close();}
});
test('a newer reading for the chart market reaches the ticket; typed levels stay',async()=>{
 const f=autoFixture({});vm.runInContext('this.sync=syncTicketLevelsFromChart;',f.ctx);
 try{
  f.ctx.sync('EUR/USD',{symbol:'EUR/USD',signal:'BUY',confidence:90,entry:100,stop_loss:99,tp1:103,tp2:104,ts:Date.now(),tf:'5m',source:'isolated provider fixture'});
  assert.equal(f.ctx.$('#orderSL').value,'99.00');
  vm.runInContext("levelsForSym='__manual__';",f.ctx);f.ctx.$('#orderSL').value='98.7';
  f.ctx.sync('EUR/USD',{symbol:'EUR/USD',signal:'BUY',confidence:91,entry:100.5,stop_loss:99.5,tp1:103.5,tp2:104.5,ts:Date.now()+1,tf:'5m',source:'isolated provider fixture'});
  assert.equal(f.ctx.$('#orderSL').value,'98.7');
  /* an old or failed reading never fills the ticket */
  vm.runInContext('levelsForSym=null;',f.ctx);f.ctx.$('#orderSL').value='';
  f.ctx.sync('EUR/USD',{symbol:'EUR/USD',signal:'BUY',entry:100,stop_loss:99,tp1:103,ts:Date.now()-120000});
  f.ctx.sync('EUR/USD',{symbol:'EUR/USD',error:'FEED_ERROR'});
  assert.equal(f.ctx.$('#orderSL').value,'');
 }finally{f.close();}
});
test('PC scans: concurrent requests for the same markets share one server call, later ones read afresh; 429 is named',async()=>{
 let calls=0,status=200;
 const ctx={isCloudflareReadonlyMode:()=>false,Map,Date,Promise,Error,setTimeout,clearTimeout,
  api:async(_p,{body})=>{calls++;await new Promise(r=>setTimeout(r,5));return {ok:status===200,status,json:async()=>status===200?{results:body.symbols.map(symbol=>({symbol,signal:'WAIT',ts:Date.now()}))}:{error:'rate_limited',limit_per_min:12}};}};
 vm.createContext(ctx);vm.runInContext(cut('const pcScanInflight','/* ---- Cloud viewer')+';this.scan=apiSignalScan;',ctx);
 const [a,b]=await Promise.all([ctx.scan(['EUR/USD','GBP/USD']),ctx.scan(['EUR/USD'])]);
 assert.equal(calls,1);assert.equal(a.size,2);assert.equal(b.get('EUR/USD').signal,'WAIT');
 await ctx.scan(['EUR/USD','GBP/USD']);assert.equal(calls,2,'a later request reads the markets again');
 status=429;await assert.rejects(ctx.scan(['USD/JPY']),/busy \(12 scans a minute/);
});
test('the verified Exness account panel is shown on the Market Command Centre only',()=>{
 assert.match(html,/body:not\(\[data-view="overview"\]\) #exnessAccountStatus\{display:none\}/);
 const dom=new JSDOM(html);try{assert.equal(dom.window.document.querySelector('#exnessAccountStatus').closest('.view'),null);}finally{dom.window.close();}
});
