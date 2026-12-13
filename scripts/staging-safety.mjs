// Offline target validation and bounded, read-only post-deploy checks.
// No credentials, deployment command or arbitrary URL input is accepted here.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
export const STAGING = Object.freeze({name:'cloudflare-staging',origin:'https://cloudflare-staging.frednjogu4.workers.dev'});
export function parseJsonc(text) {
 let out='',quoted=false;
 for(let i=0;i<text.length;i++){
  const c=text[i],next=text[i+1];
  if(quoted){out+=c;if(c==='\\'){out+=next;i++;}else if(c==='"')quoted=false;}
  else if(c==='"'){quoted=true;out+=c;}
  else if(c==='/'&&next==='/'){while(i<text.length&&text[i]!=='\n')i++;out+='\n';}
  else if(c==='/'&&next==='*'){const end=text.indexOf('*/',i+2);if(end<0)throw Error('CONFIG_COMMENT_INVALID');out+=' ';i=end+1;}
  else if(c===','){let j=i+1;while(/\s/.test(text[j]??'')&&j<text.length)j++;if(!['}',']'].includes(text[j]))out+=c;}
  else out+=c;
 }
 return JSON.parse(out);
}
const requireCheck=(ok,code)=>{if(!ok)throw Error(code);};
export function validateStaging(config,{expectedAccount}={}){
 requireCheck(config?.name===STAGING.name,'STAGING_WORKER_MISMATCH');
 requireCheck(config.main==='cloudflare/worker.js'&&config.assets?.directory==='./dist'&&config.assets?.binding==='ASSETS','STAGING_ENTRY_OR_ASSETS_MISMATCH');
 requireCheck(config.workers_dev===true&&!config.route&&(!config.routes||Array.isArray(config.routes)&&config.routes.length===0)&&!config.env,'STAGING_ROUTING_OR_ENV_OVERRIDE');
 requireCheck(!config.vars||!Object.keys(config.vars).some(k=>/REAL|TRAD|EXECUT|TOKEN|SECRET|PASSWORD/i.test(k)),'STAGING_UNAPPROVED_BINDING');
 if(expectedAccount!==undefined){requireCheck(/^[a-f0-9]{32}$/.test(expectedAccount),'STAGING_ACCOUNT_UNVERIFIED');requireCheck(!config.account_id||config.account_id===expectedAccount,'STAGING_ACCOUNT_MISMATCH');}
 return STAGING;
}
export async function verifyStaging({sha,buildId,fetchImpl=fetch}){
 requireCheck(typeof sha==='string'&&/^[a-f0-9]{40}$/.test(sha),'EXPECTED_DEPLOY_SHA_REQUIRED');
 requireCheck(typeof buildId==='string'&&/^b[a-f0-9]{12}$/.test(buildId),'EXPECTED_BUILD_ID_REQUIRED');
 const get=async(path,options={})=>{
  const response=await fetchImpl(STAGING.origin+path,{...options,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Cache-Control':'no-cache',...options.headers}});
  requireCheck(response.ok,'STAGING_HTTP_CHECK_FAILED');return response;
 };
 const build=await(await get('/build.json')).json();
 requireCheck(build.service===STAGING.name&&build.environment==='staging'&&build.id===buildId&&build.deploymentSha===sha,'STAGING_RELEASE_MISMATCH');
 const health=await(await get('/api/health')).json();
 requireCheck(health.ok===true&&health.runtime==='cloudflare-readonly'&&health.execution===false&&health.deploymentSha===sha&&health.release?.id===buildId,'STAGING_HEALTH_MISMATCH');
 const policy=await(await get('/api/release-policy')).json();
 requireCheck(policy.mode==='ANALYSIS_ONLY'&&policy.executionAvailable===false&&policy.realExecution===false,'STAGING_EXECUTION_POLICY_UNSAFE');
 const shell=await(await get('/')).text();requireCheck(shell.includes('<meta name="aurum-build" content="'+buildId+'">'),'STAGING_SHELL_MISMATCH');
 const manifest=await get('/manifest.webmanifest');requireCheck((manifest.headers.get('content-type')||'').includes('json')|| (manifest.headers.get('content-type')||'').includes('manifest'),'STAGING_ASSET_MISMATCH');await manifest.json();
 const sw=await get('/sw.js');requireCheck((sw.headers.get('content-type')||'').includes('javascript'),'STAGING_ASSET_MISMATCH');
 const blocked=await fetchImpl(STAGING.origin+'/api/deriv/buy',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(10000)});
 requireCheck(blocked.status===403,'STAGING_BROKER_ROUTE_NOT_BLOCKED');
 return {target:STAGING.name,sha,buildId,checks:['build','health','release-policy','shell','manifest','service-worker','blocked-broker-route'],brokerVerified:false,databaseVerified:false};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  validateStaging(parseJsonc(readFileSync('wrangler.jsonc','utf8')));
  if(process.argv[2]==='verify')console.log(JSON.stringify(await verifyStaging({sha:process.argv[3],buildId:process.argv[4]})));
  else if(process.argv[2]==='validate')console.log('STAGING_CONFIG_VALID — ownership, credentials and live state remain unverified');
  else throw Error('USE_VALIDATE_OR_VERIFY');
 }catch(error){console.error(/^[A-Z_]+$/.test(error.message)?error.message:'STAGING_CHECK_FAILED');process.exitCode=1;}
}
