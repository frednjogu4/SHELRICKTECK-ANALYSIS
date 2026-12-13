import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {parse} from 'yaml';
import {createReadOnlyWorker} from '../cloudflare/worker.js';
import {createHybridStore} from '../server/hybrid/store.js';
import {createCloudScanner,cloudScanScope} from '../server/hybrid/scanner.js';
import {SCHEMA,validateSnapshot,projectMonitor,sessionToken,verifySession,SESSION_TTL_MS} from '../server/hybrid/contract.js';
import {createHybridApp,hybridConfig,createIdentityVerifier} from '../server/hybrid/app.js';

const user='123e4567-e89b-42d3-a456-426614174000',other='123e4567-e89b-42d3-a456-426614174001',key='a'.repeat(64),now=1800000000000;
const sample=()=>({schema:SCHEMA,observedAt:now,sequence:1,connectivity:'DISCONNECTED',account:null,quotes:[],error:'TERMINAL_DISCONNECTED'});
test('monitor strict unknown-field, freshness, secret and account controls',()=>{
 assert.deepEqual(validateSnapshot(sample(),now),sample());
 for(const patch of [{password:'private'},{observedAt:now+1},{observedAt:now-30001},{sequence:0},{account:{}},{quotes:[{}]},{connectivity:'CONNECTED'}])assert.throws(()=>validateSnapshot({...sample(),...patch},now));
 const projected=projectMonitor({payload:sample(),received_at:now,observed_at:now},now+45001);assert.equal(projected.account,null);assert.equal(projected.agentOnline,false);assert.equal(projected.brokerStatus,'UNKNOWN');
});
test('signed short-lived session cannot be changed, extended or reused after expiry',()=>{
 const claims={agentId:user,userId:other,sessionId:user,issuedAt:now,expiresAt:now+SESSION_TTL_MS,scope:'monitor:write'},token=sessionToken(claims,key);
 assert.deepEqual(verifySession(token,key,now),claims);assert.throws(()=>verifySession(token,key,claims.expiresAt));assert.throws(()=>verifySession(token+'a',key,now));assert.throws(()=>verifySession(sessionToken({...claims,scope:'trade'},key),key,now));
});
test('configuration refuses unsafe cloud deployment and unsigned identity',async()=>{
 assert.throws(()=>hybridConfig({}));assert.throws(()=>hybridConfig({PUBLIC_ORIGIN:'http://example.com'}));
 await assert.rejects(createIdentityVerifier({issuer:'https://x.supabase.co',publishableKey:'public'},async()=>Response.json({id:user},{status:401}))({get:()=> 'Bearer ignored'}));
 const verify=createIdentityVerifier({issuer:'https://x.supabase.co',publishableKey:'public'},async(url)=>{assert.equal(url,'https://x.supabase.co/auth/v1/user');return Response.json({id:user});});assert.equal(await verify({get:()=> 'Bearer valid'}),user);
});
test('Blueprint is manual staging, managed DB, separate analysis process and health',()=>{
 const b=parse(readFileSync('docs/render-proposals/render.hybrid.yaml','utf8')); // proposal only; render.yaml is unchangedassert.equal(b.databases.length,1);assert.equal(b.services.length,2);for(const s of b.services)assert.equal(s.autoDeploy,false);assert.equal(b.services[0].healthCheckPath,'/healthz');assert.equal(b.services[1].type,'worker');assert.equal(b.databases[0].ipAllowList.length,0);
 assert.throws(()=>cloudScanScope({HYBRID_SCAN_SYMBOLS:'FAKE'}));
});
test('actual PostgreSQL-engine migration, auth/replay/isolation/recovery/scanner/restore and HTTP boundary',async()=>{
 const db=new PGlite(),sql=readFileSync('server/hybrid/migrations/001_monitoring.sql','utf8');await db.exec(sql);
 // Serialize callers in this fixture like a max:1 pg pool; assertions use real PostgreSQL SQL, not SQL mocks.
 let chain=Promise.resolve();const pool={query:(...args)=>db.query(...args),async connect(){let unlock;const prior=chain;chain=new Promise(r=>unlock=r);await prior;return {query:(...a)=>db.query(...a),release:unlock};},end:async()=>{}};
 let clock=now;const store=createHybridStore({pool,signingKey:key,now:()=>clock});await store.ready();
 await db.query('INSERT INTO shelrickteck_cloud.members VALUES($1,\'owner\',true),($2,\'viewer\',true)',[user,other]);
 await assert.rejects(store.pairing(other));const pairing=await store.pairing(user),enrolled=await store.enroll(pairing.code);await assert.rejects(store.enroll(pairing.code));
 const session=await store.session(enrolled.agentCredential);await store.ingest(session.token,sample());await assert.rejects(store.ingest(session.token,sample()));
 assert.equal((await store.status(user)).monitor.agentOnline,true);assert.equal((await store.status(other)).monitor.agentOnline,false);
 const recreated=createHybridStore({pool,signingKey:key,now:()=>clock});assert.equal((await recreated.status(user)).monitor.agentOnline,true);
 clock+=45001;assert.equal((await recreated.status(user)).monitor.agentOnline,false);clock=now;
 await store.revoke(user);await assert.rejects(store.ingest(session.token,{...sample(),sequence:2}));assert.equal((await store.status(user)).monitor.account,null);
 const scanner=createCloudScanner({pool,now:()=>now,scope:{symbols:['XAU/USD'],timeframes:['M1']},fetchHistory:async()=>{throw Error('SOURCE_OFFLINE');}});
 assert.equal(await scanner.tick(),true);assert.equal((await db.query('SELECT code FROM shelrickteck_cloud.scan_jobs')).rows[0].code,'PROVIDER_UNAVAILABLE');assert.equal((await db.query('SELECT count(*)::int AS n FROM shelrickteck_cloud.signals')).rows[0].n,0);await scanner.close();
 // SQL logical export/restore of all foundation tables, including tenant state and audit.
 const tables=['schema_version','members','pairings','agents','snapshots','settings','audit','worker_leases','scan_jobs','signals','signal_events','worker_health'];
 const restored=new PGlite();await restored.exec(sql);
 for(const table of tables){const rows=(await db.query('SELECT * FROM shelrickteck_cloud.'+table)).rows;await restored.query('DELETE FROM shelrickteck_cloud.'+table);for(const row of rows){const cols=Object.keys(row);await restored.query(`INSERT INTO shelrickteck_cloud.${table}(${cols.join(',')}) VALUES(${cols.map((_,i)=>'$'+(i+1)).join(',')})`,cols.map(k=>typeof row[k]==='object'&&row[k]!==null?JSON.stringify(row[k]):row[k]));}assert.deepEqual((await restored.query('SELECT * FROM shelrickteck_cloud.'+table)).rows,rows);}
 await restored.close();
 const dir=mkdtempSync(join(tmpdir(),'hybrid-assets-'));writeFileSync(join(dir,'index.html'),'<head></head><body>test</body>');writeFileSync(join(dir,'build.json'),'{}');
 const config={origin:'https://staging.example.com',environment:'staging',issuer:'https://x.supabase.co',publishableKey:'public'};
 const app=createHybridApp({store,config,readOnlyWorker:createReadOnlyWorker(),assetsDir:dir,now:()=>now,verifyIdentity:async req=>{if(req.get('authorization')!=='Bearer fixture')throw Error();return user;}}),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 try{
  assert.equal((await fetch(base+'/api/health')).status,200);assert.equal((await (await fetch(base+'/api/platform/status')).json()).runtime,'render-readonly');
  assert.equal((await fetch(base+'/api/hybrid/status',{headers:{authorization:'Bearer fixture'}})).status,200);
  assert.equal((await fetch(base+'/api/hybrid/status',{headers:{origin:'https://evil.example'}})).status,403);
  assert.equal((await fetch(base+'/api/hybrid/agent/order',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/risk',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/health',{headers:{'x-deriv-pat':'forbidden'}})).status,403);
  assert.match(await (await fetch(base+'/app')).text(),/shelrickteck-cloud/);
 }finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true});await db.close();}
});
