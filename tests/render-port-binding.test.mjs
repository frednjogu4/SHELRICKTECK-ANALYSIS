import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {listenAddress} from '../server/lib/listenaddress.js';
import {createApp,configFromEnv} from '../server/app.js';
import {createStore} from '../server/lib/store.js';

test('Render forces public host, respects PORT and uses10000only as cloud fallback',()=>{
 assert.deepEqual(listenAddress({PORT:'10000',HOST:'127.0.0.1'},{cloud:true}),{host:'0.0.0.0',port:10000});
 assert.deepEqual(listenAddress({PORT:'12345',HOST:'localhost'},{cloud:true}),{host:'0.0.0.0',port:12345});
 assert.deepEqual(listenAddress({},{cloud:true}),{host:'0.0.0.0',port:10000});
 assert.deepEqual(listenAddress({}),{host:'127.0.0.1',port:4100});
 for(const PORT of ['0','-1','65536','NaN','10000oops',''])assert.throws(()=>listenAddress({PORT},{cloud:true}));
});
test('the existing Express application serves a minimal uncached JSON readiness endpoint',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'render-port-health-')),store=createStore(join(dir,'store.json'));
 const app=createApp({store,config:configFromEnv({}),feed:{symbols:{},fetchCandles:async()=>{throw Error('NO_PROVIDER_IN_READINESS_TEST');}}});
 const server=createServer(app);await new Promise(r=>server.listen(0,'0.0.0.0',r));
 try{assert.equal(server.address().address,'0.0.0.0');const response=await fetch('http://127.0.0.1:'+server.address().port+'/healthz');assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/application\/json/);assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual(await response.json(),{ok:true});}
 finally{await new Promise(r=>server.close(r));store.flush();rmSync(dir,{recursive:true,force:true});}
});
test('Blueprint health path and single listener lifecycle are explicit; optional background starts after bind',()=>{
 assert.match(readFileSync('render.yaml','utf8'),/healthCheckPath:\s*\/healthz/);
 const source=readFileSync('server/server.js','utf8');assert.equal((source.match(/httpServer\.listen\(/g)||[]).length,1);
 const bound=source.indexOf('httpServer.listen(');assert.ok(source.indexOf('derivConn.start();')>bound);assert.ok(source.indexOf('signalService?.start();')>bound);
 assert.match(source,/httpServer\.once\('error',fatal\)/);assert.match(source,/shutdown\(1\)/);
});
