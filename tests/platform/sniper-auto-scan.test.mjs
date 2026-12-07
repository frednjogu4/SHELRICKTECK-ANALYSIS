import test from 'node:test';
import assert from 'node:assert/strict';
import {createSniperAutoScan} from '../../src/sniperautoscan.js';
const flush=async()=>{for(let i=0;i<25;i++)await Promise.resolve();};
function fixture({symbols=['ONE','TWO','THREE'],scan=async ss=>ss.map(symbol=>({symbol,signal:'WAIT',source:'SYNTHETIC TEST ONLY'}))}={}){
 let scope='account-one',list=symbols,seq=0;const timers=new Map(),results=[],states=[];
 const c=createSniperAutoScan({scan,getSymbols:()=>list,getScope:()=>scope,onResult:r=>results.push(r),onState:s=>states.push(s),
  setTimeoutImpl:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeoutImpl:id=>timers.delete(id),now:()=>1800000000000});
 return {c,timers,results,states,setScope:s=>scope=s,setSymbols:s=>list=s,async next(ms=30000){const entry=[...timers].find(([,v])=>v.ms===ms);assert.ok(entry,'expected scheduled timer');timers.delete(entry[0]);entry[1].fn();await flush();}};
}
test('scanner boots OFF, never scans without explicit start, and owns no execution API',async()=>{
 let calls=0;const f=fixture({scan:async()=>{calls++;return [];}});await flush();assert.equal(calls,0);assert.equal(f.c.status().enabled,false);assert.equal(f.timers.size,0);
 assert.deepEqual(Object.keys(f.c).sort(),['checkContext','dispose','start','status','stop']);f.c.dispose();
});
test('all requested unique markets scan and next cycle starts only after completion plus interval',async()=>{
 const calls=[];const f=fixture({symbols:['ONE','TWO','ONE','THREE'],scan:async ss=>{calls.push(...ss);return ss.map(symbol=>({symbol,signal:'WAIT'}));}});
 f.c.start();await flush();assert.deepEqual(calls,['ONE','TWO','THREE']);assert.equal(f.results.length,3);assert.equal(f.c.status().completed,3);assert.equal(f.c.status().lastCompletedAt,1800000000000);
 await f.next();assert.equal(calls.length,6);f.c.dispose();assert.equal(f.timers.size,0);
});
test('at most two market scans are in flight and stopping discards late results',async()=>{
 const queued=[],calls=[];const f=fixture({scan:ss=>{calls.push(ss[0]);return new Promise(r=>queued.push(()=>r(ss.map(symbol=>({symbol,signal:'BUY'})))));}});
 f.c.start();await flush();assert.equal(calls.length,2);assert.equal(f.c.status().inFlight,2);
 f.c.stop();assert.equal(f.c.start(),false);queued.splice(0).forEach(fn=>fn());await flush();assert.equal(f.results.length,0);assert.equal(calls.length,2);assert.equal(f.c.status().enabled,false);assert.equal(f.c.status().inFlight,0);f.c.dispose();
});
test('account switch revokes scan, ignores old replies and does not automatically restart',async()=>{
 let resolve;const f=fixture({symbols:['ONE'],scan:()=>new Promise(r=>resolve=r)});f.c.start();await flush();f.setScope('account-two');f.c.checkContext();resolve([{symbol:'ONE',signal:'SELL'}]);await flush();assert.equal(f.results.length,0);assert.equal(f.c.status().reason,'ACCOUNT_CHANGED');assert.equal(f.c.status().enabled,false);f.c.dispose();
});
test('watchlist change stops the frozen scan scope before publishing a reply',async()=>{
 let resolve;const f=fixture({symbols:['ONE'],scan:()=>new Promise(r=>resolve=r)});f.c.start();await flush();f.setSymbols(['TWO']);resolve([{symbol:'ONE'}]);await flush();assert.equal(f.results.length,0);assert.equal(f.c.status().reason,'SCOPE_CHANGED');f.c.dispose();
});
test('timeout halts, prevents overlapping restarts until underlying provider settles, no invented signal',async()=>{
 let resolve;const f=fixture({symbols:['ONE'],scan:()=>new Promise(r=>resolve=r)});f.c.start();await flush();await f.next();assert.equal(f.c.status().enabled,false);assert.equal(f.c.status().reason,'SCAN_TIMEOUT');assert.equal(f.results[0].error,'SCAN_UNAVAILABLE');assert.equal(f.results[0].signal,undefined);assert.equal(f.c.start(),false);resolve([{symbol:'ONE',signal:'BUY'}]);await flush();assert.equal(f.results.length,1);assert.equal(f.c.status().inFlight,0);f.c.dispose();
});
test('missing results overwrite old availability with explicit failure and do not fabricate prices',async()=>{
 const f=fixture({symbols:['ONE'],scan:async()=>[]});f.c.start();await flush();assert.deepEqual(f.results,[{symbol:'ONE',error:'SCAN_NO_DATA',source:'unavailable'}]);f.c.dispose();
});
test('provider exceptions are sanitized, halt polling, and never expose raw error text',async()=>{
 const f=fixture({symbols:['ONE'],scan:async()=>{throw Error('PRIVATE PASSWORD TOKEN');}});f.c.start();await flush();assert.equal(f.c.status().reason,'SCAN_FAILED');assert.equal(f.c.status().enabled,false);assert.doesNotMatch(JSON.stringify(f.results),/PRIVATE|PASSWORD|TOKEN/);assert.equal(f.timers.size,0);f.c.dispose();
});
test('empty universe never enables a scanner; dispose prevents late callbacks or restart',async()=>{
 const empty=fixture({symbols:[]});assert.equal(empty.c.start(),false);assert.equal(empty.c.status().reason,'NO_MARKETS');empty.c.dispose();
 let resolve;const f=fixture({symbols:['ONE'],scan:()=>new Promise(r=>resolve=r)});f.c.start();await flush();f.c.dispose();const count=f.states.length;resolve([{symbol:'ONE'}]);await flush();assert.equal(f.states.length,count);assert.equal(f.results.length,0);assert.equal(f.c.start(),false);
});
test('unsafe polling rates and excess concurrency are rejected',()=>{
 for(const limits of [{intervalMs:10},{concurrency:3},{timeoutMs:0}])assert.throws(()=>createSniperAutoScan({scan:async()=>[],getSymbols:()=>[],getScope:()=>'',onResult:()=>{},...limits}),/INVALID_SCAN_CONFIGURATION/);
});
