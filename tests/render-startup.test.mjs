import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,cpSync,mkdirSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {applicationEntry} from '../scripts/start.mjs';
import {listenAddress} from '../server/lib/listenaddress.js';
import {startHybridServer} from '../server/hybrid/server.js';
import {createReadOnlyWorker} from '../cloudflare/worker.js';
import {connConfigFromEnv} from '../server/lib/derivconn.js';
import {parse} from 'yaml';

async function freePort(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));return port;}
const config=()=>({PORT:'10000',HOST:'127.0.0.1',PUBLIC_ORIGIN:'https://shelrickteck-analysis.onrender.com',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public-fixture',SHELRICKTECK_ENVIRONMENT:'staging',DATABASE_URL:'postgresql://fixture.invalid/fixture',AGENT_SESSION_SIGNING_KEY:'fixture-not-an-actual-secret-'.repeat(2),RENDER_GIT_COMMIT:'a'.repeat(40)});

test('proposed launcher (scripts/start.mjs, not wired to npm start) selects the read-only cloud launcher on Render; retains local compatibility',()=>{
 assert.match(applicationEntry({RENDER:'true'}),/start-hybrid\.mjs$/);assert.match(applicationEntry({RENDER_SERVICE_ID:'srv-fixture'}),/start-hybrid\.mjs$/);assert.match(applicationEntry({SHELRICKTECK_RUNTIME:'render-readonly'}),/start-hybrid\.mjs$/);assert.match(applicationEntry({}),/server[/\\]server\.js$/);assert.throws(()=>applicationEntry({SHELRICKTECK_RUNTIME:'unsafe'}));
 // Owner decision: Render stays as it is. `npm start` and render.yaml are unchanged; the hybrid blueprint is a proposal only.
 assert.equal(JSON.parse(readFileSync('package.json')).scripts.start,'node server/server.js');
 const current=parse(readFileSync('render.yaml','utf8'));assert.equal(current.databases,undefined);assert.equal(current.services.length,1);assert.equal(current.services[0].plan,'free');assert.equal(current.services[0].startCommand,'npm start');assert.equal(current.services[0].healthCheckPath,'/healthz');assert.equal(current.services[0].autoDeploy,false);
 const blueprint=parse(readFileSync('docs/render-proposals/render.hybrid.yaml','utf8'));assert.equal(blueprint.services[0].startCommand,'npm run start');assert.equal(blueprint.services[0].healthCheckPath,'/healthz');assert.equal(blueprint.services[0].autoDeploy,false);
});
test('Render binds 0.0.0.0 and actual PORT, even if legacy HOST is loopback',()=>{
 assert.deepEqual(listenAddress({HOST:'127.0.0.1',PORT:'10000'},{cloud:true}),{host:'0.0.0.0',port:10000});assert.deepEqual(listenAddress({}),{host:'127.0.0.1',port:4100});
 for(const PORT of ['','0','-1','65536','10000x','NaN','1.5','http://10000'])assert.throws(()=>listenAddress({PORT},{cloud:true}));
});
test('missing optional Deriv credentials are nonfatal config state and no flag enables transactions',()=>{
 assert.deepEqual(connConfigFromEnv({}).missing,['DERIV_APP_ID','DERIV_API_TOKEN']);
 for(const ENVIRONMENT of ['real','demo'])assert.equal(connConfigFromEnv({ENVIRONMENT,DERIV_APP_ID:'fixture',DERIV_API_TOKEN:'fixture',DERIV_TRADING_ENABLED:'true'}).tradingEnabled,false);
 const template=readFileSync('.env.example','utf8');assert.match(template,/READ-scope-only/);assert.doesNotMatch(template,/scopes: Read \+ Trade|until you explicitly set 'true'/);
});
test('real server lifecycle: production assets, DB readiness, auth, safe release identity, port and pool shutdown',async()=>{
 const db=new PGlite();await db.exec(readFileSync('server/hybrid/migrations/001_monitoring.sql','utf8'));let unavailable=false,closed=0;
 const pool={query:(...args)=>{if(unavailable)throw Error('PRIVATE_DATABASE_FAILURE_MUST_NOT_LEAK');return db.query(...args);},end:async()=>{closed++;await db.close();}};
 const dir=mkdtempSync(join(tmpdir(),'render-readiness-'));writeFileSync(join(dir,'index.html'),'<head></head><body>SHELRICKTECK production asset fixture</body>');
 writeFileSync(join(dir,'build.json'),JSON.stringify({id:'b123456789abc',version:'1.0.0',git:'a'.repeat(40),builtAt:'2026-01-01T00:00:00Z',secret:'NEVER_PROJECT_THIS_FIELD'}));
 const env={...config(),PORT:String(await freePort())};const service=await startHybridServer(env,{poolFactory:()=>pool,appOptions:{assetsDir:dir},readOnlyWorker:createReadOnlyWorker()});const base='http://127.0.0.1:'+env.PORT;
 try{
  assert.equal(service.server.address().address,'0.0.0.0');assert.equal(service.server.address().port,Number(env.PORT));
  const response=await fetch(base+'/api/health'),raw=await response.text(),body=JSON.parse(raw);assert.equal(response.status,200);assert.equal(body.persistence,'POSTGRESQL_SCHEMA_REACHABLE');assert.equal(body.deploymentSha,'a'.repeat(40));assert.equal(body.execution,false);assert.equal(body.brokerOrdersEnabled,false);assert.doesNotMatch(raw,/NEVER_PROJECT|SIGNING|postgresql:|fixture-not-an/);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.match(await (await fetch(base+'/app')).text(),/SHELRICKTECK production asset fixture/);assert.equal((await fetch(base+'/api/hybrid/status')).status,401);
  assert.equal((await fetch(base+'/api/deriv/buy',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,403);
  unavailable=true;const failed=await fetch(base+'/api/health');assert.equal(failed.status,503);assert.doesNotMatch(await failed.text(),/PRIVATE_DATABASE_FAILURE/);
 }finally{await Promise.all([service.close(),service.close()]);rmSync(dir,{recursive:true});}assert.equal(closed,1);assert.equal(service.server.listening,false);
});
test('cloud dependency failure closes pool and never falls back to local stores',async()=>{
 let closed=0;await assert.rejects(startHybridServer(config(),{poolFactory:()=>({query:async()=>{throw Error('sensitive database details');},end:async()=>closed++}),readOnlyWorker:createReadOnlyWorker()}),/CLOUD_STARTUP_NOT_READY_NO_LOCAL_FALLBACK/);assert.equal(closed,1);
});
test('proposed launcher on Render with missing mandatory auth/DB fails cleanly, without local broker/store startup',async()=>{
 const env={...process.env,RENDER:'true',PORT:'10000',SHELRICKTECK_ENVIRONMENT:'staging'};for(const name of ['PUBLIC_ORIGIN','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','DATABASE_URL','AGENT_SESSION_SIGNING_KEY','SHELRICKTECK_RUNTIME','RENDER_SERVICE_ID'])delete env[name];
 const child=spawn(process.execPath,['scripts/start.mjs'],{env,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c);const code=await new Promise((r,j)=>{child.once('exit',r);child.once('error',j);});assert.equal(code,1);assert.match(output,/CLOUD_STARTUP_REJECTED/);assert.doesNotMatch(output,/serving dist|deriv\.conn|listening on/);
});
test('proposed launcher LOCAL process uses copied data-isolated sources, assets and graceful SIGTERM',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'shelrickteck-startup-'));const root=resolve('.');
 // A full temporary source copy avoids opening owner server/data files. No owner DB is copied.
 cpSync(join(root,'server'),join(dir,'server'),{recursive:true,filter:source=>!source.startsWith(join(root,'server/data'))&&!source.includes('/node_modules/')});
 cpSync(join(root,'scripts'),join(dir,'scripts'),{recursive:true});cpSync(join(root,'dist'),join(dir,'dist'),{recursive:true});mkdirSync(join(dir,'bridge'));cpSync(join(root,'bridge/entry_policy.json'),join(dir,'bridge/entry_policy.json'));cpSync(join(root,'package.json'),join(dir,'package.json'));symlinkSync(join(root,'node_modules'),join(dir,'node_modules'),'dir');
 const env={...process.env,PORT:String(await freePort()),HOST:'0.0.0.0',AURUM_SIGNAL_SCANNER_ENABLED:'false'};for(const k of Object.keys(env))if(/^(RENDER|DERIV_|SHELRICKTECK_RUNTIME|AURUM_SIGNAL_DATABASE|AURUM_LOCAL_|DATABASE_URL)/.test(k))delete env[k];
 const child=spawn(process.execPath,['scripts/start.mjs'],{cwd:dir,env,detached:true,stdio:['ignore','pipe','pipe']});let output='',started;const ready=new Promise((r,j)=>{started=r;child.once('error',j);});let finish;const exited=new Promise(r=>finish=r);child.once('exit',code=>finish(code));
 for(const stream of [child.stdout,child.stderr])stream.on('data',c=>{output+=c;if(output.includes('listening on'))started();});
 const timer=setTimeout(()=>started(),12000);
 try{await ready;assert.match(output,/listening on http:\/\/0\.0\.0\.0:/);const health=await fetch('http://127.0.0.1:'+env.PORT+'/api/health');assert.equal(health.status,200);assert.match(await (await fetch('http://127.0.0.1:'+env.PORT+'/')).text(),/Shelricktech/);
  // The launcher is the spawned process itself: test its SIGTERM forwarding to the server child.
  const launcher=child.pid;
  process.kill(launcher,'SIGTERM');const code=await Promise.race([exited,new Promise(r=>setTimeout(()=>r('timeout'),8000).unref())]);assert.equal(code,0);
 }finally{clearTimeout(timer);try{process.kill(-child.pid,'SIGKILL');}catch{}await exited;rmSync(dir,{recursive:true,force:true});}
});

// Listener must be discoverable before mandatory PostgreSQL readiness finishes, without claiming ready.
test('cloud socket binds early and /healthz remains503until mandatory DB readiness succeeds',async()=>{
 const db=new PGlite();await db.exec(readFileSync('server/hybrid/migrations/001_monitoring.sql','utf8'));
 let release,started;const pending=new Promise(r=>release=r),queryStarted=new Promise(r=>started=r);let first=true;
 const pool={query:(...args)=>{if(first){first=false;started();return pending.then(()=>db.query(...args));}return db.query(...args);},end:()=>db.close()};
 const env={...config(),PORT:String(await freePort())};const starting=startHybridServer(env,{poolFactory:()=>pool,readOnlyWorker:createReadOnlyWorker()});
 await queryStarted;const base='http://127.0.0.1:'+env.PORT;let service;
 try{const before=await fetch(base+'/healthz');assert.equal(before.status,503);assert.deepEqual(await before.json(),{ok:false});
  assert.equal((await fetch(base+'/api/hybrid/status')).status,503);release();service=await starting;
  assert.equal(service.server.address().address,'0.0.0.0');const after=await fetch(base+'/healthz');assert.equal(after.status,200);assert.deepEqual(await after.json(),{ok:true});
 }finally{release();service??=await starting;await service.close();}
});

test('current Render service: `npm start` (server/server.js) still starts with RENDER set, binds 0.0.0.0 and serves /healthz',async()=>{
 const port=String(await freePort());const env={...process.env,RENDER:'true',PORT:port,HOST:'127.0.0.1',AURUM_SIGNAL_SCANNER_ENABLED:'false'};
 for(const k of Object.keys(env))if(/^(DERIV_|SHELRICKTECK_RUNTIME|AURUM_SIGNAL_DATABASE|AURUM_LOCAL_|DATABASE_URL|RENDER_SERVICE_ID)/.test(k))delete env[k];
 const dir=mkdtempSync(join(tmpdir(),'render-current-'));const root=resolve('.');
 cpSync(join(root,'server'),join(dir,'server'),{recursive:true,filter:source=>!source.startsWith(join(root,'server/data'))&&!source.includes('/node_modules/')});
 mkdirSync(join(dir,'bridge'));cpSync(join(root,'bridge/entry_policy.json'),join(dir,'bridge/entry_policy.json'));cpSync(join(root,'package.json'),join(dir,'package.json'));symlinkSync(join(root,'node_modules'),join(dir,'node_modules'),'dir');
 const child=spawn(process.execPath,['server/server.js'],{cwd:dir,env,detached:true,stdio:['ignore','pipe','pipe']});let output='';
 const ready=new Promise((r,j)=>{for(const stream of [child.stdout,child.stderr])stream.on('data',c=>{output+=c;if(output.includes('listening on'))r();});child.once('exit',code=>j(Error('exited '+code+': '+output)));setTimeout(()=>j(Error('timeout: '+output)),15000).unref();});
 try{await ready;assert.match(output,/listening on http:\/\/0\.0\.0\.0:/);assert.doesNotMatch(output,/CLOUD_RUNTIME_REQUIRED/);assert.equal((await fetch('http://127.0.0.1:'+port+'/healthz')).status,200);}
 finally{try{process.kill(-child.pid,'SIGKILL');}catch{}rmSync(dir,{recursive:true,force:true});}
});
