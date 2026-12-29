/**
 * MEGA PRO — Advanced Trend Following Intelligence Engine (pure core).
 *
 * One documented moving-average-crossover decision, shared by every surface:
 * the durable Node signal worker (via trendengine.js), the Sniper Entry desk
 * and Chart Desk (both import this file directly, the same pattern as
 * lib/signalgates.js), and the trend backtester. It fetches nothing, holds no
 * state, contacts no broker and can never place, modify or close an order.
 * Every output is an analytical decision record; promotion to a stored signal
 * happens only in trendengine.js, which keeps mode SIGNALS_ONLY and
 * executionEligible:false exactly like the breakout strategy.
 *
 * Decision states (prompt §5): BUY / SELL only when a crossover on CLOSED
 * candles passes every confirmation gate; WAITING_FOR_CONFIRMATION when a
 * crossover is fresh (on the latest closed bar, or within confirmWindowBars
 * of it with price still beyond the slow average) but at least one
 * confirmation is still pending; HOLD otherwise (no crossover, conflicting
 * evidence, insufficient/stale data, excessive verified spread).
 *
 * Formulas (all seed conventions are the shared ones in lib/indicators.js):
 *   EMA: seeded with the simple average of the first `period` closes, then
 *        EMA = close·k + prev·(1−k), k = 2/(period+1). First value at bar
 *        period−1. (lib/indicators.js emaSeries returns the compacted series;
 *        this module aligns it to candle indexes with leading nulls.)
 *   SMA: arithmetic mean of the last `period` closes; first value at period−1.
 *   Crossover at bar i: fast[i−1] <= slow[i−1] and fast[i] > slow[i] (UP), or
 *        the mirror image (DOWN). Equality on the prior bar counts as
 *        "not yet crossed"; strict inequality on bar i confirms the cross.
 *        Only closed bars are ever examined — a forming candle can move the
 *        picture intrabar but can never create, move or delete a marker or a
 *        decision (no repainting: a decision at bar i depends only on bars ≤ i).
 *   RSI/MACD/Bollinger/ATR: lib/indicators.js (Wilder RSI/ATR).
 *   ADX: lib/indicators.ext.js adx() (Wilder-smoothed DM/DX, bar-1 anchored,
 *        the documented convention of that module).
 *   Structure confirmation: the latest closed bar closes beyond the prior
 *        bar's high (BUY) / below the prior bar's low (SELL) — the same
 *        closed-bar break the breakout strategy requires.
 *   Plan: entry = latest close (reference only); stop beyond the
 *        `swingWindow`-bar swing extreme offset by `atrStopBuffer`×ATR
 *        (mirrors the breakout strategy's stop construction);
 *        TP1 = entry ± rrTp1·risk, TP2 = entry ± rrTp2·risk.
 *   Strength (0–100, confirmation quality — NOT a win probability):
 *        round(100 × (0.40·maAlignment + 0.30·adxNorm + 0.20·momentumNorm
 *                     + 0.10·mtfScore))
 *        maAlignment = favourable MA pairs ÷ available pairs (see below);
 *        adxNorm = clamp(ADX/50, 0, 1); momentumNorm BUY-side =
 *        clamp((RSI−50)/30, 0, 1) (mirrored for SELL); mtfScore = agreeing
 *        higher timeframes ÷ available higher timeframes (0 when none).
 *   MA alignment pairs: consecutive periods of the configured EMA chain and
 *        SMA chain, evaluated at the latest bar; a pair is "available" only
 *        when both averages exist (warm-up respected, never estimated).
 *   Previous day / hour: UTC calendar buckets over candle open times.
 *        Previous day = the last UTC day before the latest candle's day that
 *        contains at least one bar; null when the series does not reach it.
 *   Volume: reported only when EVERY candle carries a finite volume ≥ 0;
 *        otherwise {available:false} — provider volume is never fabricated.
 */
import { emaSeries, ema, rsi, macd, bollingerBands, atr, findLevels } from './indicators.js';
import { adx } from './indicators.ext.js';
import { canonicalTimeframe } from './signalcontract.js';

