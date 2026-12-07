import {config} from './config.js';
// Evidence reporting cannot grant execution authority. No upload or config flag unlocks REAL.
export function readiness(journal){
 const syntheticOrders=journal.all('ORDER_CONFIRMED').length;
 return {realLocked:true,brokerDemoEnabled:false,brokerDemoDaysVerified:0,requiredDemoDays:config.acceptance.minimumDemoDays,
  syntheticOrders,eligible:false,
  blockers:['Verified dedicated broker DEMO adapter and identity unavailable','Seven consecutive real-time DEMO days and seven daily reports not performed','Signal outcomes, fill rate, SL/TP and sizing acceptance unverified','Out-of-sample backtest and independent authorization incomplete','REAL adapter intentionally absent; release policy remains denied']};
}
