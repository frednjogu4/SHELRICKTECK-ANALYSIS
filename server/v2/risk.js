import {config} from './config.js';
import {quoteValid} from './data.js';
export function checkRisk({signal,quote,equity,dayStartEquity,dailyLoss,positions,consecutiveLosses,stopped,now=Date.now()}){
 const deny=reason=>({ok:false,executionAuthorized:false,reason});
 if(typeof stopped!=='boolean')return deny('UNKNOWN_STOP_STATE');
 if(stopped)return deny('STOPPED');
 if(!signal||!['BUY','SELL'].includes(signal.direction)||signal.synthetic!==true||signal.candleState!=='CLOSED')return deny('SIMULATION_ONLY_CLOSED_SIGNAL');
 if(!Number.isFinite(now)||!Number.isFinite(signal.timestamp)||signal.timestamp>now||now-signal.timestamp>config.data.maximumQuoteAgeMs||!quoteValid(quote,now)||quote.synthetic!==true)return deny('STALE_OR_UNTRUSTED_DATA');
 if(![equity,dayStartEquity,dailyLoss,positions,consecutiveLosses].every(Number.isFinite)||equity<=0||dayStartEquity<=0||dailyLoss<0||positions<0||consecutiveLosses<0)return deny('UNKNOWN_ACCOUNT_RISK');
 if(!Number.isInteger(positions)||!Number.isInteger(consecutiveLosses))return deny('UNKNOWN_ACCOUNT_RISK');
 if(positions>=config.risk.maxPositions)return deny('EXPOSURE_CAP');
 if(consecutiveLosses>=config.risk.consecutiveLossLimit)return deny('LOSS_STREAK_HALT');
 if(dailyLoss>=dayStartEquity*config.risk.dailyLossPercent/100)return deny('DAILY_LOSS_HALT');
 const {entry,sl,tp1,tp2,atr}=signal,sign=signal.direction==='BUY'?1:-1;
 if(![entry,sl,tp1,tp2,atr].every(n=>Number.isFinite(n)&&n>0)||sign*(entry-sl)<=0||sign*(tp1-entry)<=0||sign*(tp2-tp1)<=0||atr<=0)return deny('INVALID_STOPS');
 if(!Number.isFinite(signal.confidence)||signal.confidence>10)return deny('CONFLUENCE');
 if(!Array.isArray(signal.confirmations)||!signal.confirmations.includes('TREND')||signal.confirmations.some(c=>!['TREND','MOMENTUM','STRUCTURE_BREAK','CLOSED_TRIGGER','H4_ALIGNMENT'].includes(c))||new Set(signal.confirmations).size<config.signal.minimumConfirmations||signal.confidence<config.signal.minimumConfidence)return deny('CONFLUENCE');
 const spread=quote.ask-quote.bid;
 if(spread>atr*config.risk.maximumSpreadAtr)return deny('SPREAD');
 const current=sign===1?quote.ask:quote.bid;
 if(Math.abs(current-entry)>atr*config.risk.maximumSlippageAtr)return deny('SLIPPAGE');
 // Synthetic unit value is USD 1 / price unit. Includes entry+exit slippage
 // and USD 0.02 per unit round trip; never treated as broker lot sizing.
 const perUnitLoss=Math.abs(entry-sl)+2*atr*config.risk.maximumSlippageAtr+config.simulation.roundTripCostPerUnitUsd;
 const reward=sign*(tp1-entry)-2*atr*config.risk.maximumSlippageAtr-config.simulation.roundTripCostPerUnitUsd;
 if(!Number.isFinite(perUnitLoss)||!Number.isFinite(reward)||!Number.isFinite(reward/perUnitLoss))return deny('FINANCIAL_OVERFLOW');
 if(reward/perUnitLoss<config.signal.tp1R)return deny('NET_RR');
 const budget=Math.min(equity*config.risk.riskPerTradePercent/100,dayStartEquity*config.risk.dailyLossPercent/100-dailyLoss);
 const units=Math.floor(budget/perUnitLoss*1000)/1000;
 if(!(units>0)||!Number.isFinite(units)||!Number.isFinite(units*perUnitLoss)||units*perUnitLoss>budget)return deny('SIZE');
 return {ok:true,executionAuthorized:false,units,plannedLoss:units*perUnitLoss,netRR:reward/perUnitLoss,mode:'SYNTHETIC_UNITS_NOT_BROKER_LOTS'};
}
