import express from 'express';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {platformStatus} from '../lib/platformcontract.js';
import {ENTRY_POLICY} from '../lib/entrypolicy.js';
import {RELEASE_POLICY} from '../lib/releasepolicy.js';
import {listenAddress} from '../lib/listenaddress.js';
import {projectBuildIdentity} from '../lib/buildidentitymodel.js';
import {exact,fail,HybridError,UUID} from './contract.js';

export function hybridConfig(env=process.env){
 const binding=listenAddress(env,{cloud:true});
 const origin=env.PUBLIC_ORIGIN,issuer=env.SUPABASE_URL;
 try{const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error();}catch{fail('CLOUD_PUBLIC_ORIGIN_REQUIRED');}
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(issuer||'')||!env.SUPABASE_PUBLISHABLE_KEY)fail('CLOUD_IDENTITY_CONFIGURATION_REQUIRED');
 if(!['staging','production'].includes(env.SHELRICKTECK_ENVIRONMENT))fail('CLOUD_ENVIRONMENT_REQUIRED');
 if(env.SHELRICKTECK_ENVIRONMENT==='production'&&env.SHELRICKTECK_PRODUCTION_APPROVED!=='READ_ONLY_REVIEWED')fail('PRODUCTION_APPROVAL_REQUIRED');
 if(!env.DATABASE_URL||Buffer.byteLength(env.AGENT_SESSION_SIGNING_KEY||'')<32)fail('CLOUD_PERSISTENCE_OR_SIGNING_KEY_REQUIRED');
 return {origin,issuer,publishableKey:env.SUPABASE_PUBLISHABLE_KEY,environment:env.SHELRICKTECK_ENVIRONMENT,port:binding.port,host:binding.host,signingKey:env.AGENT_SESSION_SIGNING_KEY,deploymentSha:/^[a-f0-9]{40}$/.test(env.RENDER_GIT_COMMIT||'')?env.RENDER_GIT_COMMIT:null};
}
const bearer=req=>{const m=/^Bearer ([A-Za-z0-9_.-]{1,8192})$/.exec(req.get('authorization')||'');if(!m)fail('CLOUD_AUTHENTICATION_REQUIRED',401);return m[1];};
/** Reuse the existing Supabase identity provider; never trust client UUID/role headers or decode unsigned claims. */
export function createIdentityVerifier(config,fetchImpl=fetch){return async req=>{
 const token=bearer(req);let response,body;
 try{response=await fetchImpl(config.issuer+'/auth/v1/user',{headers:{apikey:config.publishableKey,authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!response.ok)fail('CLOUD_AUTHENTICATION_REQUIRED',401);
  const text=await response.text();if(text.length>65536)fail('CLOUD_AUTHENTICATION_REQUIRED',401);body=JSON.parse(text);
 }catch{fail('CLOUD_AUTHENTICATION_REQUIRED',401);}
 if(!UUID.test(body?.id||''))fail('CLOUD_AUTHENTICATION_REQUIRED',401);return body.id;
};}
function limiter(max,now){const buckets=new Map();return {limit:async({key})=>{
 const at=now();for(const [k,b]of buckets)if(at-b.start>=60000)buckets.delete(k);
 if(!buckets.has(key)&&buckets.size>=4096)return {success:false};
 const b=buckets.get(key)||{start:at,hits:0};b.hits++;buckets.set(key,b);return {success:b.hits<=max};
 }};}
export function createHybridApp({store,config,verifyIdentity=createIdentityVerifier(config),now=Date.now,
 readOnlyWorker,isReady=()=>true,assetsDir=fileURLToPath(new URL('../../dist/',import.meta.url))}={}){
 if(!store||!config||typeof readOnlyWorker?.fetch!=='function')fail('CLOUD_DEPENDENCIES_REQUIRED');
 const app=express();app.disable('x-powered-by');app.set('trust proxy',false);
 const html=readFileSync(join(assetsDir,'index.html'),'utf8').replace('</head>','<meta name="shelrickteck-cloud" content="read-only"></head>');
 const release=JSON.parse(readFileSync(join(assetsDir,'build.json'),'utf8'));
 const signalsLimit=limiter(8,now),marketLimit=limiter(60,now),apiLimit=limiter(180,now);
 // Readiness probes bypass optional account headers/rate buckets, not mandatory persistence.
 app.get('/healthz',async(_req,res)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  try{if(!isReady())return res.status(503).json({ok:false});await store.ready();res.json({ok:true});}
  catch{res.status(503).json({ok:false});}
 });
 app.use((_req,res,next)=>isReady()?next():res.status(503).set('Cache-Control','no-store').json({error:'APPLICATION_STARTING'}));
 app.use((req,res,next)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Strict-Transport-Security':'max-age=31536000; includeSubDomains','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()','X-Shelrickteck-Runtime':'render-readonly'});
  const origin=req.get('origin');if(origin&&origin!==config.origin)return res.status(403).json({error:'CLOUD_ORIGIN_REJECTED'});
  // Reject credential-bearing legacy transport headers; this server has no broker session namespace.
  if(['x-deriv-pat','x-aurum-local-api-token','x-ai-claude','x-ai-openai','x-ai-perplexity'].some(k=>req.get(k)))return res.status(403).json({error:'PRIVATE_CREDENTIAL_TRANSPORT_FORBIDDEN'});
  next();
 });
 app.use('/api',async(req,res,next)=>{try{const r=await apiLimit.limit({key:req.socket.remoteAddress||'unknown'});if(!r.success)return res.status(429).set('Retry-After','60').json({error:'CLOUD_RATE_LIMITED'});next();}catch{res.status(503).json({error:'CLOUD_UNAVAILABLE'});}});
 app.use(express.json({limit:'64kb',strict:true}));
 const route=fn=>async(req,res)=>{try{res.json(await fn(req));}catch(e){res.status(e instanceof HybridError?e.status:503).json({error:e instanceof HybridError?e.message:'CLOUD_STORAGE_OR_SERVICE_UNAVAILABLE'});}};
 app.get('/api/health',route(async()=>{await store.ready();return {ok:true,runtime:'render-readonly',environment:config.environment,execution:false,brokerOrdersEnabled:false,persistence:'POSTGRESQL_SCHEMA_REACHABLE',release:projectBuildIdentity(release),deploymentSha:config.deploymentSha||null};}));
 app.get('/api/platform/status',route(async()=>platformStatus({runtime:'render-readonly',release,deploymentSha:config.deploymentSha,entryPolicy:ENTRY_POLICY,now:now()})));
 app.get('/api/release-policy',(_req,res)=>res.json(RELEASE_POLICY));
 app.get('/api/hybrid/status',route(async req=>store.status(await verifyIdentity(req))));
 app.get('/api/hybrid/notifications',route(async req=>store.notifications(await verifyIdentity(req))));
 app.get('/api/hybrid/settings',route(async req=>store.settings(await verifyIdentity(req))));
 app.post('/api/hybrid/pairings',route(async req=>{if(!exact(req.body,['confirmed'])||req.body.confirmed!=='PAIR_READ_ONLY_WINDOWS_AGENT')fail('PAIRING_CONFIRMATION_REQUIRED');return store.pairing(await verifyIdentity(req));}));
 app.post('/api/hybrid/revoke',route(async req=>{if(!exact(req.body,['confirmed'])||req.body.confirmed!=='REVOKE_MONITORING_ONLY')fail('REVOCATION_CONFIRMATION_REQUIRED');return store.revoke(await verifyIdentity(req));}));
 app.post('/api/hybrid/agent/enroll',route(async req=>{if(!exact(req.body,['code']))fail('PAIRING_INVALID',401);return store.enroll(req.body.code);}));
 app.post('/api/hybrid/agent/session',route(req=>store.session(bearer(req))));
 app.post('/api/hybrid/agent/snapshot',route(req=>store.ingest(bearer(req),req.body)));
 app.use('/api/hybrid',(_req,res)=>res.status(403).json({error:'REMOTE_COMMANDS_NOT_SUPPORTED'}));
 // Adapt the existing strict read-only cloud allowlist, not the single-operator local API.
 app.use('/api',async(req,res)=>{try{
  const address=config.origin+req.originalUrl,headers=new Headers({'cf-connecting-ip':req.socket.remoteAddress||'unknown'});
  if(req.get('content-type'))headers.set('content-type',req.get('content-type'));
  const request=new Request(address,{method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:JSON.stringify(req.body||{})});
  const response=await readOnlyWorker.fetch(request,{AURUM_SIGNAL_LIMITER:signalsLimit,AURUM_MARKET_LIMITER:marketLimit,ASSETS:{fetch:async()=>Response.json(release)}});
  response.headers.forEach((value,key)=>{if(!['x-aurum-runtime','access-control-allow-origin'].includes(key))res.set(key,value);});
  res.status(response.status).send(Buffer.from(await response.arrayBuffer()));
 }catch{res.status(503).json({error:'READ_ONLY_ANALYSIS_UNAVAILABLE'});}});
 app.get(['/','/app','/app/'],(_req,res)=>res.type('html').send(html));
 app.use(express.static(assetsDir,{index:false,dotfiles:'deny',setHeaders:r=>r.set('Cache-Control','no-cache, no-store')}));
 app.use((_req,res)=>res.status(404).json({error:'NOT_FOUND'}));
 app.use((err,_req,res,_next)=>res.status(err?.type==='entity.too.large'?413:400).json({error:'INVALID_CLOUD_REQUEST'}));
 return app;
}
