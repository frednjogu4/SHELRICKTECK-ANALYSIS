import {positive,QUOTE_MAX_AGE_MS} from './market-contract.js';
export const DEMO_RISK_LIMITS=Object.freeze({riskPercent:0.25,dailyLossPercent:1,maxPositions:1,consecutiveLossLimit:3,minNetRR:2,maxMarginFraction:0.5,maxNotionalEquityRatio:1});
const fresh=(at,now,max=QUOTE_MAX_AGE_MS)=>Number.isSafeInteger(at)&&at<=now&&now-at<=max;
const nonnegative=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
// Pure monetary planning only. Passing this function NEVER authorizes a send.
// All evidence must ultimately be obtained by an authenticated server-owned adapter,
// not a browser-provided account, quote, margin result or "verified" boolean.
export function planDemoTrade(input={}) {
  const deny=reason=>({ok:false,eligible:false,executionAuthorized:false,reason});
  if(!input||typeof input!=='object'||Array.isArray(input))return deny('INVALID_PLAN_INPUT');
  const {signal,quote,account,expectedIdentity,spec,margin,costs,news,stop,settings={},now=Date.now()}=input;
  if(!settings||typeof settings!=='object'||Array.isArray(settings))return deny('RISK_POLICY_CANNOT_BE_LOOSENED');
  if(!Number.isSafeInteger(now)||now<=0)return deny('INVALID_CLOCK');
  if(!account||account.mode!=='DEMO')return deny('REAL_OR_UNKNOWN_ACCOUNT_FORBIDDEN');
  if(!expectedIdentity||!['login','server','broker'].every(k=>typeof account[k]==='string'&&account[k].length>0&&account[k]===expectedIdentity[k]))return deny('ACCOUNT_IDENTITY_MISMATCH');
  if(account.broker!=='EXNESS_MT5'||account.product!=='MT5_CFD')return deny('BROKER_PRODUCT_NOT_IMPLEMENTED');
  if(!fresh(account.at,now)||!['balance','equity','freeMargin','dayStartEquity'].every(k=>positive(account[k]))||typeof account.currency!=='string'||!account.currency)return deny('ACCOUNT_FINANCIALS_UNVERIFIED');
  if(account.permissions!=='ALLOWED'||account.reconciled!==true)return deny('PERMISSION_OR_RECONCILIATION_UNVERIFIED');
  if(!stop||stop.latched!==false||!Number.isSafeInteger(stop.generation)||stop.generation<0||!fresh(stop.at,now))return deny('STOP_UNKNOWN_OR_LATCHED');
  if(!news||news.status!=='CLEAR'||typeof news.source!=='string'||!news.source||!fresh(news.at,now,60000)||!Number.isSafeInteger(news.validUntil)||news.validUntil<=now)return deny('NEWS_RISK_UNVERIFIED');
  const limits={...DEMO_RISK_LIMITS,...settings};
  if(Object.keys(settings).some(k=>!Object.hasOwn(DEMO_RISK_LIMITS,k))||Object.values(limits).some(v=>!positive(v))||limits.riskPercent>0.25||limits.dailyLossPercent>1||limits.maxPositions!==1||limits.consecutiveLossLimit>3||!Number.isInteger(limits.consecutiveLossLimit)||limits.minNetRR<2||limits.maxMarginFraction>0.5||limits.maxNotionalEquityRatio>1)return deny('RISK_POLICY_CANNOT_BE_LOOSENED');
  if(!Number.isInteger(account.positions)||account.positions<0||!Number.isInteger(account.pendingOrders)||account.pendingOrders<0||account.positions+account.pendingOrders>=limits.maxPositions)return deny('EXPOSURE_LIMIT');
  if(!Number.isInteger(account.consecutiveLosses)||account.consecutiveLosses<0||!nonnegative(account.dailyLoss)||!nonnegative(account.reservedRisk))return deny('LOSS_HISTORY_UNVERIFIED');
  if(account.consecutiveLosses>=limits.consecutiveLossLimit)return deny('THREE_LOSS_HALT');
  const remainingDaily=account.dayStartEquity*limits.dailyLossPercent/100-account.dailyLoss-account.reservedRisk;
  if(remainingDaily<=0)return deny('DAILY_LOSS_LIMIT');
  if(!signal||signal.synthetic!==false||!['BUY','SELL'].includes(signal.direction)||!signal.evidence?.valid||signal.authority!=='READ_ONLY_RESEARCH_PLAN'||!fresh(signal.signalTimestamp,now)||!Number.isSafeInteger(signal.validUntil)||now>signal.validUntil)return deny('SIGNAL_UNVERIFIED_OR_STALE');
  const bound=e=>e?.binding&&['login','server','broker'].every(k=>e.binding[k]===account[k]);
  if(!quote||!bound(quote)||quote.symbol!==signal.symbol||quote.brokerSymbol!==signal.brokerSymbol||quote.source!==signal.source||quote.synthetic!==false||!positive(quote.bid)||!positive(quote.ask)||quote.ask<quote.bid||!fresh(quote.at,now))return deny('QUOTE_UNVERIFIED_OR_STALE');
  const sign=signal.direction==='BUY'?1:-1,entry=sign===1?quote.ask:quote.bid;
  if(!['entry','stopLoss','tp1','tp2','tp3'].every(k=>positive(signal[k]))||sign*(entry-signal.stopLoss)<=0||sign*(signal.tp1-entry)<=0||sign*(signal.tp2-signal.tp1)<=0||sign*(signal.tp3-signal.tp2)<=0)return deny('INVALID_DIRECTIONAL_LEVELS');
  const atr=signal.indicators?.atr14;
  if(!positive(atr)||quote.ask-quote.bid>atr*0.15||Math.abs(entry-signal.entry)>atr*0.1)return deny('SPREAD_OR_PRICE_MOVED');
  if(!spec||!bound(spec)||spec.symbol!==signal.brokerSymbol||!fresh(spec.at,now,60000)||spec.tradeAllowed!==true||spec.currency!==account.currency||!['tickSize','tickValueLoss','tickValueProfit','contractSize','volumeMin','volumeMax','volumeStep','notionalPerLot'].every(k=>positive(spec[k]))||!nonnegative(spec.stopsDistance)||spec.volumeMin>spec.volumeMax)return deny('CONTRACT_SPEC_UNVERIFIED');
  if(Math.abs(spec.volumeMin/spec.volumeStep-Math.round(spec.volumeMin/spec.volumeStep))>1e-8)return deny('VOLUME_GRID_UNVERIFIED');
  const priceUnits=[entry,signal.stopLoss,signal.tp1,signal.tp2,signal.tp3].map(p=>p/spec.tickSize);
  if(priceUnits.some(n=>!Number.isFinite(n)||Math.abs(n)>Number.MAX_SAFE_INTEGER)||Math.abs(priceUnits[0]-Math.round(priceUnits[0]))>1e-6)return deny('PRICE_GRID_UNVERIFIED');
  const quantize=(price,up)=>Number(((up?Math.ceil(price/spec.tickSize):Math.floor(price/spec.tickSize))*spec.tickSize).toPrecision(12));
  const stopLoss=quantize(signal.stopLoss,sign<0),targets=[signal.tp1,signal.tp2,signal.tp3].map(p=>quantize(p,sign>0));
  if(sign*(entry-stopLoss)<=0||Math.min(Math.abs(entry-stopLoss),Math.abs(targets[0]-entry))<spec.stopsDistance)return deny('BROKER_STOP_DISTANCE');
  if(!costs||!bound(costs)||!fresh(costs.at,now,60000)||costs.currency!==account.currency||!['roundTripCommissionPerLot','swapReservePerLot','slippagePrice'].every(k=>nonnegative(costs[k]))||costs.slippagePrice>atr*0.1)return deny('COSTS_UNVERIFIED');
  if(!margin||!bound(margin)||margin.direction!==signal.direction||margin.symbol!==signal.brokerSymbol||margin.currency!==account.currency||margin.brokerCalculated!==true||!positive(margin.perLot)||!fresh(margin.at,now)||Math.abs(margin.entry-entry)>spec.tickSize/2||!Number.isFinite(margin.entry))return deny('BROKER_MARGIN_UNVERIFIED');
  // Conservative spread reserve in addition to observed directional entry.
  const allowance=(quote.ask-quote.bid)+2*costs.slippagePrice;
  const fixed=costs.roundTripCommissionPerLot+costs.swapReservePerLot;
  const stopDistance=Math.abs(entry-stopLoss);
  const lossPerLot=(stopDistance+allowance)/spec.tickSize*spec.tickValueLoss+fixed;
  const rewards=targets.map(target=>(Math.abs(target-entry)-allowance)/spec.tickSize*spec.tickValueProfit-fixed);
  if(!positive(lossPerLot)||rewards.some(v=>!positive(v))||rewards[0]/lossPerLot<limits.minNetRR)return deny('NET_RR_BELOW_MINIMUM');
  const budget=Math.min(account.equity*limits.riskPercent/100,remainingDaily);
  const ceiling=Math.min(budget/lossPerLot,spec.volumeMax,account.freeMargin*limits.maxMarginFraction/margin.perLot,account.equity*limits.maxNotionalEquityRatio/spec.notionalPerLot);
  const volume=Number((Math.floor(ceiling/spec.volumeStep)*spec.volumeStep).toPrecision(12));
  if(!positive(volume)||volume<spec.volumeMin)return deny('BROKER_MINIMUM_EXCEEDS_BUDGET');
  const estimatedRisk=volume*lossPerLot,estimatedMargin=volume*margin.perLot,notionalExposure=volume*spec.notionalPerLot;
  if(![volume,estimatedRisk,estimatedMargin,notionalExposure,...rewards].every(Number.isFinite)||estimatedRisk>budget||volume>spec.volumeMax||estimatedMargin>account.freeMargin*limits.maxMarginFraction||notionalExposure>account.equity*limits.maxNotionalEquityRatio)return deny('ROUNDING_OR_FINANCIAL_OVERFLOW');
  return {ok:true,eligible:true,executionAuthorized:false,mode:'DEMO_PLAN_ONLY',symbol:signal.symbol,brokerSymbol:signal.brokerSymbol,direction:signal.direction,entry,stopLoss,
    targets,volume,currency:account.currency,estimatedRisk,riskBudget:budget,stopDistance,targetDistances:targets.map(t=>Math.abs(t-entry)),
    estimatedTransactionCosts:volume*fixed,spreadSlippageReserve:volume*allowance/spec.tickSize*spec.tickValueLoss,netRiskReward:rewards.map(r=>r/lossPerLot),estimatedMargin,notionalExposure,
    accountBinding:{login:account.login,server:account.server,broker:account.broker,stopGeneration:stop.generation},plannedAt:now,validUntil:Math.min(signal.validUntil,quote.at+QUOTE_MAX_AGE_MS,account.at+QUOTE_MAX_AGE_MS,news.validUntil),
    limitations:['Estimates do not guarantee fills, net profit, loss caps or stop execution.','Requires durable intent, final server revalidation, explicit DEMO authorization and broker confirmation.']};
}
