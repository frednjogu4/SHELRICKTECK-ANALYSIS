import {analyzeTimeframe} from './analyzer.js';
import {validateAnalysisSnapshot} from './analysiscontract.js';
import {strictCandleSeries} from './signalcontract.js';
import {createHash} from 'node:crypto';

export const SIGNAL_STRATEGY='closed-breakout-atr-v1';
export const SIGNAL_TIMEFRAMES=Object.freeze({M1:60,M5:300,M15:900,M30:1800,H1:3600,H4:14400,D1:86400});
export const SIGNAL_MODE='SIGNALS_ONLY';
// Permanent, user-visible disclaimer; an alert is information, never an order.
export const INFORMATIONAL_LABEL='INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION.';
// Lifecycle statuses an alert may carry (addendum section A).
export const SIGNAL_STATUSES=Object.freeze(['ACTIVE','TP1_OBSERVED','TP2_OBSERVED','EXPIRED','INVALIDATED','CONFLICTED','AMBIGUOUS','UNVERIFIABLE']);
const failure=code=>({ok:false,code});

// Stable identity independent of volatile timestamps/quotes. Mirrors the store's
// signalId so a durable signal id stays constant across restarts.
export const signalId=s=>createHash('sha256').update(JSON.stringify(
  [s.strategy,s.source,s.symbol,s.timeframe,s.candleCloseAt,s.side])).digest('hex');

// Two simultaneously open, opposite-side signals for the same market/timeframe are
// conflicting: neither is an executable confirmation. Display-only; stored status
// is preserved so the durable worker keeps advancing the underlying signal.
export function detectConflicts(signals){
  const active=(signals||[]).filter(s=>s&&OPEN_SIGNAL_STATUSES.includes(s.status));
  const byKey={};
  for(const s of active){const k=s.symbol+'|'+s.timeframe;(byKey[k]=byKey[k]||[]).push(s);}
  const conflicted=new Set();
  for(const list of Object.values(byKey)){
    const buys=list.filter(s=>s.side==='BUY'),sells=list.filter(s=>s.side==='SELL');
    if(buys.length&&sells.length)for(const s of list)conflicted.add(s.id||s.signal_id);
  }
  return signals.map(s=>conflicted.has(s.id||s.signal_id)?{...s,status:'CONFLICTED',reason:'CONFLICTING_ACTIVE_SIGNAL'}:s);
}

/** Strict whole-series validation; never repairs, sorts, fills gaps or invents OHLC.
 * `frames` optionally widens the accepted timeframe map (the MEGA PRO trend lane
 * adds M30); the default keeps every existing caller byte-identical. */
export function validatedSignalCandles(symbol,timeframe,rows,nowMs=Date.now(),frames=SIGNAL_TIMEFRAMES,alignment='utc') {
 const step=frames[timeframe],now=nowMs/1000;
 if(!step||!Array.isArray(rows)||rows.length<61||rows.length>1000)return failure('INSUFFICIENT_HISTORY');
 /* Session-aligned providers (Yahoo/exchange-local keyed feeds): candle opens
    follow the exchange session, not the UTC grid, and overnight/weekend gaps
    are normal. Validate with the shared strict series contract in 'none'
    alignment mode, require a fresh last closed bar, and never resample. */
 if(alignment==='session'){
  const checked=strictCandleSeries(rows,{granularitySec:step,nowMs,alignment:'none',minClosed:60});
  if(!checked.ok)return failure(checked.code==='INSUFFICIENT_HISTORY'?'INSUFFICIENT_HISTORY':checked.code==='NO_CANDLES'?'INSUFFICIENT_HISTORY':'INVALID_CANDLES');
  const closed=checked.closed;
  if(closed.length<60)return failure('INSUFFICIENT_CLOSED_HISTORY');
  const lastClosed=closed.at(-1);
  const ageSec=now-(lastClosed.time+step);
  if(ageSec>2*step+120&&!checked.forming.length)return failure('STALE_HISTORY');
  return {ok:true,closed,step,closeAt:(lastClosed.time+step)*1000,observedAt:nowMs,snapshot:checked};
 }
 // One shared, strict whole-series OHLC / ordering / timestamp contract (no dropped or sorted rows).
 const checked=validateAnalysisSnapshot({symbol,timeframe,history:{candles:rows},nowMs,timeframes:frames,minClosed:60});
 if(!checked.ok){
  if(checked.code==='INVALID_CANDLES')return failure('INVALID_CANDLES');
  if(checked.code==='STALE'||checked.code==='BAD_REQUEST')return failure(checked.code==='STALE'?'STALE_HISTORY':'INVALID_TIMESTAMP');
  return failure('INSUFFICIENT_HISTORY');
 }
 /* Intraday frames are strictly step-aligned; H4/D1 tolerate a whole-hour broker GMT offset. */
 if(rows.some(r=>{
  const t=Number(r.time),residual=t%step,tol=step>=14400?3600:0;
  return !Number.isSafeInteger(t)||t>now||(tol?Math.min(residual,step-residual)>tol:residual!==0);
 }))return failure('INVALID_TIMESTAMP');
 const latest=Number(rows.at(-1).time);
 if(latest<Math.floor((now-15)/step)*step)return failure('STALE_HISTORY');
 const closed=checked.candles;
 if(closed.length<60)return failure('INSUFFICIENT_CLOSED_HISTORY');
 // Two consecutive newly closed bars are required following a session break.
 if(closed.at(-1).time-closed.at(-2).time!==step)return failure('SESSION_RESUMING');
 return {ok:true,closed,step,closeAt:(closed.at(-1).time+step)*1000,observedAt:nowMs,snapshot:checked};
}

