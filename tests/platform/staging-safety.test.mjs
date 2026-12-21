import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {STAGING,parseJsonc,validateStaging,verifyStaging} from '../../scripts/staging-safety.mjs';
import {deploymentSha} from '../../cloudflare/deployment.js';
import {createReadOnlyWorker} from '../../cloudflare/worker.js';
const sha='a'.repeat(40),id='b123456789abc';
const config=()=>parseJsonc(readFileSync('wrangler.jsonc','utf8'));
const manifest={id,version:'1.0.0',git:'b'.repeat(12),builtAt:'2026-11-23T00:00:00Z'};
function fixture(change=()=>{}){
 const calls=[],responses=new Map([
  ['/build.json',()=>Response.json({...manifest,service:STAGING.name,environment:'staging',deploymentSha:sha})],
  ['/api/health',()=>Response.json({ok:true,runtime:'cloudflare-readonly',execution:false,deploymentSha:sha,release:manifest})],
  ['/api/release-policy',()=>Response.json({mode:'ANALYSIS_ONLY',executionAvailable:false,realExecution:false})],
  ['/',()=>new Response('<html><meta name="aurum-build" content="'+id+'"></html>',{headers:{'content-type':'text/html'}})],
  ['/manifest.webmanifest',()=>Response.json({name:'fixture'})],['/sw.js',()=>new Response('// fixture',{headers:{'content-type':'application/javascript'}})],['/api/deriv/buy',()=>new Response('denied',{status:403})]
 ]);change(responses);
 const fetchImpl=async(url,options)=>{assert.equal(new URL(url).origin,STAGING.origin);assert.equal(options.redirect,'error');assert.ok(options.signal);calls.push(url);const response=responses.get(new URL(url).pathname);assert.ok(response);return response();};
 return {fetchImpl,calls};
}
test('configured staging Worker and intended origin match, without inferring ownership',()=>{assert.equal(validateStaging(config()).origin,'https://cloudflare-staging.frednjogu4.workers.dev');});
test('JSONC parser preserves URL/comment-like strings and rejects malformed comments',()=>{assert.deepEqual(parseJsonc('{"url":"https://example.test/a/*/b",/* c */"a":[1,],}'),{url:'https://example.test/a/*/b',a:[1]});assert.throws(()=>parseJsonc('{/*bad}'));});
for(const [label,alter]of [
 ['production target',c=>c.name='marble-arch-cx-test'],['custom route',c=>c.route='example.test/*'],['routes',c=>c.routes=['x/*']],['environment overrides',c=>c.env={production:{}}],['other entry',c=>c.main='other.js'],['private variable',c=>c.vars={BROKER_TOKEN:'fixture'}],['disabled workers.dev',c=>c.workers_dev=false]
])test('target validation refuses '+label,()=>{const c=config();alter(c);assert.throws(()=>validateStaging(c));});
test('protected account binding is checked exactly when supplied',()=>{const c=config();c.account_id='a'.repeat(32);assert.equal(validateStaging(c,{expectedAccount:'a'.repeat(32)}).name,STAGING.name);assert.throws(()=>validateStaging(c,{expectedAccount:'b'.repeat(32)}),/ACCOUNT_MISMATCH/);assert.throws(()=>validateStaging(c,{expectedAccount:''}),/UNVERIFIED/);});
test('deployment identity is strict full SHA only, never arbitrary environment data',()=>{assert.equal(deploymentSha({AURUM_DEPLOY_SHA:sha}),sha);for(const value of [undefined,'not-a-sha','a'.repeat(12),sha+'\n',123])assert.equal(deploymentSha({AURUM_DEPLOY_SHA:value}),null);});
test('Worker reports deployment SHA separately from stable content source commit',async()=>{const worker=createReadOnlyWorker({fetchImpl:()=>assert.fail('no provider'),requestImpl:()=>assert.fail('no provider')});const env={AURUM_DEPLOY_SHA:sha,ASSETS:{fetch:async()=>Response.json(manifest)}};for(const path of ['/build.json','/api/health']){const body=await(await worker.fetch(new Request(STAGING.origin+path),env)).json();assert.equal(body.deploymentSha,sha);assert.equal(path==='/build.json'?body.git:body.release.git,manifest.git);}const body=await(await worker.fetch(new Request(STAGING.origin+'/api/health'),{})).json();assert.equal(body.deploymentSha,null);});
test('post-deploy check validates commit, content, API, assets, denial without broker/provider calls',async()=>{const f=fixture(),r=await verifyStaging({sha,buildId:id,...f});assert.equal(r.sha,sha);assert.equal(r.brokerVerified,false);assert.equal(f.calls.length,7);});
for(const [label,path,response]of [
 ['same build but wrong commit','/build.json',()=>Response.json({...manifest,service:STAGING.name,environment:'staging',deploymentSha:'c'.repeat(40)})],
 ['unhealthy runtime','/api/health',()=>Response.json({ok:false})],
 ['unsafe execution','/api/release-policy',()=>Response.json({mode:'ANALYSIS_ONLY',executionAvailable:true,realExecution:false})],
 ['wrong shell','/',()=>new Response('<html>old release</html>')],
 ['asset fallback shell','/sw.js',()=>new Response('<html>fallback</html>',{headers:{'content-type':'text/html'}})],
 ['broker route exposed','/api/deriv/buy',()=>Response.json({ok:true})],
 ['unavailable','/api/health',()=>new Response('down',{status:503})]
])test('post-deploy check fails closed: '+label,async()=>{const f=fixture(m=>m.set(path,response));await assert.rejects(()=>verifyStaging({sha,buildId:id,...f}));});
test('unknown expected SHA or ID rejects before any network request',async()=>{let calls=0;const fetchImpl=()=>calls++;for(const bad of [{sha:'unknown',buildId:id},{sha,buildId:'unknown'}])await assert.rejects(()=>verifyStaging({...bad,fetchImpl}));assert.equal(calls,0);});
test('manual and automatic staging publish paths share full gates and restricted credentials',()=>{const y=readFileSync('.github/workflows/deploy-cloudflare-staging.yml','utf8');for(const term of ['conclusion == \'success\'','workflow_run.event == \'push\'','head_repository.full_name == github.repository','STAGING_BRANCH_DEPLOYS_ENABLED','required_reviewers','cancel-in-progress: false','CLOUDFLARE_ACCOUNT_ID','npm audit --audit-level=high','npm run verify','python3 -m unittest','staging-safety.mjs validate','staging-safety.mjs verify','AURUM_DEPLOY_SHA:$SHA'])assert.ok(y.includes(term),term);const verifyAt=y.indexOf('npm run verify 2>&1 | tee "$RUNNER_TEMP/aurum-staging-verify.log"'),publishAt=y.indexOf('CLOUDFLARE_API_TOKEN:');assert.ok(verifyAt>=0,'logged full verify command is present');assert.ok(publishAt>=0,'publish credential gate is present');assert.ok(verifyAt<publishAt,'full verify precedes publication');assert.match(y,/set -o pipefail/);assert.match(y,/id: verify/);assert.match(y,/Annotate verification failure/);assert.match(y,/if: failure\(\) && steps\.verify\.outcome == 'failure'/);assert.doesNotMatch(y,/continue-on-error|--force|--temporary|marble-arch-cx-test/);assert.match(y,/npx wrangler deploy --config wrangler.jsonc --name cloudflare-staging/);});
