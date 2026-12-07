import test from 'node:test';
import assert from 'node:assert/strict';
import {overviewCandidates,createOverviewRotation} from '../../src/sniperoverview.js';
const NOW=1800000030000;
const reading=(symbol,more={})=>({symbol,signal:'BUY',confidence:80,entry:100,stop_loss:99,tp1:103,latest_candle_time:NOW/1000-60,candle_current:true,mtf_signal:'BUY_CONFIRMED',source:'SYNTHETIC TEST — NOT LIVE',...more});
const signal=(more={})=>({symbol:'EUR/USD',timeframe:'M1',side:'BUY',status:'ACTIVE',mode:'SIGNALS_ONLY',executionEligible:false,entry:100,stop_loss:99,tp1:102.1,tp2:103,rr:2.1,candleCloseAt:NOW-30000,lastEvaluatedAt:NOW-30000,expiresAt:NOW+150000,source:'SYNTHETIC TEST — NOT LIVE',...more});
test('overview ranks actual fresh reference plans only, respecting watchlist and no fabricated WAIT setups',()=>{
 const readings=Object.fromEntries(['EUR/USD','US100','GBP/USD','US30','XAU/USD'].map(s=>[s,reading(s)]));
 readings['US100']=reading('US100',{signal:'SELL',stop_loss:101,tp1:97,confidence:90});readings['GBP/USD'].signal='WAIT';readings['US30'].latest_candle_time=NOW/1000-301;
 const input=JSON.stringify(readings);
 const list=overviewCandidates({symbols:['EUR/USD','US100','GBP/USD','US30'],readings,now:NOW});
 assert.deepEqual(list.map(c=>[c.symbol,c.side]),[['US100','SELL'],['EUR/USD','BUY']]);assert.equal(JSON.stringify(readings),input);
 assert.equal(overviewCandidates({symbols:['EUR/USD'],readings:{'EUR/USD':reading('EUR/USD',{tp1:101})},now:NOW}).length,0);
});
test('durable overview deduplicates symbols, uses latest valid setup, and never falls back to canonical readings',()=>{
 const list=overviewCandidates({symbols:['EUR/USD','US100'],backend:true,signals:[signal(),signal({timeframe:'M5',candleCloseAt:NOW-300000,lastEvaluatedAt:NOW-300000}),signal({symbol:'US100'})],now:NOW});
 assert.equal(list.length,2);assert.equal(list.find(c=>c.symbol==='EUR/USD').timeframe,'M1');
 assert.deepEqual(overviewCandidates({symbols:['EUR/USD'],backend:true,signals:[],readings:{'EUR/USD':reading('EUR/USD')},now:NOW}),[]);
});
for(const more of [{status:'EXPIRED'},{status:'INVALIDATED'},{status:'AMBIGUOUS'},{status:'TP2_OBSERVED'},{side:'WAIT'},{expiresAt:NOW},{lastEvaluatedAt:NOW+1},{lastEvaluatedAt:NOW-181000,candleCloseAt:NOW-181000},{candleCloseAt:NOW+1},{lastEvaluatedAt:null},{mode:'REAL'},{executionEligible:true},{source:''},{entry:'100'},{tp1:101},{tp2:101},{rr:NaN},{timeframe:'W1'},{symbol:'UNSUPPORTED'}])test('durable display excludes invalid/stale record '+JSON.stringify(more),()=>{
 assert.deepEqual(overviewCandidates({symbols:['EUR/USD'],signals:[signal(more)],backend:true,now:NOW}),[]);
});
function fixture(){
 let time=NOW,selected='A',active=true,pending=false,seq=0,list=['A','B','C'].map(symbol=>({symbol}));const timers=new Map(),calls=[],contexts=[];
 const rotation=createOverviewRotation({now:()=>time,getCandidates:()=>list,getSelected:()=>selected,isActive:()=>active,isBusy:()=>pending,
  onSelect:(c,context)=>{selected=c.symbol;calls.push(c.symbol);contexts.push(context);},
  setTimeoutImpl:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeoutImpl:id=>timers.delete(id)});
 return {rotation,calls,contexts,timers,setList:v=>list=v.map(symbol=>({symbol})),setActive:v=>active=v,setPending:v=>pending=v,setSelected:v=>selected=v,advance(ms){time+=ms;rotation.sync();},selected:()=>selected};
}
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
test('sequential rotation cycles every eight seconds without skipping lower-ranked markets or overlapping timers',async()=>{
 const f=fixture();try{f.rotation.sync();f.advance(7999);assert.deepEqual(f.calls,[]);f.advance(1);await flush();assert.deepEqual(f.calls,['B']);f.advance(8000);await flush();f.advance(8000);await flush();assert.deepEqual(f.calls,['B','C','A']);assert.equal(f.timers.size,1);}finally{f.rotation.dispose();assert.equal(f.timers.size,0);}
});
test('new signals select first eligible market, expired signals disappear, one signal does not refetch forever',async()=>{
 const f=fixture();try{f.setSelected('unranked');f.rotation.sync();await flush();assert.deepEqual(f.calls,['A']);f.setList(['B']);f.rotation.sync();await flush();assert.equal(f.selected(),'B');f.advance(8000);await flush();assert.deepEqual(f.calls,['A','B']);f.setList([]);f.rotation.sync();assert.equal(f.rotation.status().reason,'NO_FRESH_SIGNALS');assert.equal(f.timers.size,0);}finally{f.rotation.dispose();}
});
test('manual pause/resume/next and hidden, stopped or inactive view cancel rotation and in-flight publication authority',async()=>{
 const f=fixture();try{f.rotation.sync();f.advance(8000);await flush();assert.equal(f.contexts[0].isCurrent(),true);f.rotation.pause();assert.equal(f.contexts[0].isCurrent(),false);f.advance(16000);assert.deepEqual(f.calls,['B']);assert.equal(f.timers.size,0);f.rotation.resume();f.advance(8000);await flush();assert.deepEqual(f.calls,['B','C']);f.rotation.next();await flush();assert.equal(f.selected(),'A');f.setActive(false);f.rotation.sync();assert.equal(f.contexts.at(-1).isCurrent(),false);assert.equal(f.timers.size,0);f.advance(8000);assert.equal(f.selected(),'A');f.setActive(true);f.rotation.sync();f.advance(7999);assert.equal(f.selected(),'A');}finally{f.rotation.dispose();}
});
test('chart in progress defers rotation, removed signal invalidates late chart context',async()=>{
 const f=fixture();try{f.rotation.sync();f.setPending(true);f.advance(8000);assert.deepEqual(f.calls,[]);f.setPending(false);f.rotation.sync();await flush();assert.equal(f.selected(),'B');f.setList(['A']);assert.equal(f.contexts.at(-1).isCurrent(),false);}finally{f.rotation.dispose();assert.equal(f.contexts.at(-1).isCurrent(),false);}
});
