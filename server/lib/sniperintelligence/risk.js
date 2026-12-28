import { DEFAULT_RISK, finite, positive, nonnegative, timestamp, direction, proposalTimestamp } from './contract.js';
import { orderBook } from './market.js';
import { clampToRiskPolicy } from '../riskpolicy.js';


const fail=(code,checks=[],extra={})=>({ok:false,executionAuthorized:false,reason:code,checks,...extra});
const check=(name,ok,detail)=>({name,status:ok?'PASSED':'FAILED',detail});
const keyOf=p=>String(p?.idempotencyKey||p?.id||'');
export function riskConfig(input={}) {
  const cfg={...DEFAULT_RISK};for(const k of Object.keys(cfg))if(finite(input?.[k])&&input[k]>=0)cfg[k]=input[k];
  cfg.maxRiskPct=Math.min(cfg.maxRiskPct,DEFAULT_RISK.maxRiskPct);cfg.maxDailyLossPct=Math.min(cfg.maxDailyLossPct,DEFAULT_RISK.maxDailyLossPct);
  cfg.minNetRR=Math.max(cfg.minNetRR,DEFAULT_RISK.minNetRR);cfg.maxPositions=Math.max(0,Math.min(Math.floor(cfg.maxPositions),DEFAULT_RISK.maxPositions));
  cfg.maxPortfolioExposure=Math.min(cfg.maxPortfolioExposure,1);cfg.maxConcentration=Math.min(cfg.maxConcentration,1);cfg.maxFreeMarginFraction=Math.min(cfg.maxFreeMarginFraction,DEFAULT_RISK.maxFreeMarginFraction);
  cfg.maxQuoteAgeMs=Math.max(1,Math.min(cfg.maxQuoteAgeMs,DEFAULT_RISK.maxQuoteAgeMs));cfg.maxProposalAgeMs=Math.max(1,Math.min(cfg.maxProposalAgeMs,DEFAULT_RISK.maxProposalAgeMs));
  cfg.maxOrderNotional=Math.min(cfg.maxOrderNotional,DEFAULT_RISK.maxOrderNotional);cfg.maxSpreadStopRatio=Math.min(cfg.maxSpreadStopRatio,DEFAULT_RISK.maxSpreadStopRatio);cfg.maxSlippageR=Math.min(cfg.maxSlippageR,DEFAULT_RISK.maxSlippageR);cfg.maxConsecutiveLosses=Math.max(1,Math.min(Math.floor(cfg.maxConsecutiveLosses),DEFAULT_RISK.maxConsecutiveLosses));
  cfg.maxSignalAgeMs=Math.min(cfg.maxSignalAgeMs,DEFAULT_RISK.maxSignalAgeMs);cfg.maxDailyOrders=Math.max(0,Math.min(Math.floor(cfg.maxDailyOrders),DEFAULT_RISK.maxDailyOrders));
  // Advisory engine: never looser than the execution authority's policy (server/lib/riskpolicy.js).
  return clampToRiskPolicy(cfg);
}

export function proposalValid(p) {
  if(!p||!['BUY','SELL'].includes(direction(p.direction))||!p.symbol||!p.id||!p.idempotencyKey||!p.timeframe||!p.strategy)return false;
  if(![p.entry,p.stopLoss,p.takeProfit].every(positive))return false;
  const d=direction(p.direction),risk=Math.abs(p.entry-p.stopLoss),reward=d==='BUY'?p.takeProfit-p.entry:p.entry-p.takeProfit;
  return risk>0&&reward>0&&(d==='BUY'?p.stopLoss<p.entry:p.stopLoss>p.entry)&&finite(p.riskToReward)&&p.riskToReward>0&&Math.abs(p.riskToReward-reward/risk)<Math.max(0.01,p.riskToReward*0.01);
}

