import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStore} from '../lib/store.js';
import {createApp,configFromEnv,authenticatedFetch} from './helpers/authenticated-api.mjs';
import {createTrustedNews,validateNewsPacket,NEWS_POLICY} from '../lib/trustednews.js';
const now=Date.parse('2026-11-23T10:00:00Z')/1000;
const key='MOCK-SIGNING-KEY-0123456789-ABCDEFGHIJ';
const input={symbol:'XAUUSD',binding:'MOCK_ACCOUNT_BINDING',nonce:'MOCK_NONCE_1234567890'};
const event=()=>({CalendarId:'1',Country:'United States',Currency:'USD',Event:'Mock scheduled release',Date:'2026-11-23T15:00:00',LastUpdate:'2026-11-23T09:00:00',Importance:3,DateSpan:'0'});
const packet=()=>({...input,version:NEWS_POLICY.version,origin:NEWS_POLICY.origin,fetchedAt:now,httpDate:now,from:now-86400,to:now+86400,events:[event()]});
function service(patch={}){return createTrustedNews({now:()=>now,env:{AURUM_NEWS_SIGNING_KEY:key,TRADING_ECONOMICS_API_KEY:'MOCK_PROVIDER_KEY'},fetchImpl:async(url,options)=>{assert.equal(url.origin,NEWS_POLICY.origin);assert.equal(options.redirect,'error');return new Response(JSON.stringify([event()]),{headers:{date:new Date(now*1000).toUTCString(),'content-type':'application/json'}});},...patch});}
test('official-provider packet is independently validated by Node and Python, bound to nonce/account/symbol',async()=>{
 const proof=await service().attest(input);assert.equal(proof.evidence.code,'NEWS_CLEAR');assert.equal(proof.payload.includes('MOCK_PROVIDER_KEY'),false);
 const script=`import sys,json;sys.path.insert(0,'bridge');from trusted_news import verify_attestation\nx=json.load(sys.stdin)\nr=verify_attestation(x['proof'],key=x['key'],symbol=x['symbol'],binding=x['binding'],nonce=x['nonce'],now=x['now']);print(json.dumps(r))`;
 const r=spawnSync('python3',['-c',script],{input:JSON.stringify({proof,key,...input,now}),encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).code,'NEWS_CLEAR');
 proof.payload=proof.payload.replace('MOCK_ACCOUNT_BINDING','FORGED_ACCOUNT');const forged=spawnSync('python3',['-c',script],{input:JSON.stringify({proof,key,...input,now}),encoding:'utf8'});assert.notEqual(forged.status,0);assert.match(forged.stderr,/NEWS_SIGNATURE_INVALID/);
});
test('empty/stale/country/currency/event/impact/missing coverage fail closed',()=>{
 const cases=[p=>p.events=[],p=>p.fetchedAt=now-21,p=>p.httpDate=now-61,p=>p.origin='https://evil.example',p=>p.nonce='OTHER',p=>p.events[0].Importance=null,p=>p.events[0].Date='bad',p=>p.events[0].Currency='EUR',p=>p.events[0].Country='Unknown',p=>p.events[0].DateSpan='1',p=>p.events[0].Date='2026-11-23T10:05:00',p=>p.symbol='EURUSD'];
 for(const mutate of cases){const p=packet();mutate(p);assert.throws(()=>validateNewsPacket(p,{...input,now}));}
 assert.throws(()=>validateNewsPacket({...packet(),symbol:'EURUSD'},{...input,symbol:'EURUSD',now}),{code:'NEWS_CURRENCY_COVERAGE_MISSING'});
});
test('missing key, provider auth, outages, wrong identity, stale/cached/truncated data never produce clearance',async()=>{
 await assert.rejects(service({env:{}}).attest(input),{code:'NEWS_SIGNING_KEY_REQUIRED'});
 await assert.rejects(service({env:{AURUM_NEWS_SIGNING_KEY:key}}).attest(input),{code:'NEWS_PROVIDER_KEY_REQUIRED'});
 for(const response of [()=>new Response('{}',{status:401}),()=>new Response('[]',{headers:{date:new Date(now*1000).toUTCString(),'content-type':'application/json'}}),()=>new Response(JSON.stringify([event()]),{headers:{date:new Date((now-1000)*1000).toUTCString(),'content-type':'application/json'}}),()=>{throw new Error('do not leak secret URL');}])await assert.rejects(service({fetchImpl:async()=>response()}).attest(input));
});
test('authenticated local news route ignores client clearance flags and returns a signed provider packet',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sniper-news-test-'));const newsDeps={now:()=>now,env:{AURUM_NEWS_SIGNING_KEY:key,TRADING_ECONOMICS_API_KEY:'MOCK_PROVIDER_KEY'},fetchImpl:async()=>new Response(JSON.stringify([event()]),{headers:{date:new Date(now*1000).toUTCString(),'content-type':'application/json'}})};
 const app=createApp({store:createStore(join(dir,'store.json')),config:configFromEnv({}),feed:{symbols:{},fetchCandles:async()=>[]},newsDeps});const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{const url=`http://127.0.0.1:${server.address().port}/api/sniper/news`;const unauthorized=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});assert.equal(unauthorized.status,401);const response=await authenticatedFetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...input,news_clear:true})});assert.equal(response.status,200);const p=await response.json();assert.equal(p.ok,true);assert.equal(validateNewsPacket(JSON.parse(p.payload),{...input,now}).ok,true);}
 finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});

test('standalone server and bridge ship identical trusted news policy',()=>{assert.equal(readFileSync(new URL('../lib/news_policy.json',import.meta.url),'utf8'),readFileSync(new URL('../../bridge/news_policy.json',import.meta.url),'utf8'));});
