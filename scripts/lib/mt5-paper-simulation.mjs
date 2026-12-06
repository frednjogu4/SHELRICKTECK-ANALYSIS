/** Standalone, deterministic synthetic MT5 protocol exercise.
 * There is deliberately no MT5/WebSocket/HTTP transport, credential, account selector,
 * production app registration, environment flag, or disk journal in this module.
 * Only the report leaves this closure. The paper adapter and hypothetical policy do not.
 */
import { createSniperLoop, accountKey, LOOP_CONTRACT } from '../../server/lib/sniperloop.js';
import { reviewSniperAutomationRisk } from '../../server/lib/sniperautomationplan.js';

const copy = value => structuredClone(value);
const finite = n => typeof n === 'number' && Number.isFinite(n);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
function keys(value, allowed) {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new Error('INVALID_SYNTHETIC_FIXTURE');
}
function validate(s) {
  keys(s, ['schema','synthetic','observedAt','account','settings','markets','steps','settlement','targetUsd','fault']);
  if (s.schema !== 'mt5-paper-fixture-v1' || s.synthetic !== true || !finite(s.observedAt) || s.observedAt <= 0)
    throw new Error('SYNTHETIC_FIXTURE_REQUIRED');
  keys(s.account, ['observedAt','currency','connected','permissionsVerified','snapshotComplete','stopped',
    'dailyNetVerified','dailyNetPnlUsd','equityUsd','openPositionCount','pendingOrderCount','newsVerified','marginVerified']);
  keys(s.settings, ['observedAt','maxDailyLossUsd','protectedMaxDailyLossUsd','protectedMaxRiskPercent']);
  keys(s.settlement, ['realizedNetUsd','exitPrice','costsVerified']);
  if (!Number.isInteger(s.account.openPositionCount) || s.account.openPositionCount < 0 || s.account.openPositionCount > 100
    || !Array.isArray(s.markets) || !s.markets.length || s.markets.length > 100
    || !Array.isArray(s.steps) || !s.steps.length || s.steps.length > 100
    || ![undefined,'unknown-entry','unknown-close','partial-scan','pending-settlement'].includes(s.fault))
    throw new Error('INVALID_SYNTHETIC_FIXTURE');
  for (const market of s.markets) {
    keys(market, ['symbol','direction','strength','entry','stopLoss','takeProfit','observedAt','expiresAt',
      'appSupported','brokerTradable','costsVerified','brokerEstimatedStopLossUsd','feesAndSlippageBufferUsd']);
    // Symbol namespace is intentionally incompatible with real MT5 symbols.
    if (typeof market.symbol !== 'string' || !/^PAPER_[A-Z0-9_]{1,40}$/.test(market.symbol))
      throw new Error('PAPER_SYMBOL_REQUIRED');
  }
  if (new Set(s.markets.map(m => m.symbol)).size !== s.markets.length) throw new Error('DUPLICATE_PAPER_SYMBOL');
  let previous = 0;
  for (const step of s.steps) {
    keys(step, ['at','action','netProfitUsd','costsVerified','closeable']);
    if (!finite(step.at) || step.at <= 0 || step.at < previous || !['TICK','OFF','STOP'].includes(step.action)
      || step.action === 'TICK' && !finite(step.netProfitUsd)) throw new Error('INVALID_SYNTHETIC_STEP');
    previous = step.at;
  }
}

