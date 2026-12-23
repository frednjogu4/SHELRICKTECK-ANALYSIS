import {join} from 'node:path';
import {createSimulationStore,createSimulationAdapter,createSimulationLoop} from './lib/snipersimulation.js';
import {fetchActiveSymbols,fetchTickByCode} from './lib/derivfeed.js';
import {isTradingKilled} from './lib/killswitch.js';
import {isHostedRuntime} from './lib/hostedguard.js';

/** Local operator runtime only. No cloud deployment or broker/account adapter. */
export function createSniperSimulationRuntime({signalService,root=process.cwd(),env=process.env}={}) {
 if(env.RENDER || env.SHELRICKTECK_RUNTIME || isHostedRuntime(env))throw Error('SIMULATION_LOCAL_RUNTIME_REQUIRED');
 if(!signalService?.store)throw Error('SIMULATION_SIGNAL_SERVICE_REQUIRED');
 const store=createSimulationStore(join(root,'server','data','sniper-simulation.sqlite'));
 try {
  const adapter=createSimulationAdapter({store,signals:signalService.store,feed:{fetchActiveSymbols,fetchTickByCode}});
  return createSimulationLoop({store,adapter,authorize:async()=>!isTradingKilled(),scannerStatus:()=>signalService.worker.status()});
 }catch(e){store.close();throw e;}
}

/** Mounted after existing operator authentication/origin/rate/body middleware. */
export function mountSniperSimulationApi(app,service,{stopped=isTradingKilled}={}) {
 const unavailable=res=>res.status(503).json({ok:false,code:'SIMULATION_SERVICE_UNAVAILABLE',executionMode:'SIMULATION',brokerVerification:'UNVERIFIED',accountMode:'UNKNOWN'});
 app.use('/api/sniper/simulation',(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
 app.get('/api/sniper/simulation',(_req,res)=>{try{if(!service)return unavailable(res);res.json(service.status());}catch{unavailable(res);}});
 app.get('/api/sniper/simulation/history',(_req,res)=>{try{if(!service)return unavailable(res);res.json({mode:'SIMULATION',events:service.history()});}catch{unavailable(res);}});
 app.post('/api/sniper/simulation/start',(req,res)=>{
  if(!service)return unavailable(res);
  if(stopped())return res.status(503).json({ok:false,code:'EMERGENCY_STOP'});
  try{res.json({ok:true,data:service.start(req.body)});}catch(e){res.status(409).json({ok:false,code:/^SIMULATION_[A-Z_]+$/.test(e.code||'')?e.code:'SIMULATION_START_DENIED'});}
 });
 app.post('/api/sniper/simulation/stop',(_req,res)=>{try{if(!service)return unavailable(res);res.json({ok:true,data:service.stop()});}catch{unavailable(res);}});
}
