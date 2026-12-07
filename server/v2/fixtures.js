// Explicit synthetic fixtures for development only. Never merged into public feed.
import {config} from './config.js';
export function syntheticSnapshot(now=Date.now()){
 const frames={};
 for(const [tf,seconds] of Object.entries(config.timeframes)){
  const end=Math.floor(now/1000/seconds)*seconds-seconds;
  const rows=Array.from({length:240},(_,i)=>{
   const center=100+i*0.03+Math.sin(i)*0.015;
   return {time:end-(239-i)*seconds,open:center-0.01,close:center+0.01,high:center+0.045,low:center-0.045,volume:100,synthetic:true};
  });
  // Strong breakout on the final CLOSED candle, deterministic fixture not forecast.
  rows.at(-1).close+=0.18;rows.at(-1).high=rows.at(-1).close+0.015;frames[tf]=rows;
 }
 const last=frames.M1.at(-1).close;
 return {pair:'XAUUSD',frames,quote:{bid:last-0.002,ask:last+0.002,at:now,synthetic:true,volume:100,source:'BUILT_IN_SYNTHETIC'},now,synthetic:true};
}
