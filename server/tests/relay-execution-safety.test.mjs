import test from 'node:test';
import assert from 'node:assert/strict';
import {isReadOnlyRelayRequest} from '../derivproxy.js';
import {derivBuy,derivSell} from '../lib/tradederiv.js';
test('broker WebSocket relay permits only known read-only requests with no mixed action keys',()=>{
 for(const msg of [{ticks:'frxEURUSD',subscribe:1,req_id:4},{portfolio:1},{ticks_history:'frxEURUSD',count:20,end:'latest',style:'candles',granularity:60}])assert.equal(isReadOnlyRelayRequest(msg),true);
 for(const msg of [null,[],{buy:'MOCK'},{sell:123},{ticks:'x',buy:'MOCK'},{balance:1,set_account_settings:1},{authorize:'MOCK'},{unknown_method:1},{balance:1,portfolio:1}])assert.equal(isReadOnlyRelayRequest(msg),false);
});
test('obsolete stateless execution helpers fail before credentials or provider network',async()=>{
 await assert.rejects(derivBuy({}),{code:'execution_disabled'});await assert.rejects(derivSell(),{code:'execution_disabled'});
});
