import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { createApp, configFromEnv } from '../app.js';
import { hostedPublicRoute, hostedRefusal } from '../lib/hostedguard.js';

const TOKEN='hosted-public-boundary-test-token';
const noStore={ statsToday(){throw Error('hosted public request accessed local usage');},getActive(){throw Error('hosted public request accessed local history');},addSignal(){throw Error('hosted public request wrote local history');},listSignals(){throw Error('hosted public request listed local history');},flush(){} };
const bars=(granularity)=>{const end=Math.floor(Date.now()/1000/granularity)*granularity;return Array.from({length:220},(_,i)=>{const time=end-(219-i)*granularity,close=1.1+i*.00001;return {time,open:close-.000002,high:close+.000004,low:close-.000004,close,volume:1};});};
async function boot(t, hosted=true){
  const calls=[];const feed={symbols:{'EUR/USD':'frxEURUSD'},fetchCandles:async(symbol,granularity)=>{calls.push([symbol,granularity]);return bars(granularity);},fetchActiveSymbols:async()=>[]};
  const config={...configFromEnv({AURUM_LOCAL_API_TOKEN:TOKEN,RENDER:hosted?'true':''}),apiKey:'not-used-on-hosted',openaiKey:'not-used-on-hosted',perplexityKey:'not-used-on-hosted'};
  const server=createServer(createApp({store:noStore,feed,config}));await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
  return {base:'http://127.0.0.1:'+server.address().port,calls};
}
const request=(base,path,init={})=>new Promise((resolve,reject)=>{const req=httpRequest(base+path,{method:init.method||'GET',headers:init.headers||{}},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,headers:new Headers(res.headers),json:async()=>JSON.parse(text)}));});req.on('error',reject);req.end(init.body);});
const post=(body,headers={})=>({method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});

test('hosted public status is credential-free, honest and never reads local usage',async t=>{
  const {base}=await boot(t);
  for(const path of ['/api/health','/api/platform/status','/api/release-policy']){
    const r=await request(base,path,{headers:{host:'public.example',origin:'https://public.example','sec-fetch-site':'same-origin'}});
    assert.equal(r.status,200,path);const b=await r.json();
    if(path==='/api/health'){assert.equal(b.runtime,'render-readonly');assert.equal(b.execution,false);assert.deepEqual(b.engines,{claude:false,chatgpt:false,perplexity:false});assert.deepEqual(b.available_now,[]);assert.equal(b.budget.cap,0);assert.equal(b.budget.spent,0);assert.equal(b.running,undefined);}
    if(path==='/api/platform/status')assert.equal(b.runtime,'render-readonly');
    if(path==='/api/release-policy'){assert.equal(b.mode,'ANALYSIS_ONLY');assert.equal(b.executionAvailable,false);}
  }
});

test('private local endpoints and journals stay protected in hosted and PC modes',async t=>{
  const {base}=await boot(t);
  for(const path of ['/api/signals/history','/api/signals/usage','/api/wa/status','/api/sniper/intelligence/decisions','/api/system/updates/settings']){
    const r=await request(base,path);assert.equal(r.status,401,path);
  }
  const session=await request(base,'/api/local-session',post({}, {'sec-fetch-site':'same-origin','x-aurum-local-api-token':TOKEN}));
  assert.equal(session.status,403);assert.equal((await session.json()).error,'local_session_forbidden');assert.equal(hostedRefusal({method:'POST',path:'/api/local-session'}),'HOSTED_READ_ONLY');
  const {base:pc}=await boot(t,false);
  assert.equal((await request(pc,'/api/release-policy')).status,401);
  assert.equal((await request(pc,'/api/release-policy',{headers:{'x-aurum-local-api-token':TOKEN}})).status,200);
});

test('cross-origin requests cannot read public data or mint a hosted session',async t=>{
  const {base}=await boot(t);
  for(const origin of ['https://evil.example','null','file://']){
    const r=await request(base,'/api/release-policy',{headers:{host:'public.example',origin}});assert.equal(r.status,403,origin);assert.equal(r.headers.get('access-control-allow-origin'),null);
  }
  const r=await request(base,'/api/release-policy',{headers:{host:'public.example',origin:'https://public.example','sec-fetch-site':'cross-site'}});assert.equal(r.status,403);
});

test('hosted analysis is technical-only, does not use AI keys or touch local storage, and rejects Exness input',async t=>{
  const {base,calls}=await boot(t);
  const rejected=await request(base,'/api/signals/analyze',post({symbol:'EUR/USD',candleSets:{m1:[]},dataSource:'Exness MT5 local candles'}));
  assert.equal(rejected.status,403);assert.equal((await rejected.json()).error,'exness_local_only');assert.deepEqual(calls,[]);
  const r=await request(base,'/api/signals/analyze',post({symbol:'EUR/USD',withNews:true,technicalOnly:false},{'x-ai-claude':'not-forwarded','x-ai-openai':'not-forwarded','x-ai-perplexity':'not-forwarded'}));
  assert.equal(r.status,200);const b=await r.json();assert.equal(b.data_source,'Deriv public candles');assert.equal(b.meta.mode,'technical');assert.deepEqual(b.meta.engines,[]);assert.equal(b.meta.spent,0);assert.equal(b.meta.cap,0);assert.equal(b.news.available,false);assert.equal(b.maStrategyTimeframe,'M5');assert.ok(calls.length>0);
});

test('hosted AI news briefs are refused even with configured or client keys',async t=>{
  const {base}=await boot(t);
  for(const headers of [{},{'x-ai-claude':'not-forwarded','x-ai-openai':'not-forwarded','x-ai-perplexity':'not-forwarded','x-aurum-local-api-token':TOKEN}]){
    const r=await request(base,'/api/news/expectations',post({symbol:'EUR/USD',engine:'claude'},headers));
    assert.equal(r.status,403);assert.equal((await r.json()).error,'hosted_technical_only');assert.equal(r.headers.get('cache-control'),'no-store');
  }
});

test('hosted keyless headline feed does not advertise AI settings',async t=>{
  const xml='<rss><channel><item><title>USD inflation rises</title><link>https://example.test/news</link></item></channel></rss>';
  t.mock.method(globalThis,'fetch',async()=>new Response(xml));
  const {base}=await boot(t);const r=await request(base,'/api/news/feed');assert.equal(r.status,200);
  const b=await r.json();assert.equal(b.engine,'heuristic');assert.match(b.note,/AI is unavailable on this hosted copy/);assert.doesNotMatch(b.note,/Add an AI key/);assert.ok(b.items.length>0);
});

test('public route selection is explicit and never includes private broker or journal routes',()=>{
  for(const route of ['/api/health','/api/platform/status','/api/release-policy','/api/markets/deriv','/api/intel/registry','/api/news/feed'])assert.equal(hostedPublicRoute('GET',route),true,route);
  for(const route of ['/api/signals/analyze','/api/signals/scan','/api/history/candles'])assert.equal(hostedPublicRoute('POST',route),true,route);
  for(const route of ['/api/local-session','/api/deriv/order','/api/signals/history','/api/sniper/intelligence/decisions','/api/system/updates/settings']){assert.equal(hostedPublicRoute('GET',route),false,route);assert.equal(hostedPublicRoute('POST',route),false,route);}
  assert.equal(hostedPublicRoute('PUT','/api/markets/deriv'),false);
});
