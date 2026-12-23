import {CANDLE_TIMEFRAMES} from './candlehealth.js';
/** Supplemental read-only evidence; never replaces the shared M1/M5/H1 decision or authorizes an order. */
import { analyzeTimeframe } from '../server/lib/analyzer.js';
/* The six frames the Sniper proof reads. Named here so a frame added for the Signal Analyzer costs no extra broker reads. */
export const SNIPER_EVIDENCE_TIMEFRAMES = Object.freeze(Object.fromEntries(['M1', 'M5', 'M15', 'H1', 'H4', 'D1'].map((k) => [k, CANDLE_TIMEFRAMES[k]])));
export function inspectSniperTimeframe(symbol, timeframe, rows, now = Date.now()/1000) {
  const seconds = SNIPER_EVIDENCE_TIMEFRAMES[timeframe];
  const unavailable = (reason,code='CANDLE_HISTORY_INVALID') => ({timeframe,status:'UNAVAILABLE',reason,code});
  if (!seconds || !Array.isArray(rows) || !rows.length) return unavailable('No supported candle history.',!seconds?'CANDLE_TIMEFRAME_UNSUPPORTED':'CANDLE_HISTORY_UNAVAILABLE');
  // Validate the entire series before removing the forming bar. No dropping corrupt evidence.
  const integrity = analyzeTimeframe(symbol, rows, timeframe);
  if (integrity.error) return unavailable(integrity.error);
  if (rows.some(c=>!Number.isFinite(Number(c.time)) || Number(c.time)>now+30)) return unavailable('Future candle timestamps.','CANDLE_HISTORY_STALE');
  const latest = Number(rows.at(-1).time);
  if (now < latest || now-latest > seconds*2+60) return unavailable('Stale or future candle history.','CANDLE_HISTORY_STALE');
  const closed = rows.filter(c=>Number(c.time)+seconds<=now);
  if (!closed.length || now-Number(closed.at(-1).time)>seconds*2+60) return unavailable('No fresh closed candle.','CANDLE_HISTORY_STALE');
  const analysis=analyzeTimeframe(symbol,closed,timeframe);
  if(analysis.error)return unavailable(analysis.error);
  return {timeframe,status:'AVAILABLE',latestClosedAt:Number(closed.at(-1).time),count:closed.length,
    indicators:analysis.indicators,levels:analysis.levels,trend:analysis.trend,biasScore:analysis.biasScore,
    volume:closed.some(c=>typeof c.volume==='number'&&c.volume>0)?'Provider volume present (may be tick volume; not exchange traded volume)':'UNAVAILABLE — source provides no positive volume evidence',
    longPeriod:analysis.indicators.ema200===null?'EMA/SMA 200 unavailable — fewer than 200 closed candles':'200-period evidence available'};
}
export async function collectSniperIndicatorProof({symbol,fetchCandles,now=Date.now()/1000}) {
  const entries=await Promise.all(Object.keys(SNIPER_EVIDENCE_TIMEFRAMES).map(async timeframe=>{
    try{return inspectSniperTimeframe(symbol,timeframe,await fetchCandles(timeframe,SNIPER_EVIDENCE_TIMEFRAMES[timeframe],260),now);}
    catch{return {timeframe,status:'UNAVAILABLE',reason:'Provider unavailable or timeframe unsupported. No values inferred.'};}
  }));
  return {symbol,notice:'Supplemental closed-candle evidence only. Shared M1/M5/H1 signal and WAIT rules are unchanged.',timeframes:entries};
}
