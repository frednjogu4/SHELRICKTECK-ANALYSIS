import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { createSignalLease, signalLeaseState, signalTimeframe, entryTimeText } from '../../src/signallease.js';
import { initSettingsPanels, renderCommandSignals } from '../../src/tradingcommand.js';
const now=1800000000000;
const reading={symbol:'EUR/USD',signal:'SELL',confidence:87,entry:10,stop_loss:11,tp1:8,ts:now,tf:'5m',source:'Exness MT5'};

test('original signal is immutable, uses source time, expires exactly once, and never flips direction',()=>{
 const lease=createSignalLease(reading);
 assert.ok(Object.isFrozen(lease));
 assert.equal(lease.direction,'SELL');
 assert.equal(lease.expiresAtMs,now+300000);
 assert.equal(signalLeaseState(lease,{nowMs:now+1000}).countdown,'04:59');
 assert.equal(signalLeaseState(lease,{nowMs:now+300000}).status,'EXPIRED');
 assert.equal(signalLeaseState(lease,{nowMs:now+1000,latestDirection:'BUY'}).status,'INVALIDATED');
 assert.equal(signalLeaseState(lease,{nowMs:now+1000,latestDirection:'WAIT'}).valid,false);
 assert.equal(signalLeaseState(lease,{nowMs:now+1000,intendedSide:'BUY'}).valid,false);
 assert.equal(signalLeaseState(lease,{nowMs:now+1000,symbol:'XAU/USD'}).valid,false);
 assert.equal(lease.direction,'SELL');
 assert.equal(createSignalLease(reading).expiresAtMs,lease.expiresAtMs,'rendering never renews expiry');
});
test('unknown/future timestamps, invalid levels, daily context and provider errors fail closed',()=>{
 for(const patch of [{ts:1e20},{ts:null},{ts:true},{ts:now+1},{entry:0},{tp1:12},{error:'offline'},{signal:'WAIT'},{source:'Yahoo Finance'},{tf:'1d'},{tf:'D2'},{tf:'MTF 1d'},{entry:true},{analysis_status:'INCOMPLETE'}]){
  const result=signalLeaseState(createSignalLease({...reading,...patch}),{nowMs:now});
  assert.equal(result.valid,false,JSON.stringify(patch));
 }
 assert.equal(signalLeaseState(createSignalLease({...reading,expiresAtMs:now+1000}),{nowMs:now+1000}).status,'EXPIRED');
 assert.equal(createSignalLease({...reading,tf:'1m'}).expiresAtMs,now+60000);
 assert.equal(createSignalLease({...reading,ts:now/1000}).generatedAtMs,now);
 assert.equal(signalTimeframe('MTF 1m/5m/1h'),'M5');
 assert.equal(signalTimeframe('15m'),'M15');
 assert.equal(entryTimeText(null),'Unknown');
 assert.match(entryTimeText(now),/^2027-01-15 .* UTC$/);
});
test('command watch is safe text, carries full entry date, score/timeframe and expired status',()=>{
 const dom=new JSDOM('<div id="watch"></div>'),el=dom.window.document.getElementById('watch');
 renderCommandSignals(el,[reading],now+1000);
 assert.match(el.textContent,/SELL — 87% — M5/);
 assert.match(el.textContent,/Entry Time: 2027-01-15/);
 assert.match(el.textContent,/04:59/);
 renderCommandSignals(el,[{...reading,symbol:'<img src=x onerror=alert(1)>'}],now+300000);
 assert.equal(el.querySelector('img'),null);
 assert.match(el.textContent,/EXPIRED/);
 assert.equal(el.querySelector('button'),null,'watch is not an order authority');
 dom.window.close();
});
test('real Settings markup shows one category, retains nodes/listeners and supports all cards',()=>{
 const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html),doc=dom.window.document,panels=initSettingsPanels(doc);
 const cards=[...doc.querySelectorAll('#view-settings .split > .grid > .card')];
 assert.ok(cards.length>7);
 const input=doc.getElementById('brandNameInput');input.value='Saved brand';
 let changes=0;input.addEventListener('change',()=>changes++);
 for(const button of doc.querySelectorAll('#settingsSubnav [data-set-jump]')){
  assert.equal(panels.select(button.dataset.setJump),true);
  assert.ok(cards.some(c=>!c.hidden));
  assert.ok(cards.filter(c=>!c.hidden).every(c=>c.dataset.settingsPanel===button.dataset.setJump));
 }
 assert.equal(panels.select('missing'),false);
 panels.select('settingsBrandCard');assert.equal(input.value,'Saved brand');
 input.dispatchEvent(new dom.window.Event('change'));assert.equal(changes,1);
 assert.equal(input,doc.getElementById('brandNameInput'));
 dom.window.close();
});
test('actual manual re-check rejects WAIT, reversal, offline, empty and expired linked signals',async()=>{
 const source=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
 const fn=source.slice(source.indexOf('async function preValidateManualTicketDirection('),source.indexOf('\nconst sniperPeakEquityByAccount'));
 for(const outcome of ['WAIT','BUY','error','empty','SELL']){
  const ctx={selectedSignalLease:createSignalLease({...reading,ts:Date.now()}),signalLeaseState,revokedSignalLeases:new Set(),
   bySym:{'EUR/USD':{p:10,tickAt:Date.now()}},state:{mktScan:{'EUR/USD':reading},broker:{type:'mt5'}},
   // The re-check answers with the real clock, the way a provider does: a fixed
   // timestamp from a fixture would (correctly) be refused as future evidence.
   scanSignalsPreferred:async()=>{if(outcome==='error')throw Error('offline');return outcome==='empty'?[]:[{...reading,signal:outcome,ts:Date.now()}];},
   getOrStampEnvelopeForSymbol:()=>{},recordPlatformAudit:()=>{},Date};
  vm.createContext(ctx);vm.runInContext(fn+'\nthis.check=preValidateManualTicketDirection;',ctx);
  assert.equal((await ctx.check('EUR/USD','SELL')).ok,outcome==='SELL',outcome);
  ctx.selectedSignalLease=createSignalLease({...reading,ts:Date.now()-300001});
  assert.equal((await ctx.check('EUR/USD','SELL')).ok,false);
 }
});

