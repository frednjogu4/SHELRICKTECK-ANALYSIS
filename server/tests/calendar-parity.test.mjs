import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, configFromEnv, authenticatedFetch } from './helpers/authenticated-api.mjs';
import { createStore } from '../lib/store.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';

test('local calendar supplies the same weekly schedule and true source-read time as the Worker; cache does not renew it',async t=>{
 const root=mkdtempSync(join(tmpdir(),'shelricktech-calendar-')),original=globalThis.fetch,now=Date.now();let providerCalls=0;
 const rows=[{title:'Fixture today',country:'USD',impact:'High',date:new Date(now+60000).toISOString(),forecast:'0%',previous:'0%'},{title:'Fixture tomorrow',country:'USD',impact:'High',date:new Date(now+86400000).toISOString()}];
 globalThis.fetch=async(input,init)=>{
  if(String(input).startsWith('https://nfs.faireconomy.media/')){providerCalls++;return Response.json(rows);}
  return original(input,init);
 };
 const server=createApp({store:createStore(join(root,'store.json')),config:{...configFromEnv({}),apiKey:''},feed:{symbols:{}}}).listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 t.after(async()=>{globalThis.fetch=original;await new Promise(r=>server.close(r));rmSync(root,{recursive:true,force:true});});
 const url=`http://127.0.0.1:${server.address().port}/api/news/calendar`,first=await (await authenticatedFetch(url)).json(),second=await(await authenticatedFetch(url)).json();
 assert.ok(first.fetched_at>=now&&first.fetched_at<=Date.now());assert.equal(second.fetched_at,first.fetched_at);assert.equal(providerCalls,1);
 assert.ok(first.week.some(e=>e.event==='Fixture tomorrow'));assert.ok(first.week.every(e=>Number.isFinite(e.t)&&e.day));
 const worker=createReadOnlyWorker({fetchImpl:async()=>Response.json(rows),now:()=>now});
 const result=await worker.fetch(new Request('https://fixture.workers.dev/api/news/calendar'),{AURUM_MARKET_LIMITER:{limit:async()=>({success:true})}});
 assert.equal(result.status,200);const hosted=await result.json();assert.deepEqual(first.week,hosted.week);assert.equal(hosted.fetched_at,now);
});
