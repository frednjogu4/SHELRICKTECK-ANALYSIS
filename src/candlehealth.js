/** Safe read-only candle transport diagnostics. Never displays arbitrary provider errors. */
export const CANDLE_TIMEFRAMES=Object.freeze({M1:60,M5:300,M15:900,M30:1800,H1:3600,H2:7200,H4:14400,D1:86400});
const REASONS=Object.freeze({
 CANDLE_TIMEFRAME_UNSUPPORTED:'The requested historical timeframe is unsupported.',
 CANDLE_SYMBOL_UNRESOLVED:'The requested instrument has no unique verified broker mapping.',
 CANDLE_IDENTITY_UNVERIFIED:'The connected account identity could not be verified for this history request.',
 CANDLE_HISTORY_UNAVAILABLE:'The provider returned no historical candle series.',
 CANDLE_HISTORY_INSUFFICIENT:'The provider returned fewer than the required historical candles.',
 CANDLE_HISTORY_INVALID:'The provider returned invalid, duplicate or out-of-order candle evidence.',
 CANDLE_HISTORY_STALE:'Historical candle timestamps are stale or in the future.',
 CANDLE_REQUEST_TIMEOUT:'The historical candle request timed out.',
 CANDLE_TRANSPORT_UNAVAILABLE:'The selected historical candle transport is unavailable.',
 ACCOUNT_CHANGED:'The account changed during the request. Request new evidence.',
 CANDLE_PROVIDER_UNAVAILABLE:'The selected provider failed; its specific cause is unverified.'
});
export function candleDiagnostic(error,{source='Selected candle provider',timeframe,requestedCount}={}){
 let code=Object.hasOwn(REASONS,error?.code)?error.code:'CANDLE_PROVIDER_UNAVAILABLE';
 if(error?.code==='BRIDGE_TRANSPORT_UNAVAILABLE')code='CANDLE_TRANSPORT_UNAVAILABLE';
 if(error?.code==='BRIDGE_RESPONSE_TIMEOUT'||['TimeoutError','AbortError'].includes(error?.name))code='CANDLE_REQUEST_TIMEOUT';
 const health=error?.candleHealth;
 return {code,reason:REASONS[code]+' No fallback prices inferred.',
  source:['Exness MT5 local candles','Deriv public candles · not broker availability'].includes(source)?source:'Selected candle provider',
  timeframe:Object.hasOwn(CANDLE_TIMEFRAMES,timeframe)?timeframe:'UNKNOWN',
  requestedCount:Number.isInteger(requestedCount)?requestedCount:null,
  returnedCount:Number.isInteger(health?.returnedCount)&&health.returnedCount>=0?health.returnedCount:null};
}
export async function requestCandleEvidence({symbol,timeframe,count=260,mt5,getScope=()=>'',bridgeHistory,fetchPublicCandles}){
 const scope=getScope(),source=mt5?'Exness MT5 local candles':'Deriv public candles · not broker availability';
 try{
  if(!Object.hasOwn(CANDLE_TIMEFRAMES,timeframe))throw Object.assign(new Error(),{code:'CANDLE_TIMEFRAME_UNSUPPORTED'});
  const reply=mt5?await bridgeHistory(symbol,timeframe,count):{candles:await fetchPublicCandles(symbol,CANDLE_TIMEFRAMES[timeframe],count)};
  if(scope!==getScope())throw Object.assign(new Error(),{code:'ACCOUNT_CHANGED'});
  if(!Array.isArray(reply?.candles))throw Object.assign(new Error(),{code:'CANDLE_HISTORY_UNAVAILABLE'});
  return {candles:reply.candles,source,health:{source,timeframe,requestedCount:count,returnedCount:reply.candles.length}};
 }catch(error){
  const diagnostic=candleDiagnostic(error,{source,timeframe,requestedCount:count});
  // Only allowlisted fields leave this boundary, never raw broker error text.
  throw Object.assign(new Error(diagnostic.reason),{code:diagnostic.code,candleHealth:diagnostic});
 }
}
