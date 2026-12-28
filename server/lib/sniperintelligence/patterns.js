import { detectPatterns, PATTERN_META } from '../patterns.js';
import { positive, direction, timestamp } from './contract.js';
import { normalizeCandles, swings, trendFromSwings, atrAt, volumeAt } from './market.js';

export const PATTERN_CATALOG = Object.freeze({
  bullish_engulfing:{name:'Bullish engulfing',direction:'BUY',rule:'Previous candle bearish; current bullish body engulfs previous open/close.'},
  hammer:{name:'Hammer',direction:'BUY',rule:'Small body (≤35% range), lower wick ≥2× body, upper wick ≤body; prior structure must not be bullish-only.'},
  morning_star:{name:'Morning star',direction:'BUY',rule:'Bearish body, small middle body (≤30% first), bullish third close above first-body midpoint.'},
  double_bot:{name:'Double bottom',direction:'BUY',rule:'Two comparable lows separated by a rebound; a close above the neckline confirms.'},
  inv_hs:{name:'Inverse head and shoulders',direction:'BUY',rule:'Three troughs; middle deepest, shoulders comparable; close above neckline confirms.'},
  bull_flag:{name:'Bullish flag',direction:'BUY',rule:'Upward pole followed by shallow consolidation; close above flag high confirms.'},
  asc_tri:{name:'Ascending triangle',direction:'BUY',rule:'Flat resistance touched twice and higher lows; close above resistance confirms.'},
  fall_wedge:{name:'Falling wedge',direction:'BUY',rule:'Converging lower highs/lows; close above upper trendline confirms.'},
  bullish_breakout:{name:'Bullish breakout',direction:'BUY',rule:'Closed candle above prior configured lookback high plus minimum ATR; a wick alone is not confirmation.'},
  bearish_engulfing:{name:'Bearish engulfing',direction:'SELL',rule:'Previous candle bullish; current bearish body engulfs previous open/close.'},
  shooting_star:{name:'Shooting star',direction:'SELL',rule:'Small body (≤35% range), upper wick ≥2× body, lower wick ≤body; prior structure must not be bearish-only.'},
  evening_star:{name:'Evening star',direction:'SELL',rule:'Bullish body, small middle body (≤30% first), bearish third close below first-body midpoint.'},
  double_top:{name:'Double top',direction:'SELL',rule:'Two comparable highs separated by a dip; a close below the neckline confirms.'},
  hs:{name:'Head and shoulders',direction:'SELL',rule:'Three peaks; middle highest, shoulders comparable; close below neckline confirms.'},
  bear_flag:{name:'Bearish flag',direction:'SELL',rule:'Downward pole followed by shallow consolidation; close below flag low confirms.'},
  desc_tri:{name:'Descending triangle',direction:'SELL',rule:'Flat support touched twice and lower highs; close below support confirms.'},
  rise_wedge:{name:'Rising wedge',direction:'SELL',rule:'Converging higher highs/lows; close below lower trendline confirms.'},
  bearish_breakdown:{name:'Bearish breakdown',direction:'SELL',rule:'Closed candle below prior configured lookback low minus minimum ATR; a wick alone is not confirmation.'}
});
const body=c=>Math.abs(c.close-c.open),range=c=>c.high-c.low;
const rr=(d,e,s,t)=>positive(e)&&positive(s)&&positive(t)&&((d==='BUY'&&s<e&&t>e)||(d==='SELL'&&s>e&&t<e))?Math.abs(t-e)/Math.abs(e-s):null;
function volume(candles,index) { return volumeAt(candles,index); }
function pattern(key,candles,start,index,details={}) {
  const meta=PATTERN_CATALOG[key], c=candles[index], d=meta.direction, atr=atrAt(candles,index), window=candles.slice(start,index+1);
  const level=d==='BUY'?Math.min(...window.map(x=>x.low)):Math.max(...window.map(x=>x.high));
  const stop=positive(details.stop)?details.stop:positive(atr)?d==='BUY'?level-atr*0.15:level+atr*0.15:level;
  const entry=positive(details.entry)?details.entry:c.close,target=positive(details.target)?details.target:positive(atr)?d==='BUY'?entry+Math.max(atr*2,Math.abs(entry-stop)*2):entry-Math.max(atr*2,Math.abs(entry-stop)*2):null;
  return {key,name:meta.name,direction:d,timeframe:details.timeframe||null,status:details.status||'FORMED',detectedAt:timestamp(c.time),boundaries:{startIndex:start,endIndex:index,startTime:candles[start]?.time??null,endTime:c.time,low:Math.min(...window.map(x=>x.low)),high:Math.max(...window.map(x=>x.high))},
    rule:meta.rule,evidence:details.evidence||[],invalidation:{price:stop,condition:d==='BUY'?'A close below the invalidation level':'A close above the invalidation level'},
    entry,stopLoss:stop,takeProfit:target,riskToReward:rr(d,entry,stop,target),volume:volume(candles,index),breakout:details.breakout||{confirmed:false,reason:'Pattern geometry alone is not a breakout.'},
    trend:details.trend||null,structure:details.structure||null,confidence:null,executionAuthorized:false};
}

