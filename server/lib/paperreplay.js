import {randomUUID,randomBytes} from 'node:crypto';
import {dirname,join} from 'node:path';
import {createSniperLoop,accountKey,LOOP_CONTRACT} from './sniperloop.js';
import {createSniperLoopJournal} from './sniperloopjournal.js';
import {ENTRY_POLICY} from './entrypolicy.js';

export const PAPER_SCENARIOS=Object.freeze(['SAFE_CYCLE','STALE_QUOTE','MISSING_QUOTE','REAL_IDENTITY','EXCESS_RISK','UNKNOWN_ENTRY','DAILY_LOSS','POSITION_LIMIT','STALE_SIGNAL','MISSING_COSTS']);
const binding=Object.freeze({broker:'mt5',environment:'demo',accountId:'PAPER_REPLAY_ONLY'});
const simulationPolicy=Object.freeze({executionAvailable:true,automaticEntries:true,automaticClosures:true,realExecution:false});
const keys=(o,allowed)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k));
const fail=code=>{throw Error(code);};
function command(body){
 if(!keys(body,['scenario','targetUsd'])||!PAPER_SCENARIOS.includes(body.scenario)||typeof body.targetUsd!=='number'||!Number.isFinite(body.targetUsd)||body.targetUsd<.01||body.targetUsd>100)fail('INVALID_PAPER_COMMAND');
 return {scenario:body.scenario,targetUsd:body.targetUsd};
}

/** No transport imports/setters. Reuses production coordinator with a CLOSED synthetic adapter.
 * Stored intent and audit records are PAPER-only; never register this adapter in the broker loop.
 */
