import {createHash} from 'node:crypto';
import {config} from './config.js';
import {validateCandles,quoteValid} from './data.js';
import {ema,wilderRSI,wilderATR} from './technical.js';
// One indicator implementation for the v2 server (IND-1): seeded EMA, Wilder RSI and Wilder ATR from technical.js.
export {ema};
export const rsi=wilderRSI,atr=wilderATR;
// Mean true range of the last `period` bars. Used ONLY for the volatility-spike veto: a Wilder ATR reacts slowly by
// design, so comparing two Wilder values would let a sudden spike through that this veto has always blocked.
export function meanTrueRange(rows,period=14){if(rows.length<period+1)return null;return rows.slice(-period).reduce((s,r,i)=>{const prev=rows[rows.length-period+i-1].close;return s+Math.max(r.high-r.low,Math.abs(r.high-prev),Math.abs(r.low-prev));},0)/period;}
export function analyze({pair,timeframe='M1',frames,quote,now=Date.now(),synthetic=false}){
 const base={pair,timeframe,direction:'NO-TRADE',entry:null,sl:null,tp1:null,tp2:null,confidence:1,confirmations:[],timestamp:now,synthetic,reason:'DATA_UNAVAILABLE'};
 if(!config.symbols.includes(pair)||!config.timeframes[timeframe])return base;
 for(const tf of new Set([timeframe,'H1','H4'])){const check=validateCandles(frames?.[tf],tf,now);if(!check.ok)return {...base,reason:tf+':'+check.reason};}
 if(!quoteValid(quote,now)||quote.synthetic!==synthetic)return {...base,reason:'VERIFIED_BID_ASK_UNAVAILABLE'};
 const rows=frames[timeframe],trend=frames.H1,higher=frames.H4;
 const closes=trend.map(r=>r.close),fast=ema(closes,50),slow=ema(closes,200);
 const a=atr(rows),recentRange=meanTrueRange(rows),previousRange=meanTrueRange(rows.slice(0,-14));const c=rows.at(-1),p=rows.at(-2);
 const id=createHash('sha256').update(`${pair}:${timeframe}:${c.time}:${synthetic}`).digest('hex');
 const shared={...base,id,candleTime:c.time,atr:a,indicators:{ema50:fast,ema200:slow,rsi:rsi(rows.map(r=>r.close)),atr:a},reason:'CONFLUENCE_NOT_MET'};
 if(![fast,slow,a,recentRange,previousRange].every(Number.isFinite))return {...base,reason:'INDICATOR_WARMUP'};
 if(a/c.close<config.signal.minimumAtrFraction||recentRange>previousRange*config.signal.maximumAtrSpike)return {...shared,reason:'VOLATILITY_VETO'};
 if((quote.ask-quote.bid)>a*config.risk.maximumSpreadAtr)return {...shared,reason:'SPREAD_VETO'};
 if(Math.abs(fast-slow)<a*0.1)return {...shared,reason:'FLAT_TREND'};
 const buy=fast>slow,direction=buy?'BUY':'SELL',sgn=buy?1:-1;
 const prior=rows.slice(-21,-1),level=buy?Math.max(...prior.map(r=>r.high)):Math.min(...prior.map(r=>r.low));
 const checks=['TREND'];
 const momentum=rsi(rows.map(r=>r.close)),prevRsi=rsi(rows.slice(0,-1).map(r=>r.close));
 if(buy?momentum>50&&momentum<70&&momentum>prevRsi:momentum<50&&momentum>30&&momentum<prevRsi)checks.push('MOMENTUM');
 if(buy?c.close>level:c.close<level)checks.push('STRUCTURE_BREAK');
 if(buy?c.close>c.open&&c.close>p.high:c.close<c.open&&c.close<p.low)checks.push('CLOSED_TRIGGER');
 const h=higher.map(r=>r.close);if((ema(h,50)>ema(h,200))===buy)checks.push('H4_ALIGNMENT');
 // ATR and freshness are mandatory vetoes, not free confirmations.
 const confidence=Math.min(10,Math.round(checks.length*2));
 if(checks.length<config.signal.minimumConfirmations||confidence<config.signal.minimumConfidence)return {...shared,confirmations:checks,confidence};
 const entry=buy?quote.ask:quote.bid,sl=buy?Math.min(c.low,Math.min(...rows.slice(-5).map(r=>r.low)))-1.5*a:Math.max(c.high,Math.max(...rows.slice(-5).map(r=>r.high)))+1.5*a;
 const distance=Math.abs(entry-sl);
 const costBuffer=2*a*config.risk.maximumSlippageAtr+config.simulation.roundTripCostPerUnitUsd;
 const target1=config.signal.tp1R*(distance+costBuffer)+costBuffer;
 return {...shared,direction,entry,sl,tp1:entry+sgn*target1,tp2:entry+sgn*Math.max(distance*config.signal.tp2R,target1+distance),confidence,confirmations:checks,reason:'CLOSED_CANDLE_CONFLUENCE',candleState:'CLOSED'};
}