export async function runMt5PaperSimulation(fixture) {
  const s = copy(fixture); validate(s);
  // This is a fixed fake DEMO identity, never a user's REAL account or binding.
  const binding = Object.freeze({broker:'mt5',environment:'demo',accountId:'PAPER_SIMULATION_ONLY'});
  const riskBinding = 'SYNTHETIC_REAL_REQUIREMENTS_REVIEW';
  let time = s.steps[0].at, frame = s.steps[0], scheduled = null, saved = null, serial = 0;
  let active = null, closed = null, riskReview = null, scheduledChecks = 0;
  const ledger = [], external = Array.from({length:s.account.openPositionCount},(_,i)=>'PAPER_EXTERNAL_'+i);
  const note = (type, detail = {}) => ledger.push({simulationOnly:true,type,at:time,...copy(detail)});
  const eligible = s.markets.filter(m=>m.appSupported === true && m.brokerTradable === true);
  const context = () => ({...binding,observedAt:s.account.observedAt,currency:s.account.currency,
    connected:s.account.connected,permissionsVerified:s.account.permissionsVerified,stopped:s.account.stopped,
    snapshotComplete:s.account.snapshotComplete,pendingOrders:s.account.pendingOrderCount,
    openPositionIds:[...external,...(active?[active.positionId]:[])]});
  const signal = m => ({symbol:m.symbol,direction:m.direction,strength:m.strength,signalId:'PAPER_SIGNAL_'+m.symbol,
    timeframe:'SYNTHETIC_M5',entry:m.entry,stopLoss:m.stopLoss,takeProfit:m.takeProfit,observedAt:m.observedAt,expiresAt:m.expiresAt});
  const adapter = {
    contract:LOOP_CONTRACT,
    context:async()=>context(),
    catalogue:async()=>({complete:true,observedAt:s.observedAt,symbols:eligible.map(m=>m.symbol)}),
    scan:async({symbols})=>{
      note('PAPER_SCAN',{symbols});
      const results=eligible.map(signal);
      return {complete:s.fault!=='partial-scan',observedAt:s.observedAt,results:s.fault==='partial-scan'?results.slice(0,1):results};
    },
    prepare:async candidate=>{note('PAPER_PREPARE',{symbol:candidate.symbol});return copy(candidate);},
    enter:async request=>{
      if(accountKey(request.binding)!==accountKey(binding)||active||external.length||s.account.pendingOrderCount!==0||s.account.stopped!==false)
        throw new Error('PAPER_ENTRY_BLOCKED');
      note('PAPER_ENTRY',{symbol:request.symbol,direction:request.direction,intentId:request.intentId});
      active={...copy(request),positionId:'PAPER_POSITION_1'};
      return {...copy(request),simulationOnly:true,status:s.fault==='unknown-entry'?'UNKNOWN':'FILLED',positionId:active.positionId,
        entryPrice:request.entry,entryAt:time,observedAt:time};
    },
    position:async()=>({...binding,binding:copy(binding),simulationOnly:true,positionId:active?.positionId,status:active?'OPEN':'CLOSED',
      symbol:active?.symbol,direction:active?.direction,currency:'USD',observedAt:time,
      netProfitUsd:frame.netProfitUsd,costsVerified:frame.costsVerified,closeable:frame.closeable}),
    close:async request=>{
      if(!active||request.positionId!==active.positionId||accountKey(request.binding)!==accountKey(binding)||s.account.stopped!==false)
        throw new Error('PAPER_CLOSE_BLOCKED');
      note('PAPER_CLOSE',{symbol:request.symbol,intentId:request.intentId});
      closed=active;active=null;
      return {...copy(request),simulationOnly:true,status:s.fault==='unknown-close'?'UNKNOWN':'CLOSED',observedAt:time};
    },
    settlement:async({positionId})=>{
      note('PAPER_HISTORY',{positionId});
      return {simulationOnly:true,binding:copy(binding),positionId,status:s.fault==='pending-settlement'?'PENDING':'SETTLED',
        currency:'USD',costsVerified:s.settlement.costsVerified,realizedNetUsd:s.settlement.realizedNetUsd,
        exitPrice:s.settlement.exitPrice,closedAt:time,observedAt:time,flatVerified:!active&&!!closed,dealId:'PAPER_DEAL_1'};
    },
  };
  const journal = {
    load:()=>null,
    save:value=>{saved=copy(value);note('PAPER_JOURNAL',{phase:value.phase,pending:value.pending?.kind||null});},
  };
  // Hypothetical engine policy, confined to this in-memory exercise. The canonical
  // release policy and production app are neither imported nor changed here.
  const simulationPolicy=Object.freeze({executionAvailable:true,automaticEntries:true,automaticClosures:true,realExecution:false});
  const loop=createSniperLoop({adapters:new Map([[accountKey(binding),adapter]]),policy:simulationPolicy,journal,now:()=>time,
    id:()=>`PAPER_INTENT_${++serial}`,schedule:fn=>{scheduled=fn;scheduledChecks++;return 1;},unschedule:()=>{scheduled=null;},
    authorize:async({action,evidence})=>{
      if(action==='CLOSE')return {ok:s.account.stopped===false&&frame.costsVerified===true,observedAt:time,binding:copy(binding)};
      const market=eligible.find(m=>m.symbol===evidence.symbol);
      // Exercise the REAL-account requirements with synthetic evidence only.
      // This result never authorizes a real transaction; no live adapter escapes this closure.
      riskReview=reviewSniperAutomationRisk({nowMs:time,
        account:{...s.account,verified:true,binding:riskBinding,broker:'mt5',environment:'real',
          openPositionIds:context().openPositionIds},
        settings:{...s.settings,verified:true,binding:riskBinding},
        proposal:{...market,verified:true,binding:riskBinding,brokerSymbol:market?.symbol},
      });
      note('PAPER_RISK_REVIEW',{review:riskReview});
      return {ok:riskReview.withinRiskPlan&&s.account.newsVerified===true&&s.account.marginVerified===true,
        observedAt:time,binding:copy(binding)};
    },
  });
  let startError = null;
  try {
    try{loop.start({binding,targetUsd:s.targetUsd,maxCycles:1,maxSessionLossUsd:s.settings.maxDailyLossUsd});}
    catch(error){startError=error.code||'INVALID_SYNTHETIC_SESSION';}
    if(!startError)for(const step of s.steps){
      time=step.at;frame=step;
      if(step.action==='OFF'){loop.stop();note('PAPER_OFF');continue;}
      if(step.action==='STOP'){s.account.stopped=true;note('PAPER_STOP_LATCHED');}
      const task=scheduled;
      if(task){scheduled=null;task();await new Promise(resolve=>setImmediate(resolve));
        if(loop.status().busy)throw new Error('SYNTHETIC_TICK_DID_NOT_SETTLE');}
    }
    const final=loop.status();
    // Always turn the virtual session OFF on exit; do not leave even a paper timer running.
    loop.stop();
    return {schema:'mt5-paper-report-v1',simulationOnly:true,executionAuthorized:false,
      provenance:'Synthetic fixture only — not MT5, Exness, live quotes, authorization or broker fills.',
      limitations:'Volatile in-memory journal and scripted outcomes. This tests protocol/risk flow, not profitability or live execution readiness.',
      result:startError?'BLOCKED':final.completedCycles===1?'SIMULATED_CYCLE_COMPLETED':final.active||final.pending?'SIMULATED_RECONCILIATION_REQUIRED':'NO_SIMULATED_TRADE',
      reason:startError||final.reason,simulatedCycles:final.completedCycles,simulatedNetUsd:final.sessionProfitUsd,
      virtualSessionEnabled:loop.status().enabled,scheduledChecks,openPaperPositions:external.length+(active?1:0),
      riskReview,requiresReconciliation:!!final.active||!!final.pending,journalKind:'VOLATILE_SYNTHETIC_ONLY',
      lastPersistedPhase:saved?.phase||null,ledger};
  }finally{loop.dispose();}
}