export function createPaperReplayService({store,isStopped,now=Date.now,runId=randomUUID}={}){
 if(!store||typeof isStopped!=='function')fail('PAPER_SAFETY_DEPENDENCY_REQUIRED');
 const challenges=new Map();let closed=false,busy=false;
 const stopped=()=>closed||isStopped()!==false||!!store.stopped();
 function checkStop(){if(stopped())fail('PAPER_STOPPED');}
 const base=()=>({mode:'PAPER_REPLAY',simulationOnly:true,brokerDemoEnabled:false,realExecutionEnabled:false,
  brokerExecutionAuthorized:false,notice:'Fixed synthetic replay, not live quotes, broker accounts, DEMO fills or actual profit.'});
 function status(){const halted=stopped(),blocked=store.blocking();return {...base(),available:!halted&&!blocked,stopped:halted,blockedReason:blocked?'PAPER_RECONCILIATION_REQUIRED':null,busy,scenarios:PAPER_SCENARIOS,targetPresets:[2,3,4,5,10],maxCustomTargetUsd:100,limits:{...ENTRY_POLICY},stop:store.stopped()};}
 return {
  status,
  review(operator,body){checkStop();if(typeof operator!=='string'||!operator)fail('PAPER_OPERATOR_REQUIRED');
   const config=command(body);if(challenges.size>=100)challenges.clear();
   const id=randomBytes(32).toString('hex'),at=now();challenges.set(id,{operator,config,at});
   return {...base(),reviewId:id,expiresAt:at+30000,command:config,limits:{...ENTRY_POLICY},confirmation:'I_AUTHORIZE_ONE_SYNTHETIC_REPLAY'};
  },
  async execute(operator,body){
   if(!keys(body,['scenario','targetUsd','reviewId','confirmed','requestId'])||body.confirmed!=='I_AUTHORIZE_ONE_SYNTHETIC_REPLAY'||typeof body.requestId!=='string'||!/^[a-f0-9-]{36}$/.test(body.requestId))fail('PAPER_CONFIRMATION_REQUIRED');
   const config=command({scenario:body.scenario,targetUsd:body.targetUsd}),serialized=JSON.stringify(config);
   // Returning an existing result is not a new mutation and never replays a virtual order.
   const prior=store.lookup(body.requestId,operator,serialized);if(prior)return {...base(),duplicate:true,run:prior};
   checkStop();if(busy)fail('PAPER_BUSY');
   const proof=challenges.get(body.reviewId);challenges.delete(body.reviewId);
   if(!proof||proof.operator!==operator||JSON.stringify(proof.config)!==serialized||now()<proof.at||now()-proof.at>30000)fail('PAPER_AUTHORIZATION_EXPIRED_OR_INVALID');
   const id=runId();if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))fail('PAPER_RUN_ID_INVALID');
   store.reserve({id,key:body.requestId,operator,command:serialized});busy=true;
   let journal,loop;
   try{
    let virtualAt=now(),active=null,settled=null,serial=0;const scriptStart=virtualAt,referencePrice=()=>virtualAt>scriptStart?94:100;const events=[];
    const note=(type,payload={})=>{const event={simulationOnly:true,type,scriptedAt:virtualAt,...payload};store.audit(id,type,event);events.push(event);};
    journal=createSniperLoopJournal(join(dirname(store.path),'paper-replay-runs',id+'.jsonl'));
    const durable={load:()=>journal.load(),save:s=>{journal.save(s);note('PAPER_JOURNAL',{phase:s.phase,pending:s.pending?.kind||null});}};
    const signal={symbol:'PAPER_XAUUSD',direction:'SELL',strength:85,timeframe:'SYNTHETIC_M5',signalId:'PAPER_SIGNAL_'+id,entry:100,stopLoss:101,takeProfit:97,observedAt:virtualAt,expiresAt:virtualAt+60000};
    if(config.scenario==='STALE_SIGNAL')signal.expiresAt=virtualAt-1;
    const quote=()=>config.scenario==='MISSING_QUOTE'?null:{bid:referencePrice()-.01,ask:referencePrice()+.01,at:config.scenario==='STALE_QUOTE'?virtualAt-60000:virtualAt};
    function safety(action){
     checkStop();
     const identity=config.scenario==='REAL_IDENTITY'?{...binding,environment:'real'}:binding;
     if(accountKey(identity)!==accountKey(binding))fail('PAPER_REAL_IDENTITY_REJECTED');
     if(config.scenario==='DAILY_LOSS')fail('PAPER_DAILY_LOSS_LIMIT');
     if(config.scenario==='MISSING_COSTS')fail('PAPER_COSTS_UNVERIFIED');
     if(virtualAt>=signal.expiresAt)fail('PAPER_STALE_SIGNAL');
     const q=quote();if(!q||virtualAt<q.at||virtualAt-q.at>5000)fail('PAPER_QUOTE_MISSING_OR_STALE');
     const distance=signal.stopLoss-signal.entry,spread=q.ask-q.bid;
     const plannedLoss=(config.scenario==='EXCESS_RISK'?10:2)+.25,equity=1000;
     const netRR=(6-.25)/plannedLoss;
     if(!(distance>0)||!(spread>0)||spread/distance>ENTRY_POLICY.maxSpreadStopRatio||netRR<ENTRY_POLICY.minNetRR||plannedLoss>equity*ENTRY_POLICY.maxRiskPct/100||plannedLoss>equity*ENTRY_POLICY.maxDailyLossPct/100)fail('PAPER_RISK_DENIED');
     if(action==='ENTER'&&active)fail('PAPER_EXPOSURE_LIMIT');
     note('PAPER_RISK_AUTHORIZED',{action,plannedLossUsd:plannedLoss,equityUsd:equity,riskPct:plannedLoss/equity*100,netRR,spread,quoteSource:'SCRIPTED_SYNTHETIC_BID_ASK'});
    }
    const adapter={contract:LOOP_CONTRACT,
     context:async()=>({...binding,observedAt:virtualAt,connected:true,permissionsVerified:true,stopped:stopped(),currency:'USD',snapshotComplete:true,pendingOrders:0,openPositionIds:config.scenario==='POSITION_LIMIT'?['PAPER_UNMANAGED_POSITION']:active?[active.positionId]:[]}),
     catalogue:async()=>({complete:true,observedAt:virtualAt,symbols:[signal.symbol]}),
     scan:async()=>({complete:true,observedAt:virtualAt,results:[{...signal,observedAt:virtualAt}]}),
     prepare:async s=>{safety('ENTER');return s;},
     enter:async request=>{safety('ENTER');if(accountKey(request.binding)!==accountKey(binding))fail('PAPER_BINDING_REJECTED');note('PAPER_ENTRY',{intentId:request.intentId,symbol:request.symbol});active={...request,positionId:'PAPER_POSITION_'+id};return {...request,positionId:active.positionId,status:config.scenario==='UNKNOWN_ENTRY'?'UNKNOWN':'FILLED',entryPrice:100,entryAt:virtualAt,observedAt:virtualAt};},
     position:async()=>({...binding,binding,positionId:active?.positionId,symbol:signal.symbol,direction:signal.direction,status:active?'OPEN':'CLOSED',currency:'USD',observedAt:virtualAt,costsVerified:true,closeable:true,netProfitUsd:2*(100-referencePrice())-.25}),
     close:async request=>{safety('CLOSE');if(!active||request.positionId!==active.positionId||accountKey(request.binding)!==accountKey(binding))fail('PAPER_BINDING_REJECTED');note('PAPER_CLOSE',{intentId:request.intentId,positionId:active.positionId});settled=active;active=null;return {...request,status:'CLOSED',observedAt:virtualAt};},
     settlement:async()=>({binding,positionId:settled?.positionId,status:'SETTLED',currency:'USD',costsVerified:true,realizedNetUsd:2*(100-referencePrice())-.25,exitPrice:referencePrice(),closedAt:virtualAt,observedAt:virtualAt,flatVerified:!active,dealId:'PAPER_DEAL_'+id})};
    loop=createSniperLoop({adapters:new Map([[accountKey(binding),adapter]]),policy:simulationPolicy,journal:durable,now:()=>virtualAt,id:()=>`PAPER_${id}_${++serial}`,schedule:()=>null,unschedule:()=>{},
     authorize:async({action,binding:requested})=>{try{if(accountKey(requested)!==accountKey(binding))fail('PAPER_BINDING_REJECTED');safety(action);return {ok:true,observedAt:virtualAt,binding};}catch{return {ok:false,observedAt:virtualAt,binding};}}});
    loop.start({binding,targetUsd:config.targetUsd,maxCycles:1,maxSessionLossUsd:10});await loop.tick();virtualAt+=2000;await loop.tick();
    const state=loop.status();loop.stop();
    const report={...base(),result:state.completedCycles===1?'SYNTHETIC_CYCLE_COMPLETED':state.active||state.pending?'PAPER_RECONCILIATION_REQUIRED':'NO_SIMULATED_TRADE',reason:state.reason,requiresReconciliation:!!state.active||!!state.pending,
     decision:state.completedCycles===1?'SELL':'WAIT',targetUsd:config.targetUsd,scenario:config.scenario,simulatedCycles:state.completedCycles,scriptedNetUsd:state.sessionProfitUsd,scriptedExitPrice:state.completedCycles?94:null,
     simulatedUnits:2,scriptedRoundTripCostsUsd:.25,scriptedQuoteAt:virtualAt,virtualClock:true,executionAuthorized:false,events,
     source:'BUILT_IN_SYNTHETIC_SCENARIO',limitations:'Not live-market paper trading. Scripted price movement and cost assumptions, not a profit forecast, fill or backtest.'};
    checkStop();store.finish(id,report);return {...base(),duplicate:false,run:{id,state:report.requiresReconciliation?'RECONCILE_REQUIRED':'COMPLETED',report}};
   }catch(error){try{store.fail(id,'PAPER_RUN_INTERRUPTED');}catch{/* leave RUNNING; boot interrupts rather than replays */}throw error;}
   finally{try{loop?.dispose();}finally{journal?.close();busy=false;}}
  },
  history:operator=>({...base(),runs:store.history(operator)}),
  events:(operator,id)=>({...base(),events:store.events(id,operator)}),
  halt(){challenges.clear();store.halt();return status();},
  close(){closed=true;challenges.clear();store.close();}
 };
}
