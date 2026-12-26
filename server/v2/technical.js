// Pure closed-candle mathematics. No network, account, clock or order authority.
const valid = (xs,n) => Number.isInteger(n)&&n>0&&Array.isArray(xs)&&xs.length>=n&&Array.from(xs).every(Number.isFinite);
export function emaSeries(xs,n) {
  if (!valid(xs,n)) return null;
  const out=Array(n-1).fill(null);let v=xs.slice(0,n).reduce((a,b)=>a+b,0)/n;out.push(v);
  for (let i=n;i<xs.length;i++) {v+=(xs[i]-v)*2/(n+1);out.push(v);}
  return out;
}
export const ema = (xs,n) => emaSeries(xs,n)?.at(-1)??null;
export function wilderRSI(xs,n=14) {
  if (!valid(xs,n+1)) return null;
  let up=0,down=0;
  for(let i=1;i<=n;i++){up+=Math.max(0,xs[i]-xs[i-1]);down+=Math.max(0,xs[i-1]-xs[i]);}
  up/=n;down/=n;
  for(let i=n+1;i<xs.length;i++){up=(up*(n-1)+Math.max(0,xs[i]-xs[i-1]))/n;down=(down*(n-1)+Math.max(0,xs[i-1]-xs[i]))/n;}
  return down===0?(up===0?50:100):100-100/(1+up/down);
}
export function wilderATR(rows,n=14) {
  /* Documented Wilder convention, aligned with ../indicators.js atr(): TR[0] is the first
     candle's high-low; seed = mean of the first n true ranges (null below n candles). */
  if(!Number.isInteger(n)||n<=0||!Array.isArray(rows)||rows.length<n||rows.some(r=>!r||![r.high,r.low,r.close].every(Number.isFinite)||r.high<r.low))return null;
  const tr=rows.map((r,i)=>i===0?r.high-r.low:Math.max(r.high-r.low,Math.abs(r.high-rows[i-1].close),Math.abs(r.low-rows[i-1].close)));
  let a=tr.slice(0,n).reduce((x,y)=>x+y,0)/n;
  for(const t of tr.slice(n))a=(a*(n-1)+t)/n;
  return a;
}
export function macd(xs) {
  if(!valid(xs,34))return null;
  const fast=emaSeries(xs,12),slow=emaSeries(xs,26);
  const line=slow.slice(25).map((v,i)=>fast[i+25]-v),signal=ema(line,9);
  return {line:line.at(-1),signal,histogram:line.at(-1)-signal};
}
export function bollinger(xs,n=20,multiplier=2) {
  if(!valid(xs,n)||!Number.isFinite(multiplier)||multiplier<=0)return null;
  const tail=xs.slice(-n),mid=tail.reduce((a,b)=>a+b,0)/n;
  const sd=Math.sqrt(tail.reduce((s,v)=>s+(v-mid)**2,0)/n);
  return {middle:mid,upper:mid+multiplier*sd,lower:mid-multiplier*sd,standardDeviation:sd};
}
export function parabolicSAR(rows,step=0.02,maximum=0.2) {
  if(!Array.isArray(rows)||rows.length<3||!Number.isFinite(step)||step<=0||!Number.isFinite(maximum)||maximum<step||rows.some(r=>!r||![r.high,r.low,r.close].every(Number.isFinite)||r.high<r.low))return null;
  let rising=rows[1].close>=rows[0].close,sar=rising?Math.min(rows[0].low,rows[1].low):Math.max(rows[0].high,rows[1].high),extreme=rising?Math.max(rows[0].high,rows[1].high):Math.min(rows[0].low,rows[1].low),af=step;
  for(let i=2;i<rows.length;i++) {
    let next=sar+af*(extreme-sar);
    next=rising?Math.min(next,rows[i-1].low,rows[i-2].low):Math.max(next,rows[i-1].high,rows[i-2].high);
    if(rising?rows[i].low<next:rows[i].high>next){rising=!rising;next=extreme;extreme=rising?rows[i].high:rows[i].low;af=step;}
    else if(rising?rows[i].high>extreme:rows[i].low<extreme){extreme=rising?rows[i].high:rows[i].low;af=Math.min(maximum,af+step);}
    sar=next;
  }
  return {value:sar,direction:rising?'UP':'DOWN',acceleration:af};
}
export function technicalSnapshot(rows) {
  if(!Array.isArray(rows)||rows.length<240||rows.some(r=>!r||!['open','high','low','close'].every(k=>Number.isFinite(r[k])&&r[k]>0)||r.high<Math.max(r.open,r.close,r.low)||r.low>Math.min(r.open,r.close,r.high)))return null;
  const xs=rows.map(r=>r.close),last=rows.at(-1),previous=rows.at(-2),atr=wilderATR(rows);
  const emas=Object.fromEntries([9,20,50,200].map(n=>['ema'+n,ema(xs,n)]));
  const highs=[],lows=[];
  // Pivots require two *already closed* candles on each side; no future bars.
  for(let i=Math.max(2,rows.length-80);i<rows.length-2;i++) {
    const near=rows.slice(i-2,i+3);
    if(near.every((r,j)=>j===2||r.high<rows[i].high))highs.push(rows[i].high);
    if(near.every((r,j)=>j===2||r.low>rows[i].low))lows.push(rows[i].low);
  }
  const window=rows.slice(-60),high=Math.max(...window.map(r=>r.high)),low=Math.min(...window.map(r=>r.low));
  const direction=emas.ema9>emas.ema20&&emas.ema20>emas.ema50&&emas.ema50>emas.ema200?'UP':emas.ema9<emas.ema20&&emas.ema20<emas.ema50&&emas.ema50<emas.ema200?'DOWN':'MIXED';
  const prior=rows.slice(-22,-2),resistance=Math.max(...prior.map(r=>r.high)),support=Math.min(...prior.map(r=>r.low));
  const tolerance=atr*0.1;
  const breakout=last.close>resistance&&previous.close<=resistance?'UP':last.close<support&&previous.close>=support?'DOWN':'NONE';
  const retest=previous.close>resistance&&last.low<=resistance+tolerance&&last.close>resistance?'UP':previous.close<support&&last.high>=support-tolerance&&last.close<support?'DOWN':'NONE';
  return {...emas,rsi14:wilderRSI(xs),macd:macd(xs),bollinger:bollinger(xs),atr14:atr,parabolicSAR:parabolicSAR(rows),
    fibonacci:{lookback:60,high,low,levels:Object.fromEntries([0.236,0.382,0.5,0.618,0.786].map(r=>[String(r),high-(high-low)*r])),method:'closed-window range; not a confirmed directional swing'},
    support: lows.at(-1)??support,resistance:highs.at(-1)??resistance,confirmedPivotHighs:highs.slice(-2),confirmedPivotLows:lows.slice(-2),
    structure:highs.length>=2&&lows.length>=2?(highs.at(-1)>highs.at(-2)&&lows.at(-1)>lows.at(-2)?'HIGHER_HIGHS_HIGHER_LOWS':highs.at(-1)<highs.at(-2)&&lows.at(-1)<lows.at(-2)?'LOWER_HIGHS_LOWER_LOWS':'RANGE'):'UNCONFIRMED',
    trend:direction,breakout,retest,momentum14:last.close-xs.at(-15),volatilityFraction:atr/last.close};
}
