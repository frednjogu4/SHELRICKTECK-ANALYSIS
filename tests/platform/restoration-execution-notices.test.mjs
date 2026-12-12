import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const main=readFileSync(new URL('../../src/main.js',import.meta.url),'utf8');
const reason='Execution is unavailable in this release pending independent authorization and verification.';
function fixture(){const notices=[],routes=[],opened=[];const context=vm.createContext({RELEASE_POLICY:{executionAvailable:false,reason},INSTRUMENT_MAP:{NAS100:{c:'indices'}},INDEX_TV:{NASDAQ:'TVC:NDX'},state:{broker:{type:'mt5',account:{environment:'real'}}},setChartSymbol:s=>routes.push(s),goto:v=>routes.push(v),window:{open:(...args)=>opened.push(args)},toast:(...args)=>notices.push(args)});return {context,notices,routes,opened};}
test('restored index navigation describes analysis and current execution denial, not a manual-trading entitlement',()=>{
 const f=fixture();const code=main.slice(main.indexOf('function openSignalSymbol('),main.indexOf('function setChartSymbol('));vm.runInContext(code,f.context);
 // The notice must describe the CURRENT scope honestly: Exness-only instrument,
 // per-order intent required, and never a blanket "your account can trade".
 for(const symbol of ['NAS100','NASDAQ']){f.context.openSignalSymbol(symbol);const message=f.notices.at(-1)[1];assert.match(message,/Exness-only/);assert.match(message,/explicit per-order intent/);assert.doesNotMatch(message,/account can use manual orders|manual orders are possible/);}
 assert.deepEqual(f.routes,['NAS100','trade']);assert.equal(f.opened.length,1);
});
test('connection success text keeps permission separate from release authorization in DEMO, REAL and unknown mode',()=>{
 const start=main.indexOf('function mt5ConnectionScopeNotice('),end=main.indexOf('function connUI(',start);assert.ok(start>=0,'a shared notice must be used by actual connection UI');
 const f=fixture();vm.runInContext(main.slice(start,end),f.context);
 for(const mode of ['demo','real',undefined]){const message=f.context.mt5ConnectionScopeNotice(mode);assert.ok(message.includes(reason));assert.match(message,/Automatic \(Sniper\/bot\) entries and every position-management command stay disabled/);assert.doesNotMatch(message,/trading enabled|account can use manual orders/);}
 assert.match(main,/toast\(verifiedEnv\?'Exness '[\s\S]*?mt5ConnectionScopeNotice\(env\)/);
 assert.match(main,/notify\(verifiedEnv\?'Exness '[\s\S]*?mt5ConnectionScopeNotice\(env\)/);
});
