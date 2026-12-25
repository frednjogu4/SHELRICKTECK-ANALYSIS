import { createSniperIntelligenceService } from './lib/sniperintelligence/service.js';
import { backtestIntelligence } from './lib/sniperintelligence/backtest.js';

const safe=(fn)=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(e=>{if(e?.code==='SQLITE_UNAVAILABLE')return res.status(503).json({error:'INTELLIGENCE_STORAGE_UNAVAILABLE'});next(e);});
const limit=v=>Math.max(1,Math.min(100,Number(v)||20));
export function mountSniperIntelligenceApi(app,{service=null,env=process.env,hosted=false,release={},killSwitch=()=>false,feed=null,accountProvider=null,quoteProvider=null,instrumentProvider=null}={}) {
  let svc=service;const get=()=>svc||(svc=createSniperIntelligenceService({env,hosted,release,killSwitch,feed,accountProvider,quoteProvider,instrumentProvider}));
  app.locals.sniperIntelligence={start:()=>get().start(),stop:()=>{if(svc)svc.stop();},close:()=>{if(svc)svc.close();},status:()=>get().status(),analyze:body=>get().analyze(body),monitor:()=>get().monitor(),get service(){return get();}};
  const base='/api/sniper/intelligence';
  app.get(base+'/status',safe((_req,res)=>res.set('Cache-Control','no-store').json(get().status())));
  app.get(base+'/graph',safe((_req,res)=>res.set('Cache-Control','no-store').json(get().graph())));
  app.get(base+'/monitor',safe((_req,res)=>res.set('Cache-Control','no-store').json(get().monitor()||{schema:'sniper-monitor-v1',status:'NOT_STARTED',configured:get().status().monitorConfig.symbols.length,rows:[],note:'Background monitoring is independent of the dashboard; configure a persistent Node process or Cloudflare Durable Object.'})));
  app.get(base+'/performance',safe((_req,res)=>res.set('Cache-Control','no-store').json(get().performance())));
  app.get(base+'/decisions',safe((req,res)=>{const rows=get().journal().list({limit:limit(req.query.limit)});res.set('Cache-Control','no-store').json({schema:'sniper-intelligence-decisions-v1',events:rows,decisions:get().decisions().slice(0,limit(req.query.limit))});}));
  app.get(base+'/decisions/:id',safe((req,res)=>{const d=get().decision(String(req.params.id));if(!d)return res.status(404).json({error:'DECISION_NOT_FOUND'});res.set('Cache-Control','no-store').json(d);}));
  app.post(base+'/analyze',safe(async(req,res)=>{const {operatingFeatures: _ignored,...body}=req.body||{};if(body.candles&&(!Array.isArray(body.candles)||body.candles.length>2000))return res.status(400).json({error:'INVALID_CANDLE_ARRAY'});const config=app.locals.operatingMode?.status?.()?.configuration;if(config)body.operatingFeatures=config;const r=await get().analyze(body);res.status(r.status).set('Cache-Control','no-store').json(r.body);}));
  app.post(base+'/backtest',safe((req,res)=>{const body=req.body||{};if(!Array.isArray(body.candles)||body.candles.length>2000)return res.status(400).json({error:'INVALID_CANDLE_ARRAY'});const r=backtestIntelligence(body);res.status(r.ok?200:400).set('Cache-Control','no-store').json(r);}));
  app.post(base+'/models/verify',safe(async(req,res)=>{if(hosted)return res.status(403).json({error:'HOSTED_READ_ONLY'});const role=String(req.body?.role||'A').toUpperCase();if(!['A','B'].includes(role))return res.status(400).json({error:'INVALID_MODEL_ROLE'});const r=await get().models.verify(role,{force:true,capabilityProbe:req.body?.probe===true});res.set('Cache-Control','no-store').json(r);}));
  app.post(base+'/decisions/:id/approve',safe((req,res)=>{if(hosted)return res.status(403).json({error:'HOSTED_READ_ONLY'});const r=get().approve(String(req.params.id),req.operatorId);res.status(r.ok?200:403).json(r);}));
  app.post(base+'/execute',safe(async(req,res)=>{if(hosted)return res.status(403).json({error:'HOSTED_READ_ONLY'});const r=await get().execute(req.body||{},req.get('x-sniper-admin-authorization'));res.status(r.status).set('Cache-Control','no-store').json(r.body);}));
  app.post(base+'/reconcile',safe(async(req,res)=>{if(hosted)return res.status(403).json({error:'HOSTED_READ_ONLY'});const key=String(req.body?.idempotencyKey||'');if(!key)return res.status(400).json({error:'IDEMPOTENCY_KEY_REQUIRED'});const r=await get().gateway.reconcile(key);res.status(r.ok?200:403).json(r);}));
}
