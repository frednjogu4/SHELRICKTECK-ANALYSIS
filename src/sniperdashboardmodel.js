/**
 * Sniper Entry dashboard — pure, read-only presentation model.
 *
 * Everything here turns already-fetched, verified data into display values.
 * It never fetches, never talks to a broker and has no order, close or modify
 * path. Missing or invalid input becomes an explicit UNAVAILABLE state; no
 * value is ever invented to fill a gap.
 */
import { atr as atrIndicator, emaSeries } from '../server/lib/indicators.js';
import { atrAligned } from '../server/lib/indicatorseries.js';
/* closedCandles lives in server/lib/tfevaluation.js so the server, Worker and bridge route share it. */
import { closedCandles } from '../server/lib/tfevaluation.js';
export { closedCandles };

export const SD_TIMEFRAMES = Object.freeze({ '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '2h': 7200, '4h': 14400, '1d': 86400 });
export const SD_DEFAULT_TIMEFRAME = '15m';
export const SD_CANDLE_COUNT = 260;
export const SD_REFRESH_MS = 60000;
export const SD_HISTORY_REFRESH_MS = 120000;
export const SD_MAX_ERRORS = 6;
export const SD_CHART_POINTS = 80;
export const SD_SIGNAL_STATUSES = Object.freeze(['WAIT', 'WATCH', 'ANALYSIS COMPLETE', 'DATA UNAVAILABLE']);
/* The six Sniper Entry tabs, in order. Mirrors SHELL_TABS in src/sniperdesk/shell.ts (checked by a test). */
export const SD_TABS = Object.freeze(['overview', 'scanner', 'orders', 'desk', 'performance', 'system']);
export const SD_LEVEL_NOTICE = 'Informational reference levels only — not an order, not an instruction to trade. This dashboard cannot place, modify or close orders.';

const num = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const positive = value => { const n = num(value); return n !== null && n > 0 ? n : null; };
const toMs = raw => { const n = num(raw); if (n === null || n <= 0) return null; const ms = n > 1e12 ? n : n * 1000; return ms <= 8.64e15 ? ms : null; };

import { validSymbol } from '../server/lib/analysiscontract.js';
export { validSymbol };

/** Decimal places that keep a price readable without implying extra precision. */
export function priceDigits(value) {
  const n = Math.abs(num(value) ?? 0);
  return n >= 1000 ? 2 : n >= 100 ? 3 : n >= 10 ? 4 : 5;
}
export function formatPrice(value, digits) {
  const n = num(value);
  return n === null ? 'Unavailable' : n.toFixed(digits ?? priceDigits(n));
}
export function formatUtc(ms) {
  const n = num(ms);
  if (n === null || n <= 0) return 'Unknown';
  return new Date(n).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}
export function formatAge(ms) {
  const n = num(ms);
  if (n === null || n < 0) return 'Unknown';
  const s = Math.floor(n / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ' + String(s % 60).padStart(2, '0') + 's';
  const h = Math.floor(m / 60);
  if (h < 48) return h + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
}

/** Prior ATR values the current one is ranked against (when the history has them), and the fewest accepted. */
export const VOLATILITY_BASELINE = 100;
export const VOLATILITY_MIN_BASELINE = 30;
export const VOLATILITY_METHOD = 'percentile of Wilder ATR(14) within its own last 100 values (terciles)';

/**
 * Volatility class of one market on one timeframe, measured against that market's own history.
 *
 * The Wilder ATR(14) series is computed over the closed candles (server/lib/indicatorseries.js atrAligned, the
 * same math as every ATR in the app); the newest ATR is ranked within the previous VOLATILITY_BASELINE values
 * (mid-rank percentile, 0–100). The three classes are the terciles of that distribution: the top third of the
 * market's own recent ATR readings is ELEVATED, the bottom third SUBDUED, the middle NORMAL. There is no fixed
 * multiplier and no cross-market constant: EURUSD on M5 and BTCUSD on D1 are each judged by their own past.
 *
 * Earlier versions labelled ATR ÷ median true range with fixed 1.3× / 0.7× cut-offs; most markets sat inside that
 * band nearly all the time, which is why the scanner showed "0 high · N normal · 0 low". The ratio is still
 * reported (informational, also read by the Command Centre) but no longer decides the class.
 *
 * `atrValue` must be the validated ATR the analysis shows; when it is missing or not positive the class is
 * UNAVAILABLE (nothing is substituted). Malformed candles make the series empty and the class UNAVAILABLE.
 */
export function volatilityState(candles, atrValue) {
  const unavailable = (detail) => ({ label: 'UNAVAILABLE', ratio: null, percentile: null, baseline: 0, method: VOLATILITY_METHOD, detail });
  const a = positive(atrValue);
  if (!a) return unavailable('ATR(14) is not available for these candles.');
  if (!Array.isArray(candles) || candles.length < 20) return unavailable('Not enough closed candles to measure volatility.');
  /* 100 extra candles of warm-up so the Wilder recursion has converged before the first ranked value. */
  const window = candles.slice(-(VOLATILITY_BASELINE + 1 + 14 + 100));
  const series = atrAligned(window, 14).filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!series.length) return unavailable('Candle data is malformed (high below low or non-numeric); volatility cannot be measured.');
  const current = series[series.length - 1];
  const prior = series.slice(0, -1).slice(-VOLATILITY_BASELINE);
  if (prior.length < VOLATILITY_MIN_BASELINE) return unavailable(`Needs ${VOLATILITY_MIN_BASELINE} prior ATR readings as a baseline; this history has ${prior.length}.`);
  if (!(current > 0) || prior.every(v => !(v > 0))) return unavailable('Candle ranges are flat; volatility cannot be measured.');
  let below = 0, equal = 0;
  for (const v of prior) { if (v < current) below++; else if (v === current) equal++; }
  const percentile = Math.round(((below + equal / 2) / prior.length) * 1000) / 10;
  const label = percentile >= 200 / 3 ? 'ELEVATED' : percentile <= 100 / 3 ? 'SUBDUED' : 'NORMAL';
  const ranges = [];
  const recent = candles.slice(-51);
  for (let i = 1; i < recent.length; i++) {
    const c = recent[i], p = recent[i - 1].close;
    ranges.push(Math.max(c.high - c.low, Math.abs(c.high - p), Math.abs(c.low - p)));
  }
  const sorted = ranges.filter(r => Number.isFinite(r) && r >= 0).sort((x, y) => x - y);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const ratio = median > 0 ? a / median : null;
  const word = label === 'ELEVATED' ? 'top third' : label === 'SUBDUED' ? 'bottom third' : 'middle third';
  return {
    label, ratio, percentile, baseline: prior.length, method: VOLATILITY_METHOD,
    detail: `ATR(14) is at the ${percentile.toFixed(0)}th percentile of its last ${prior.length} values (${word})` + (ratio !== null ? `; ${ratio.toFixed(2)}× the median true range of the last ${sorted.length} candles.` : '.')
  };
}

/**
 * Market analysis panel from one candle history response.
 * `analyze` is server/lib/analyzer.js analyzeTimeframe (the app's existing method).
 */
export function marketAnalysis({ symbol, timeframe, history, analyze, nowMs }) {
  const unavailable = (reason, detail) => ({ status: 'UNAVAILABLE', reason, detail, symbol, timeframe });
  if (!validSymbol(symbol)) return unavailable('BAD_SYMBOL', 'Select a supported market.');
  const gran = SD_TIMEFRAMES[timeframe];
  if (!gran) return unavailable('BAD_TIMEFRAME', 'Select a supported timeframe.');
  if (!history || typeof history !== 'object') return unavailable('NO_DATA', 'No candle history was returned.');
  const nowSec = Number(nowMs) / 1000;
  const closed = closedCandles(history.candles, gran, nowSec, { symbol, timeframe, history, timeframes: SD_TIMEFRAMES });
  if (closed.error) return unavailable(closed.error, closed.detail);
  const snap = closed.snapshot;
  const candles = closed.candles;
  let result;
  try { result = analyze(symbol, candles, timeframe); } catch { result = { error: 'Analysis failed.' }; }
  if (!result || result.error) return unavailable('INSUFFICIENT_HISTORY', result?.error ? String(result.error).slice(0, 200) : 'Not enough closed candles for the indicators.');
  const ind = result.indicators || {};
  const last = candles[candles.length - 1];
  const lastCloseMs = last.time * 1000;
  const closesAtMs = snap.analysisTimeMs;
  const stale = snap.stale;
  const atrValue = positive(ind.atr) ?? positive(atrIndicator(candles));
  const digits = priceDigits(last.close);
  const distinct = list => [...new Map((list || []).map(num).filter(v => v !== null && v > 0).map(v => [v.toFixed(digits), v])).values()].slice(0, 3);
  const support = distinct(result.levels?.support);
  const resistance = distinct(result.levels?.resistance);
  const bias = ['BUY', 'SELL'].includes(result.signal) ? result.signal : 'WAIT';
  return {
    status: stale ? 'STALE' : 'AVAILABLE',
    symbol, timeframe,
    source: typeof history.source === 'string' && history.source.trim() ? history.source.trim().slice(0, 80) : 'Provider candle history',
    price: positive(last.close),
    priceTime: closesAtMs,
    analysedAt: closesAtMs,
    candleOpenTime: lastCloseMs,
    candleCount: candles.length,
    feedLive: snap.feedLive, fetchedAtMs: snap.fetchedAtMs, feedTimeMs: snap.feedTimeMs,
    gaps: snap.gaps,
    snapshot: { symbol, timeframe, granularitySec: gran, source: snap.source, fetchedAtMs: snap.fetchedAtMs,
      feedTimeMs: snap.feedTimeMs, analysisTimeMs: closesAtMs, returnedCount: snap.returnedCount,
      closedCount: snap.closedCount, gapCount: snap.gaps, feedLive: snap.feedLive, stale },
    stale,
    trend: ['UPTREND', 'DOWNTREND', 'CONSOLIDATION'].includes(result.trend) ? result.trend : 'UNAVAILABLE',
    direction: bias === 'BUY' ? 'BULLISH' : bias === 'SELL' ? 'BEARISH' : 'NEUTRAL',
    biasScore: num(result.biasScore),
    ema20: positive(ind.ema20), ema50: positive(ind.ema50), ema200: positive(ind.ema200),
    rsi: num(ind.rsi) !== null && ind.rsi >= 0 && ind.rsi <= 100 ? ind.rsi : null,
    macd: { line: num(ind.macd?.line), signal: num(ind.macd?.signal), histogram: num(ind.macd?.histogram) },
    atr: atrValue,
    atrPct: atrValue && positive(last.close) ? (atrValue / last.close) * 100 : null,
    volatility: volatilityState(candles, atrValue),
    support, resistance,
    series: chartSeries(candles)
  };
}

/** Closed-candle closes plus EMA(20), aligned to the same points, for the panel chart. */
export function chartSeries(candles, points = SD_CHART_POINTS) {
  if (!Array.isArray(candles) || candles.length < 2) return [];
  const closes = candles.map(c => c.close);
  const ema = emaSeries(closes, 20);
  const offset = ema ? candles.length - ema.length : candles.length;
  return candles.slice(-points).map((c, i, list) => {
    const index = candles.length - list.length + i;
    const e = ema && index >= offset ? ema[index - offset] : null;
    return { t: c.time * 1000, c: c.close, ema20: Number.isFinite(e) ? e : null };
  });
}

export function rsiZone(rsi) {
  const n = num(rsi);
  if (n === null) return 'Unavailable';
  return n >= 70 ? 'Overbought zone (≥70)' : n <= 30 ? 'Oversold zone (≤30)' : 'Neutral zone (30–70)';
}

/** Validates the four reference levels: positive and in the order the side implies. */
export function referenceLevels(reading) {
  const side = reading?.signal;
  const entry = positive(reading?.entry), sl = positive(reading?.stop_loss), tp1 = positive(reading?.tp1), tp2 = positive(reading?.tp2);
  if (!['BUY', 'SELL'].includes(side)) return { ok: false, detail: 'No directional setup — no reference levels.' };
  if (!entry || !sl || !tp1) return { ok: false, detail: 'The source supplied no complete set of verified levels.' };
  const ordered = side === 'BUY'
    ? sl < entry && entry < tp1 && (tp2 === null || tp2 >= tp1)
    : sl > entry && entry > tp1 && (tp2 === null || tp2 <= tp1);
  if (!ordered) return { ok: false, detail: 'The supplied levels failed the consistency check and are not shown.' };
  const risk = Math.abs(entry - sl);
  return { ok: true, entry, sl, tp1, tp2, rr1: risk > 0 ? Math.abs(tp1 - entry) / risk : null };
}

/**
 * Signal analysis panel from one existing scan reading (the app's validated
 * multi-timeframe method). Status is one of SD_SIGNAL_STATUSES.
 */
export function signalAnalysis(reading, nowMs) {
  if (!reading || typeof reading !== 'object' || !validSymbol(reading.symbol))
    return { status: 'DATA UNAVAILABLE', direction: 'NONE', detail: 'No verified analysis was returned.' };
  const symbol = reading.symbol;
  const analysedAt = toMs(reading.latest_candle_time) ?? toMs(reading.computed) ?? null;
  const rawSource = typeof reading.source === 'string' ? reading.source.trim() : '';
  const source = rawSource ? (rawSource.length > 140 ? rawSource.slice(0, 139).replace(/\s+\S*$/, '') + '…' : rawSource) : 'Unavailable';
  const timeframe = typeof reading.tf === 'string' && reading.tf.trim() ? reading.tf.trim().slice(0, 40) : 'MTF 1m/5m/1h';
  if (reading.error) {
    const stale = reading.error === 'STALE_DATA' || reading.data_state === 'stale';
    return { status: 'DATA UNAVAILABLE', direction: 'NONE', symbol, source, timeframe, analysedAt,
      ageMs: analysedAt ? Math.max(0, nowMs - analysedAt) : null,
      detail: stale ? 'The latest reading is stale (market closed or feed paused). No current analysis is shown.'
        : (typeof reading.detail === 'string' ? reading.detail.slice(0, 240) : 'The analysis source is unavailable.') };
  }
  const side = ['BUY', 'SELL'].includes(reading.signal) ? reading.signal : 'WAIT';
  const confidence = num(reading.confidence) !== null && reading.confidence >= 0 && reading.confidence <= 100 ? Math.round(reading.confidence) : null;
  const levels = referenceLevels(reading);
  const publishable = reading.aster && typeof reading.aster === 'object' ? reading.aster.publishable === true : null;
  let status, statusDetail;
  if (side === 'WAIT') { status = 'WAIT'; statusDetail = 'No confirmed multi-timeframe setup. Stand aside and wait for alignment.'; }
  else if (!levels.ok || publishable === false) { status = 'WATCH'; statusDetail = publishable === false ? 'Direction detected, but the setup did not pass every quality gate. Keep watching.' : 'Direction detected without a complete, consistent set of levels. Keep watching.'; }
  else { status = 'ANALYSIS COMPLETE'; statusDetail = 'Analysis complete for this candle close. Informational only — not an instruction to trade.'; }
  const rationale = [];
  if (typeof reading.wait_detail === 'string' && reading.wait_detail.trim()) rationale.push(reading.wait_detail.trim().slice(0, 240));
  if (typeof reading.rationale === 'string' && reading.rationale.trim()) rationale.push(reading.rationale.trim().slice(0, 240));
  if (typeof reading.bias === 'string' && reading.bias.trim()) rationale.push('Bias: ' + reading.bias.trim().slice(0, 60));
  if (typeof reading.votes === 'string' && reading.votes.trim()) rationale.push('Timeframe votes: ' + reading.votes.trim().slice(0, 160));
  if (!rationale.length) rationale.push(side === 'WAIT' ? 'Timeframes do not agree on a direction.' : `${side} technical confluence across the analysed timeframes.`);
  return {
    status, statusDetail, symbol, source, timeframe, analysedAt,
    ageMs: analysedAt ? Math.max(0, nowMs - analysedAt) : null,
    side, direction: side === 'BUY' ? 'BULLISH' : side === 'SELL' ? 'BEARISH' : 'NONE',
    confidence, levels, rationale,
    votes: typeof reading.votes === 'string' ? reading.votes.slice(0, 160) : ''
  };
}

const OUTCOMES = Object.freeze({
  ACTIVE: ['Active — awaiting outcome', 'active'],
  TP1_OBSERVED: ['TP1 reference observed (not a fill)', 'good'],
  TP2_OBSERVED: ['TP2 reference observed (not a fill)', 'good'],
  INVALIDATED: ['Stop reference observed (not a fill)', 'bad'],
  EXPIRED: ['Expired — no outcome inferred', 'muted'],
  UNVERIFIABLE: ['Unverifiable — history gap', 'muted'],
  AMBIGUOUS: ['Ambiguous — stop and target in the same bar', 'muted'],
  CONFLICTED: ['Conflicted — opposing active signal', 'muted']
});
export function outcomeLabel(status, reason = '') {
  if (status === 'INVALIDATED' && reason === 'REVERSED_BY_OPPOSITE_CONFIRMED_SETUP') return ['Withdrawn — reversed by an opposite setup', 'bad'];
  return OUTCOMES[status] || ['Unknown status — not interpreted', 'muted'];
}

/** Validate durable history rows and apply instrument / date / timeframe filters. */
export function historyView(rows, { symbol = '', timeframe = '', date = '' } = {}) {
  const valid = [];
  let rejected = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const at = toMs(row?.candleCloseAt);
    if (!row || typeof row.id !== 'string' || !validSymbol(row.symbol) || !['BUY', 'SELL'].includes(row.side) ||
        typeof row.timeframe !== 'string' || !/^[A-Za-z0-9]{1,6}$/.test(row.timeframe) || !at) { rejected++; continue; }
    valid.push({
      id: row.id, symbol: row.symbol, timeframe: row.timeframe, side: row.side, at,
      day: new Date(at).toISOString().slice(0, 10),
      entry: positive(row.entry), sl: positive(row.stop_loss), tp1: positive(row.tp1), tp2: positive(row.tp2),
      status: typeof row.status === 'string' ? row.status : 'UNKNOWN',
      outcome: outcomeLabel(row.status, row.reason)
    });
  }
  const unique = [...new Map(valid.map(r => [r.id, r])).values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  const filtered = unique.filter(r => (!symbol || r.symbol === symbol) && (!timeframe || r.timeframe === timeframe) && (!date || r.day === date));
  return {
    rows: filtered, total: unique.length, rejected,
    symbols: [...new Set(unique.map(r => r.symbol))].sort(),
    timeframes: [...new Set(unique.map(r => r.timeframe))].sort()
  };
}

/** Account panel from the existing read-only Exness presentation (src/exnessaccount.js). */
export function accountView(presentation, { hosted = false, bridgeState = 'disconnected' } = {}) {
  if (hosted) return { identification: 'Not available on this surface', mode: 'UNVERIFIED', connection: 'Read-only web surface — no broker connection', verifiedAt: 'No current successful verification', source: 'Account data is shown only in the PC app (127.0.0.1:8788)', verified: false };
  const p = presentation || {};
  const verified = typeof p.connection === 'string' && p.connection.startsWith('VERIFIED');
  const connecting = bridgeState === 'connecting';
  return {
    identification: verified && p.identity && p.identity !== 'WITHHELD' ? 'Identified · ' + p.identity : 'Not identified',
    mode: verified && ['REAL', 'DEMO'].includes(p.mode) ? p.mode : 'UNVERIFIED',
    connection: verified ? 'Verified · read-only session' : connecting ? 'Bridge connecting…' : bridgeState === 'error' ? 'Bridge error — is it running?' : 'Not connected',
    verifiedAt: verified && typeof p.verifiedAt === 'string' ? p.verifiedAt : 'No current successful verification',
    source: verified ? 'Local Exness MT5 bridge · server ' + (p.server || 'UNVERIFIED') : 'No authorized read-only account source connected',
    verified
  };
}

/** System health summary. Each input is {state:'OK'|'DOWN'|'N/A'|'UNKNOWN', detail, at}. */
export function healthView({ app, api, database, market, lastRefresh, errors = [] }) {
  const parts = [app, api, database, market].map(p => p?.state || 'UNKNOWN');
  const required = [app, api, market].map(p => p?.state || 'UNKNOWN');
  let overall = 'OPERATIONAL';
  if (required.includes('DOWN')) overall = required.every(s => s === 'DOWN') ? 'UNAVAILABLE' : 'DEGRADED';
  else if (parts.includes('DOWN') || required.includes('UNKNOWN')) overall = required.includes('UNKNOWN') && !parts.includes('DOWN') ? 'CHECKING' : 'DEGRADED';
  return { overall, lastRefresh: num(lastRefresh), errors: errors.slice(0, SD_MAX_ERRORS) };
}