/** All sizing originates here. No broker lots are inferred from price alone. */
export function sizeIntelligenceOrder({proposal,account,instrument,costs={},risk=DEFAULT_RISK,mode='PAPER'}={}) {
  const cfg=riskConfig(risk),p=proposal,a=account||{},i=instrument||{};
  if(!proposalValid(p))return fail('INVALID_PROPOSAL');
  if(!a||a.trusted!==true||!positive(a.equity)||!positive(a.dayStartEquity)||!nonnegative(a.dailyLoss)||!positive(a.freeMargin))return fail('ACCOUNT_EVIDENCE_UNVERIFIED');
  if(!positive(i.contractSize)||!positive(i.lotStep)||!positive(i.minUnits)||!positive(i.maxUnits)||!positive(i.conversionRate)||!i.currency||!a.currency||i.currency!==a.currency)return fail('INSTRUMENT_SIZING_EVIDENCE_UNVERIFIED');
  if(!nonnegative(costs.roundTripPerUnit)||!nonnegative(costs.slippagePerUnit))return fail('EXECUTION_COSTS_UNVERIFIED');
  const riskPerUnit=Math.abs(p.entry-p.stopLoss)*i.contractSize*i.conversionRate+costs.roundTripPerUnit+2*costs.slippagePerUnit;
  if(!positive(riskPerUnit))return fail('INVALID_RISK_PER_UNIT');
  const rewardPerUnit=Math.abs(p.takeProfit-p.entry)*i.contractSize*i.conversionRate-costs.roundTripPerUnit-2*costs.slippagePerUnit;
  if(!positive(rewardPerUnit)||rewardPerUnit/riskPerUnit<cfg.minNetRR)return fail('NET_RR_BELOW_MINIMUM');
  const remainingDaily=a.dayStartEquity*cfg.maxDailyLossPct/100-a.dailyLoss;
  const riskBudget=Math.min(a.equity*cfg.maxRiskPct/100,remainingDaily);
  if(!(riskBudget>0))return fail('DAILY_LOSS_HALT');
  const notionalPerUnit=p.entry*i.contractSize*i.conversionRate;
  const availableExposure=Math.max(0,a.equity*cfg.maxPortfolioExposure-(a.exposureNotional||0));
  const availableConcentration=Math.max(0,a.equity*cfg.maxConcentration-(a.symbolExposure?.[p.symbol]||0));
  if(!positive(availableExposure)||!positive(availableConcentration))return fail('EXPOSURE_CAP');
  if(!positive(i.marginPerUnit))return fail('MARGIN_EVIDENCE_UNVERIFIED');
  const cap=Math.min(riskBudget/riskPerUnit,cfg.maxOrderNotional/notionalPerUnit,availableExposure/notionalPerUnit,availableConcentration/notionalPerUnit,a.freeMargin*cfg.maxFreeMarginFraction/i.marginPerUnit,i.maxUnits);
  const steps=Math.floor((cap+1e-12)/i.lotStep),units=Number((steps*i.lotStep).toFixed(10));
  if(!(units>=i.minUnits)||units>i.maxUnits||!Number.isFinite(units))return fail('SIZE_BELOW_MINIMUM');
  const plannedRisk=units*riskPerUnit,notional=units*notionalPerUnit,margin=units*i.marginPerUnit;
  if(plannedRisk>riskBudget+1e-9||notional>cfg.maxOrderNotional+1e-9||margin>a.freeMargin*cfg.maxFreeMarginFraction+1e-9)return fail('SIZE_CAP');
  return {ok:true,executionAuthorized:false,units,plannedRisk,notional,margin,riskPerUnit,rewardPerUnit,netRR:rewardPerUnit/riskPerUnit,mode,
    basis:{riskBudget,remainingDaily,notionalPerUnit,lotStep:i.lotStep,contractSize:i.contractSize,currency:a.currency,roundTripPerUnit:costs.roundTripPerUnit,slippagePerUnit:costs.slippagePerUnit}};
}

