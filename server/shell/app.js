import express from 'express';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {AppError,reject,exact,UUID,readCookie,sessionCookie,hmac,same} from './security.js';
export function shellApp({config,store,identity,assetsDir,isReady=()=>true,release={id:null},now=Date.now}){
 const app=express();app.disable('x-powered-by');app.set('trust proxy',false);app.enable('strict routing');app.enable('case sensitive routing');
 // Explicit file and route allowlists: no legacy app, SPA catch-all, /public, proxy or WebSocket mount.
 const assets=new Map([['/',{body:readFileSync(join(assetsDir,'index.html')),type:'text/html'}],['/app',{body:readFileSync(join(assetsDir,'index.html')),type:'text/html'}],['/app.js',{body:readFileSync(join(assetsDir,'app.js')),type:'application/javascript'}],['/style.css',{body:readFileSync(join(assetsDir,'style.css')),type:'text/css'}]]);
 app.use((_req,res,next)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Strict-Transport-Security':'max-age=31536000; includeSubDomains','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'",'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()','X-Shelrickteck-Application':'nontrading-shell'});next();});
 app.get('/healthz',async(_req,res)=>{try{if(!isReady())return res.status(503).json({ok:false});await store.ready();res.json({ok:true});}catch{res.status(503).json({ok:false});}});
 app.use((req,res,next)=>{if(req.get('origin')&&req.get('origin')!==config.origin)return res.status(403).json({error:'ORIGIN_DENIED'});if(req.method==='OPTIONS')return res.sendStatus(403);if(!['GET','HEAD'].includes(req.method)&&req.get('origin')!==config.origin)return res.status(403).json({error:'SAME_ORIGIN_REQUIRED'});next();});
 app.use(express.json({limit:'16kb',strict:true}));
 const route=fn=>async(req,res)=>{try{if(!isReady())reject('APPLICATION_STARTING',503);await fn(req,res);}catch(e){if(e instanceof AppError&&e.status===401)sessionCookie(res,'',0);if(e instanceof AppError&&e.status===429)res.set('Retry-After','60');res.status(e instanceof AppError?e.status:503).json({error:e instanceof AppError?e.message:'APPLICATION_SERVICE_UNAVAILABLE'});}};
 async function auth(req,res,mutate=false){const value=readCookie(req);const session=await store.authenticate(value,identity);if(mutate&&!same(req.get('x-csrf-token'),hmac(config.signingKey,'csrf:'+value)))reject('CSRF_REJECTED',403);await store.limit('api:'+session.userId,120);sessionCookie(res,value,session.expiresAt-now());return {...session,csrf:hmac(config.signingKey,'csrf:'+value)};}
 app.post('/api/app/login',route(async(req,res)=>{const b=req.body;if(!exact(b,['email','password'])||typeof b.email!=='string'||b.email.length>254||!/^\S+@\S+\.\S+$/.test(b.email)||typeof b.password!=='string'||b.password.length<8||b.password.length>1024)reject('INVALID_LOGIN');
  await store.limit('login-email:'+b.email.trim().toLowerCase(),8,15*60000);await store.limit('login-peer:'+(req.socket.remoteAddress||'unknown'),100,60000);
  const identified=await identity.login(b.email.trim().toLowerCase(),b.password);const s=await store.login(identified.userId,identified.tokens);sessionCookie(res,s.value,s.expiresAt-now());res.json({signedIn:true});}));
 app.get('/api/app/session',route(async(req,res)=>{const s=await auth(req,res);res.json({...await store.session(s),csrf:s.csrf});}));
 app.post('/api/app/logout',route(async(req,res)=>{if(!exact(req.body,[]))reject('INVALID_REQUEST');const s=await auth(req,res,true);const result=await store.logout(s,identity);sessionCookie(res,'',0);res.json(result);}));
 app.get('/api/app/status',route(async(req,res)=>{await auth(req,res);await store.ready();res.json({application:'SHELRICKTECK',mode:'GENERAL_APPLICATION_ONLY',database:'READY',environment:config.environment,observedAt:now(),releaseId:/^s[0-9a-f]{16}$/.test(release.id||'')?release.id:null,deploymentSha:config.deploymentSha});}));
 app.get('/api/app/settings',route(async(req,res)=>res.json(await store.preferences(await auth(req,res)))));
 app.post('/api/app/settings',route(async(req,res)=>{const s=await auth(req,res,true),b=req.body;if(!exact(b,['revision','theme','language'])||!Number.isSafeInteger(b.revision)||b.revision<0||!['dark','light','system'].includes(b.theme)||!['en','sw'].includes(b.language))reject('INVALID_SETTINGS');res.json(await store.updatePreferences(s,b));}));
 app.post('/api/app/profile',route(async(req,res)=>{const s=await auth(req,res,true),b=req.body;if(!exact(b,['displayName'])||typeof b.displayName!=='string'||!b.displayName.trim()||b.displayName.trim().length>80||/[\u0000-\u001f\u007f]/.test(b.displayName))reject('INVALID_PROFILE');res.json(await store.updateProfile(s,b.displayName.trim()));}));
 app.get('/api/app/users',route(async(req,res)=>res.json(await store.users(await auth(req,res)))));
 app.post('/api/app/users',route(async(req,res)=>{const s=await auth(req,res,true),b=req.body;if(!exact(b,['userId','role','active','confirmed'])||!UUID.test(b.userId||'')||!['admin','member','viewer'].includes(b.role)||typeof b.active!=='boolean'||b.confirmed!=='UPDATE_MEMBERSHIP')reject('INVALID_MEMBERSHIP_UPDATE');res.json(await store.membership(s,b));}));
 app.get('/api/app/audit',route(async(req,res)=>res.json(await store.audit(await auth(req,res)))));
 app.use((req,res)=>{const asset=assets.get(req.path);if(asset&&['GET','HEAD'].includes(req.method))return res.type(asset.type).send(asset.body);res.status(404).json({error:'NOT_FOUND'});});
 app.use((err,_req,res,_next)=>res.status(err?.type==='entity.too.large'?413:400).json({error:'INVALID_REQUEST'}));
 return app;
}
