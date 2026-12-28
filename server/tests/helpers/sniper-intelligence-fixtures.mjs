const r=n=>Math.round(n*100000)/100000;
export function intelligenceCandles({startSec=1766012400,stepSec=900,mirror=false,confirm=true}={}) {
  const closes=[110,108,106,107,109,107,105,106,108,106,104,105,107,105,103,104,106,104,102,103,105,103,101,102,103,102.5,102,101.5,104,106,107,105,105.2];
  if(!confirm)closes.pop();
  const candles=closes.map((close,i)=>{const open=i?closes[i-1]:close,prev=closes[i-1],next=closes[i+1];const peak=i>0&&i<closes.length-1&&close>prev&&close>next,trough=i>0&&i<closes.length-1&&close<prev&&close<next;let high=Math.max(open,close)+(peak?0.3:0.05),low=Math.min(open,close)-(trough?0.3:0.05);if(i===27){low=99.5;high=102.1;}if(i===28){high=104.2;low=101.3;}if(i===29){high=106.2;low=103.8;}if(i===30){high=107.2;low=105.3;}if(i===31){high=107.1;low=104.8;}if(i===32){high=105.4;low=104.6;}return {time:startSec+i*stepSec,open:r(open),high:r(high),low:r(low),close:r(close),volume:i>=28?500:100};});
  if(mirror)return candles.map(c=>({time:c.time,open:r(220-c.open),high:r(220-c.low),low:r(220-c.high),close:r(220-c.close),volume:c.volume}));
  return candles;
}
export function intelligenceInput(over={}) {const candles=intelligenceCandles();return {symbol:'TEST',timeframe:'M15',granularitySec:900,candles,verified:true,source:'fixture verified candles',higherTimeframe:{direction:'BUY',range:{low:90,high:140}},now:(candles.at(-1).time+900)*1000,config:{targetMode:'objective',targetR:5},...over};}