/** A separately versioned analytical setup. Does not modify canonical MTF/ASTER or risk policy.
 * Directional breakout + existing EMA/MACD/RSI confluence; swing/ATR stop;
 * explicitly model-projected 2.1R/3R targets, never broker orders or fills.
 */
export function evaluateSniperSignal({symbol,timeframe,candles,source,now=Date.now(),alignment='utc'}) {
 const checked=validatedSignalCandles(symbol,timeframe,candles,now,SIGNAL_TIMEFRAMES,alignment);
 if(!checked.ok)return checked;
 if(typeof source!=='string'||!source.trim()||source.length>120)return failure('SOURCE_UNAVAILABLE');
 const {closed,step,closeAt}=checked;
 const a=analyzeTimeframe(symbol,closed,timeframe),last=closed.at(-1),previous=closed.at(-2);
 if(a.error)return failure('INVALID_INDICATORS');
 const side=a.signal;
 const confirmed=side==='BUY'?a.trend==='UPTREND'&&last.close>last.open&&last.close>previous.high
  :side==='SELL'?a.trend==='DOWNTREND'&&last.close<last.open&&last.close<previous.low:false;
 if(!confirmed)return {...checked,code:'NO_SETUP',signal:null,readings:signalReadings(a,closed,closeAt)};
 const atr=a.indicators.atr;
 if(!Number.isFinite(atr)||atr<=0)return failure('INVALID_ATR');
 const entry=last.close,dir=side==='BUY'?1:-1,window=closed.slice(-10);
 const stop=dir>0?Math.min(...window.map(c=>c.low))-atr*.25:Math.max(...window.map(c=>c.high))+atr*.25;
 const risk=(entry-stop)*dir,tp1=entry+dir*risk*2.1,tp2=entry+dir*risk*3;
 if(![entry,stop,tp1,tp2,risk].every(v=>Number.isFinite(v)&&v>0)||risk/entry>.1||(tp1-entry)*dir/risk<2)return failure('INVALID_RISK_REWARD');
 const round=v=>Number(Number(v).toFixed(8));
 // Unique signal identity, derived from the stable content tuple (mirrors the store
 // row key). Kept under `signal_id` so it does not collide with the store's own
 // `id`-based deduplication on commit.
 const signal_id=signalId({strategy:SIGNAL_STRATEGY,source,symbol,timeframe,side,candleCloseAt:closeAt});
 const rEntry=round(entry),rStop=round(stop),rTp1=round(tp1),rTp2=round(tp2),rAtr=round(atr);
 const signal={signal_id,strategy:SIGNAL_STRATEGY,instrument:symbol,broker_symbol:String(symbol).replace('/',''),
  symbol,timeframe,direction:side,side,generated_at:now,createdAt:now,
  current_quote:{reference:true,bid:rEntry,ask:rEntry,value:rEntry},
  quote_timestamp:closeAt,
  proposed_entry:rEntry,entry:rEntry,
  proposed_take_profit:[rTp1,rTp2],tp1:rTp1,tp2:rTp2,
  proposed_stop_loss:rStop,stop_loss:rStop,
  rr:(tp1-entry)*dir/risk,expiry:closeAt+3*step*1000,expiresAt:closeAt+3*step*1000,
  confidence:null,
  rationale:`Closed-bar breakout with EMA/MACD/RSI confluence; swing/ATR stop; model-projected ${((tp1-entry)*dir/risk).toFixed(2)}R and 3R targets.`,
  indicators:{atr:rAtr,trend:a.trend,biasScore:a.biasScore,maStrategy:a.maStrategy},
  maStrategy:a.maStrategy,
  market_data_source:source,source,mode:SIGNAL_MODE,executionEligible:false,
  informational_label:INFORMATIONAL_LABEL,status:'ACTIVE',lastEvaluatedAt:closeAt,candleCloseAt:closeAt,
  evidence:{biasScore:a.biasScore,trend:a.trend,atr,closedCandles:closed.length,breakoutConfirmed:true,
   // The measured values this decision used, as read at the candle close (additive; no effect on the decision).
   readings:signalReadings(a,closed,closeAt),
   targets:'MODEL_PROJECTION_2_1R_AND_3R',news:'UNVERIFIED',spread:'UNVERIFIED',accountRisk:'NOT_EVALUATED',
   notice:'Analytical reference only. Not a fill, execution approval, win probability or profit guarantee.'}};
 return {...checked,code:'VALID_SETUP',signal};
}

