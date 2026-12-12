import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {projectBuildIdentity} from '../../server/lib/buildidentitymodel.js';
import {readBuildIdentity} from '../../server/lib/buildidentity.js';
import {renderReleaseIdentity} from '../../src/buildinfo.js';
import {createReadOnlyWorker} from '../../cloudflare/worker.js';
const identity={id:'b123456789abc',version:'1.0.0',git:'a'.repeat(40),builtAt:'2026-11-23T00:00:00Z'};
test('public release projection allowlists metadata, rejects malformed metadata and explicitly states timestamp semantics',()=>{
 const release=projectBuildIdentity({...identity,token:'SYNTHETIC_SECRET_MARKER'});assert.equal(release.status,'AVAILABLE');assert.equal(release.timestampBasis,'SOURCE_COMMIT_TIME');assert.ok(!JSON.stringify(release).includes('SYNTHETIC_SECRET_MARKER'));
 for(const bad of [null,{...identity,git:'not-a-commit'},{...identity,builtAt:'unknown'},{...identity,id:'secret'}])assert.equal(projectBuildIdentity(bad).status,'UNAVAILABLE');
});
test('missing/corrupt build files fail visibly without touching data stores',()=>{
 const dir=mkdtempSync(join(tmpdir(),'aurum-release-'));try{const file=join(dir,'build.json');assert.equal(readBuildIdentity(file).status,'UNAVAILABLE');writeFileSync(file,'not json');assert.equal(readBuildIdentity(file).status,'UNAVAILABLE');writeFileSync(file,JSON.stringify(identity));assert.equal(readBuildIdentity(file).id,identity.id);}finally{rmSync(dir,{recursive:true,force:true});}
});
test('footer identifies the loaded page, never labels it with a newer served manifest',()=>{
 const dom=new JSDOM(`<meta name="aurum-build" content="${identity.id}"><footer id="releaseIdentity"></footer>`);try{renderReleaseIdentity(dom.window.document,{ok:true,...identity});const text=dom.window.document.querySelector('footer').textContent;for(const field of [identity.id,identity.version,identity.git,identity.builtAt])assert.ok(text.includes(field));renderReleaseIdentity(dom.window.document,{ok:true,...identity,id:'babcdef123456'});assert.match(dom.window.document.querySelector('footer').textContent,/metadata unavailable/);assert.ok(!dom.window.document.querySelector('footer').textContent.includes('babcdef123456'));}finally{dom.window.close();}
});
test('Worker health exposes the deployed asset identity without contacting a provider and fails identity closed when absent',async()=>{
 const worker=createReadOnlyWorker({fetchImpl:async()=>assert.fail('No provider request'),requestImpl:async()=>assert.fail('No provider request')});
 const env={ASSETS:{fetch:async()=>Response.json({...identity,token:'SYNTHETIC_SECRET_MARKER'})}};
 const health=await(await worker.fetch(new Request('https://fixture.workers.dev/api/health'),env)).json();assert.equal(health.release.id,identity.id);assert.equal(health.release.git,identity.git);assert.ok(!JSON.stringify(health).includes('SYNTHETIC_SECRET_MARKER'));assert.equal(health.execution,false);
 const missing=await(await worker.fetch(new Request('https://fixture.workers.dev/api/health'),{})).json();assert.equal(missing.release.status,'UNAVAILABLE');
});
test('under-evaluation V2 manifest and UI carry independently verifiable identity fields',()=>{
 const build=JSON.parse(readFileSync('public/v2/build.json','utf8'));assert.equal(projectBuildIdentity(build).status,'AVAILABLE');
 assert.match(readFileSync('public/v2/index.html','utf8'),/id="release-identity"/);assert.match(readFileSync('public/v2/dashboard.js','utf8'),/s\.release/);
});
test('canonical Express health returns the built dashboard identity separately from process-instance build',async()=>{
 const {createApp,configFromEnv}=await import('../../server/app.js');const {createStore}=await import('../../server/lib/store.js');
 const dir=mkdtempSync(join(tmpdir(),'aurum-health-'));const app=createApp({store:createStore(join(dir,'store.json')),config:configFromEnv({}),feed:{symbols:{},fetchCandles:async()=>assert.fail('No provider request')}});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/health');const health=await response.json();assert.equal(response.status,200);assert.deepEqual(health.release,readBuildIdentity());assert.equal(health.release.status,'AVAILABLE');assert.notEqual(health.build,health.release.id);assert.equal(health.release_policy.executionAvailable,true);assert.deepEqual(health.release_policy.executionScope,['mt5'],'execution is scoped to MT5 only');}finally{server.closeAllConnections();await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});