export const TREND_STRATEGY = 'ma-crossover-trend-v1';
export const TREND_TIMEFRAME_SECONDS = Object.freeze({ M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 });

export const TREND_DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  fastEma: 21,
  slowEma: 50,
  emaPeriods: Object.freeze([9, 21, 50, 200]),
  smaPeriods: Object.freeze([20, 50, 200]),
  signalTimeframes: Object.freeze(['M15', 'H1']),
  confirmationTimeframes: Object.freeze(['H4', 'D1']),
  adxPeriod: 14,
  adxMin: 20,
  requireMacdAgree: true,
  requireStructureBreak: true,
  requireMtf: true,
  rsiLongMin: 50,
  rsiOverbought: 80,
  confirmWindowBars: 3,
  cooldownBars: 3,
  whipsawMinSeparationAtr: 0.1,
  maxSpreadAtr: 0.25,
  minStrength: 55,
  swingWindow: 10,
  atrStopBuffer: 0.25,
  rrTp1: 2,
  rrTp2: 3,
  expiryBars: 3,
});

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const fail = (msg) => { throw new Error(msg); };

function periodList(v, fallback, name) {
  if (v === undefined) return [...fallback];
  if (!Array.isArray(v) || v.length === 0 || v.length > 8 || v.some((p) => !Number.isInteger(p) || p < 2 || p > 500)) fail(`INVALID_TREND_CONFIGURATION:${name}`);
  const out = [...new Set(v)].sort((a, b) => a - b);
  return out;
}
function tfList(v, fallback, name) {
  if (v === undefined) return [...fallback];
  /* Shared-contract aliases normalize first ('1h' -> 'H1', '15m' -> 'M15');
     only timeframes this lane supports survive. */
  const normalized = Array.isArray(v) ? v.map((t) => (typeof t === 'string' ? canonicalTimeframe(t) : null)) : [];
  if (!Array.isArray(v) || v.length === 0 || v.length > 7 || normalized.some((t) => !t || !Object.hasOwn(TREND_TIMEFRAME_SECONDS, t))) fail(`INVALID_TREND_CONFIGURATION:${name}`);
  return [...new Set(normalized)];
}