export function recognizePatterns(input={}) {
  const normalized=normalizeCandles(input.candles,{granularitySec:input.granularitySec,timeframe:input.timeframe,symbol:input.symbol||null,now:input.now??Date.now(),allowCurrent:input.allowCurrent===true,source:input.source,verified:input.verified===true,volumeUnavailable:input.volumeUnavailable===true||typeof input.source==='string'&&input.source.toLowerCase().includes('deriv public'),fetchedAt:input.fetchedAt??null});
  if(normalized.rejected)return {available:false,reason:normalized.rejected,patterns:[],catalog:PATTERN_CATALOG};
  const c=normalized.candles;if(c.length<3)return {available:false,reason:'INSUFFICIENT_CANDLES',patterns:[],catalog:PATTERN_CATALOG};
  const cfg={lookback:20,minBreakAtr:0.05,minQuality:0,enabled:Object.keys(PATTERN_CATALOG),...(input.config||{})};
  const enabled=new Set(Array.isArray(cfg.enabled)?cfg.enabled:Object.keys(PATTERN_CATALOG));
  const n=c.length,last=c[n-1],prev=c[n-2],before=c[n-3],atr=atrAt(c,n-1),structure=trendFromSwings(swings(c,2));
  const common={timeframe:input.timeframe||null,trend:structure.direction,structure:structure.label};const out=[];
  const push=(key,start,details={})=>{if(enabled.has(key))out.push(pattern(key,c,start,n-1,{...common,...details}));};
  if(prev.close<prev.open&&last.close>last.open&&last.close>prev.open&&last.open<prev.close)push('bullish_engulfing',n-2,{evidence:['Current bullish body engulfs prior bearish body.'],breakout:{confirmed:true,reason:'Current close above prior open.'}});
  if(prev.close>prev.open&&last.close<last.open&&last.close<prev.open&&last.open>prev.close)push('bearish_engulfing',n-2,{evidence:['Current bearish body engulfs prior bullish body.'],breakout:{confirmed:true,reason:'Current close below prior open.'}});
  const b=body(last),r=range(last),upper=last.high-Math.max(last.open,last.close),lower=Math.min(last.open,last.close)-last.low;
  if(r>0&&b<=r*0.35&&lower>=b*2&&upper<=b&&structure.direction!=='BUY')push('hammer',n-1,{evidence:['Small body, lower wick at least twice body, upper wick at most body.'],breakout:{confirmed:false,reason:'Reversal candle; requires subsequent breakout/reversal confirmation.'}});
  if(r>0&&b<=r*0.35&&upper>=b*2&&lower<=b&&structure.direction!=='SELL')push('shooting_star',n-1,{evidence:['Small body, upper wick at least twice body, lower wick at most body.'],breakout:{confirmed:false,reason:'Reversal candle; requires subsequent breakout/reversal confirmation.'}});
  if(before.close<before.open&&body(prev)<=body(before)*0.3&&last.close>last.open&&last.close>(before.open+before.close)/2)push('morning_star',n-3,{evidence:['Bearish first body, small middle body, bullish third closes above first midpoint.'],breakout:{confirmed:true,reason:'Third close above midpoint of first body.'}});
  if(before.close>before.open&&body(prev)<=body(before)*0.3&&last.close<last.open&&last.close<(before.open+before.close)/2)push('evening_star',n-3,{evidence:['Bullish first body, small middle body, bearish third closes below first midpoint.'],breakout:{confirmed:true,reason:'Third close below midpoint of first body.'}});
  if(c.length>cfg.lookback&&positive(atr)) {
    const history=c.slice(n-1-cfg.lookback,n-1),high=Math.max(...history.map(x=>x.high)),low=Math.min(...history.map(x=>x.low));
    if(last.close>high+cfg.minBreakAtr*atr)push('bullish_breakout',n-1-cfg.lookback,{entry:high,stop:low-atr*0.15,target:high+(high-low),evidence:[`Closed ${last.close} above prior ${cfg.lookback}-bar high ${high}.`],breakout:{confirmed:true,level:high,reason:'Close beyond prior high plus ATR buffer.'}});
    if(last.close<low-cfg.minBreakAtr*atr)push('bearish_breakdown',n-1-cfg.lookback,{entry:low,stop:high+atr*0.15,target:low-(high-low),evidence:[`Closed ${last.close} below prior ${cfg.lookback}-bar low ${low}.`],breakout:{confirmed:true,level:low,reason:'Close beyond prior low minus ATR buffer.'}});
  }
  const legacy=Object.keys(PATTERN_META).filter(k=>enabled.has(k));
  if(legacy.length&&c.length>=30)for(const d of detectPatterns(c,{keys:legacy,minQuality:cfg.minQuality,max:legacy.length})) {
    const meta=PATTERN_CATALOG[d.key];if(!meta)continue;
    const idx=d.lines?.map(l=>Math.min(l.i1,l.i2)).filter(Number.isFinite)||[];const start=idx.length?Math.min(...idx):Math.max(0,n-1-(d.ageBars||0));
    const existing=pattern(d.key,c,start,n-1,{...common,status:d.status==='formed'?'FORMED':'FORMING',entry:d.entry,stop:d.stop,target:d.target,evidence:[d.detail],breakout:{confirmed:d.status==='formed',reason:d.status==='formed'?'Existing geometry detector confirmed a closed breakout.':'Geometry is forming; no breakout confirmation.'}});
    existing.confidence=d.confidence;out.push(existing);
  }
  return {available:true,reason:null,symbol:input.symbol||null,timeframe:input.timeframe||null,asOf:last.time,patterns:out,catalog:PATTERN_CATALOG,
    note:'Chart patterns never authorize execution alone; trend, structure, confirmation and centralized risk are mandatory.'};
}
