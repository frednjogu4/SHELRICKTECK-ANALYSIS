import {validateSignalConfig} from './lib/snipersignalworker.js';
import {requestAuthorized} from './lib/localsecurity.js';
import {buildMarketCoverage} from './lib/marketcoverage.js';
const integer=(value,fallback,max=Number.MAX_SAFE_INTEGER)=>{
 if(value===undefined)return fallback;
 if(typeof value!=='string'||!/^\d{1,16}$/.test(value))throw Error('INVALID_CURSOR');
 const n=Number(value);if(!Number.isSafeInteger(n)||n>max)throw Error('INVALID_CURSOR');return n;
};
/** Mounted after the existing local operator auth/CSRF boundary. No execution endpoints. */
export function mountSniperSignalApi(app,service,security){
 const base='/api/sniper/signals';let clients=0;
 app.use(base,(_req,res,next)=>{res.set('Cache-Control','no-store');
  if(!service)return res.status(503).json({error:'DURABLE_SCANNER_UNAVAILABLE',detail:'CONTINUOUS SCANNER NOT AVAILABLE IN THIS ENVIRONMENT',mode:'SIGNALS_ONLY',executionEnabled:false});next();
 });
 const safe=fn=>(req,res)=>{try{return fn(req,res);}catch(error){
  const invalid=['INVALID_CURSOR','INVALID_SIGNAL_CONFIGURATION','UNSUPPORTED_SIGNAL_SCOPE'].includes(error.message);
  if(!res.headersSent)res.status(error.message==='SIGNAL_CONFIGURATION_CONFLICT'?409:invalid?400:503).json({error:invalid||error.message==='SIGNAL_CONFIGURATION_CONFLICT'?error.message:'SIGNAL_STORAGE_UNAVAILABLE',mode:'SIGNALS_ONLY'});
  else res.end();
 }};
 app.get(base+'/status',safe((_req,res)=>res.json(service.worker.status())));
 app.get(base+'/coverage',safe((_req,res)=>{
  if(typeof service.coverage==='function')return res.json(service.coverage());
  // Fallback for injected test doubles without a coverage builder: derive the
  // same shape from worker status (catalog + jobs) so the route still answers.
  const st=service.worker.status();
  const registry={providers:[],instruments:(st.catalog||[]).map(c=>({id:c.symbol,symbol:c.symbol,name:c.name,category:c.category,assetClass:c.assetClass,exchange:c.exchange,providers:c.providers||[],available:c.supported===true}))};
  res.json(buildMarketCoverage({registry,jobs:st.jobs||[],providerHealth:st.providers||{},nowMs:Date.now()}));
 }));
 app.get(base+'/snapshot',safe((_req,res)=>res.json(service.store.snapshot())));
 app.get(base+'/history',safe((req,res)=>{
  const limit=integer(req.query.limit,100,500);if(limit<1)throw Error('INVALID_CURSOR');
  const signals=service.store.history({before:integer(req.query.before,Number.MAX_SAFE_INTEGER),limit});
  res.json({mode:'SIGNALS_ONLY',signals,nextBefore:signals.length===limit?signals.at(-1).historyCursor:null});
 }));
 app.get(base+'/stats',safe((_req,res)=>res.json({mode:'SIGNALS_ONLY',...service.store.stats()})));
 app.get(base+'/revisions/:id',safe((req,res)=>{
  if(!/^[a-f0-9]{64}$/.test(String(req.params.id||'')))throw Error('INVALID_CURSOR');
  res.json({mode:'SIGNALS_ONLY',id:req.params.id,revisions:service.store.revisions(req.params.id)});
 }));
 app.post(base+'/config',safe((req,res)=>{
  if(req.headers['if-match']===undefined)return res.status(428).json({error:'SIGNAL_CONFIGURATION_REVISION_REQUIRED'});
  const revision=integer(req.headers['if-match'],0);
  const config=validateSignalConfig(req.body,service.worker.status().catalog);
  const saved=service.store.configure(config,revision);service.worker.wake();res.json({mode:'SIGNALS_ONLY',executionEnabled:false,config:saved});
 }));
 app.get(base+'/events',safe((req,res)=>{
  if(clients>=20)return res.status(429).set('Retry-After','5').json({error:'SIGNAL_STREAM_LIMIT'});
  let cursor=integer(req.headers['last-event-id']??req.query.after,0),lastHeartbeat=0,closed=false;
  const maximum=service.store.watermark();
  res.status(200).set({'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
  res.flushHeaders();res.socket?.setTimeout(0);clients++;
  const stop=()=>{if(closed)return;closed=true;clients--;clearInterval(timer);};
  let timer;
  res.on('close',stop);
  const send=(type,data,id)=>{
   if(closed)return false;
   if(!res.write(`${id===undefined?'':'id: '+id+'\n'}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)){
    // Flush the already bounded frame before EOF. Destroying immediately would
    // make a large reset frame unrecoverable even for a fast reader.
    const deadline=setTimeout(()=>res.destroy(),5000);deadline.unref?.();
    res.once('finish',()=>clearTimeout(deadline));res.once('close',()=>clearTimeout(deadline));
    res.end();return false;
   }
   return true;
  };
  if(cursor>maximum||(!req.headers['last-event-id']&&req.query.after===undefined)){
   const snapshot=service.store.snapshot();cursor=snapshot.cursor;if(!send('reset',snapshot,cursor))return;
  }
  const pump=()=>{
   try{
    if(closed||res.writableEnded)return;
    if(!requestAuthorized(req,security)){res.end();return;}
    for(const event of service.store.events(cursor,100)){if(!send(event.type,event.data,event.seq))return;cursor=event.seq;}
    if(Date.now()-lastHeartbeat>=5000){if(!send('scanner',service.worker.status()))return;res.write(': heartbeat\n\n');lastHeartbeat=Date.now();}
   }catch{send('unavailable',{error:'SIGNAL_STORAGE_UNAVAILABLE'});res.end();}
  };
  timer=setInterval(pump,500);timer.unref?.();pump();
 }));
}
