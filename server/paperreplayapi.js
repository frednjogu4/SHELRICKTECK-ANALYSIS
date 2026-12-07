/** Mounted only behind localSecurity. This namespace has no broker adapter or credentials. */
export function mountPaperReplayApi(app,service){
 const base='/api/paper-replay';
 app.use(base,(_req,res,next)=>{res.set('Cache-Control','no-store');if(!service)return res.status(503).json({error:'PAPER_REPLAY_UNAVAILABLE',mode:'PAPER_REPLAY',brokerDemoEnabled:false,realExecutionEnabled:false});next();});
 const safe=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){
  const code=/^(PAPER_|INVALID_PAPER_)[A-Z_]+$/.test(error.message||'')?error.message:'PAPER_STORAGE_OR_EXECUTION_UNAVAILABLE';
  const status=code==='PAPER_RUN_NOT_FOUND'?404:code.startsWith('INVALID_')?400:code.includes('STOPPED')?423:409;
  res.status(status).json({error:code,mode:'PAPER_REPLAY',brokerDemoEnabled:false,realExecutionEnabled:false});
 }};
 app.get(base+'/status',safe((_req,res)=>res.json(service.status())));
 app.post(base+'/review',safe((req,res)=>res.json(service.review(req.operatorId,req.body))));
 app.post(base+'/execute',safe(async(req,res)=>res.json(await service.execute(req.operatorId,req.body))));
 app.post(base+'/stop',safe((_req,res)=>res.json(service.halt())));
 app.get(base+'/history',safe((req,res)=>res.json(service.history(req.operatorId))));
 app.get(base+'/runs/:id/events',safe((req,res)=>res.json(service.events(req.operatorId,req.params.id))));
}
