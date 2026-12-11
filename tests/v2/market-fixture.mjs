// Generated TEST INPUT ONLY. Never a market feed or backtest performance source.
import {MARKET_TIMEFRAMES} from '../../server/v2/market-contract.js';
export const now=1800000000000;
export function snapshot(phase=0){
 const frames={};
 for(const [tf,seconds] of Object.entries(MARKET_TIMEFRAMES)){
  const end=Math.floor(now/1000/seconds)*seconds;
  frames[tf]=Array.from({length:240},(_,i)=>{const close=100+i*0.005+Math.sin((i-239)*0.35+phase)*0.3;return {time:end-(240-i)*seconds,open:close-0.01,high:close+0.025,low:close-0.025,close,volume:null};});
  const rows=frames[tf],close=Math.max(...rows.slice(-22,-2).map(r=>r.high))+0.01;
  Object.assign(rows.at(-1),{open:close-0.02,high:close+0.025,low:close-0.025,close});
 }
 const p=frames.M1.at(-1).close;
 return {symbol:'XAUUSD',brokerSymbol:'XAUUSD.test',source:'TEST_FIXTURE',synthetic:true,frames,quote:{bid:p-0.001,ask:p+0.001,at:now}};
}