test('real signal-card handler locks SELL and blocks expired/reversed setups even if clicked programmatically',()=>{
 const dom=new JSDOM('<div id="sigGrid"></div><input id="orderSL"><input id="orderTP"><input id="orderTP2">');
 const doc=dom.window.document,source=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
 const fn=source.slice(source.indexOf('function renderSignals(){'),source.indexOf("\n$('#refreshSigs').onclick"));
 const ts=Date.now(),sig={...reading,ts};let opened=0;
 const ctx={document:doc,$:q=>doc.querySelector(q),state:{signals:[sig],mktScan:{},scanStatus:'ready'},bySym:{},
  isDailyReading:()=>false,hasLevels:()=>true,hasCompleteTradePlan:()=>true,liveScore:()=>87,
  setLiveData:()=>{},liveNoteFor:()=>'',measuredText:()=>'',fmtPx:String,closeText:()=>'',
  openSignalSymbol:()=>opened++,INSTRUMENT_MAP:{},syncSide:()=>{},toast:()=>{},
  createSignalLease,signalLeaseState,entryTimeText,signalCardRefreshers:new WeakMap(),revokedSignalLeases:new Set(),selectedSignalLease:null};
 vm.createContext(ctx);vm.runInContext(fn+'\nthis.renderCards=renderSignals;',ctx);ctx.renderCards();
 const button=doc.querySelector('.sig-use');assert.equal(button.disabled,false);button.onclick();
 assert.equal(opened,1);assert.equal(ctx.state.side,'SELL');assert.equal(ctx.selectedSignalLease.direction,'SELL');
 ctx.state.mktScan['EUR/USD']={...sig,ts:ts+1,signal:'BUY'};button.onclick();assert.equal(opened,1);
 ctx.state.mktScan['EUR/USD']={...sig,ts:ts+2};button.onclick();assert.equal(opened,1,'reversed original never reactivates');
 ctx.state.signals=[{...sig,ts:ts-300001}];ctx.renderCards();
 const expired=doc.querySelector('.sig-use');assert.equal(expired.disabled,true);expired.onclick();assert.equal(opened,1);
 assert.match(doc.querySelector('.signal-window').textContent,/EXPIRED/);dom.window.close();
});