/** Indicator values and the breakout reference exactly as evaluated; null when not computed. */
function signalReadings(a,closed,closeAt){
 const n=v=>Number.isFinite(v)?Number(Number(v).toFixed(8)):null,i=a.indicators||{},last=closed.at(-1),previous=closed.at(-2),window=closed.slice(-10);
 return {observedAt:closeAt,price:n(last.close),
  rsi:n(i.rsi),macd:i.macd?{line:n(i.macd.line),signal:n(i.macd.signal),histogram:n(i.macd.histogram)}:null,
  bollinger:i.bb?{upper:n(i.bb.upper),mid:n(i.bb.mid),lower:n(i.bb.lower)}:null,
  ema20:n(i.ema20),ema50:n(i.ema50),ema200:n(i.ema200),atr:n(i.atr),maStrategy:a.maStrategy,
  breakout:{previousHigh:n(previous.high),previousLow:n(previous.low),close:n(last.close),open:n(last.open)},
  swing:{high:n(Math.max(...window.map(c=>c.high))),low:n(Math.min(...window.map(c=>c.low))),bars:window.length},
  volume:null};
}

export const OPEN_SIGNAL_STATUSES=Object.freeze(['ACTIVE','TP1_OBSERVED']);
/** Open signals of the opposite side, once a confirmed opposite setup exists on the same market and timeframe on a
 * later candle. The older idea is withdrawn (INVALIDATED) and stays in history; no stop, fill or outcome is claimed. */
export function reversedBySignal(open,signal,now=Date.now()) {
 if(!signal)return [];
 return (open||[]).filter(s=>s&&OPEN_SIGNAL_STATUSES.includes(s.status)&&s.symbol===signal.symbol&&s.timeframe===signal.timeframe
  &&s.side!==signal.side&&s.candleCloseAt<signal.candleCloseAt&&s.expiresAt>now)
  .map(s=>({...s,status:'INVALIDATED',reason:'REVERSED_BY_OPPOSITE_CONFIRMED_SETUP',reversedBy:signal.signal_id}));
}
/** Closed-bar observations only. No inference of an order fill or intrabar touch ordering. */
export function advanceSniperSignal(signal,closed,now) {
 if(!OPEN_SIGNAL_STATUSES.includes(signal.status))return null;
 const step=SIGNAL_TIMEFRAMES[signal.timeframe]*1000,dir=signal.side==='BUY'?1:-1;
 let status=signal.status,last=signal.lastEvaluatedAt;
 for(const c of closed){
  const close=(c.time*1000)+step;
  if(close<=last||close>signal.expiresAt)continue;
  if(close-last!==step)return {status:'UNVERIFIABLE',lastEvaluatedAt:last,reason:'HISTORY_GAP_NO_OUTCOME_INFERRED'};
  const stopped=dir>0?c.low<=signal.stop_loss:c.high>=signal.stop_loss;
  const tp1=dir>0?c.high>=signal.tp1:c.low<=signal.tp1;
  const tp2=dir>0?c.high>=signal.tp2:c.low<=signal.tp2;
  last=close;
  if(stopped&&(tp1||tp2))return {status:'AMBIGUOUS',lastEvaluatedAt:last,reason:'STOP_AND_TARGET_IN_SAME_BAR'};
  if(stopped)return {status:'INVALIDATED',lastEvaluatedAt:last,reason:'STOP_REFERENCE_OBSERVED_NOT_A_FILL'};
  if(tp2)return {status:'TP2_OBSERVED',lastEvaluatedAt:last,reason:'TARGET_REFERENCE_OBSERVED_NOT_A_FILL'};
  if(tp1)status='TP1_OBSERVED';
 }
 if(now>=signal.expiresAt)return {status:'EXPIRED',lastEvaluatedAt:last,reason:'SIGNAL_LIFETIME_ENDED_NO_TRADE_OUTCOME_INFERRED'};
 return last!==signal.lastEvaluatedAt||status!==signal.status?{status,lastEvaluatedAt:last,reason:'CLOSED_CANDLE_UPDATE'}:null;
}
