import {ENTRY_POLICY} from '../lib/entrypolicy.js';
import {platformStatus} from '../lib/platformcontract.js';
import express from 'express';
import {readFileSync} from 'node:fs';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {EventJournal} from './journal.js';
import {Runtime} from './runtime.js';
const ROOT=fileURLToPath(new URL('../../',import.meta.url));
// Local-only by default. A preview bind is an explicit non-production opt-in,
// not network identity/RBAC. Validate before opening any private journal.
export function v2ListenOptions(env={}) {
 const raw=env.SNIPER_V2_PORT??'4190';
 if(!/^\d{1,5}$/.test(String(raw))||Number(raw)<1||Number(raw)>65535)throw Error('INVALID_V2_PORT');
 const host=env.SNIPER_V2_HOST||'127.0.0.1';
 if(!['127.0.0.1','localhost','::1'].includes(host)&&!(host==='0.0.0.0'&&env.SNIPER_V2_PREVIEW==='1'))throw Error('V2_LOCAL_BIND_REQUIRED');
 return {host,port:Number(raw)};
}

// No capability in URL/localStorage/logs. Same-origin bootstrap supports cookie-blocked preview frames.
export function createV2App(runtime){
 const app=express(),session=randomBytes(32).toString('hex');const csrf=randomBytes(32).toString('hex');
 const valid=v=>{const b=Buffer.from(v||'');return b.length===session.length&&timingSafeEqual(b,Buffer.from(session));};
 app.disable('x-powered-by');
 app.use((q,r,next)=>{const host=q.hostname;if(host!=='localhost'&&host!=='127.0.0.1'&&host!=='::1'&&!/^[a-z0-9-]+\.e2b\.app$/i.test(host||''))return r.status(403).json({error:'HOST_DENIED'});next();});app.use((_q,r,next)=>{r.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'self' https://*.arena.ai https://arena.ai"});next();});
 app.use(express.json({limit:'4kb',strict:true}));
 // Bootstrap only in a browser navigation, never cross-site fetch or embedded resource.
 app.get(['/', '/v2/'],(q,r)=>{
  if(q.get('sec-fetch-site')==='cross-site'&&q.get('sec-fetch-mode')!=='navigate')return r.status(403).json({error:'CROSS_SITE'});
  r.cookie('sniper_v2',session,{httpOnly:true,sameSite:'strict',secure:q.secure||q.get('x-forwarded-proto')==='https',path:'/'});const html=readFileSync(resolve(ROOT,'public/v2/index.html'),'utf8').replace('</head>',`<meta name="v2-session" content="${session}"></head>`);r.type('html').send(html);
 });
 app.use('/v2',express.static(resolve(ROOT,'public/v2'),{index:false}));
 app.use('/api/v2',(q,r,next)=>{
  const cookies=Object.fromEntries((q.get('cookie')||'').split(';').map(s=>s.trim().split('=')));
  if(!valid(cookies.sniper_v2)&&!valid(q.get('x-v2-session')))return r.status(401).json({error:'AUTH_REQUIRED'});
  if(q.get('sec-fetch-site')==='cross-site')return r.status(403).json({error:'CROSS_SITE'});
  if(q.method!=='GET'){
   const origin=q.get('origin');let url;try{url=new URL(origin);}catch{return r.status(403).json({error:'ORIGIN_REQUIRED'});}
   if(url.host!==q.get('host')||!['http:','https:'].includes(url.protocol)||q.get('x-v2-csrf')!==csrf)return r.status(403).json({error:'ORIGIN_OR_CSRF'});
   if(!q.is('application/json'))return r.status(415).json({error:'JSON_REQUIRED'});
  }
  next();
 });
 app.get('/api/v2/platform/status',(_q,r)=>r.json(platformStatus({runtime:'v2-research',release:runtime.status().release,entryPolicy:ENTRY_POLICY})));
 app.get('/api/v2/status',(_q,r)=>r.json({...runtime.status(),csrf}));
 app.get('/api/v2/market-analysis',(_q,r)=>r.json(runtime.marketStatus()));
 const command=(path,keys,fn)=>app.post('/api/v2/'+path,(q,r)=>{
  if(!q.body||Array.isArray(q.body)||Object.keys(q.body).some(k=>!keys.includes(k)))return r.status(400).json({error:'STRICT_COMMAND'});
  try{const result=fn(q.body);r.json(result??{ok:true});}catch{r.status(409).json({error:'COMMAND_DENIED'});}
 });
 command('simulation',['confirmation'],b=>{runtime.authorize(b.confirmation);return {ok:true,expiresInSeconds:60,maximumOrders:1,synthetic:true};});
 command('halt',[],()=>runtime.halt());
 command('close-all',['confirmation'],b=>runtime.closeAll(b.confirmation));
 command('mode',['mode'],()=>{throw Error('REAL_LOCKED');});
 app.use('/api',(_q,r)=>r.status(404).json({error:'NO_BROKER_OR_LEGACY_ROUTE'}));
 app.use((_e,_q,r,_next)=>r.status(400).json({error:'INVALID_REQUEST'}));
 return app;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const listen=v2ListenOptions(process.env);
 const journal=new EventJournal(resolve(ROOT,'server/data/sniper-v2/events.sqlite'));
 const runtime=new Runtime({journal,appId:process.env.SNIPER_V2_PUBLIC_APP_ID});
 const server=createV2App(runtime).listen(listen.port,listen.host,()=>{console.log('Sniper v2 dashboard ready; SIMULATION only, broker DEMO/REAL OFF.');runtime.start();});
 for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>{server.close(()=>{runtime.close();process.exit(0);});});
 process.on('uncaughtException',()=>{try{runtime.halt();}finally{console.error('V2 fatal module failure; execution halted.');process.exitCode=1;server.close(()=>runtime.close());}});
 process.on('unhandledRejection',()=>{try{runtime.halt();}catch{}console.error('V2 asynchronous module failure; execution halted.');});
}