/** Normalize + validate a trend configuration. Throws Error('INVALID_TREND_CONFIGURATION…') on any bad value. */
export function validateTrendConfig(input) {
  if (input === undefined || input === null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) fail('INVALID_TREND_CONFIGURATION');
  const d = TREND_DEFAULT_CONFIG;
  const num = (v, fallback, lo, hi, name, integer = false) => {
    if (v === undefined) return fallback;
    if (!fin(v) || v < lo || v > hi || (integer && !Number.isInteger(v))) fail(`INVALID_TREND_CONFIGURATION:${name}`);
    return v;
  };
  const bool = (v, fallback, name) => {
    if (v === undefined) return fallback;
    if (typeof v !== 'boolean') fail(`INVALID_TREND_CONFIGURATION:${name}`);
    return v;
  };
  const fastEma = num(input.fastEma, d.fastEma, 2, 200, 'fastEma', true);
  const slowEma = num(input.slowEma, d.slowEma, 3, 500, 'slowEma', true);
  if (slowEma <= fastEma) fail('INVALID_TREND_CONFIGURATION:slowEma must exceed fastEma');
  const rrTp1 = num(input.rrTp1, d.rrTp1, 1.5, 10, 'rrTp1');
  const rrTp2 = num(input.rrTp2, d.rrTp2, rrTp1 + 0.25, 20, 'rrTp2');
  const known = new Set(Object.keys(d));
  for (const k of Object.keys(input)) if (!known.has(k)) fail(`INVALID_TREND_CONFIGURATION:unknown key ${k}`);
  return {
    enabled: bool(input.enabled, d.enabled, 'enabled'),
    fastEma, slowEma,
    emaPeriods: periodList(input.emaPeriods, d.emaPeriods, 'emaPeriods'),
    smaPeriods: periodList(input.smaPeriods, d.smaPeriods, 'smaPeriods'),
    signalTimeframes: tfList(input.signalTimeframes, d.signalTimeframes, 'signalTimeframes'),
    confirmationTimeframes: tfList(input.confirmationTimeframes, d.confirmationTimeframes, 'confirmationTimeframes'),
    adxPeriod: num(input.adxPeriod, d.adxPeriod, 2, 100, 'adxPeriod', true),
    adxMin: num(input.adxMin, d.adxMin, 0, 60, 'adxMin'),
    requireMacdAgree: bool(input.requireMacdAgree, d.requireMacdAgree, 'requireMacdAgree'),
    requireStructureBreak: bool(input.requireStructureBreak, d.requireStructureBreak, 'requireStructureBreak'),
    requireMtf: bool(input.requireMtf, d.requireMtf, 'requireMtf'),
    rsiLongMin: num(input.rsiLongMin, d.rsiLongMin, 5, 95, 'rsiLongMin'),
    rsiOverbought: num(input.rsiOverbought, d.rsiOverbought, 55, 100, 'rsiOverbought'),
    confirmWindowBars: num(input.confirmWindowBars, d.confirmWindowBars, 0, 20, 'confirmWindowBars', true),
    cooldownBars: num(input.cooldownBars, d.cooldownBars, 0, 100, 'cooldownBars', true),
    whipsawMinSeparationAtr: num(input.whipsawMinSeparationAtr, d.whipsawMinSeparationAtr, 0, 2, 'whipsawMinSeparationAtr'),
    maxSpreadAtr: num(input.maxSpreadAtr, d.maxSpreadAtr, 0.01, 5, 'maxSpreadAtr'),
    minStrength: num(input.minStrength, d.minStrength, 0, 100, 'minStrength'),
    swingWindow: num(input.swingWindow, d.swingWindow, 3, 100, 'swingWindow', true),
    atrStopBuffer: num(input.atrStopBuffer, d.atrStopBuffer, 0, 2, 'atrStopBuffer'),
    rrTp1, rrTp2,
    expiryBars: num(input.expiryBars, d.expiryBars, 1, 100, 'expiryBars', true),
  };
}

/** Align a compacted emaSeries() result to candle indexes (leading nulls). */
export function alignSeries(series, length) {
  if (!series) return new Array(length).fill(null);
  const out = new Array(length - series.length).fill(null);
  for (const v of series) out.push(fin(v) ? v : null);
  return out;
}