export function checkIntelligenceRisk({proposal,account,quote,instrument,book,news,positions=[],pending=[],seen=[],risk={},mode='ANALYSIS',stopped=false,now=Date.now()}={}) {
  const cfg=riskConfig(risk),p=proposal,checks=[];
  if(stopped===true)return fail('EMERGENCY_STOP',[check('kill_switch',false,'Emergency stop is active.')]);
  if(typeof stopped!=='boolean')return fail('KILL_SWITCH_UNVERIFIED',[check('kill_switch',false,'Kill-switch state is unknown.')]);
  if(!proposalValid(p))return fail('INVALID_PROPOSAL',[check('proposal',false,'Direction, ID, entry, stop and target are incomplete or inconsistent.')]);
  const at=timestamp(p.createdAt ?? p.timestamp),expiry=timestamp(p.expiresAt);
  if(at===null||at>now+1000||now-at>cfg.maxProposalAgeMs||(expiry!==null&&expiry<=now))return fail('PROPOSAL_STALE',[check('proposal_freshness',false,'Proposal is stale, future-dated or expired.')]);
  const dataAt=proposalTimestamp(p.dataFreshness?.timestamp ?? p.dataTimestamp);
  if(dataAt===null||dataAt>now+1000||now-dataAt>cfg.maxSignalAgeMs)return fail('MARKET_DATA_STALE',[check('market_data',false,'Underlying market evidence is stale or unverified.')]);
  if(!positive(p.riskToReward)||p.riskToReward<cfg.minNetRR)return fail('REWARD_BELOW_MINIMUM',[check('reward_to_risk',false,'Reward/risk is below the hard minimum.')]);
  if(seen.includes(keyOf(p))||positions.some(x=>x?.symbol===p.symbol)||pending.some(x=>x?.symbol===p.symbol))return fail('DUPLICATE_ORDER',[check('duplicate',false,'The proposal key or instrument already has an open/pending order.')]);
  if(!account||account.trusted!==true||!positive(account.equity)||!positive(account.dayStartEquity)||!nonnegative(account.dailyLoss)||!positive(account.freeMargin))return fail('ACCOUNT_EVIDENCE_UNVERIFIED',[check('account',false,'Trusted equity, day-start equity, daily loss and free margin are required.')]);
  const accountAt=timestamp(account.timestamp??account.at);if(accountAt===null||accountAt>now+1000||now-accountAt>60000)return fail('ACCOUNT_EVIDENCE_UNVERIFIED',[check('account_freshness',false,'Fresh trusted account evidence is mandatory.')]);
  if(!Number.isInteger(account.positions??positions.length)||!Number.isInteger(account.pendingOrders??pending.length)||!Number.isInteger(account.dailyOrders??0)||!Number.isInteger(account.consecutiveLosses??0))return fail('ACCOUNT_COUNTS_UNVERIFIED');
  if((account.positions??positions.length)+(account.pendingOrders??pending.length)>=cfg.maxPositions)return fail('POSITION_CAP');
  if((account.dailyOrders??0)>=cfg.maxDailyOrders)return fail('DAILY_ORDER_CAP');
  if((account.consecutiveLosses??0)>=cfg.maxConsecutiveLosses)return fail('LOSS_STREAK_HALT');
  if(account.dailyLoss>=account.dayStartEquity*cfg.maxDailyLossPct/100)return fail('DAILY_LOSS_HALT');
  if(!nonnegative(account.exposureNotional)||!nonnegative(account.symbolExposure?.[p.symbol]??0))return fail('EXPOSURE_UNVERIFIED');
  if(account.exposureNotional>=account.equity*cfg.maxPortfolioExposure)return fail('PORTFOLIO_EXPOSURE_CAP');
  if((account.symbolExposure?.[p.symbol]||0)>=account.equity*cfg.maxConcentration)return fail('CONCENTRATION_CAP');
  const qt=timestamp(quote?.timestamp ?? quote?.at),bid=quote?.bid,ask=quote?.ask;
  if(qt===null||qt>now+1000||now-qt>cfg.maxQuoteAgeMs||!positive(bid)||!positive(ask)||ask<bid)return fail('QUOTE_UNVERIFIED',[check('quote',false,'Fresh non-crossed bid/ask is mandatory.')]);
  const spread=ask-bid,stopDistance=Math.abs(p.entry-p.stopLoss);
  if(spread/stopDistance>cfg.maxSpreadStopRatio)return fail('SPREAD_PROTECTION',[check('spread',false,'Spread exceeds the hard fraction of the proposed stop distance.')]);
  const current=p.direction==='BUY'?ask:bid,drift=Math.abs(current-p.entry);
  if(drift/stopDistance>cfg.maxSlippageR)return fail('SLIPPAGE_LIMIT',[check('slippage',false,'Current executable quote is outside the slippage limit.')]);
  if(!nonnegative(quote.slippagePerUnit)||!nonnegative(quote.roundTripCostPerUnit))return fail('EXECUTION_COSTS_UNVERIFIED');
  if(cfg.minLiquidity>0){const depthBook=book?.available===true?book:orderBook(book,now,15000);const depth=depthBook.available===true?(p.direction==='BUY'?depthBook.askDepth:depthBook.bidDepth):null;const bt=timestamp(depthBook.timestamp);if(!positive(depth)||bt===null||bt>now+1000||now-bt>15000||depth<cfg.minLiquidity)return fail('MINIMUM_LIQUIDITY',[check('liquidity',false,'Fresh visible liquidity is below the configured minimum; displayed orders are not fills.')]);}
  if(news?.blocked===true)return fail('NEWS_EVENT_RISK');
  if(news?.verified!==true&&mode!=='PAPER')return fail('NEWS_EVIDENCE_UNVERIFIED');
  if(instrument?.stopsLevel!=null&&(!finite(instrument.stopsLevel)||instrument.stopsLevel<0))return fail('INSTRUMENT_STOP_SPEC_UNVERIFIED');
  if(positive(instrument?.tickSize)&&positive(instrument?.stopsLevel)&&stopDistance<instrument.stopsLevel*instrument.tickSize)return fail('BROKER_STOP_DISTANCE');
  const sized=sizeIntelligenceOrder({proposal:p,account,instrument,costs:{roundTripPerUnit:quote.roundTripCostPerUnit,slippagePerUnit:quote.slippagePerUnit},risk:cfg,mode});
  if(!sized.ok)return sized;
  return {...sized,reason:null,checks:[check('kill_switch',true,'Not stopped'),check('proposal',true,'Geometry and ID validated'),check('quote',true,'Fresh bid/ask'),check('spread',true,'Within stop-distance cap'),check('slippage',true,'Within entry-drift cap'),check('liquidity',true,'Minimum visible liquidity met'),check('duplicate',true,'No duplicate/open instrument'),check('sizing',true,'Centralized SIZE engine applied')]};
}
