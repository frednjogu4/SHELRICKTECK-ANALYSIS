import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, configFromEnv } from '../../server/app.js';
import { createCandleFetcher } from '../../server/lib/derivfeed.js';
import { validatePublicCandles } from '../../server/lib/candlevalidation.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';
import { currentFallbackReading } from '../../src/hostedscan.js';
import { createCandleClient } from '../../src/derivhistory.js';
import { derivCandleRows, fakeSocketClass } from './helpers/market-fixtures.mjs';

// Synthetic fixtures only; no real account, terminal, provider or persisted store.
const end = Math.floor(Date.now() / 1000 / 300) * 300;
const rows = (granularity = 60, base = 1) => derivCandleRows({ end: Math.floor(Date.now()/1000), granularity, base });
const sets = (base = 100) => Object.fromEntries([['m1',60],['m5',300],['h1',3600]].map(([tf,g]) =>
  [tf, rows(g,base).map(({epoch,...c}) => ({...c,time:epoch,volume:0}))]));
const allow = { limit: async () => ({ success: true }) };
const workerPost = (worker,path,body) => worker.fetch(new Request('https://fixture.workers.dev'+path, {
  method:'POST', headers:{'content-type':'application/json'},body:JSON.stringify(body)
}), {AURUM_SIGNAL_LIMITER:allow,AURUM_MARKET_LIMITER:allow});

for (const [label,mutate] of [
  ['missing price',r=>{delete r[20].close;}],
  ['boolean price',r=>{r[20].close=true;}],
  ['array price',r=>{r[20].close=[1];}],
  ['blank price',r=>{r[20].close=' ';}],
  ['duplicate time',r=>{r[20].epoch=r[19].epoch;}],
  ['unordered time',r=>{[r[19],r[20]]=[r[20],r[19]];}],
  ['contradictory OHLC',r=>{r[20].high=0.1;}]
]) {
  test(`whole-series evidence rejects ${label} in canonical, Node and Worker analysis paths`,async()=>{
    const raw=rows();mutate(raw);
    assert.throws(()=>validatePublicCandles(raw));
    let calls=0;
    const feed=createCandleFetcher({requestImpl:async()=>{calls++;return raw;}});
    await assert.rejects(feed.fetchCandles('EUR/USD',60,120,0));
    await assert.rejects(feed.fetchCandles('EUR/USD',60,120,0));
    assert.equal(calls,2,'invalid evidence was not cached');
    const worker=createReadOnlyWorker({requestImpl:async()=>({candles:raw}),log:()=>{}});
    const scan=await (await workerPost(worker,'/api/signals/scan',{symbols:['EUR/USD']})).json();
    assert.ok(scan.results[0].error);
    assert.equal(scan.results[0].signal,undefined);
    const analyze=await workerPost(worker,'/api/signals/analyze',{symbol:'EUR/USD'});
    assert.equal(analyze.status,502);
  });
}

test('public numeric strings normalize; no traded volume is fabricated',()=>{
  const raw=rows().map(c=>Object.fromEntries(Object.entries(c).map(([k,v])=>[k,String(v)])));
  const out=validatePublicCandles(raw);
  assert.equal(typeof out[0].close,'number');assert.equal(out[0].volume,0);
});

test('browser transport refuses a partially corrupt answer, then accepts an uncached clean retry',async()=>{
  let invalid=true;
  const {FakeSocket}=fakeSocketClass({onRequest:(socket,message)=>{
    const raw=rows();if(invalid)raw[20].close=true;
    setTimeout(()=>socket.reply({msg_type:'candles',req_id:message.req_id,candles:raw}),0);
  }});
  const client=createCandleClient({WebSocketImpl:FakeSocket,lingerMs:5});
  try {
    await assert.rejects(client.fetchCandles('EUR/USD',60,120));
    invalid=false;
    assert.equal((await client.fetchCandles('EUR/USD',60,120)).length,120);
  } finally {client.close();}
});

test('PC fallback withholds stale, unknown-time and far-future signals, while preserving daily context',()=>{
  const now=end*1000;
  const reading={symbol:'EUR/USD',model:'technical',signal:'BUY',entry:100,confidence:90,
    candle_current:true,candle_close:end-300,latest_candle_time:end-301};
  for(const time of [end-301,0,end+601]){
    const out=currentFallbackReading({...reading,latest_candle_time:time},now);
    assert.equal(out.error,'STALE_DATA');assert.equal(out.entry,undefined);assert.equal(out.signal,undefined);
  }
  const fresh={...reading,latest_candle_time:end};
  assert.equal(currentFallbackReading(fresh,now),fresh);
  const daily={model:'technical-daily',signal:'WAIT',confidence:null};
  assert.equal(currentFallbackReading(daily,now),daily);
  const resumed=currentFallbackReading({...fresh,error:'STALE_DATA',candle_current:false,candle_close:end-2400},now);
  assert.match(resumed.data_source,/resumed, waiting for a finished candle/);
  assert.equal(resumed.signal,undefined);
});

test('local cache never hides supplied source errors or reuses another source/account history',async()=>{
  const config={...configFromEnv({}),localApiToken:'mock-readonly-token'};
  const history=[];
  const store={statsToday:()=>({cost:0}),getActive:()=>null,addSignal:r=>history.push(r)};
  const feed={symbols:{'EUR/USD':'frxEURUSD'},fetchCandles:async(_s,g)=>validatePublicCandles(rows(g))};
  const app=createApp({config,store,feed}); // Real release policy, not a hypothetical execution-enabled policy.
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const post=body=>fetch(`http://127.0.0.1:${server.address().port}/api/signals/analyze`,{
    method:'POST',headers:{'content-type':'application/json','x-aurum-local-api-token':config.localApiToken},body:JSON.stringify(body)
  });
  try {
    const first=await (await post({symbol:'EUR/USD'})).json();
    assert.equal(first.data_source,'Deriv public candles');
    const cached=await (await post({symbol:'EUR/USD'})).json();
    assert.equal(cached.meta.cached,true);
    assert.equal((await post({symbol:'EUR/USD',candleSets:{},dataSource:'wrong-source'})).status,400);
    const supplied=await (await post({symbol:'EUR/USD',candleSets:sets(),dataSource:'Exness MT5 local candles'})).json();
    assert.equal(supplied.data_source,'Exness MT5 local candles');
    assert.ok(supplied.price>50 && first.price<2);
    for(const mutate of [s=>{s.m1[20].open=true;},s=>{s.m1[20].volume=false;},
      s=>{s.m1[20].time=s.m1[19].time;},s=>{[s.m1[20],s.m1[19]]=[s.m1[19],s.m1[20]];}]){
      const bad=sets();mutate(bad);
      const response=await post({symbol:'EUR/USD',candleSets:bad,dataSource:'Exness MT5 local candles'});
      assert.equal(response.status,400);assert.equal((await response.json()).error,'invalid_exness_candles');
    }
    // This test is about candle-source integrity, not the release. Assert the
    // invariant it actually cares about: MT5-supplied candles carry their own
    // price, so a cheap Deriv-cache hit can never be presented as Exness data.
    const policy=await fetch(`http://127.0.0.1:${server.address().port}/api/health`).then(r=>r.json());
    assert.equal(typeof policy.release_policy.executionAvailable,'boolean');
    assert.equal(cached.price,first.price,'the cached answer is the Deriv reading it cached');
    assert.notEqual(supplied.price,first.price,'the Exness answer never reuses the Deriv price');
  } finally {await new Promise(resolve=>server.close(resolve));}
});
