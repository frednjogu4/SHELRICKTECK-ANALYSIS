import test from 'node:test';
import assert from 'node:assert/strict';
import {formatMt5Permissions} from '../../src/mt5permissions.js';

const report={schema:'mt5-permissions-v1',observed_at:1000,freshness:'CURRENT',
  terminal_connected:true,identity_verified:true,terminal_trade_allowed:true,
  terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true,
  app_automated_entries:'DISABLED_DURING_REPAIR',app_automatic_position_management:'DISABLED_DURING_REPAIR'};
const format=(r=report,opts={})=>formatMt5Permissions(r,{connected:true,now:1001000,...opts});
test('permission flags ON are not app automation or execution authorization',()=>{
  const text=format();
  assert.match(text,/flags ON — NOT execution authorization/);
  assert.match(text,/App automated entries: DISABLED during repair/);
  assert.match(text,/App automatic position management: DISABLED during repair/);
  assert.match(text,/External Python trading API restriction: OFF — flag permits/);
});
test('each independent terminal, API, account and connectivity restriction is visible',()=>{
  for(const [key,value] of Object.entries({terminal_connected:false,terminal_trade_allowed:false,
    terminal_tradeapi_disabled:true,account_trade_allowed:false,account_trade_expert:false,identity_verified:false})){
    const text=format({...report,[key]:value});
    assert.match(text,/BLOCKED by observed restriction/,key);
    assert.doesNotMatch(text,/flags ON — NOT execution authorization/);
  }
});
test('stale evidence expires even without another network response',()=>{
  const text=format(report,{now:1046000});
  assert.match(text,/— STALE/);
  assert.match(text,/UNKNOWN \(last observation: ON\)/);
  assert.doesNotMatch(text,/flags ON — NOT execution authorization/);
});
test('busy, exception and disconnect never present cached flags as current',()=>{
  for(const [r,opts,state] of [[{...report,freshness:'BUSY'},{},'BUSY'],
    [{...report,freshness:'REFRESH_FAILED'},{},'REFRESH_FAILED'],
    [report,{refreshFailed:true},'REFRESH FAILED'],[report,{connected:false},'NOT CONNECTED']]){
    const text=format(r,opts);
    assert.ok(text.includes(state));
    assert.match(text,/UNKNOWN \(last observation: ON\)/);
    assert.doesNotMatch(text,/flags ON — NOT execution authorization/);
  }
});
test('older bridges, missing flags and invalid timestamps remain UNKNOWN',()=>{
  for(const r of [null,{}, {...report,account_trade_expert:undefined},
    {...report,observed_at:null},{...report,observed_at:Infinity},{...report,observed_at:2000}]){
    const text=format(r);
    assert.match(text,/UNKNOWN/);
    assert.doesNotMatch(text,/flags ON — NOT execution authorization/);
  }
});
test('renderer projects known fields, never raw connector messages',()=>{
  const text=format({...report,message:'SECRET',password:'SECRET',terminal_path:'SECRET'});
  assert.doesNotMatch(text,/SECRET/);
});

test('protected DEMO capabilities are not described as legacy repair locks or execution authorization',()=>{const text=format({...report,app_automated_entries:'DEMO_BACKEND_GATED',app_automatic_position_management:'DEMO_OWNED_TICKET_GATED'});assert.match(text,/DEMO backend gated/);assert.match(text,/separate target authorization/);assert.match(text,/REAL disabled/);assert.match(text,/NOT execution authorization/);assert.doesNotMatch(text,/DISABLED during repair/);});
