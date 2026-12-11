// Internal read-only evidence contract. Validation is not provider authentication.
export const MARKET_SYMBOLS = Object.freeze(['XAUUSD','EURUSD','GBPUSD','USDJPY','GBPJPY','NAS100','US30','GER40','BTCUSD']);
export const MARKET_TIMEFRAMES = Object.freeze({M1:60,M5:300,M15:900,M30:1800,H1:3600,H4:14400,D1:86400});
export const QUOTE_MAX_AGE_MS = 10000;
export const positive = n => typeof n === 'number' && Number.isFinite(n) && n > 0;
export function validateMarketEvidence(snapshot, now = Date.now()) {
  const reasons = [];
  const reject = reason => {if (!reasons.includes(reason)) reasons.push(reason);};
  if (!Number.isSafeInteger(now) || now <= 0) reject('INVALID_CLOCK');
  if (!snapshot || !MARKET_SYMBOLS.includes(snapshot.symbol)) reject('UNSUPPORTED_INSTRUMENT');
  if (!snapshot || !['MT5_LOCAL','DERIV_PUBLIC','TEST_FIXTURE'].includes(snapshot.source) || typeof snapshot.synthetic !== 'boolean' || (snapshot.source === 'TEST_FIXTURE') !== snapshot.synthetic) reject('PROVENANCE_UNVERIFIED');
  if (typeof snapshot?.brokerSymbol !== 'string' || !/^[A-Za-z0-9_.#/-]{1,40}$/.test(snapshot.brokerSymbol)) reject('BROKER_SYMBOL_UNRESOLVED');
  const q = snapshot?.quote;
  if (!q || !positive(q.bid) || !positive(q.ask) || q.ask < q.bid) reject('INDEPENDENT_BID_ASK_REQUIRED');
  if (!q || !Number.isSafeInteger(q.at) || q.at > now || now - q.at > QUOTE_MAX_AGE_MS) reject('QUOTE_STALE_OR_FUTURE');
  const timeframeEvidence = {};
  for (const [tf, seconds] of Object.entries(MARKET_TIMEFRAMES)) {
    const rows = snapshot?.frames?.[tf];
    let problem = null, previous = null;
    if (!Array.isArray(rows) || rows.length < 240 || rows.length > 5000) problem = 'WARMUP_OR_BOUND';
    else for (const row of rows) {
      if (!row || !Number.isSafeInteger(row.time) || row.time < 0 || row.time % seconds !== 0 || !['open','high','low','close'].every(k => positive(row[k])) || row.high < Math.max(row.open,row.close,row.low) || row.low > Math.min(row.open,row.close,row.high) || (row.volume != null && (!Number.isFinite(row.volume) || row.volume < 0))) {problem='INVALID_OHLC';break;}
      if ((row.time + seconds) * 1000 > now) {problem='OPEN_OR_FUTURE_CANDLE';break;}
      if (previous !== null && row.time - previous !== seconds) {problem='SESSION_GAP_UNVERIFIED';break;}
      previous = row.time;
    }
    if (!problem && now - (rows.at(-1).time + seconds) * 1000 > seconds * 1000 + QUOTE_MAX_AGE_MS) problem = 'STALE_CANDLES';
    timeframeEvidence[tf] = {valid:!problem,reason:problem,closedAt:!problem?(rows.at(-1).time+seconds)*1000:null,count:Array.isArray(rows)?rows.length:0};
    if (problem) reject(tf+':'+problem);
  }
  return {valid:reasons.length===0,reasons,timeframes:timeframeEvidence,observedAt:now,quoteAgeMs:q&&Number.isSafeInteger(q.at)?now-q.at:null,
    dataKind:snapshot?.synthetic===true?'SIMULATED_DATA':snapshot?.synthetic===false?'PROVIDER_MARKET_DATA':'UNKNOWN',
    limitation:'Payload validation does not prove provider identity, live connectivity or broker execution authority.'};
}
