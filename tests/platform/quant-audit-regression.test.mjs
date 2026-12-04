/* Arithmetic fixtures only, not simulated live market claims. No broker I/O. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {sma,ema,emaSeries,rsi,macd,bollingerBands,atr,findLevels} from '../../server/lib/indicators.js';
import {sessionVwap,pivotLevels,wilder} from '../../server/lib/indicators.ext.js';
import {analyzeTimeframe,fibRetracement} from '../../server/lib/analyzer.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
const candles=()=>Array.from({length:60},(_,i)=>({time:1000+i*60,open:100+i,high:102+i,low:99+i,close:101+i,volume:10}));

test('SMA/EMA/Wilder reject malformed values and periods, never concatenate prices or return NaN',()=>{
  for(const fn of [sma,ema,emaSeries,wilder]){
    for(const period of [0,-1,1.5,NaN,Infinity,true,'2'])assert.equal(fn([1,2,3],period),null,`${fn.name} ${period}`);
    for(const values of [['1','2','3'],[1,null,3],[1,true,3],[1,NaN,3],[1,Infinity,3],[1,,3]])assert.equal(fn(values,2),null,fn.name);
  }
  for(const values of [[1,null,3],[1,true,3],['1','2','3']])assert.equal(rsi(values,2),null);
});

test('arithmetic-series SMA, seeded EMA, Wilder RSI, MACD and ATR match known exact values',()=>{
  const values=Array.from({length:60},(_,i)=>i+1);
  near(sma(values,3),59);near(ema(values,3),59);
  assert.equal(rsi(values),100);assert.equal(rsi([...values].reverse()),0);assert.equal(rsi(values.map(()=>5)),50);
  const m=macd(values);near(m.line,7);near(m.signal,7);near(m.histogram,0);
  near(atr(candles()),3);
});

test('MACD invalid ordering and malformed periods return unavailable, not misaligned NaN series',()=>{
  const values=Array.from({length:60},(_,i)=>i+1);
  for(const args of [[26,12,9],[12,12,9],[0,26,9],[12,26,0],[12.5,26,9]])assert.equal(macd(values,...args),null);
});

test('Bollinger bandwidth is actual band width divided by absolute middle for any multiplier',()=>{
  for(const multiplier of [1,2,3]){
    const b=bollingerBands([1,2,3],3,multiplier);
    near(b.mid,2);near(b.upper,2+multiplier*Math.sqrt(2/3));
    near(b.bandwidth,(b.upper-b.lower)/Math.abs(b.mid));
  }
  for(const mult of [0,-1,NaN,Infinity,'2'])assert.equal(bollingerBands([1,2,3],3,mult),null);
});

test('ATR and analyzer reject boolean/missing/nonnumeric OHLC or volume without creating a signal',()=>{
  for(const field of ['time','open','high','low','close','volume']){
    for(const value of [true,false,' ',{},[]]){
      const data=candles();data[20][field]=value;
      const result=analyzeTimeframe('EUR/USD',data,'1m');assert.ok(result.error,`${field}: ${value}`);assert.equal(result.signal,null);
    }
  }
  for(const value of [null,true,' ']){const data=candles();data[20].high=value;assert.equal(atr(data),null);}
  const strings=candles().map(c=>Object.fromEntries(Object.entries(c).map(([k,v])=>[k,String(v)])));
  assert.equal(analyzeTimeframe('EUR/USD',strings,'1m').error,undefined,'finite numeric provider strings are normalized before indicators');
});

test('session VWAP before reset includes the previous day session and resets exactly on the boundary',()=>{
  const reset=Date.UTC(2026,0,2,7)/1000;
  const c=(time,price,volume=1)=>({time,open:price,high:price,low:price,close:price,volume});
  const data=[c(reset-86400-1,9999),c(reset-86400,10),c(reset-3600,20,3)];
  near(sessionVwap(data,7).vwap,17.5);assert.equal(sessionVwap(data,7).bars,2);
  near(sessionVwap([...data,c(reset,30)],7).vwap,30);
  for(const hour of [-1,24,7.5,'7',NaN])assert.equal(sessionVwap(data,hour).vwap,null);
  assert.equal(sessionVwap(data.map(c=>({...c,volume:0})),7).zeroVolume,true);
});

test('prior-session pivots use the last completed session when the current day reset is still ahead',()=>{
  const boundary=Date.UTC(2026,0,2,7)/1000;
  const previous=Array.from({length:6},(_,i)=>({time:boundary-2*86400+i*3600,open:10,high:12,low:8,close:10,volume:1}));
  const current=Array.from({length:6},(_,i)=>({time:boundary-86400+i*3600,open:100,high:120,low:80,close:100,volume:1}));
  const result=pivotLevels([...previous,...current],7);
  assert.deepEqual(result,{P:10,R1:12,S1:8,R2:14,S2:6});
});

test('Fibonacci and support/resistance use actual window extremes without invented anchors',()=>{
  const data=candles();const fib=fibRetracement(data);near(fib.high,161);near(fib.low,99);
  near(fib.retracements['0.618'],161-62*.618);
  const levels=findLevels(data,50);assert.ok(levels.support.every(Number.isFinite));assert.ok(levels.resistance.every(Number.isFinite));
  assert.equal(fibRetracement([{high:5,low:5},{high:5,low:5}]),null);
});


test('session VWAP never silently omits a missing/zero-volume candle or treats a boolean as volume',()=>{
  const t=Date.UTC(2026,0,2,12)/1000;
  for(const bad of [0,null,undefined,true,false,' ',{},-1,Infinity,NaN]){
    const data=[{time:t,high:11,low:9,close:10,volume:100},{time:t+300,high:21,low:19,close:20,volume:bad}];
    const result=sessionVwap(data);
    assert.equal(result.vwap,null,String(bad));assert.equal(result.zeroVolume,true);
  }
});