/** Full-length SMA series (null until period−1), consistent with lib sma() last value. */
export function smaSeries(closes, period) {
  const out = new Array(closes.length).fill(null);
  if (!Number.isInteger(period) || period < 1 || closes.length < period) return out;
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= period) sum -= closes[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** All configured moving-average series, aligned to candle indexes. */
export function movingAverageSeries(closes, config) {
  const cfg = config;
  const ema = {};
  for (const p of cfg.emaPeriods) ema[p] = alignSeries(emaSeries(closes, p), closes.length);
  if (!ema[cfg.fastEma]) ema[cfg.fastEma] = alignSeries(emaSeries(closes, cfg.fastEma), closes.length);
  if (!ema[cfg.slowEma]) ema[cfg.slowEma] = alignSeries(emaSeries(closes, cfg.slowEma), closes.length);
  const sma = {};
  for (const p of cfg.smaPeriods) sma[p] = smaSeries(closes, p);
  return { ema, sma };
}

/** Every crossover of two aligned series: [{index, side:'UP'|'DOWN'}]. Pure index math on closed bars. */
export function crossoverMarks(fast, slow) {
  const marks = [];
  if (!Array.isArray(fast) || !Array.isArray(slow)) return marks;
  const n = Math.min(fast.length, slow.length);
  for (let i = 1; i < n; i++) {
    const f0 = fast[i - 1], s0 = slow[i - 1], f1 = fast[i], s1 = slow[i];
    if (!fin(f0) || !fin(s0) || !fin(f1) || !fin(s1)) continue;
    if (f0 <= s0 && f1 > s1) marks.push({ index: i, side: 'UP' });
    else if (f0 >= s0 && f1 < s1) marks.push({ index: i, side: 'DOWN' });
  }
  return marks;
}

function utcDayStart(sec) { return Math.floor(sec / 86400) * 86400; }

/** Previous-day and previous-hour context from closed candles (UTC buckets). Nulls when the series does not reach them. */
export function sessionContext(candles) {
  const out = { prevDayHigh: null, prevDayLow: null, prevDayClose: null, prevDayReturnPct: null, prevHourReturnPct: null };
  if (!Array.isArray(candles) || candles.length < 2) return out;
  const byDay = new Map();
  for (const c of candles) {
    const d = utcDayStart(c.time);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(c);
  }
  const days = [...byDay.keys()].sort((a, b) => a - b);
  const lastDay = days[days.length - 1];
  const prevDay = lastDay - 86400;
  if (byDay.has(prevDay)) {
    const rows = byDay.get(prevDay);
    out.prevDayHigh = Math.max(...rows.map((c) => c.high));
    out.prevDayLow = Math.min(...rows.map((c) => c.low));
    out.prevDayClose = rows[rows.length - 1].close;
    const before = byDay.get(prevDay - 86400);
    if (before && before.length) {
      const pc = before[before.length - 1].close;
      out.prevDayReturnPct = pc > 0 ? 100 * (out.prevDayClose - pc) / pc : null;
    }
  }
  /* Change across the last completed UTC hour: close of the last bar at or
     before (lastBarTime − 3600) anchors the start; the latest close ends it. */
  const last = candles[candles.length - 1];
  const anchorTime = last.time - 3600;
  let anchor = null;
  for (const c of candles) { if (c.time <= anchorTime) anchor = c; else break; }
  if (anchor && anchor.close > 0 && anchor.time >= last.time - 7200) out.prevHourReturnPct = 100 * (last.close - anchor.close) / anchor.close;
  return out;
}

/** Volume read: only when every candle carries finite volume >= 0. Never estimated. */
export function volumeContext(candles) {
  const none = { available: false, last: null, avg20: null, ratio: null, reason: 'PROVIDER_VOLUME_NOT_VERIFIED' };
  if (!Array.isArray(candles) || !candles.length) return none;
  if (!candles.every((c) => fin(c.volume) && c.volume >= 0)) return none;
  const last = candles[candles.length - 1].volume;
  const tail = candles.slice(-20).map((c) => c.volume);
  const avg20 = tail.reduce((a, b) => a + b, 0) / tail.length;
  return { available: true, last, avg20, ratio: avg20 > 0 ? last / avg20 : null, reason: null };
}

function validateCandles(candles) {
  if (!Array.isArray(candles) || candles.length === 0) return 'no candles';
  let prev = -Infinity;
  for (const c of candles) {
    if (!c || ![c.time, c.open, c.high, c.low, c.close].every(fin)) return 'non-finite candle field';
    if (c.high < c.low || c.time <= prev) return 'unordered or inconsistent candles';
    prev = c.time;
  }
  return null;
}

function htfTrend(candles, cfg) {
  if (!Array.isArray(candles) || candles.length < cfg.slowEma + 1) return 'UNAVAILABLE';
  const closes = candles.map((c) => c.close);
  const f = ema(closes, cfg.fastEma), s = ema(closes, cfg.slowEma);
  if (!fin(f) || !fin(s)) return 'UNAVAILABLE';
  return f > s ? 'UP' : f < s ? 'DOWN' : 'NEUTRAL';
}

/**
 * The trend decision for one symbol/timeframe on closed candles.
 * `htf` = [{timeframe, candles}] higher-timeframe closed sets (already validated by the caller).
 * `spread` = verified spread in price units, or null when not verified (recorded, never blocking).
 * `lastSignalCloseAt` = ms close time of the latest same-strategy signal (cooldown input), or null.
 */
export function evaluateTrendDecision(input) {
  const { symbol, timeframe, nowMs = null, cfg: rawCfg = undefined } = input || {};
  const spread = input && Object.hasOwn(input, 'spread') ? input.spread : null;
  const lastSignalCloseAt = input && fin(input.lastSignalCloseAt) ? input.lastSignalCloseAt : null;
  /* Invalid configuration throws (INVALID_TREND_CONFIGURATION) — callers validate
     explicitly (worker shaping throws to its fault barrier; the desk falls back
     to defaults at its own edge). Silent defaulting here would hide operator error. */
  const cfg = validateTrendConfig(rawCfg);
  const candles = (input && input.candles) || [];
  const reasons = [], limitations = [];
  const base = {
    ok: false, code: 'HOLD', state: 'HOLD', side: null, symbol: symbol ?? null, timeframe: timeframe ?? null,
    reasons, limitations, indicators: null, alignment: null, mtf: null, crossover: null,
    strength: null, plan: null, session: null, volume: null, supportResistance: null,
    dataQuality: 'INVALID', closedCandles: Array.isArray(candles) ? candles.length : 0,
    evaluatedAt: fin(nowMs) ? nowMs : null, lastCloseAt: null,
  };
  const invalid = validateCandles(candles);
  if (invalid) { reasons.push({ code: 'INVALID_CANDLES', detail: `Candles unusable: ${invalid}.` }); return base; }
  const step = TREND_TIMEFRAME_SECONDS[timeframe] ?? (candles.length > 1 ? candles[candles.length - 1].time - candles[candles.length - 2].time : 60);
  const L = candles.length - 1, last = candles[L], prev = candles[L - 1] ?? null;
  const lastCloseAt = (last.time + step) * 1000;
  base.lastCloseAt = lastCloseAt;
  const closes = candles.map((c) => c.close);

  /* Indicator snapshot (values only where warm-up is satisfied; null otherwise — never estimated). */
  const mas = movingAverageSeries(closes, cfg);
  const lastOf = (series) => { const v = series ? series[L] : null; return fin(v) ? v : null; };
  const rsiV = rsi(closes, 14), macdV = macd(closes), bbV = bollingerBands(closes), atrV = atr(candles, 14);
  const adxV = adx(candles, cfg.adxPeriod);
  const emaSnap = {}, smaSnap = {};
  for (const p of cfg.emaPeriods) emaSnap[p] = lastOf(mas.ema[p]);
  for (const p of cfg.smaPeriods) smaSnap[p] = lastOf(mas.sma[p]);
  base.indicators = {
    ema: emaSnap, sma: smaSnap,
    fastEma: lastOf(mas.ema[cfg.fastEma]), slowEma: lastOf(mas.ema[cfg.slowEma]),
    rsi: fin(rsiV) ? rsiV : null,
    macd: macdV ? { line: macdV.line, signal: macdV.signal, histogram: macdV.histogram } : null,
    adx: adxV ? { value: fin(adxV.adx) ? adxV.adx : null, plusDI: adxV.plusDI ?? null, minusDI: adxV.minusDI ?? null } : null,
    atr: fin(atrV) ? atrV : null,
    bollinger: bbV ? { upper: bbV.upper, mid: bbV.mid, lower: bbV.lower } : null,
  };
  base.session = sessionContext(candles);
  base.volume = volumeContext(candles);
  try {
    const lv = findLevels(candles, 50, 3);
    const below = (lv || []).filter((x) => x.price < last.close).sort((a, b) => b.price - a.price)[0] ?? null;
    const above = (lv || []).filter((x) => x.price > last.close).sort((a, b) => a.price - b.price)[0] ?? null;
    base.supportResistance = { support: below ? below.price : null, resistance: above ? above.price : null };
  } catch { base.supportResistance = null; }

  /* MA alignment pairs at the latest bar (consecutive configured periods). */
  const pairs = [];
  const chain = (periods, seriesMap, kind) => {
    for (let i = 0; i + 1 < periods.length; i++) {
      const a = lastOf(seriesMap[periods[i]]), b = lastOf(seriesMap[periods[i + 1]]);
      if (a === null || b === null) continue;
      pairs.push({ kind, shorter: periods[i], longer: periods[i + 1], relation: a > b ? 'ABOVE' : a < b ? 'BELOW' : 'EQUAL' });
    }
  };
  chain(cfg.emaPeriods, mas.ema, 'EMA');
  chain(cfg.smaPeriods, mas.sma, 'SMA');
  const favourableFor = (side) => pairs.filter((p) => (side === 'BUY' ? p.relation === 'ABOVE' : p.relation === 'BELOW')).length;

  /* Multi-timeframe confirmation (closed higher-TF candles only). */
  const htfInput = Array.isArray(input.htf) ? input.htf : [];
  const htfRows = [];
  for (const h of htfInput) {
    if (!h || typeof h.timeframe !== 'string') continue;
    const hStep = TREND_TIMEFRAME_SECONDS[h.timeframe] ?? step;
    if (!(hStep > step)) continue; /* strictly higher timeframes only */
    htfRows.push({ timeframe: h.timeframe, trend: htfTrend(h.candles, cfg) });
  }
  base.mtf = {
    required: cfg.requireMtf,
    rows: htfRows,
    available: htfRows.filter((r) => r.trend !== 'UNAVAILABLE').map((r) => r.timeframe),
    opposing: [], agreeing: [],
  };

  /* Hard stops first: stale data or excessive verified spread is a HOLD, never a signal. */
  if (fin(nowMs) && lastCloseAt < nowMs - step * 1500) {
    base.code = 'STALE_DATA'; base.dataQuality = 'STALE';
    reasons.push({ code: 'STALE_DATA', detail: `Newest closed ${timeframe} candle ended ${Math.round((nowMs - lastCloseAt) / 1000)}s ago; refusing to decide on stale data.` });
    return base;
  }
  const spreadVerified = fin(spread) && spread >= 0;
  if (spread !== null && spread !== undefined && !spreadVerified) limitations.push('Spread value supplied was not a finite non-negative number; treated as unverified.');
  if (spreadVerified && fin(atrV) && atrV > 0 && spread > cfg.maxSpreadAtr * atrV) {
    base.code = 'SPREAD_TOO_WIDE';
    reasons.push({ code: 'SPREAD_TOO_WIDE', detail: `Verified spread ${spread} exceeds ${cfg.maxSpreadAtr}×ATR (${cfg.maxSpreadAtr * atrV}).` });
    return base;
  }
  if (!spreadVerified) limitations.push('Spread unverified for this reading; the spread gate was not applied (signals remain analysis-only).');

  /* Fresh crossover? */
  const fast = mas.ema[cfg.fastEma], slow = mas.ema[cfg.slowEma];
  const marks = crossoverMarks(fast, slow);
  const cross = marks.length ? marks[marks.length - 1] : null;
  const warm = fin(lastOf(fast)) && fin(lastOf(slow)) && L >= 1 && fin(fast[L - 1]) && fin(slow[L - 1]);
  if (!warm) {
    base.code = 'INSUFFICIENT_HISTORY'; base.dataQuality = 'INSUFFICIENT';
    const need = cfg.slowEma + 1;
    reasons.push({ code: 'INSUFFICIENT_HISTORY', detail: `${candles.length} closed candles; the slow EMA(${cfg.slowEma}) crossover needs at least ${need}.` });
    return base;
  }
  base.alignment = { pairs, available: pairs.length, favourable: 0, score: pairs.length ? 0 : null };
  if (!cross || L - cross.index > cfg.confirmWindowBars) {
    base.code = cross ? 'CROSSOVER_STALE' : 'NO_CROSSOVER';
    reasons.push({ code: cross ? 'CROSSOVER_STALE' : 'NO_CROSSOVER', detail: cross
      ? `Last EMA(${cfg.fastEma})/EMA(${cfg.slowEma}) crossover was ${L - cross.index} bars ago (confirmation window ${cfg.confirmWindowBars}). No fresh trend signal.`
      : `No EMA(${cfg.fastEma})/EMA(${cfg.slowEma}) crossover inside the confirmation window on closed candles.` });
    return base;
  }
  const side = cross.side === 'UP' ? 'BUY' : 'SELL';
  const dir = side === 'BUY' ? 1 : -1;
  base.side = side;
  base.crossover = { kind: cross.side, index: cross.index, time: candles[cross.index].time, ageBars: L - cross.index, priceAtCross: candles[cross.index].close };
  const favourable = favourableFor(side);
  base.alignment = { pairs, available: pairs.length, favourable, score: pairs.length ? favourable / pairs.length : null };

  /* MTF rows resolved against the candidate side. */
  base.mtf.agreeing = htfRows.filter((r) => (side === 'BUY' ? r.trend === 'UP' : r.trend === 'DOWN')).map((r) => r.timeframe);
  base.mtf.opposing = htfRows.filter((r) => (side === 'BUY' ? r.trend === 'DOWN' : r.trend === 'UP')).map((r) => r.timeframe);
  const mtfScore = base.mtf.available.length ? base.mtf.agreeing.length / base.mtf.available.length : 0;

  /* Strength (documented formula in the module header). */
  const adxVal = base.indicators.adx && fin(base.indicators.adx.value) ? base.indicators.adx.value : null;
  const rsiVal = base.indicators.rsi;
  const momentumNorm = fin(rsiVal) ? clamp01((dir > 0 ? rsiVal - cfg.rsiLongMin : (100 - cfg.rsiLongMin) - rsiVal) / 30) : 0;
  const strength = Math.round(100 * (0.4 * (base.alignment.score ?? 0) + 0.3 * (adxVal === null ? 0 : clamp01(adxVal / 50)) + 0.2 * momentumNorm + 0.1 * mtfScore));
  base.strength = strength;

  /* Confirmation gates — every failure is a pending reason, never a fabricated pass. */
  const pending = [];
  const slowNow = lastOf(slow);
  if (fin(atrV) && atrV > 0 && Math.abs(last.close - slowNow) < cfg.whipsawMinSeparationAtr * atrV) {
    pending.push({ code: 'SEPARATION_TOO_SMALL', detail: `Close is within ${cfg.whipsawMinSeparationAtr}×ATR of the slow EMA — whipsaw zone, awaiting separation.` });
  }
  if (cfg.requireStructureBreak && prev) {
    const ok = side === 'BUY' ? last.close > prev.high : last.close < prev.low;
    if (!ok) pending.push({ code: 'STRUCTURE_NOT_CONFIRMED', detail: side === 'BUY' ? 'Latest close has not broken the prior bar high.' : 'Latest close has not broken the prior bar low.' });
  }
  if (!fin(rsiV)) pending.push({ code: 'RSI_UNAVAILABLE', detail: 'RSI could not be computed from the closed candles.' });
  else if (side === 'BUY' && (rsiV < cfg.rsiLongMin || rsiV > cfg.rsiOverbought)) pending.push({ code: 'RSI_ZONE', detail: `RSI ${rsiV.toFixed(1)} is outside the long zone (${cfg.rsiLongMin}–${cfg.rsiOverbought}).` });
  else if (side === 'SELL' && (rsiV > 100 - cfg.rsiLongMin || rsiV < 100 - cfg.rsiOverbought)) pending.push({ code: 'RSI_ZONE', detail: `RSI ${rsiV.toFixed(1)} is outside the short zone (${100 - cfg.rsiOverbought}–${100 - cfg.rsiLongMin}).` });
  if (cfg.requireMacdAgree) {
    const h = base.indicators.macd ? base.indicators.macd.histogram : null;
    if (!fin(h)) pending.push({ code: 'MACD_UNAVAILABLE', detail: 'MACD histogram could not be computed.' });
    else if (dir * h <= 0) pending.push({ code: 'MACD_DISAGREES', detail: `MACD histogram (${h}) does not agree with a ${side} crossover.` });
  }
  if (adxVal === null) pending.push({ code: 'ADX_UNAVAILABLE', detail: `ADX(${cfg.adxPeriod}) needs at least ${cfg.adxPeriod * 2 + 1} closed candles.` });
  else if (adxVal < cfg.adxMin) pending.push({ code: 'ADX_BELOW_MINIMUM', detail: `ADX ${adxVal.toFixed(1)} is below the minimum trend strength ${cfg.adxMin}.` });
  if (base.alignment.available === 0) pending.push({ code: 'MA_ALIGNMENT_UNAVAILABLE', detail: 'No configured MA pair has enough history yet.' });
  else if ((base.alignment.score ?? 0) < 0.5) pending.push({ code: 'MA_ALIGNMENT_WEAK', detail: `Only ${favourable} of ${base.alignment.available} MA pairs favour ${side}.` });
  if (cfg.requireMtf) {
    if (base.mtf.available.length === 0) pending.push({ code: 'MTF_UNAVAILABLE', detail: 'No higher-timeframe closed candles were supplied for confirmation.' });
    else if (base.mtf.opposing.length) pending.push({ code: 'MTF_OPPOSES', detail: `Higher timeframe(s) ${base.mtf.opposing.join(', ')} oppose the ${side} crossover.` });
  }
  if (lastSignalCloseAt !== null && lastCloseAt - lastSignalCloseAt < cfg.cooldownBars * step * 1000) {
    pending.push({ code: 'COOLDOWN_ACTIVE', detail: `A ${TREND_STRATEGY} signal for this market/timeframe closed ${Math.max(0, Math.round((lastCloseAt - lastSignalCloseAt) / 1000))}s ago; cooldown is ${cfg.cooldownBars} bars.` });
  }
  if (strength < cfg.minStrength) pending.push({ code: 'STRENGTH_BELOW_MINIMUM', detail: `Signal strength ${strength} is below the configured minimum ${cfg.minStrength}.` });

  /* Risk plan (mirrors the breakout strategy's construction and validation). */
  let plan = null;
  if (fin(atrV) && atrV > 0) {
    const window = candles.slice(-cfg.swingWindow);
    const entry = last.close;
    const stop = dir > 0 ? Math.min(...window.map((c) => c.low)) - cfg.atrStopBuffer * atrV : Math.max(...window.map((c) => c.high)) + cfg.atrStopBuffer * atrV;
    const risk = (entry - stop) * dir;
    if (Number.isFinite(risk) && risk > 0 && entry > 0 && risk / entry <= 0.1) {
      const tp1 = entry + dir * risk * cfg.rrTp1, tp2 = entry + dir * risk * cfg.rrTp2;
      if ([stop, tp1, tp2].every((v) => Number.isFinite(v) && v > 0)) {
        plan = { entry, stopLoss: stop, tp1, tp2, rr: cfg.rrTp1, risk, atr: atrV };
      }
    }
    if (!plan) pending.push({ code: 'INVALID_RISK_REWARD', detail: 'Swing/ATR stop placement failed risk validation (risk must be positive and ≤10% of entry).' });
  } else {
    pending.push({ code: 'INVALID_ATR', detail: 'ATR unavailable or non-positive; no plan can be sized.' });
  }
  base.plan = plan;

  if (pending.length) {
    base.ok = true; base.code = 'WAITING_FOR_CONFIRMATION'; base.state = 'WAITING_FOR_CONFIRMATION';
    for (const p of pending) reasons.push(p);
    return base;
  }
  base.ok = true; base.code = 'VALID_SETUP'; base.state = side; base.dataQuality = 'OK';
  reasons.push({ code: 'TREND_CONFIRMED', detail: `Closed-bar EMA(${cfg.fastEma}) crossed ${cross.side === 'UP' ? 'above' : 'below'} EMA(${cfg.slowEma}) ${cross.index === L ? 'on the latest closed bar' : `${L - cross.index} bar(s) ago`} with structure, momentum, strength and multi-timeframe confirmation.` });
  return base;
}

export const TREND_STATES = Object.freeze(['BUY', 'SELL', 'HOLD', 'WAITING_FOR_CONFIRMATION']);
