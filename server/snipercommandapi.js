import {commandQuote,commandRisk,validateCommandCosts,validateCommandPaper} from './lib/snipercommand.js';

/** Analysis-only validation. No state is written and no broker adapter is reachable. */
export function mountSniperCommandApi(app,{now=Date.now,log=()=>{}}={}) {
  const base='/api/sniper/command';
  app.use(base,(_req,res,next)=>{res.set('Cache-Control','no-store');next();});
  app.get(base+'/health',(_req,res)=>res.json({ok:true,mode:'ANALYSIS_ONLY',executionEnabled:false,simulation:'INDEPENDENT_PAPER',at:now()}));
  app.post(base+'/validate',(req,res)=>{
    const body=req.body;
    if(!body || typeof body!=='object' || Array.isArray(body))return res.status(400).json({ok:false,mode:'ANALYSIS_ONLY',errors:['A JSON object is required.']});
    let result;
    switch(body.kind){
      case 'costs':result=validateCommandCosts(body.costs);break;
      case 'risk':result=commandRisk(body.input);break;
      case 'paper':result=validateCommandPaper(body.input,now());break;
      case 'quote':result={ok:true,errors:[],value:commandQuote(body.quote,now())};break;
      default:return res.status(400).json({ok:false,mode:'ANALYSIS_ONLY',errors:['Unknown validation kind.']});
    }
    if(!result.ok){try{log('sniper.command.validation',{kind:body.kind,errors:result.errors});}catch{/* diagnostics are best effort */}return res.status(422).json({ok:false,mode:'ANALYSIS_ONLY',errors:result.errors});}
    return res.json({ok:true,mode:'ANALYSIS_ONLY',executionEnabled:false,value:result.value});
  });
}
