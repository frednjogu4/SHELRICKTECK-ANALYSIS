import {config} from './config.js';
import {checkRisk} from './risk.js';
import {quoteValid} from './data.js';
export class SimulationExecution {
 constructor({journal,clock=Date.now,isStopped=()=>false,adapter=null}){
  this.journal=journal;this.clock=clock;this.externalStop=isStopped;this.busy=false;this.halted=journal.all('SYSTEM_HALTED').length>0;this.position=null;
  this.seen=new Set(journal.all('ORDER_INTENT').map(e=>e.body.signalId));this.lastDay=null;this.session=null;
  // No external adapter is exposed via config or HTTP; injection is for tests.
  this.adapter=adapter||{send:async order=>({status:order.type==='market'?'FILLED':'PENDING',id:order.id,fill:order.entry,synthetic:true})};
  const intents=journal.all('ORDER_INTENT'),terminal=new Set([...journal.all('ORDER_REJECTED'),...journal.all('POSITION_CLOSED')].map(e=>e.body.id));
  this.reconciliation=intents.some(e=>!terminal.has(e.body.id));
  if(this.reconciliation){this.halted=true;const last=intents.filter(e=>!terminal.has(e.body.id)).at(-1);this.position={...last.body,status:'RECONCILIATION_REQUIRED'};}
 }
 stopped(){return this.halted||this.reconciliation||this.externalStop();}
 authorize({confirmed,seconds=config.execution.authorizationSeconds}={}){
  if(confirmed!=='AUTHORIZE SYNTHETIC AUTOMATION'||seconds!==config.execution.authorizationSeconds||this.stopped())throw Error('AUTHORIZATION_DENIED');
  this.session={until:this.clock()+config.execution.authorizationSeconds*1000,count:0};this.journal.append('SIMULATION_AUTHORIZED',{expiresAt:this.session.until,maximumOrders:1,brokerDemo:false,real:false});
 }
 account(){
  const closes=this.journal.all('POSITION_CLOSED');const day=new Date(this.clock()).toISOString().slice(0,10);
  const before=closes.filter(e=>new Date(e.at).toISOString().slice(0,10)<day).reduce((s,e)=>s+e.body.net,0);
  const today=closes.filter(e=>new Date(e.at).toISOString().slice(0,10)===day);
  let consecutiveLosses=0;for(const e of [...closes].reverse()){if(e.body.net>=0)break;consecutiveLosses++;}
  return {equity:config.simulation.startingEquityUsd+closes.reduce((s,e)=>s+e.body.net,0),dayStartEquity:config.simulation.startingEquityUsd+before,dailyLoss:today.reduce((s,e)=>s+Math.max(0,-e.body.net),0),positions:this.position?1:0,consecutiveLosses};
 }
 async submit(signal,quote,{type='market',trigger=null}={}){
  if(this.busy)return {ok:false,reason:'BUSY'};
  this.busy=true;const started=this.clock();
  try{
   if(!['market','limit','stop'].includes(type))throw Error('INVALID_ORDER_TYPE');
   if(this.seen.has(signal?.id))return {ok:false,reason:'DUPLICATE_SIGNAL'};
   const allowed=()=>this.session&&this.clock()<this.session.until&&this.session.count<1&&!this.stopped();
   if(!allowed())return {ok:false,reason:'SESSION_NOT_AUTHORIZED'};
   let risk=checkRisk({signal,quote,...this.account(),stopped:this.stopped(),now:this.clock()});
   let plannedSignal=signal,plannedQuote=quote;
   if(!risk.ok){this.journal.append('RISK_DENIED',{signalId:signal?.id||null,reason:risk.reason});if(['DAILY_LOSS_HALT','LOSS_STREAK_HALT'].includes(risk.reason))this.halt(risk.reason);return risk;}
   if(type!=='market'){
    const buy=signal.direction==='BUY';
    if(!Number.isFinite(trigger)||trigger<=0||(type==='limit'?(buy?trigger>=quote.ask:trigger<=quote.bid):(buy?trigger<=quote.ask:trigger>=quote.bid)))throw Error('INVALID_TRIGGER');
    if(buy?trigger<=signal.sl||trigger>=signal.tp1:trigger>=signal.sl||trigger<=signal.tp1)throw Error('TRIGGER_OUTSIDE_STOPS');
    // Projected price is a risk calculation only, never published as a real quote.
    plannedSignal={...signal,entry:trigger};
    const spread=quote.ask-quote.bid;
    plannedQuote={...quote,bid:buy?trigger-spread:trigger,ask:buy?trigger:trigger+spread};
    risk=checkRisk({signal:plannedSignal,quote:plannedQuote,...this.account(),stopped:this.stopped(),now:this.clock()});
    if(!risk.ok)return risk;
   }
   const order={id:signal.id,signalId:signal.id,pair:signal.pair,direction:signal.direction,entry:plannedSignal.entry,sl:signal.sl,tp1:signal.tp1,tp2:signal.tp2,atr:signal.atr,units:risk.units,type,trigger,synthetic:true};
   this.journal.append('RISK_APPROVED',{signalId:signal.id,...risk});
   this.journal.append('ORDER_INTENT',{...order,risk});this.seen.add(signal.id);this.session.count++;
   let reply;
   for(let attempt=0;attempt<=config.execution.maximumSafeRetries;attempt++){
    if(!this.session||this.clock()>=this.session.until||this.stopped()||!quoteValid(quote,this.clock())||this.clock()-started>=config.execution.deadlineMs){this.journal.append('ORDER_REJECTED',{id:order.id,reason:'PRE_SEND_GUARD'});return {ok:false,reason:'PRE_SEND_GUARD'};}
    const recheck=checkRisk({signal:plannedSignal,quote:plannedQuote,...this.account(),stopped:this.stopped(),now:this.clock()});
    if(!recheck.ok){this.journal.append('ORDER_REJECTED',{id:order.id,reason:recheck.reason});return recheck;}
    // The adapter is synthetic only. Timeout is ambiguous and never retried.
    let timer;try{reply=await Promise.race([this.adapter.send(order),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('UNKNOWN_SEND_TIMEOUT')),config.execution.deadlineMs);})]);}finally{clearTimeout(timer);}
    if(reply?.status==='NOT_SENT'&&reply?.safeToRetry===true){
     this.journal.append('SAFE_RETRY',{id:order.id,attempt});
     if(attempt===config.execution.maximumSafeRetries){this.journal.append('ORDER_REJECTED',{id:order.id,reason:'SAFE_RETRIES_EXHAUSTED'});return {ok:false,reason:'SAFE_RETRIES_EXHAUSTED'};}continue;
    }
    break;
   }
   const expected=type==='market'?'FILLED':'PENDING';
   if(!reply||reply.status!==expected||reply.synthetic!==true||reply.id!==order.id||!Number.isFinite(reply.fill)||Math.abs(reply.fill-order.entry)>order.atr*config.risk.maximumSlippageAtr)throw Error('UNKNOWN_OR_INVALID_ACK');
   const actualRisk=checkRisk({signal:{...plannedSignal,entry:reply.fill},quote:plannedQuote,...this.account(),stopped:this.stopped(),now:this.clock()});
   if(!actualRisk.ok||order.units>actualRisk.units||this.clock()-started>=config.execution.deadlineMs)throw Error('POST_SEND_RECONCILIATION');
   this.journal.append('ORDER_CONFIRMED',{...order,status:reply.status,fill:reply.fill,elapsedMs:this.clock()-started});
   this.position={...order,entry:reply.fill,status:reply.status};return {ok:true,order:this.position,elapsedMs:this.clock()-started};
  }catch{this.reconciliation=true;this.halt('EXECUTION_UNCERTAIN');return {ok:false,reason:'RECONCILIATION_REQUIRED'};}
  finally{this.busy=false;}
 }
 mark(quote){
  if(!this.position||this.reconciliation||!quoteValid(quote,this.clock())||quote.synthetic!==true)return;
  const p=this.position,buy=p.direction==='BUY',price=buy?quote.bid:quote.ask;
  if(p.status==='PENDING'){
   if(this.stopped()||!this.session||this.clock()>=this.session.until){this.journal.append('POSITION_CLOSED',{id:p.id,net:0,reason:'PENDING_AUTHORITY_EXPIRED',synthetic:true});this.position=null;return;}
   const triggered=p.type==='limit'?(buy?quote.ask<=p.trigger:quote.bid>=p.trigger):(buy?quote.ask>=p.trigger:quote.bid<=p.trigger);
   if(triggered){
    // Never gap-fill outside reviewed SL/TP; ambiguous pending state pauses.
    if(buy?quote.ask<=p.sl||quote.ask>=p.tp1:quote.bid>=p.sl||quote.bid<=p.tp1){this.reconciliation=true;this.halt('PENDING_GAP');return;}
    const fill=buy?quote.ask:quote.bid;
    const risk=checkRisk({signal:{...p,candleState:'CLOSED',timestamp:this.clock(),confirmations:['TREND','STRUCTURE_BREAK','CLOSED_TRIGGER'],confidence:8,entry:fill},quote,...this.account(),positions:0,stopped:this.stopped(),now:this.clock()});
    if(!risk.ok||p.units>risk.units){this.reconciliation=true;this.halt('PENDING_FILL_RISK');return;}
    this.journal.append('PENDING_FILLED',{id:p.id,fill,synthetic:true});p.entry=fill;p.status='FILLED';
   }else return;
  }
  if(buy?price<=p.sl:price>=p.sl)this.close(quote,'SL');
  else if(buy?price>=p.tp1:price<=p.tp1)this.close(quote,'TP1');
 }
 close(quote,reason='EXPLICIT_CLOSE_ALL'){
  const p=this.position;if(!p)return {ok:true,closed:0};
  if(this.reconciliation||!quoteValid(quote,this.clock())||quote.synthetic!==true)return {ok:false,reason:'CLOSE_REQUIRES_FRESH_RECONCILED_SIMULATION_QUOTE'};
  if(p.status==='PENDING'){this.journal.append('POSITION_CLOSED',{id:p.id,net:0,reason:'PENDING_CANCELLED',synthetic:true});this.position=null;return {ok:true,closed:1};}
  const raw=p.direction==='BUY'?quote.bid:quote.ask,sign=p.direction==='BUY'?1:-1;
  // TP1 closes all units in v2 foundation. TP2 is a plan level, not claimed partial execution.
  const exit=raw-sign*p.atr*config.risk.maximumSlippageAtr;
  const net=(sign*(exit-p.entry)-config.simulation.roundTripCostPerUnitUsd)*p.units;
  this.journal.append('POSITION_CLOSED',{id:p.id,exit,net,reason,units:p.units,synthetic:true});this.position=null;
  const a=this.account();if(a.dailyLoss>=a.dayStartEquity*config.risk.dailyLossPercent/100||a.consecutiveLosses>=config.risk.consecutiveLossLimit)this.halt('LOSS_LIMIT');
  return {ok:true,closed:1,net};
 }
 halt(reason='OPERATOR_HALT'){this.halted=true;this.session=null;this.journal.append('SYSTEM_HALTED',{reason,noAutomaticLiquidation:true});}
}
