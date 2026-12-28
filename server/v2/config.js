import raw from './config.json' with {type:'json'};
import {RISK_POLICY} from '../lib/riskpolicy.js';
const freeze=o=>{for(const v of Object.values(o))if(v&&typeof v==='object')freeze(v);return Object.freeze(o);};
// File configuration cannot loosen protected release limits or enable REAL.
export function validateConfig(c){
 const schema={
  root:['version','mode','realLocked','symbols','timeframes','signal','risk','data','execution','acceptance','simulation'],
  timeframes:['M1','M5','M15','H1','H4','D1'],
  signal:['minimumConfirmations','minimumConfidence','emaFast','emaSlow','rsiPeriod','atrPeriod','minimumAtrFraction','maximumAtrSpike','tp1R','tp2R'],
  risk:['riskPerTradePercent','dailyLossPercent','maxPositions','consecutiveLossLimit','maximumSpreadAtr','maximumSlippageAtr'],
  data:['maximumQuoteAgeMs','maximumCandles','reconnectMaximumMs'],
  execution:['maximumSafeRetries','authorizationSeconds','maximumSessionOrders','deadlineMs'],
  acceptance:['minimumDemoDays','minimumSignals','minimumFillRate','maximumDowntimeMinutes'],
  simulation:['startingEquityUsd','roundTripCostPerUnitUsd','tp1TapeDelayMs']
 };
 for(const [group,keys] of Object.entries(schema)){
  const value=group==='root'?c:c?.[group];
  if(!value||Array.isArray(value)||Object.keys(value).length!==keys.length||Object.keys(value).some(k=>!keys.includes(k)))throw Error('UNKNOWN_OR_MISSING_CONFIG_FIELD');
 }
 if(c.version!=='2.0.0'||!Array.isArray(c.symbols)||!c.symbols.length||c.symbols.some(s=>!['XAUUSD','EURUSD','GBPUSD','BTCUSD'].includes(s)))throw Error('INVALID_CONFIG_IDENTITY');
 for(const [tf,seconds] of Object.entries({M1:60,M5:300,M15:900,H1:3600,H4:14400,D1:86400}))if(c.timeframes[tf]!==seconds)throw Error('TIMEFRAME_POLICY');
 for(const group of ['signal','risk','data','execution','acceptance','simulation'])if(!c[group]||Object.values(c[group]).some(v=>typeof v!=='number'||!Number.isFinite(v)||v<=0))throw Error('INVALID_NUMERIC_CONFIG');
 if(c.risk.consecutiveLossLimit>3||c.signal.emaFast!==50||c.signal.emaSlow!==200||c.signal.rsiPeriod!==14||c.signal.atrPeriod!==14)throw Error('INDICATOR_POLICY');
 if(c.mode!=='SIMULATION'||c.realLocked!==true)throw Error('REAL_LOCKED');
 if(!(c.risk.riskPerTradePercent>0&&c.risk.riskPerTradePercent<=0.25&&c.risk.dailyLossPercent>0&&c.risk.dailyLossPercent<=1&&c.risk.maxPositions===1))throw Error('PROTECTED_RISK');
 // One risk policy (phase 2): the simulation can never be looser than the PC bridge's execution policy.
 if(c.risk.riskPerTradePercent>RISK_POLICY.maxRiskPct||c.risk.dailyLossPercent>RISK_POLICY.maxDailyLossPct||c.risk.maxPositions>RISK_POLICY.maxPositions||c.risk.consecutiveLossLimit>RISK_POLICY.maxConsecutiveLosses)throw Error('PROTECTED_RISK');
 if(c.signal.minimumConfirmations<3||c.signal.minimumConfidence<7||c.signal.tp1R<2||c.signal.tp2R<c.signal.tp1R)throw Error('SIGNAL_POLICY');
 if(c.execution.maximumSafeRetries<0||c.execution.maximumSafeRetries>3||c.execution.maximumSessionOrders!==1||c.execution.authorizationSeconds>60)throw Error('EXECUTION_POLICY');
 if(c.acceptance.minimumDemoDays<7)throw Error('DEMO_GATE');
 return freeze(structuredClone(c));
}
export const config=validateConfig(raw);
