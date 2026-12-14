import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const reason='Execution is unavailable in this release pending independent authorization and verification.';
function fixture(){const notices=[],routes=[],opened=[];const context=vm.createContext({RELEASE_POLICY:{executionAvailable:false,reason},localManualAvailable:()=>false,localManualLimitsText:()=>'',INSTRUMENT_MAP:{NAS100:{c:'indices'}},INDEX_TV:{NASDAQ:'TVC:NDX'},state:{broker:{type:'mt5',account:{environment:'real'}}},setChartSymbol:s=>routes.push(s),goto:v=>routes.push(v),window:{open:(...args)=>opened.push(args)},toast:(...args)=>notices.push(args)});return {context,notices,routes,opened};}
test('restored index navigation describes analysis and current execution denial, not a manual-trading entitlement',()=>{
 const f=fixture();const code=main.slice(main.indexOf('function openSignalSymbol('),main.indexOf('function setChartSymbol('));vm.runInContext(code,f.context);
 for(const symbol of ['NAS100','NASDAQ']){f.context.openSignalSymbol(symbol);const message=f.notices.at(-1)[1];assert.ok(message.includes(reason));assert.match(message,/REAL remains read-only/);assert.doesNotMatch(message,/account can use manual orders|manual orders are possible/);}
 assert.deepEqual(f.routes,['NAS100','trade']);assert.equal(f.opened.length,1);
});
test('connection success text keeps permission separate from release authorization in DEMO, REAL and unknown mode',()=>{
 const start=main.indexOf('function mt5ConnectionScopeNotice('),end=main.indexOf('function connUI(',start);assert.ok(start>=0,'a shared notice must be used by actual connection UI');
 const f=fixture();vm.runInContext(main.slice(start,end),f.context);
 for(const mode of ['demo','real',undefined]){const message=f.context.mt5ConnectionScopeNotice(mode);assert.ok(message.includes(reason));assert.match(message,/both DEMO and REAL execution remain disabled/);assert.doesNotMatch(message,/trading enabled|account can use manual orders/);}
 assert.match(main,/toast\(verifiedEnv\?'Exness '[\s\S]*?mt5ConnectionScopeNotice\(env\)/);
 assert.match(main,/notify\(verifiedEnv\?'Exness '[\s\S]*?mt5ConnectionScopeNotice\(env\)/);
});
test('connection notice describes the owner-authorized local manual scope truthfully and only when available',()=>{
 const start=main.indexOf('function mt5ConnectionScopeNotice('),end=main.indexOf('function connUI(',start);
 const f=fixture();f.context.localManualAvailable=(action,env)=>action==='order'&&(env==='demo'||env==='real');
 f.context.localManualLimitsText=()=>'Local manual limits: at most 0.1 lots per order.';
 vm.runInContext(main.slice(start,end),f.context);
 for(const mode of ['demo','real']){const message=f.context.mt5ConnectionScopeNotice(mode);
  assert.match(message,/PC-local app only/);assert.match(message,/explicit confirmation/);assert.match(message,/Hosted pages stay read-only/);
  assert.match(message,/Local manual limits/);assert.equal(/REAL MONEY/.test(message),mode==='real');}
 const unknown=f.context.mt5ConnectionScopeNotice(undefined);assert.match(unknown,/both DEMO and REAL execution remain disabled/);
});
