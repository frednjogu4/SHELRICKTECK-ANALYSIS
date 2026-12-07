import test from 'node:test';
import assert from 'node:assert/strict';
import {createSniperEvidenceReader} from '../../src/sniperread.js';
// All rows/proof in these tests are synthetic, not broker acceptance evidence.
function fixture({reading={symbol:'EUR/USD',source:'Exness MT5 local candles',broker_symbol:'EURUSD_test'},scan,collectProof}={}){
 let scope='account-one',active=true;const calls=[];
 const read=createSniperEvidenceReader({getScope:()=>scope,scan:scan||(async()=>[reading]),
  mt5History:async(...args)=>{calls.push(['mt5',...args]);return {candles:['SYNTHETIC MT5 ROWS']};},
  publicCandles:async(...args)=>{calls.push(['public',...args]);return ['SYNTHETIC PUBLIC ROWS'];},
  collectProof:collectProof||(async({symbol,fetchCandles})=>({symbol,timeframes:await fetchCandles('H4',14400,260),notice:'SYNTHETIC TEST PROOF'}))});
 return {read,calls,reading,context:{isCurrent:()=>active},stop:()=>active=false,switch:()=>scope='account-two'};
}
test('manual and automatic analysis share complete proof with exact MT5 broker symbol, without mutating scan input',async()=>{
 const f=fixture();const result=await f.read(['EUR/USD'],f.context);
 assert.deepEqual(f.calls,[['mt5','EURUSD_test','H4',260]]);assert.deepEqual(result[0].indicator_proof.timeframes,['SYNTHETIC MT5 ROWS']);
 assert.equal(f.reading.indicator_proof,undefined);assert.notEqual(result[0],f.reading);
});
test('public evidence stays public and is never fetched through MT5',async()=>{
 const f=fixture({reading:{symbol:'EUR/USD',source:'Deriv public candles',fallback:true}});
 await f.read(['EUR/USD']);assert.deepEqual(f.calls,[['public','EUR/USD',14400,260]]);
});
for(const reading of [{symbol:'EUR/USD',source:'UNKNOWN'},{symbol:'EUR/USD',source:'Exness MT5 local candles',fallback:true},{symbol:'EUR/USD',error:'NO_HISTORY',source:'Exness MT5 local candles'}])test('unknown, inconsistent fallback or unavailable evidence cannot invent supplemental proof: '+JSON.stringify(reading),async()=>{
 const f=fixture({reading});const result=await f.read(['EUR/USD']);assert.equal(result[0].indicator_proof,undefined);assert.deepEqual(f.calls,[]);
});
for(const action of ['stop','switch'])test(action+' during base scan prevents supplemental reads and discards results',async()=>{
 let resolve;const f=fixture({scan:()=>new Promise(r=>resolve=r)});const pending=f.read(['EUR/USD'],f.context);f[action]();resolve([f.reading]);assert.deepEqual(await pending,[]);assert.deepEqual(f.calls,[]);
});
test('stop during supplemental history discards proof, and prevents any subsequent timeframe read',async()=>{
 let next;const f=fixture({collectProof:async({fetchCandles})=>{
  await fetchCandles('H4',14400,260);await new Promise(r=>next=r);
  await assert.rejects(fetchCandles('D1',86400,260),/ANALYSIS_CONTEXT_CHANGED/);
  return {notice:'SYNTHETIC late proof'};
 }});
 const pending=f.read(['EUR/USD'],f.context);while(!next)await Promise.resolve();f.stop();next();
 assert.deepEqual(await pending,[]);assert.equal(f.calls.length,1);
});
test('an already-stopped context sends no base scan request',async()=>{
 let called=false;const f=fixture({scan:async()=>{called=true;return [];}});f.stop();assert.deepEqual(await f.read(['EUR/USD'],f.context),[]);assert.equal(called,false);
});
test('the production proof collector automatically requests all six histories and leaves provider failures unavailable',async()=>{
 const calls=[],seconds={M1:60,M5:300,M15:900,H1:3600,H4:14400,D1:86400};
 const now=Math.floor(Date.now()/1000);
 const read=createSniperEvidenceReader({scan:async()=>[{symbol:'EUR/USD',source:'Exness MT5 local candles',broker_symbol:'EURUSD_fixture'}],getScope:()=> 'SYNTHETIC-ACCOUNT',
  publicCandles:async()=>{assert.fail('No fallback allowed for MT5 proof');},
  mt5History:async(symbol,tf,count)=>{
   calls.push([symbol,tf,count]);if(tf==='D1')throw Error('SYNTHETIC missing D1 history');
   const step=seconds[tf],end=Math.floor(now/step)*step;
   return {candles:Array.from({length:260},(_,i)=>({time:end-(259-i)*step,open:100+i*.01,high:101+i*.01,low:99+i*.01,close:100.5+i*.01,volume:0}))};
  }});
 const [result]=await read(['EUR/USD']);
 assert.deepEqual(new Set(calls.map(c=>c[1])),new Set(Object.keys(seconds)));assert.ok(calls.every(c=>c[0]==='EURUSD_fixture'&&c[2]===260));
 assert.equal(result.indicator_proof.timeframes.length,6);
 for(const proof of result.indicator_proof.timeframes)assert.equal(proof.status,proof.timeframe==='D1'?'UNAVAILABLE':'AVAILABLE',proof.timeframe);
 assert.equal(result.signal,undefined,'proof collection never invents or replaces the shared signal');
});
