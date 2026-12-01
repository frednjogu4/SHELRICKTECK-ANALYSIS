import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSniperManualReview,confirmSniperManualReview} from '../../src/snipermanualreview.js';
const now=Date.now();
const fixture=()=>({local:true,now,symbol:'EUR/USD',identity:{connected:true,broker:'mt5',authKey:'bound:real',environment:'real',accountId:'••••1234',currency:'USD'},account:{journal_account_key:'opaque'},signal:{symbol:'EUR/USD',signal:'BUY',mtf_signal:'BUY_CONFIRMED',source:'Exness MT5 local candles',latest_candle_time:now/1000,entry:1.1,stop_loss:1.09,tp1:1.12}});
test('REAL and DEMO review is non-executing and explicitly requires separate manual order confirmation',()=>{
 for(const environment of ['real','demo']){const f=fixture();f.identity.environment=environment;const before=structuredClone(f),r=prepareSniperManualReview(f);assert.equal(r.ok,true);assert.equal(r.orderAuthorized,false);assert.match(r.reason,/manual confirmation in MT5/);assert.deepEqual(f,before);assert.equal(confirmSniperManualReview(r,prepareSniperManualReview({...f,now:now+1000})),true);}
});
test('review fails for stale/fallback/mismatched setup, disconnected/unknown account, hosted mode or STOP',()=>{
 for(const patch of [{local:false},{emergency:true},{identity:{...fixture().identity,connected:false}},{identity:{...fixture().identity,environment:'unknown'}},{account:{}},{symbol:'XAU/USD'},{signal:{...fixture().signal,latest_candle_time:(now-301000)/1000}},{signal:{...fixture().signal,source:'Deriv public candles'}},{signal:{...fixture().signal,fallback:true}}]){const r=prepareSniperManualReview({...fixture(),...patch});assert.equal(r.ok,false);assert.equal(r.orderAuthorized,false);}
});
test('each review confirmation expires and is invalidated by account, binding, mode, setup changes and STOP',()=>{
 const f=fixture(),before=prepareSniperManualReview(f);
 for(const patch of [{now:now+30001},{now:now-1},{emergency:true},{identity:{...f.identity,authKey:'other'}},{identity:{...f.identity,environment:'demo',authKey:'bound:demo'}},{account:{journal_account_key:'other'}},{signal:{...f.signal,tp1:1.13}}])assert.equal(confirmSniperManualReview(before,prepareSniperManualReview({...f,...patch})),false);
});
