import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mt5ReadOnlyState, formatMt5ReadOnlyState } from '../../src/mt5permissions.js';

const flags={schema:'mt5-permissions-v1',freshness:'CURRENT',observed_at:1000,terminal_connected:true,
  identity_verified:true,terminal_trade_allowed:true,terminal_tradeapi_disabled:false,account_trade_allowed:true,account_trade_expert:true};
const base={auth:{status:'authenticated',last_success:999},permissions:flags,environment:'demo',stopped:false,release:{executionAvailable:false}};
const cases=[base,{...base,auth:null},{...base,auth:{}},{...base,auth:{status:'failed'}},
  {...base,permissions:{...flags,identity_verified:false}}, {...base,stopped:true},
  {...base,permissions:{...flags,account_trade_allowed:false}}, {...base,permissions:{...flags,terminal_trade_allowed:false}},
  {...base,environment:'real'}, {...base,permissions:{...flags,freshness:'REFRESH_FAILED'}},
  {...base,permissions:{}}, {...base,release:null}];

function backendStates() {
  const code=`import json,sys\nsys.path.insert(0,'bridge')\nfrom diagnosticstate import readonly_diagnostic_state\nprint(json.dumps([readonly_diagnostic_state(**case) for case in json.load(sys.stdin)]))\nassert 'MetaTrader5' not in sys.modules\n`;
  const result=spawnSync('python3',['-c',code],{encoding:'utf8',input:JSON.stringify(cases)});
  assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);
}

test('Python backend and frontend agree on actual readonly/authentication/STOP state, not socket success',()=>{
  for (const state of backendStates()) {
    const view=mt5ReadOnlyState(state,{connected:true,now:1000000});
    // Missing timestamps cannot be displayed as a current report.
    if(state.observed_at){
      for(const key of ['state','authentication','connection','read_only','execution_enabled','entry_authorized','code'])
        assert.equal(view[key],state[key],key+': '+JSON.stringify(state));
    }
    assert.equal(view.read_only,true); assert.equal(view.execution_enabled,false); assert.equal(view.entry_authorized,false);
  }
});

test('old, malformed, missing and disconnected records never become authenticated from a socket alone',()=>{
  const state=backendStates()[0];
  for(const [record,opts] of [[null,{}],[{},{}],[state,{now:1046000}],
    [state,{connected:false}],[state,{refreshFailed:true}],[{...state,observed_at:true},{}]]){
    const view=mt5ReadOnlyState(record,{now:1000000,connected:true,...opts});
    assert.equal(view.authentication,'UNVERIFIED'); assert.equal(view.execution_enabled,false);
    assert.equal(view.code,'DIAGNOSTIC_STATE_UNVERIFIED');
  }
});

test('a contradictory execution claim never renders an enabled state or raw secret fields',()=>{
  const state={...backendStates()[0],state:'EXECUTING',read_only:false,execution_enabled:true,entry_authorized:true,password:'PRIVATE_SECRET'};
  const text=formatMt5ReadOnlyState(state,{now:1000000,connected:true});
  assert.match(text,/Application state: READ_ONLY/);assert.match(text,/Application execution: DISABLED/);
  assert.doesNotMatch(text,/EXECUTING|PRIVATE_SECRET/);
});
