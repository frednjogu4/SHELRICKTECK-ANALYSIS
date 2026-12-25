import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import { SniperMonitor } from '../../cloudflare/sniper-monitor.js';
import { intelligenceCandles } from './helpers/sniper-intelligence-fixtures.mjs';

const call=(worker,path,{method='GET',body,env={}}={})=>worker.fetch(new Request('https://sniper.example'+path,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{AURUM_SIGNAL_LIMITER:{limit:async()=>({success:true})},AURUM_MARKET_LIMITER:{limit:async()=>({success:true})},...env});

test('Cloudflare intelligence is read-only, honest and never authorizes broker execution',async()=>{
  const worker=createReadOnlyWorker({requestImpl:async()=>{throw Error('unexpected provider call');}});const status=await call(worker,'/api/sniper/intelligence/status');assert.equal(status.status,200);const s=await status.json();assert.equal(s.agents.length,6);assert.equal(s.models.every(m=>m.available===false),true);assert.equal(s.executionAvailable,false);
  const c=intelligenceCandles(),r=await call(worker,'/api/sniper/intelligence/analyze',{method:'POST',body:{symbol:'TEST',timeframe:'M15',candles:c,higherTimeframe:{direction:'BUY',range:{low:80,high:140}},config:{targetMode:'objective',targetR:5}}});assert.equal(r.status,200);const d=await r.json();assert.equal(d.status,'WAIT');assert.equal(d.executionAuthorized,false);assert.equal(d.models.A.status,'UNAVAILABLE');
  for(const path of ['/api/sniper/intelligence/execute','/api/sniper/intelligence/reconcile','/api/sniper/intelligence/models/verify','/api/sniper/intelligence/decisions/x/approve'])assert.equal((await call(worker,path,{method:'POST',body:{}})).status,403);
  assert.equal((await call(worker,'/api/sniper/intelligence/monitor')).status,503);
  const decisions=await call(worker,'/api/sniper/intelligence/decisions');assert.equal(decisions.status,200);assert.equal((await decisions.json()).durable,false);
  const binding={idFromName:()=> 'monitor',get:()=>({fetch:async request=>Response.json(new URL(request.url).pathname==='/graph'?{schema:'sniper-signal-graph-v1',activeSources:2,configuredSources:20}:{schema:'sniper-monitor-v1',fresh:1})})};const bound=await call(worker,'/api/sniper/intelligence/status',{env:{SNIPER_MONITOR:binding}}),boundBody=await bound.json();assert.equal(boundBody.graph.activeSources,2);assert.equal(boundBody.monitor.fresh,1);
});

test('Cloudflare Durable Object schedules independently and persists measured monitor/graph snapshots',async()=>{
  const data=new Map();let alarm=null;const state={storage:{get:async k=>data.get(k),put:async(k,v)=>data.set(k,v),getAlarm:async()=>alarm,setAlarm:async v=>{alarm=v;}}};const now=Date.now();const c=intelligenceCandles({startSec:Math.floor(now/1000)-33*900});const env={SNIPER_MONITOR_SYMBOLS:'EUR/USD,AAPL,USOIL',SNIPER_TEST_QUOTE:async s=>s==='EUR/USD'?{price:1.1,timestamp:now,verified:true}:null,SNIPER_TEST_CANDLES:async s=>s==='EUR/USD'?{candles:c,source:'fixture'}:null};const object=new SniperMonitor(state,env);
  assert.equal((await object.fetch(new Request('https://monitor/monitor'))).status,503);await object.wake();assert.ok(alarm);await object.alarm();const snapshot=await (await object.fetch(new Request('https://monitor/monitor'))).json();assert.equal(snapshot.configured,3);assert.equal(snapshot.connected,1);assert.equal(snapshot.rows.find(r=>r.symbol==='AAPL').connection,'UNAVAILABLE');const graph=await (await object.fetch(new Request('https://monitor/graph'))).json();assert.equal(graph.schema,'sniper-signal-graph-v1');assert.ok(graph.activeSources>=1);assert.equal(data.size,1);const restarted=new SniperMonitor(state,env);await restarted.alarm();assert.equal((await (await restarted.fetch(new Request('https://monitor/monitor'))).json()).cycle,2);
});
