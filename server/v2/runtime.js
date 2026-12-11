import {projectBuildIdentity} from '../lib/buildidentitymodel.js';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {config} from './config.js';
import {PublicFeed,SYMBOLS as PUBLIC_SYMBOLS} from './data.js';
import {MARKET_SYMBOLS,MARKET_TIMEFRAMES} from './market-contract.js';
import {MarketDecisionBook} from './market-analysis.js';
import {analyze} from './signals.js';
import {SimulationExecution} from './execution.js';
import {syntheticSnapshot} from './fixtures.js';
import {readiness} from './gates.js';
export function inheritedStop(root=process.cwd()){
 if(process.env.AURUM_KILL_SWITCH==='1')return true;
 for(const file of ['server/data/emergency-stop.json','bridge/emergency_stop.json']){
  const path=resolve(root,file);if(!existsSync(path))continue;
  try{const s=JSON.parse(readFileSync(path,'utf8'));if(s.enabled!==false)return true;}catch{return true;}
 }
 return false;
}
export class Runtime {
 constructor({journal,appId,clock=Date.now,isStopped=inheritedStop}){
  this.marketBook=new MarketDecisionBook(journal);this.marketSignals=[];this.marketUpdatedAt=null;
  this.journal=journal;this.clock=clock;this.feed=new PublicFeed({journal,appId,clock});
  this.execution=new SimulationExecution({journal,clock,isStopped});this.signals=[];this.published=new Map();this.decisions=new Map(journal.all('SIGNAL_EVALUATED').filter(e=>e.body.id).map(e=>[e.body.stream+':'+e.body.id,e.body]));this.simulation=null;this.lastQuote=null;this.analysisPaused=false;
  this.journal.append('RUNTIME_STARTED',{version:config.version,realLocked:true,automaticResume:false});
 }
 start(){this.feed.start();this.timer=setInterval(()=>this.tick(),1000);}
 async tick(){
  if(this.ticking)return;this.ticking=true;
  try{
   const now=this.clock();
   if(this.simulation&&now>=this.simulation.until){this.simulation=null;this.execution.session=null;this.journal.append('SIMULATION_SESSION_EXPIRED',{openPositionRequiresMonitoring:!!this.execution.position});}
   if(this.simulation){
    const snap=syntheticSnapshot(now);this.lastQuote=snap.quote;
    const signal=this.publish(analyze(snap),'SIMULATION');
    if(signal.direction!=='NO-TRADE')await this.execution.submit(signal,snap.quote);
    const position=this.execution.position;
    if(position&&now-this.simulation.started>=config.simulation.tp1TapeDelayMs&&!this.execution.reconciliation){
     // Explicit scripted TP1 tick; not a market price, forecast or live fill.
     const target=position.tp1;this.lastQuote={...snap.quote,bid:position.direction==='BUY'?target:target-0.004,ask:position.direction==='BUY'?target+0.004:target,source:'SYNTHETIC_TP1_TAPE'};
    }
    this.execution.mark(this.lastQuote);
   }
   this.marketSignals=MARKET_SYMBOLS.flatMap(symbol=>Object.keys(MARKET_TIMEFRAMES).map(timeframe=>this.marketBook.evaluate({symbol,brokerSymbol:PUBLIC_SYMBOLS[symbol]??null,source:'DERIV_PUBLIC',synthetic:false,frames:this.feed.frames[symbol],quote:this.feed.quotes[symbol]},timeframe,now)));
   this.marketUpdatedAt=now;
   // Live analysis is independent; live signals NEVER route into synthetic execution.
   for(const pair of config.symbols){
    for(const timeframe of Object.keys(config.timeframes)){
     const signal=analyze({pair,timeframe,frames:this.feed.frames[pair],quote:this.feed.quotes[pair],now});this.publish(signal,'LIVE_PUBLIC');
    }
   }
  }catch{this.analysisPaused=true;this.execution.halt('MODULE_FAILURE');}
  finally{this.ticking=false;}
 }
 publish(signal,stream){
  if(signal.id){const id=stream+':'+signal.id;if(this.decisions.has(id))signal=this.decisions.get(id);else this.decisions.set(id,{...signal,stream});}
  const key=stream+':'+signal.pair+':'+signal.timeframe;
  const digest=JSON.stringify([signal.id,signal.direction,signal.reason]);
  if(this.published.get(key)!==digest){this.journal.append('SIGNAL_EVALUATED',{...signal,stream});this.published.set(key,digest);}
  this.signals=this.signals.filter(s=>!(s.stream===stream&&s.pair===signal.pair&&s.timeframe===signal.timeframe));this.signals.push({...signal,stream});return signal;
 }
 authorize(confirmation){
  if(this.analysisPaused)throw Error('MODULE_FAILURE');
  this.execution.authorize({confirmed:confirmation});this.simulation={started:this.clock(),until:this.clock()+config.execution.authorizationSeconds*1000};
 }
 halt(){this.simulation=null;this.execution.halt();}
 closeAll(confirmation){
  if(confirmation!=='CLOSE ALL SYNTHETIC POSITIONS')throw Error('EXPLICIT_CLOSE_CONFIRMATION_REQUIRED');
  this.halt();return this.execution.close(this.lastQuote);
 }
 marketStatus(){return {schema:'sniper-market-read-model-v2',authority:'READ_ONLY_RESEARCH',executionAuthorized:false,realExecution:false,brokerDemoEnabled:false,symbols:MARKET_SYMBOLS,timeframes:MARKET_TIMEFRAMES,updatedAt:this.marketUpdatedAt,signals:this.marketSignals,limitations:['Public feed lacks independent bid/ask; execution-grade analysis must WAIT.','MT5 and Deriv DEMO adapters are not connected to this read model.','Synthetic model sessions are separate and never broker DEMO evidence.']};}
 status(){
  const release=projectBuildIdentity(JSON.parse(readFileSync(new URL('../../public/v2/build.json',import.meta.url),'utf8')));
  return {release,build:release.id,version:config.version,mode:'SIMULATION',realLocked:true,brokerDemoEnabled:false,now:this.clock(),
   feed:{status:this.feed.status,source:'DERIV_PUBLIC_READ_ONLY',spread:'UNAVAILABLE',volume:'UNAVAILABLE',quotes:this.feed.quotes,candles:Object.fromEntries(Object.entries(this.feed.frames.XAUUSD||{}).map(([tf,rows])=>[tf,rows.slice(-80)]))},
   halted:this.execution.stopped(),reconciliationRequired:this.execution.reconciliation,analysisPaused:this.analysisPaused,session:this.execution.session,
   account:{...this.execution.account(),synthetic:true},position:this.execution.position,signals:this.signals,
   marketAnalysis:this.marketStatus(),gates:readiness(this.journal),config,events:this.journal.read(100)};
 }
 close(){clearInterval(this.timer);this.feed.stop();this.execution.session=null;this.simulation=null;this.journal.close();}
}
