import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {sniperEntryReadiness,formatSniperEntryReadiness} from '../../src/sniperreadiness.js';
const now=1800000000000;
const good={now,local:true,repairLocked:true,
 identity:{broker:'mt5',brokerLabel:'EXNESS MT5',environment:'demo',authKey:'session-specific',connected:true,syncTsSec:now/1000},
 snapshot:{at:now,failed:false,positions:[]},account:{pending_orders_count:0,entry_quality_policy:'protected-entry-v1',entry_fee_configured:true},
 permissions:{schema:'mt5-permissions-v1',observed_at:now/1000,freshness:'CURRENT',terminal_connected:true,identity_verified:true,
 terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true},
 signal:{source:'Exness MT5 local candles',latest_candle_time:now/1000,signal:'BUY',mtf_signal:'BUY_CONFIRMED'},calendar:[]};
const check=(r,name)=>r.checks.find(c=>c.name===name);
test('DEMO and REAL preparation never arms or releases automatic management even with permitting flags',()=>{
 for(const environment of ['demo','real']){
  const input=structuredClone({...good,identity:{...good.identity,environment}}),before=structuredClone(input);
  const r=sniperEntryReadiness(input);
  assert.equal(r.requestedEnvironment,environment);assert.equal(r.status,'BLOCKED');
  assert.equal(r.entryAuthorized,false);assert.equal(r.autoCloseAuthorized,false);assert.equal(r.ready,false);
  assert.equal(check(r,'Execution release').status,'BLOCKED');
  assert.equal(check(r,'Trusted news validation').status,'UNKNOWN');
  assert.equal(check(r,'MT5 permissions').status,'PASS');
  assert.deepEqual(input,before);
 }
 assert.equal(sniperEntryReadiness({...good,repairLocked:false}).ready,false,'changing a client lock is not release authorization');
});
test('missing/failed/stale/future account and permission snapshots never pass readiness',()=>{
 for(const snapshot of [{...good.snapshot,at:now-45001},{...good.snapshot,at:now+10000},
   {...good.snapshot,failed:true},{...good.snapshot,positions:null}]){
  assert.equal(check(sniperEntryReadiness({...good,snapshot}),'Account-wide snapshot').status,'UNKNOWN');
 }
 for(const permissions of [null,{...good.permissions,terminal_trade_allowed:false},{...good.permissions,account_trade_expert:false},
   {...good.permissions,terminal_tradeapi_disabled:true},{...good.permissions,observed_at:(now-45001)/1000},
   {...good.permissions,freshness:'BUSY'},{...good.permissions,freshness:'REFRESH_FAILED'}]){
  assert.equal(check(sniperEntryReadiness({...good,permissions}),'MT5 permissions').status,'BLOCKED');
 }
 assert.equal(check(sniperEntryReadiness({...good,account:{...good.account,pending_orders_count:null}}),'Account-wide snapshot').status,'UNKNOWN');
});
test('unknown account and hosted contexts do not imply a live authorized identity',()=>{
 for(const identity of [{}, {...good.identity,connected:false},{...good.identity,authKey:null},{...good.identity,environment:'unknown'}]){
  const r=sniperEntryReadiness({...good,identity});assert.equal(check(r,'Account scope').status,'BLOCKED');
  assert.equal(r.requestedEnvironment,null);
 }
 assert.equal(check(sniperEntryReadiness({...good,local:false}),'Local app').status,'BLOCKED');
});
test('stale, fallback, unconfirmed, unknown and MSN/TradingView sources never qualify as broker-matched signals',()=>{
 for(const signal of [null,{}, {...good.signal,latest_candle_time:(now-300001)/1000},{...good.signal,latest_candle_time:(now+10000)/1000},
 {...good.signal,fallback:true},{...good.signal,mtf_signal:'NO_CONFIRMATION'},{...good.signal,source:'MSN Money'},
 {...good.signal,source:'TradingView widget'},{...good.signal,source:'Deriv public candles'}]){
  assert.equal(check(sniperEntryReadiness({...good,signal}),'Broker-matched signal').status,'UNKNOWN');
 }
});
test('static UI keeps locks but exposes actionable readiness and monitoring controls; MSN is link-only',()=>{
 const html=readFileSync('index.html','utf8'),doc=new JSDOM(html).window.document;
 assert.equal(doc.getElementById('sniperExecToggle').disabled,true);
 assert.equal(doc.getElementById('autoProfitCloseChk').disabled,true);
 for(const id of ['sniperEntryCheckBtn','sniperOpenMonitoringBtn']){
  const b=doc.getElementById(id);assert.equal(b.disabled,false);assert.equal(b.type,'button');
 }
 const link=doc.getElementById('msnContextLink');assert.equal(link.href,'https://www.msn.com/en-us/money/watchlist?id=a6qja2');
 assert.equal(link.target,'_blank');assert.match(link.rel,/noopener/);assert.match(link.rel,/noreferrer/);
 assert.match(link.parentElement.textContent,/not an authenticated broker feed, internal signal input or order authorization/);
});
test('actual disconnected readiness handler is read-only and never logs in or scans',async()=>{
 const {bootModuleApp}=await import('../helpers/module-app.mjs');
 const f=await bootModuleApp();try{
  f.d.getElementById('sniperEntryCheckBtn').click();await f.flush();
  assert.equal(f.qa.preparation().entryAuthorized,false);
  assert.equal(f.frames.filter(m=>['login','quote','account','positions','pending_orders','order','close','cancel_pending','place_pending'].includes(m.type)).length,0);
  assert.match(f.d.getElementById('sniperEntryReadiness').textContent,/BLOCKED/);
 }finally{f.close();}
});
