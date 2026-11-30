import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request as httpRequest } from 'node:http';
import { WebSocket } from 'ws';
import { createApp, configFromEnv } from '../app.js';
import { createStore } from '../lib/store.js';
import { attachDerivWs } from '../derivproxy.js';
import { redact } from '../lib/log.js';

const token='test-only-local-auth-exact-token';
let server, base, folder, calls=0, config;
before(async()=>{
  folder=mkdtempSync(join(tmpdir(),'aurum-boundary-'));
  config=configFromEnv({AURUM_LOCAL_API_TOKEN:token,CORS_ORIGIN:'*,null,https://trusted.example'});
  const feed={symbols:{},fetchCandles:async()=>{calls++;return [];}};
  const app=createApp({config,store:createStore(join(folder,'store.json')),feed});
  server=createServer(app); attachDerivWs(server,null,config);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  base='http://127.0.0.1:'+server.address().port;
});
after(()=>{server.closeAllConnections();server.close();rmSync(folder,{recursive:true,force:true});});
const request=(path,headers={},method='GET',body)=>fetch(base+path,{headers,method,body});
const auth={'x-aurum-local-api-token':token};

test('all sensitive route families reject missing/wrong token before work',async()=>{
  for(const path of ['/api/account','/api/signals/history','/api/signals/usage','/api/deriv/health','/api/wa/status','/api/risk/gate','/api/news/expectations']){
    for(const h of [{},{'x-aurum-local-api-token':'wrong','x-aurum-user':'admin'}]){
      const r=await request(path,h);assert.equal(r.status,401,path);assert.equal((await r.json()).error,'local_auth_required');
    }
  }
  assert.equal(calls,0);
});
test('authorized local use and public health work without wildcard CORS',async()=>{
  const health=await request('/api/health');assert.equal(health.status,200);
  assert.equal(health.headers.get('access-control-allow-origin'),null);
  assert.equal((await request('/api/signals/usage',auth)).status,200);
});
test('malicious/opaque/same-site origins fail even with correct credentials; preflights grant nothing',async()=>{
  for(const origin of ['https://evil.example','null','file://','http://127.0.0.1:9999','https://trusted.example.evil']){
    for(const method of ['GET','OPTIONS','POST']){
      const r=await request('/api/signals/usage',{...auth,origin},method);
      assert.equal(r.status,403,origin);assert.equal(r.headers.get('access-control-allow-origin'),null);
    }
  }
  assert.equal((await request('/api/signals/usage',{...auth,'sec-fetch-site':'cross-site'})).status,403);
});
test('exact allowlisted origins get origin-specific CORS but not authentication bypass',async()=>{
  const origin='https://trusted.example';
  const r=await request('/api/signals/usage',{origin});assert.equal(r.status,401);
  assert.equal(r.headers.get('access-control-allow-origin'),origin);
  const pre=await request('/api/signals/usage',{origin},'OPTIONS');assert.equal(pre.status,204);
  assert.match(pre.headers.get('vary'),/Origin/);
});
test('bootstrap requires loopback Host and browser same-origin metadata',async()=>{
  assert.equal((await request('/api/local-session',{},'POST')).status,403);
  const rebound=await new Promise(resolve=>{const req=httpRequest(base+'/api/local-session',{method:'POST',headers:{'sec-fetch-site':'same-origin',host:'evil.example'}},res=>{res.resume();resolve(res.statusCode);});req.end();});
  assert.equal(rebound,403);
  assert.equal((await request('/api/local-session',{'sec-fetch-site':'same-origin',origin:'https://trusted.example'},'POST')).status,403);
  const r=await request('/api/local-session',{'sec-fetch-site':'same-origin',origin:base},'POST');
  assert.equal(r.status,200);
  const cookie=r.headers.get('set-cookie');assert.match(cookie,/HttpOnly/i);assert.match(cookie,/SameSite=Strict/i);
  const body=await r.text();assert.equal(body.includes(token),false);
  const headers={cookie:cookie.split(';')[0],'sec-fetch-site':'same-origin',origin:base};
  assert.equal((await request('/api/signals/usage',headers)).status,200);
  assert.equal((await request('/api/signals/usage',{cookie:headers.cookie,origin:'https://evil.example','sec-fetch-site':'cross-site'})).status,403);
});
test('client identity and forwarded IP headers do not select a different operator',async()=>{
  const a=await (await request('/api/signals/history',{...auth,'x-aurum-user':'alice','x-forwarded-for':'8.8.8.8'})).json();
  const b=await (await request('/api/signals/history',{...auth,'x-aurum-user':'admin'})).json();assert.deepEqual(a,b);
});
test('WebSocket relay requires authentication and trusted Origin before upgrade',async()=>{
  for(const headers of [{},{...auth,origin:'https://evil.example'}]){
    const status=await new Promise((resolve,reject)=>{
      const ws=new WebSocket(base.replace('http:','ws:')+'/api/deriv',{headers});
      ws.on('unexpected-response',(_,res)=>{const code=res.statusCode;res.resume();ws.terminate();resolve(code);});ws.on('error',()=>{});
      ws.on('open',()=>{ws.close();reject(new Error('unauthorized upgrade accepted'));});
    });assert.equal(status,401);
  }
});
test('structured log redaction covers header-shaped secrets and nested values',()=>{
  const r=redact({authorization:'opaque',cookie:'private',password:'p',pat:'private',token:{nested:'private'},headers:{'x-aurum-local-api-token':'private','x-ai-openai':'private'}});
  assert.equal(JSON.stringify(r).includes('private'),false);assert.equal(r.authorization,'[REDACTED]');
});
