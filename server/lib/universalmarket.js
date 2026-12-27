/*
 * Universal Market Execution Intelligence — strategy matrix, market-regime
 * classification, unified scoring, historical simulation and execution
 * preflight. ANALYSIS ONLY.
 *
 * This module is a pure evaluation library over validated CLOSED candles. It
 * places no orders, opens no sockets, reads no credentials and writes no
 * storage. It does not replace any existing engine:
 *   - `trendcore.js` remains the gated scanner trend decision (SIGNALS_ONLY),
 *   - `src/strategy` remains the multi-timeframe Strategy Builder analysis,
 *   - `src/sniperdesk` remains the house S1 decision,
 *   - `src/manual` + the bridge remain the only execution path.
 * The universal matrix sits beside them as an explainable comparison surface:
 * every strategy states BUY / SELL / WAIT with its own evidence, and the AUTO
 * selection abstains (WAIT) on conflict, staleness or unsuitable regime
 * instead of forcing a trade. No score here is a probability of profit.
 *
 * Reuse, not duplication: aligned ATR/ADX and pip sizing come from
 * macrossover.js; EMA alignment, session/volume context and timeframe seconds
 * from trendcore.js; indicator conventions from indicators.js /
 * indicators.ext.js (parity-tested in server/tests/universalmarket.test.mjs).
 *
 * Execution readiness (`executionReadiness`) is a preflight checklist only.
 * It ALWAYS returns `executionAuthorized: false`; real-money mode is blocked
 * by design until the Phase-4 acceptance gates in
 * docs/UNIVERSAL_MARKET_ENGINE.md are met by their owners.
 */
import { alignSeries, sessionContext, volumeContext, TREND_TIMEFRAME_SECONDS } from './trendcore.js';
import { emaSeries } from './indicators.js';
import { atrSeries, adxSeries, pipSizeForDigits } from './macrossover.js';

export const UNIVERSAL_STRATEGIES = Object.freeze([
  'momentum', 'mean-reversion', 'trend-following', 'pairs', 'breakout', 'grid',
]);

export const UNIVERSAL_REGIMES = Object.freeze([
  'STRONG_BULLISH_TREND', 'STRONG_BEARISH_TREND', 'WEAK_BULLISH_TREND', 'WEAK_BEARISH_TREND',
  'RANGING', 'BREAKOUT', 'CONSOLIDATION', 'HIGH_VOLATILITY', 'LOW_LIQUIDITY', 'UNCERTAIN',
]);

/**
 * Primary strategies (momentum / trend-following / breakout) default ON.
 * Mean-reversion and pairs are implemented and tested but default OFF until
 * their out-of-sample validation is reviewed (brief recommendation). Grid is
 * disabled by default and never martingales: fixed step, fixed size profile.
 */
export const UNIVERSAL_DEFAULTS = Object.freeze({
  emaFast: 20,
  emaSlow: 50,
  emaTrend: 200,
  slopeBars: 3,
  atrPeriod: 14,
  adxPeriod: 14,
  rsiPeriod: 14,
  donchianLookback: 20,
  rangeLookback: 20,
  volMedianLookback: 100,
  thresholds: Object.freeze({
    strongAdx: 25,
    weakAdx: 20,
    strongSeparationAtr: 0.5,
    rangingSeparationAtr: 0.25,
    consolidationRangeAtr: 2.0,
    highVolRatio: 1.5,
    extremeVolRatio: 2.0,
    lowVolumeRatio: 0.5,
    minSeparationAtr: 0.1,
  }),
  strategies: Object.freeze({
    momentum: Object.freeze({ enabled: true, minScore: 55, rocBars: 10, rocMinAtr: 0.25, rsiLongMin: 55, rsiShortMax: 45, rsiExhaustLong: 88, rsiExhaustShort: 12, rocExhaustAtr: 2.5 }),
    trendFollowing: Object.freeze({ enabled: true, minScore: 55 }),
    breakout: Object.freeze({ enabled: true, minScore: 55, minBreakAtr: 0.1, freshBars: 3 }),
    meanReversion: Object.freeze({ enabled: false, minScore: 55, deviationAtr: 1.25, rsiBuyMax: 35, rsiSellMin: 65 }),
    pairs: Object.freeze({ enabled: false, minScore: 55, lookback: 60, zEntry: 2.0, zExit: 0.5, zStop: 3.25 }),
    grid: Object.freeze({ enabled: false, stepAtr: 0.5, levels: 5 }),
  }),
  risk: Object.freeze({ atrStopMult: 1.5, rrTargets: Object.freeze([2, 3]), minRR: 1.5 }),
  costs: Object.freeze({ spreadPips: 0, commissionPips: 0, slippagePips: 0 }),
  auto: Object.freeze({ minSignalScore: 60, minScoreGap: 5 }),
  freshness: Object.freeze({ maxAgeTfMultiple: 2 }),
});

/* Plain-data clone (config values are only numbers/booleans/arrays/objects).
 * Deliberately NOT structuredClone: this module is bundled into the browser
 * panel, where jsdom/browser contexts may not expose that global. */
function clonePlain(v) {
  if (Array.isArray(v)) return v.map(clonePlain);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, val] of Object.entries(v)) o[k] = clonePlain(val);
    return o;
  }
  return v;
}

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const r6 = (v) => (fin(v) ? Math.round(v * 1e6) / 1e6 : null);

function badConfig(msg) { throw new TypeError(`INVALID_UNIVERSAL_CONFIG: ${msg}`); }

function mergeSection(name, def, input, path) {
  if (input === undefined) return clonePlain(def);
  if (!input || typeof input !== 'object' || Array.isArray(input)) badConfig(`${path} must be an object`);
  const out = clonePlain(def);
  for (const [k, v] of Object.entries(input)) {
    if (!(k in def)) badConfig(`unknown ${path}.${k}`);
    if (v && typeof v === 'object' && !Array.isArray(v) && def[k] && typeof def[k] === 'object') out[k] = mergeSection(`${path}.${k}`, def[k], v, `${path}.${k}`);
    else out[k] = v;
  }
  return out;
}

/** Strict config validation (throws TypeError on invalid input). */
export function validateUniversalConfig(input = {}) {
  const d = UNIVERSAL_DEFAULTS;
  if (!input || typeof input !== 'object' || Array.isArray(input)) badConfig('input must be an object');
  const allowed = new Set(['emaFast', 'emaSlow', 'emaTrend', 'slopeBars', 'atrPeriod', 'adxPeriod', 'rsiPeriod', 'donchianLookback', 'rangeLookback', 'volMedianLookback', 'thresholds', 'strategies', 'risk', 'costs', 'auto', 'freshness']);
  for (const k of Object.keys(input)) if (!allowed.has(k)) badConfig(`unknown key ${k}`);
  const cfg = { ...clonePlain(d) };
  for (const k of ['emaFast', 'emaSlow', 'emaTrend', 'slopeBars', 'atrPeriod', 'adxPeriod', 'rsiPeriod', 'donchianLookback', 'rangeLookback', 'volMedianLookback']) {
    if (input[k] !== undefined) cfg[k] = input[k];
  }
  cfg.thresholds = mergeSection('thresholds', d.thresholds, input.thresholds, 'thresholds');
  cfg.risk = mergeSection('risk', d.risk, input.risk, 'risk');
  cfg.costs = mergeSection('costs', d.costs, input.costs, 'costs');
  cfg.auto = mergeSection('auto', d.auto, input.auto, 'auto');
  cfg.freshness = mergeSection('freshness', d.freshness, input.freshness, 'freshness');
  cfg.strategies = clonePlain(d.strategies);
  if (input.strategies !== undefined) {
    if (!input.strategies || typeof input.strategies !== 'object') badConfig('strategies must be an object');
    for (const [name, sub] of Object.entries(input.strategies)) {
      if (!(name in d.strategies)) badConfig(`unknown strategy ${name}`);
      cfg.strategies[name] = mergeSection(name, d.strategies[name], sub, `strategies.${name}`);
    }
  }
  const intIn = (v, min, max, name) => { if (!Number.isInteger(v) || v < min || v > max) badConfig(`${name} must be an integer ${min}..${max}`); };
  const numIn = (v, min, max, name) => { if (!fin(v) || v < min || v > max) badConfig(`${name} must be a number ${min}..${max}`); };
  intIn(cfg.emaFast, 2, 500, 'emaFast'); intIn(cfg.emaSlow, 3, 1000, 'emaSlow'); intIn(cfg.emaTrend, 2, 2000, 'emaTrend');
  if (cfg.emaFast >= cfg.emaSlow) badConfig('emaFast must be < emaSlow');
  intIn(cfg.slopeBars, 1, 50, 'slopeBars'); intIn(cfg.atrPeriod, 2, 100, 'atrPeriod'); intIn(cfg.adxPeriod, 2, 100, 'adxPeriod');
  intIn(cfg.rsiPeriod, 2, 100, 'rsiPeriod'); intIn(cfg.donchianLookback, 3, 500, 'donchianLookback');
  intIn(cfg.rangeLookback, 5, 500, 'rangeLookback'); intIn(cfg.volMedianLookback, 10, 1000, 'volMedianLookback');
  for (const [k, v] of Object.entries(cfg.thresholds)) numIn(v, 0.0001, 100, `thresholds.${k}`);
  numIn(cfg.risk.atrStopMult, 0.1, 20, 'risk.atrStopMult'); numIn(cfg.risk.minRR, 0.1, 20, 'risk.minRR');
  if (!Array.isArray(cfg.risk.rrTargets) || !cfg.risk.rrTargets.length || cfg.risk.rrTargets.some((v) => !fin(v) || v <= 0)) badConfig('risk.rrTargets must be a non-empty array of positive numbers');
  cfg.risk.rrTargets = [...new Set(cfg.risk.rrTargets.map(Number))].sort((a, b) => a - b);
  for (const [k, v] of Object.entries(cfg.costs)) numIn(v, 0, 10000, `costs.${k}`);
  numIn(cfg.auto.minSignalScore, 0, 100, 'auto.minSignalScore'); numIn(cfg.auto.minScoreGap, 0, 100, 'auto.minScoreGap');
  numIn(cfg.freshness.maxAgeTfMultiple, 0.1, 100, 'freshness.maxAgeTfMultiple');
  for (const s of Object.values(cfg.strategies)) {
    if (typeof s.enabled !== 'boolean') badConfig('strategy.enabled must be boolean');
    numIn(s.minScore ?? 0, 0, 100, 'strategy.minScore');
  }
  numIn(cfg.strategies.pairs.zEntry, 0.5, 10, 'pairs.zEntry'); numIn(cfg.strategies.pairs.zStop, cfg.strategies.pairs.zEntry, 20, 'pairs.zStop');
  intIn(cfg.strategies.pairs.lookback, 10, 2000, 'pairs.lookback'); intIn(cfg.strategies.grid.levels, 1, 50, 'grid.levels');
  numIn(cfg.strategies.grid.stepAtr, 0.05, 10, 'grid.stepAtr');
  return Object.freeze({
    ...cfg,
    thresholds: Object.freeze(cfg.thresholds), risk: Object.freeze({ ...cfg.risk, rrTargets: Object.freeze(cfg.risk.rrTargets) }),
    costs: Object.freeze(cfg.costs), auto: Object.freeze(cfg.auto), freshness: Object.freeze(cfg.freshness),
    strategies: Object.freeze(Object.fromEntries(Object.entries(cfg.strategies).map(([k, v]) => [k, Object.freeze(v)]))),
  });
}

/**
 * Normalize caller candles ({time|t, open|o, high|h, low|l, close|c, volume|v})
 * to second-based {time, open, high, low, close, volume?}. Millisecond times
 * (>1e11) are converted. Returns {candles} or {error}.
 */
export function normalizeUniversalCandles(input) {
  if (!Array.isArray(input) || !input.length) return { error: 'no candles supplied' };
  const pick = (c, a, b) => (c[a] !== undefined ? c[a] : c[b]);
  const rows = [];
  for (const c of input) {
    if (!c || typeof c !== 'object') return { error: 'candle is not an object' };
    const t = pick(c, 'time', 't'), o = pick(c, 'open', 'o'), h = pick(c, 'high', 'h'), l = pick(c, 'low', 'l'), cl = pick(c, 'close', 'c');
    const v = pick(c, 'volume', 'v');
    if (![t, o, h, l, cl].every(fin)) return { error: 'non-finite candle field' };
    if (h < l) return { error: 'high < low' };
    rows.push({ time: t > 1e11 ? Math.floor(t / 1000) : t, open: o, high: h, low: l, close: cl, ...(fin(v) ? { volume: v } : {}) });
  }
  for (let i = 1; i < rows.length; i++) if (rows[i].time <= rows[i - 1].time) return { error: 'candles not strictly ordered by time' };
  return { candles: rows };
}

/* Aligned indicator series (last values parity-tested against indicators.js). */
function rsiSeries(closes, period) {
  const n = closes.length, out = new Array(n).fill(null);
  if (n < period + 1) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= period; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= period; l /= period;
  const val = () => (g === 0 && l === 0 ? 50 : l === 0 ? 100 : g === 0 ? 0 : 100 - 100 / (1 + g / l));
  out[period] = val();
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    g = (g * (period - 1) + Math.max(d, 0)) / period;
    l = (l * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = val();
  }
  return out;
}

function macdHistSeries(closes) {
  const n = closes.length, out = new Array(n).fill(null);
  const fast = alignSeries(emaSeries(closes, 12), n), slow = alignSeries(emaSeries(closes, 26), n);
  const idx = [], line = [];
  for (let i = 0; i < n; i++) if (fast[i] !== null && slow[i] !== null) { idx.push(i); line.push(fast[i] - slow[i]); }
  const sig = emaSeries(line, 9);
  if (!sig) return out;
  /* signal series index: sig[k] aligns to line index (9-1)+k */
  for (let j = 8; j < line.length; j++) out[idx[j]] = line[j] - sig[j - 8];
  return out;
}

function slopeOf(series, i, bars) {
  if (i < bars || series[i] === null || series[i - bars] === null) return null;
  return (series[i] - series[i - bars]) / bars;
}

function medianOf(vals) {
  const s = vals.filter(fin).sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.floor(s.length / 2)];
}

/** Pivot swings with confirmation lag (strength 2 both sides, confirmed only). */
function confirmedSwings(candles, strength = 2) {
  const highs = [], lows = [];
  for (let j = strength; j < candles.length - strength; j++) {
    let isH = true, isL = true;
    for (let k = 1; k <= strength; k++) {
      if (candles[j].high < candles[j - k].high || candles[j].high < candles[j + k].high) isH = false;
      if (candles[j].low > candles[j - k].low || candles[j].low > candles[j + k].low) isL = false;
    }
    if (isH) highs.push({ index: j, price: candles[j].high, time: candles[j].time });
    if (isL) lows.push({ index: j, price: candles[j].low, time: candles[j].time });
  }
  return { highs, lows };
}

function structureAt(swings, i) {
  const hs = swings.highs.filter((s) => s.index + 2 <= i);
  const ls = swings.lows.filter((s) => s.index + 2 <= i);
  const h2 = hs[hs.length - 1], h1 = hs[hs.length - 2], l2 = ls[ls.length - 1], l1 = ls[ls.length - 2];
  if (!h1 || !h2 || !l1 || !l2) return { bull: null, bear: null, label: 'INSUFFICIENT' };
  const hh = h2.price > h1.price, hl = l2.price > l1.price, lh = h2.price < h1.price, ll = l2.price < l1.price;
  return {
    bull: (hh ? 0.5 : 0) + (hl ? 0.5 : 0), bear: (lh ? 0.5 : 0) + (ll ? 0.5 : 0),
    label: `${hh ? 'HH' : lh ? 'LH' : 'EH'}+${hl ? 'HL' : ll ? 'LL' : 'EL'}`,
  };
}

/** Precompute every aligned series once; per-bar evaluation reads this context. */
export function prepareUniversalContext(candlesInput, cfgInput) {
  const cfg = cfgInput && cfgInput.emaFast !== undefined && cfgInput.strategies ? cfgInput : validateUniversalConfig(cfgInput || {});
  const norm = normalizeUniversalCandles(candlesInput);
  if (norm.error) return { error: norm.error, cfg };
  const candles = norm.candles, n = candles.length;
  const closes = candles.map((c) => c.close);
  const emaFast = alignSeries(emaSeries(closes, cfg.emaFast), n);
  const emaSlow = alignSeries(emaSeries(closes, cfg.emaSlow), n);
  const emaTrend = alignSeries(emaSeries(closes, cfg.emaTrend), n);
  const atrS = atrSeries(candles, cfg.atrPeriod);
  const adxS = adxSeries(candles, cfg.adxPeriod);
  const rsiS = rsiSeries(closes, cfg.rsiPeriod);
  const histS = macdHistSeries(closes);
  const swings = confirmedSwings(candles);
  const dayMap = new Map();
  for (const c of candles) {
    const d = Math.floor(c.time / 86400) * 86400;
    const cur = dayMap.get(d) || { high: -Infinity, low: Infinity, close: c.close };
    cur.high = Math.max(cur.high, c.high); cur.low = Math.min(cur.low, c.low); cur.close = c.close;
    dayMap.set(d, cur);
  }
  const hasVolume = candles.every((c) => fin(c.volume) && c.volume >= 0);
  const minBars = Math.max(cfg.emaSlow, 2 * cfg.adxPeriod + 1, cfg.donchianLookback + 1, cfg.atrPeriod, cfg.rangeLookback);
  const ctx = {
    cfg, candles, closes, emaFast, emaSlow, emaTrend, atrS, adxS, rsiS, histS, swings, dayMap, hasVolume, minBars,
    warmup: Math.max(cfg.emaSlow - 1, 2 * cfg.adxPeriod - 1, cfg.atrPeriod - 1),
  };
  ctx.metricsAt = (i) => metricsAt(ctx, i);
  return { ctx, cfg };
}

function donchianAt(ctx, i) {
  const lb = ctx.cfg.donchianLookback;
  if (i < lb) return { high: null, low: null };
  let hi = -Infinity, lo = Infinity;
  for (let j = i - lb; j < i; j++) { hi = Math.max(hi, ctx.candles[j].high); lo = Math.min(lo, ctx.candles[j].low); }
  return { high: hi, low: lo };
}

function metricsAt(ctx, i) {
  const { cfg } = ctx, c = ctx.candles[i];
  const atr = ctx.atrS[i], adx = ctx.adxS[i];
  const fast = ctx.emaFast[i], slow = ctx.emaSlow[i], trend = ctx.emaTrend[i];
  const sepAtr = fast !== null && slow !== null && atr ? (fast - slow) / atr : null;
  const atrMed = (!atr) ? null : medianOf(ctx.atrS.slice(Math.max(0, i - cfg.volMedianLookback + 1), i + 1));
  const atrRatio = atr && atrMed ? atr / atrMed : null;
  const lb = cfg.rangeLookback;
  let rangeWidth = null, efficiency = null;
  if (i >= lb) {
    let hi = -Infinity, lo = Infinity, path = 0;
    for (let j = i - lb + 1; j <= i; j++) { hi = Math.max(hi, ctx.candles[j].high); lo = Math.min(lo, ctx.candles[j].low); path += Math.abs(ctx.closes[j] - ctx.closes[j - 1]); }
    rangeWidth = hi - lo;
    efficiency = path > 0 ? Math.abs(ctx.closes[i] - ctx.closes[i - lb]) / path : 0;
  }
  let volRatio = null;
  if (ctx.hasVolume && i >= 19) {
    let s = 0; for (let j = i - 19; j <= i; j++) s += ctx.candles[j].volume;
    const avg = s / 20; volRatio = avg > 0 ? ctx.candles[i].volume / avg : null;
  }
  const don = donchianAt(ctx, i);
  let breakSide = null, breakBarsAgo = null, breakBeyondAtr = null;
  for (let j = i; j >= Math.max(0, i - cfg.strategies.breakout.freshBars) && j >= 1; j--) {
    const dj = donchianAt(ctx, j);
    if (dj.high !== null && ctx.closes[j] > dj.high) { breakSide = 'BUY'; breakBarsAgo = i - j; breakBeyondAtr = atr ? (ctx.closes[j] - dj.high) / atr : null; break; }
    if (dj.low !== null && ctx.closes[j] < dj.low) { breakSide = 'SELL'; breakBarsAgo = i - j; breakBeyondAtr = atr ? (dj.low - ctx.closes[j]) / atr : null; break; }
  }
  const dayKey = Math.floor(c.time / 86400) * 86400;
  const prevDay = ctx.dayMap.get(dayKey - 86400) || null;
  const rocBars = cfg.strategies.momentum.rocBars;
  const rocAtr = i >= rocBars && atr ? (ctx.closes[i] - ctx.closes[i - rocBars]) / atr : null;
  return {
    index: i, time: c.time, close: c.close, open: c.open, high: c.high, low: c.low,
    emaFast: fast, emaSlow: slow, emaTrend: trend, atr, adx, rsi: ctx.rsiS[i], macdHist: ctx.histS[i],
    fastSlope: slopeOf(ctx.emaFast, i, cfg.slopeBars), slowSlope: slopeOf(ctx.emaSlow, i, cfg.slopeBars),
    sepAtr, atrMedian: atrMed, atrRatio, atrPct: atr && c.close ? atr / c.close : null,
    rangeWidth, rangeAtr: rangeWidth !== null && atr ? rangeWidth / atr : null, efficiency,
    volRatio, donchianHigh: don.high, donchianLow: don.low,
    breakSide, breakBarsAgo, breakBeyondAtr, structure: structureAt(ctx.swings, i),
    prevDayHigh: prevDay ? prevDay.high : null, prevDayLow: prevDay ? prevDay.low : null, prevDayClose: prevDay ? prevDay.close : null,
    rocAtr,
  };
}

/**
 * Market-regime classification at bar i. Precedence (documented): insufficient
 * data → UNCERTAIN; strong trend (ADX + separation + slope agree); fresh
 * breakout → BREAKOUT; extreme volatility without strong trend → HIGH_VOLATILITY;
 * tight range → CONSOLIDATION; low efficiency/separation → RANGING; verified
 * low volume → LOW_LIQUIDITY; consistent small separation → WEAK_*; else
 * UNCERTAIN. LOW_LIQUIDITY is only asserted with verified volume or spread
 * evidence — never guessed.
 */
export function classifyRegimeAt(ctx, i, extra = {}) {
  const cfg = ctx.cfg, t = cfg.thresholds, m = ctx.metricsAt(i);
  const evidence = [];
  const done = (regime) => ({ regime, metrics: m, evidence });
  if (!m.atr || m.emaFast === null || m.emaSlow === null || m.adx === null) { evidence.push('INSUFFICIENT_INDICATOR_DATA'); return done('UNCERTAIN'); }
  evidence.push(`ADX ${m.adx.toFixed(1)} vs strong ${t.strongAdx} / weak ${t.weakAdx}`);
  evidence.push(`EMA separation ${(m.sepAtr ?? 0).toFixed(2)} ATR`);
  const bullStrong = m.adx >= t.strongAdx && m.sepAtr >= t.strongSeparationAtr && (m.fastSlope ?? 0) > 0 && (m.slowSlope ?? 0) >= 0 && m.close > m.emaSlow;
  const bearStrong = m.adx >= t.strongAdx && m.sepAtr <= -t.strongSeparationAtr && (m.fastSlope ?? 0) < 0 && (m.slowSlope ?? 0) <= 0 && m.close < m.emaSlow;
  if (bullStrong) { evidence.push('ADX, separation, slopes and price side all bullish'); return done('STRONG_BULLISH_TREND'); }
  if (bearStrong) { evidence.push('ADX, separation, slopes and price side all bearish'); return done('STRONG_BEARISH_TREND'); }
  if (m.breakSide && m.breakBarsAgo !== null && m.breakBeyondAtr !== null && m.breakBeyondAtr >= cfg.strategies.breakout.minBreakAtr) {
    evidence.push(`fresh ${m.breakSide} Donchian break ${m.breakBarsAgo} bar(s) ago, beyond by ${m.breakBeyondAtr.toFixed(2)} ATR`);
    return done('BREAKOUT');
  }
  const extremeVol = m.atrRatio !== null && m.atrRatio >= t.extremeVolRatio;
  if (extremeVol) { evidence.push(`ATR ${m.atrRatio.toFixed(2)}x its ${cfg.volMedianLookback}-bar median`); return done('HIGH_VOLATILITY'); }
  if (m.rangeAtr !== null && m.rangeAtr <= t.consolidationRangeAtr && m.adx < t.strongAdx) { evidence.push(`last ${cfg.rangeLookback} bars span ${m.rangeAtr.toFixed(2)} ATR`); return done('CONSOLIDATION'); }
  if (m.adx <= t.weakAdx && Math.abs(m.sepAtr ?? 9) < t.rangingSeparationAtr) { evidence.push('weak ADX and narrow EMA separation'); return done('RANGING'); }
  const liqEvidence = extra.volRatio !== undefined && extra.volRatio !== null ? extra.volRatio : m.volRatio;
  if (fin(liqEvidence) && liqEvidence < t.lowVolumeRatio && (extra.spread !== undefined || m.volRatio !== null)) {
    evidence.push(`verified volume ratio ${liqEvidence.toFixed(2)} below ${t.lowVolumeRatio}`); return done('LOW_LIQUIDITY');
  }
  if (m.sepAtr !== null && Math.abs(m.sepAtr) >= t.minSeparationAtr && Math.sign(m.sepAtr) === Math.sign(m.fastSlope ?? 0) && m.fastSlope !== 0) {
    evidence.push('consistent but sub-strong EMA separation and slope');
    return done(m.sepAtr > 0 ? 'WEAK_BULLISH_TREND' : 'WEAK_BEARISH_TREND');
  }
  evidence.push('evidence does not meet any regime definition');
  return done('UNCERTAIN');
}

/* Directional scoring components. bull/bear each 0..1 (never both summed > 1
 * per component beyond the documented overlapping sub-checks). Unavailable
 * components abstain: recorded with evaluated=false and zero weight. */
const SCORE_WEIGHTS = Object.freeze({ trend: 0.25, momentum: 0.20, structure: 0.15, breakout: 0.15, volume: 0.10, entryQuality: 0.15 });

function scoreComponentsAt(ctx, i, m) {
  const cfg = ctx.cfg;
  const comps = [];
  const push = (id, evaluated, bull, bear, note) => comps.push({ id, weight: SCORE_WEIGHTS[id], evaluated, bull: evaluated ? clamp01(bull) : 0, bear: evaluated ? clamp01(bear) : 0, note });
  if (m.emaFast !== null && m.emaSlow !== null) {
    const subs = [Math.sign(m.close - m.emaFast), Math.sign(m.close - m.emaSlow), Math.sign(m.emaFast - m.emaSlow)];
    if (m.emaTrend !== null) subs.push(Math.sign(m.emaSlow - m.emaTrend));
    push('trend', true, subs.filter((s) => s > 0).length / subs.length, subs.filter((s) => s < 0).length / subs.length, `${subs.filter((s) => s > 0).length} of ${subs.length} bullish alignment checks`);
  } else push('trend', false, 0, 0, 'EMAs not yet defined');
  if (m.rsi !== null && m.macdHist !== null && m.rocAtr !== null) {
    let bull = 0, bear = 0;
    if (m.rsi >= 55) bull += 0.4; else if (m.rsi <= 45) bear += 0.4;
    if (m.macdHist > 0) bull += 0.3; else if (m.macdHist < 0) bear += 0.3;
    if (m.rocAtr >= 0.25) bull += 0.3; else if (m.rocAtr <= -0.25) bear += 0.3;
    push('momentum', true, bull, bear, `RSI ${m.rsi.toFixed(1)}, MACD hist ${m.macdHist >= 0 ? '+' : ''}${m.macdHist.toFixed(4)}, ROC ${m.rocAtr.toFixed(2)} ATR`);
  } else push('momentum', false, 0, 0, 'RSI/MACD/ROC not yet defined');
  if (m.structure.bull !== null) push('structure', true, m.structure.bull, m.structure.bear, `swing sequence ${m.structure.label}`);
  else push('structure', false, 0, 0, 'insufficient confirmed swings');
  if (m.breakSide && m.breakBeyondAtr !== null && m.breakBeyondAtr >= cfg.strategies.breakout.minBreakAtr) {
    const w = m.breakBarsAgo === 0 ? 1 : m.breakBarsAgo === 1 ? 0.7 : 0.45;
    push('breakout', true, m.breakSide === 'BUY' ? w : 0, m.breakSide === 'SELL' ? w : 0, `${m.breakSide} break beyond prior ${cfg.donchianLookback}-bar range by ${m.breakBeyondAtr.toFixed(2)} ATR (${m.breakBarsAgo} bar(s) ago)`);
  } else push('breakout', true, 0, 0, 'no fresh Donchian break');
  if (m.volRatio !== null) {
    const ok = m.volRatio >= 0.8;
    push('volume', true, m.volRatio > 1.2 ? 1 : ok ? 0.6 : 0.15, m.volRatio > 1.2 ? 1 : ok ? 0.6 : 0.15, `volume ratio ${m.volRatio.toFixed(2)} vs 20-bar average (direction-neutral confirmation only)`);
    /* volume confirms whichever side the other evidence favours: mirror below at aggregate time */
  } else push('volume', false, 0, 0, 'provider volume not verified — abstains, never estimated');
  if (m.emaSlow !== null && m.atr) {
    const stretch = Math.abs(m.close - m.emaSlow) / m.atr;
    const q = stretch <= 0.5 ? 1 : stretch >= 2 ? 0.25 : 1 - (stretch - 0.5) / 1.5 * 0.75;
    const dir = m.emaFast !== null && m.emaFast > m.emaSlow ? 'BUY' : m.emaFast !== null && m.emaFast < m.emaSlow ? 'SELL' : null;
    push('entryQuality', true, dir === 'BUY' ? q : 0, dir === 'SELL' ? q : 0, `close is ${stretch.toFixed(2)} ATR from EMA${cfg.emaSlow} (entry-quality factor ${q.toFixed(2)})`);
  } else push('entryQuality', false, 0, 0, 'EMA slow not yet defined');
  const w = comps.filter((c) => c.evaluated).reduce((s, c) => s + c.weight, 0);
  let buy = 0, sell = 0;
  for (const c of comps) {
    if (!c.evaluated) continue;
    if (c.id === 'volume') {
      const b = comps.find((x) => x.id === 'trend'), mo = comps.find((x) => x.id === 'momentum');
      const favoursBuy = (b && b.bull > b.bear) || (mo && mo.bull > mo.bear);
      const favoursSell = (b && b.bear > b.bull) || (mo && mo.bear > mo.bull);
      buy += c.weight * (favoursBuy && !favoursSell ? c.bull : 0);
      sell += c.weight * (favoursSell && !favoursBuy ? c.bear : 0);
      continue;
    }
    buy += c.weight * c.bull; sell += c.weight * c.bear;
  }
  return { components: comps, buyScore: w > 0 ? Math.round(100 * buy / w * 10) / 10 : null, sellScore: w > 0 ? Math.round(100 * sell / w * 10) / 10 : null, coverageWeight: Math.round(w * 1000) / 1000 };
}

function roundLevel(v, spec) {
  if (!fin(v)) return null;
  let x = v;
  if (spec && fin(spec.tickSize) && spec.tickSize > 0) x = Math.round(x / spec.tickSize) * spec.tickSize;
  else if (spec && Number.isInteger(spec.digits) && spec.digits >= 0) x = Number(x.toFixed(spec.digits));
  return r6(x);
}

function makePlan(m, side, cfg, stopDistance, spec) {
  const entry = m.close;
  const stop = side === 'BUY' ? entry - stopDistance : entry + stopDistance;
  const tps = cfg.risk.rrTargets.map((rr) => entry + (side === 'BUY' ? 1 : -1) * rr * stopDistance);
  const rr1 = cfg.risk.rrTargets[0];
  return {
    entry: roundLevel(entry, spec), entryZone: [roundLevel(entry, spec), roundLevel(entry, spec)],
    stopLoss: roundLevel(stop, spec), takeProfits: tps.map((t) => roundLevel(t, spec)),
    riskReward: rr1, stopDistance: r6(stopDistance),
  };
}

const REGIME_STRATEGIES = {
  STRONG_BULLISH_TREND: ['trend-following', 'momentum', 'breakout'],
  STRONG_BEARISH_TREND: ['trend-following', 'momentum', 'breakout'],
  WEAK_BULLISH_TREND: ['trend-following', 'momentum'],
  WEAK_BEARISH_TREND: ['trend-following', 'momentum'],
  RANGING: ['mean-reversion'],
  CONSOLIDATION: ['mean-reversion', 'grid'],
  BREAKOUT: ['breakout', 'momentum', 'trend-following'],
  HIGH_VOLATILITY: ['trend-following', 'breakout'],
  LOW_LIQUIDITY: [],
  UNCERTAIN: [],
};

function baseSignal(strategyId, m, scores) {
  return {
    strategyId, side: 'WAIT', instrument: null, timeframe: null,
    score: 0, buyScore: scores.buyScore, sellScore: scores.sellScore,
    evidence: [], confirmation: 'NONE', marketRegime: null,
    entry: null, entryZone: null, stopLoss: null, takeProfits: [], riskReward: null,
    invalidation: null, createdAt: m.time, expiryBars: null, rejectionReasons: [],
    dataSource: null, freshness: null,
  };
}

function evaluateTrendAt(ctx, i, m, scores, spec) {
  const cfg = ctx.cfg, sc = cfg.strategies.trendFollowing;
  const sig = baseSignal('trend-following', m, scores);
  if (!sc.enabled) { sig.rejectionReasons.push('STRATEGY_DISABLED'); return sig; }
  if (m.emaFast === null || m.emaSlow === null || !m.atr) { sig.rejectionReasons.push('INSUFFICIENT_INDICATOR_DATA'); return sig; }
  if (m.sepAtr === null || Math.abs(m.sepAtr) < cfg.thresholds.minSeparationAtr) { sig.rejectionReasons.push('EMA_SEPARATION_TOO_SMALL'); return sig; }
  const buy = m.sepAtr > 0 && m.close > m.emaSlow && (m.fastSlope ?? 0) > 0;
  const sell = m.sepAtr < 0 && m.close < m.emaSlow && (m.fastSlope ?? 0) < 0;
  if (!buy && !sell) { sig.rejectionReasons.push('NO_TREND_ALIGNMENT'); return sig; }
  const side = buy ? 'BUY' : 'SELL';
  const score = side === 'BUY' ? scores.buyScore : scores.sellScore;
  Object.assign(sig, makePlan(m, side, cfg, cfg.risk.atrStopMult * m.atr, spec), {
    side, score, confirmation: 'CONFIRMED',
    invalidation: side === 'BUY' ? `close back below EMA${cfg.emaSlow} or EMA${cfg.emaFast} crosses down` : `close back above EMA${cfg.emaSlow} or EMA${cfg.emaFast} crosses up`,
    evidence: [`EMA${cfg.emaFast} ${buy ? 'above' : 'below'} EMA${cfg.emaSlow} by ${Math.abs(m.sepAtr).toFixed(2)} ATR`, `fast slope ${m.fastSlope.toFixed(4)}/bar`, `price ${side === 'BUY' ? 'above' : 'below'} EMA${cfg.emaSlow}`],
  });
  if (score === null || score < sc.minScore) { sig.side = 'WAIT'; sig.rejectionReasons.push(`SCORE_BELOW_MINIMUM_${sc.minScore}`); }
  return sig;
}

function evaluateMomentumAt(ctx, i, m, scores, spec) {
  const cfg = ctx.cfg, sc = cfg.strategies.momentum;
  const sig = baseSignal('momentum', m, scores);
  if (!sc.enabled) { sig.rejectionReasons.push('STRATEGY_DISABLED'); return sig; }
  if (m.rsi === null || m.macdHist === null || m.rocAtr === null || !m.atr) { sig.rejectionReasons.push('INSUFFICIENT_INDICATOR_DATA'); return sig; }
  const buy = m.rsi >= sc.rsiLongMin && m.macdHist > 0 && m.rocAtr >= sc.rocMinAtr;
  const sell = m.rsi <= sc.rsiShortMax && m.macdHist < 0 && m.rocAtr <= -sc.rocMinAtr;
  if (!buy && !sell) { sig.rejectionReasons.push('MOMENTUM_NOT_ALIGNED'); return sig; }
  /* Exhaustion needs a climax, not RSI saturation alone: persistent trends
     legitimately hold RSI in the 70s/80s, so both extremes must coincide. */
  if (buy && m.rsi >= sc.rsiExhaustLong && m.rocAtr >= sc.rocExhaustAtr) { sig.rejectionReasons.push('MOMENTUM_EXHAUSTION_LONG'); sig.evidence.push(`RSI ${m.rsi.toFixed(1)} with climax ROC ${m.rocAtr.toFixed(2)} ATR`); return sig; }
  if (sell && m.rsi <= sc.rsiExhaustShort && m.rocAtr <= -sc.rocExhaustAtr) { sig.rejectionReasons.push('MOMENTUM_EXHAUSTION_SHORT'); sig.evidence.push(`RSI ${m.rsi.toFixed(1)} with climax ROC ${m.rocAtr.toFixed(2)} ATR`); return sig; }
  const side = buy ? 'BUY' : 'SELL';
  const score = side === 'BUY' ? scores.buyScore : scores.sellScore;
  Object.assign(sig, makePlan(m, side, cfg, cfg.risk.atrStopMult * m.atr, spec), {
    side, score, confirmation: 'CONFIRMED',
    invalidation: side === 'BUY' ? 'RSI falls below 45 or MACD histogram turns negative' : 'RSI rises above 55 or MACD histogram turns positive',
    evidence: [`RSI ${m.rsi.toFixed(1)}`, `MACD histogram ${m.macdHist.toFixed(4)}`, `${cfg.strategies.momentum.rocBars}-bar ROC ${m.rocAtr.toFixed(2)} ATR`],
  });
  if (score === null || score < sc.minScore) { sig.side = 'WAIT'; sig.rejectionReasons.push(`SCORE_BELOW_MINIMUM_${sc.minScore}`); }
  return sig;
}

function evaluateBreakoutAt(ctx, i, m, scores, spec) {
  const cfg = ctx.cfg, sc = cfg.strategies.breakout;
  const sig = baseSignal('breakout', m, scores);
  if (!sc.enabled) { sig.rejectionReasons.push('STRATEGY_DISABLED'); return sig; }
  if (!m.breakSide || m.breakBarsAgo !== 0 || m.breakBeyondAtr === null || m.breakBeyondAtr < sc.minBreakAtr) {
    sig.rejectionReasons.push('NO_FRESH_BREAK_ON_LAST_CLOSED_BAR'); return sig;
  }
  if (m.volRatio !== null && m.volRatio < 0.8) { sig.rejectionReasons.push('BREAKOUT_VOLUME_UNCONFIRMED'); sig.evidence.push(`volume ratio ${m.volRatio.toFixed(2)} below 0.8`); return sig; }
  const side = m.breakSide;
  const score = side === 'BUY' ? scores.buyScore : scores.sellScore;
  Object.assign(sig, makePlan(m, side, cfg, cfg.risk.atrStopMult * m.atr, spec), {
    side, score, confirmation: 'CONFIRMED',
    entryZone: side === 'BUY' ? [roundLevel(m.donchianHigh, spec), roundLevel(m.close, spec)] : [roundLevel(m.close, spec), roundLevel(m.donchianLow, spec)],
    invalidation: side === 'BUY' ? `close back below prior ${cfg.donchianLookback}-bar high ${m.donchianHigh}` : `close back above prior ${cfg.donchianLookback}-bar low ${m.donchianLow}`,
    evidence: [`close beyond prior ${cfg.donchianLookback}-bar ${side === 'BUY' ? 'high' : 'low'} by ${m.breakBeyondAtr.toFixed(2)} ATR on the last closed bar`, ...(m.volRatio !== null ? [`volume ratio ${m.volRatio.toFixed(2)}`] : ['volume not verified — recorded, not assumed'])],
  });
  if (score === null || score < sc.minScore) { sig.side = 'WAIT'; sig.rejectionReasons.push(`SCORE_BELOW_MINIMUM_${sc.minScore}`); }
  return sig;
}

function evaluateMeanReversionAt(ctx, i, m, scores, spec) {
  const cfg = ctx.cfg, sc = cfg.strategies.meanReversion;
  const sig = baseSignal('mean-reversion', m, scores);
  if (!sc.enabled) { sig.rejectionReasons.push('STRATEGY_DISABLED_BY_DEFAULT', 'ENABLE_AFTER_OOS_VALIDATION_REVIEW'); return sig; }
  if (m.emaSlow === null || !m.atr || m.rsi === null) { sig.rejectionReasons.push('INSUFFICIENT_INDICATOR_DATA'); return sig; }
  const devAtr = (m.close - m.emaSlow) / m.atr;
  const bullishCandle = m.close > m.open || m.close > ctx.closes[i - 1];
  const bearishCandle = m.close < m.open || m.close < ctx.closes[i - 1];
  let side = null;
  if (devAtr <= -sc.deviationAtr && m.rsi <= sc.rsiBuyMax && bullishCandle) side = 'BUY';
  else if (devAtr >= sc.deviationAtr && m.rsi >= sc.rsiSellMin && bearishCandle) side = 'SELL';
  if (!side) { sig.rejectionReasons.push('NO_STRETCH_WITH_CONFIRMATION'); sig.evidence.push(`deviation ${devAtr.toFixed(2)} ATR from EMA${cfg.emaSlow}, RSI ${m.rsi.toFixed(1)}`); return sig; }
  const stopDist = cfg.risk.atrStopMult * m.atr;
  const meanDist = Math.abs(m.emaSlow - m.close);
  const plan = makePlan(m, side, cfg, stopDist, spec);
  const rrToMean = stopDist > 0 ? meanDist / stopDist : 0;
  Object.assign(sig, plan, {
    side, score: side === 'BUY' ? scores.buyScore : scores.sellScore, confirmation: 'CONFIRMED', riskReward: r6(rrToMean),
    takeProfits: [roundLevel(m.emaSlow, spec)],
    invalidation: side === 'BUY' ? 'deviation keeps extending against the entry or RSI confirmation fails' : 'deviation keeps extending against the entry or RSI confirmation fails',
    evidence: [`close ${Math.abs(devAtr).toFixed(2)} ATR ${devAtr < 0 ? 'below' : 'above'} EMA${cfg.emaSlow}`, `RSI ${m.rsi.toFixed(1)}`, 'confirmation candle on last closed bar'],
  });
  if (rrToMean < cfg.risk.minRR) { sig.side = 'WAIT'; sig.rejectionReasons.push('INSUFFICIENT_RR_TO_MEAN'); }
  else if (sig.score === null || sig.score < sc.minScore) { sig.side = 'WAIT'; sig.rejectionReasons.push(`SCORE_BELOW_MINIMUM_${sc.minScore}`); }
  return sig;
}

function evaluateGridAt(ctx, i, m, scores, spec) {
  const cfg = ctx.cfg, sc = cfg.strategies.grid;
  const sig = baseSignal('grid', m, scores);
  if (!sc.enabled) { sig.rejectionReasons.push('GRID_DISABLED_BY_DEFAULT'); return sig; }
  if (!m.atr) { sig.rejectionReasons.push('INSUFFICIENT_INDICATOR_DATA'); return sig; }
  const step = sc.stepAtr * m.atr;
  const levels = [];
  for (let k = -sc.levels; k <= sc.levels; k++) levels.push(roundLevel(m.close + k * step, spec));
  sig.evidence.push(`fixed-step grid, step ${sc.stepAtr} ATR, ${2 * sc.levels + 1} levels, NO size escalation (martingale prohibited)`);
  sig.rejectionReasons.push('GRID_IS_RANGE_BRACKET_NOT_DIRECTIONAL_SIGNAL');
  sig.gridLevels = levels; sig.gridStep = r6(step);
  sig.invalidation = 'range break beyond the configured grid span';
  return sig;
}

const EVALUATORS = {
  'trend-following': evaluateTrendAt,
  momentum: evaluateMomentumAt,
  breakout: evaluateBreakoutAt,
  'mean-reversion': evaluateMeanReversionAt,
  grid: evaluateGridAt,
};

/** Pairs (statistical) evaluation on two aligned closed series. Long/short legs are stated, never netted silently. */
export function evaluatePairsMarket({ symbolA = null, symbolB = null, candlesA = null, candlesB = null, timeframe = null, source = null, config = undefined, spec = null } = {}) {
  const cfg = config && config.strategies ? config : validateUniversalConfig(config || {});
  const sc = cfg.strategies.pairs;
  const base = {
    strategyId: 'pairs', side: 'WAIT', instrument: symbolA && symbolB ? `${symbolA}/${symbolB}` : null, timeframe,
    score: 0, buyScore: null, sellScore: null, evidence: [], confirmation: 'NONE', marketRegime: 'UNCERTAIN',
    entry: null, entryZone: null, stopLoss: null, takeProfits: [], riskReward: null, invalidation: null,
    createdAt: null, expiryBars: null, rejectionReasons: [], dataSource: source, freshness: null, legs: null, zScore: null,
  };
  if (!sc.enabled) { base.rejectionReasons.push('STRATEGY_DISABLED_BY_DEFAULT'); return base; }
  const a = normalizeUniversalCandles(candlesA || []), b = normalizeUniversalCandles(candlesB || []);
  if (a.error || b.error) { base.rejectionReasons.push(`PAIR_DATA_INVALID: ${a.error || b.error}`); return base; }
  const mapB = new Map(b.candles.map((c) => [c.time, c.close]));
  const pairs = [];
  for (const c of a.candles) if (mapB.has(c.time) && c.close > 0 && mapB.get(c.time) > 0) pairs.push({ time: c.time, spread: Math.log(c.close / mapB.get(c.time)) });
  if (pairs.length < sc.lookback + 1) { base.rejectionReasons.push('INSUFFICIENT_ALIGNED_PAIR_HISTORY'); return base; }
  const last = pairs[pairs.length - 1];
  const window = pairs.slice(-sc.lookback - 1, -1).map((p) => p.spread);
  const mean = window.reduce((s, v) => s + v, 0) / window.length;
  const sd = Math.sqrt(window.reduce((s, v) => s + (v - mean) ** 2, 0) / window.length);
  base.createdAt = last.time;
  if (!(sd > 0)) { base.rejectionReasons.push('ZERO_SPREAD_VARIANCE'); return base; }
  const z = (last.spread - mean) / sd;
  base.zScore = r6(z); base.entry = roundLevel(last.spread, spec);
  base.evidence.push(`log-ratio spread z ${z.toFixed(2)} over ${sc.lookback}-bar mean/std (each leg's own history only)`);
  base.legs = { long: null, short: null };
  if (z <= -sc.zEntry) {
    base.side = 'BUY'; base.confirmation = 'CONFIRMED';
    base.score = Math.round(Math.min(100, Math.abs(z) / sc.zEntry * 70));
    base.legs = { long: symbolA, short: symbolB };
    base.stopLoss = roundLevel(mean - sc.zStop * sd, spec);
    base.takeProfits = [roundLevel(mean + sc.zExit * sd, spec), roundLevel(mean, spec)];
    base.riskReward = r6(((mean + sc.zExit * sd) - last.spread) / Math.max(1e-12, last.spread - (mean - sc.zStop * sd)));
    base.invalidation = `spread z beyond -${sc.zStop} (thesis failing, not averaged down)`;
    base.evidence.push(`LONG ${symbolA} / SHORT ${symbolB} spread`);
  } else if (z >= sc.zEntry) {
    base.side = 'SELL'; base.confirmation = 'CONFIRMED';
    base.score = Math.round(Math.min(100, Math.abs(z) / sc.zEntry * 70));
    base.legs = { long: symbolB, short: symbolA };
    base.stopLoss = roundLevel(mean + sc.zStop * sd, spec);
    base.takeProfits = [roundLevel(mean - sc.zExit * sd, spec), roundLevel(mean, spec)];
    base.riskReward = r6((last.spread - (mean - sc.zExit * sd)) / Math.max(1e-12, (mean + sc.zStop * sd) - last.spread));
    base.invalidation = `spread z beyond +${sc.zStop} (thesis failing, not averaged down)`;
    base.evidence.push(`LONG ${symbolB} / SHORT ${symbolA} spread`);
  } else {
    base.rejectionReasons.push(`Z_SCORE_INSIDE_ENTRY_BAND_${sc.zEntry}`);
  }
  return base;
}

function evaluateAllAt(ctx, i, spec) {
  const cfg = ctx.cfg, m = ctx.metricsAt(i);
  const regimeInfo = classifyRegimeAt(ctx, i);
  const scores = scoreComponentsAt(ctx, i, m);
  const strategies = [];
  for (const id of UNIVERSAL_STRATEGIES) {
    if (id === 'pairs') continue;
    const sig = EVALUATORS[id](ctx, i, m, scores, spec);
    sig.marketRegime = regimeInfo.regime;
    strategies.push(sig);
  }
  return { m, regimeInfo, scores, strategies };
}

function autoSelect({ strategies, regime, scores, cfg }) {
  const suitable = new Set(REGIME_STRATEGIES[regime] || []);
  const candidates = strategies.filter((s) => s.side !== 'WAIT' && s.score >= cfg.auto.minSignalScore && suitable.has(s.strategyId));
  const rejected = [];
  for (const s of strategies) {
    if (s.side === 'WAIT') continue;
    if (!suitable.has(s.strategyId)) rejected.push(`${s.strategyId}:REGIME_UNSUITABLE_${regime}`);
    else if (s.score < cfg.auto.minSignalScore) rejected.push(`${s.strategyId}:SCORE_BELOW_AUTO_MINIMUM`);
  }
  if (!candidates.length) return { selected: null, rejected };
  candidates.sort((x, y) => y.score - x.score);
  const top = candidates[0];
  const rival = candidates.find((s) => s.side !== top.side);
  if (rival && top.score - rival.score < cfg.auto.minScoreGap) {
    rejected.push('CONFLICTING_STRATEGIES_WITHIN_SCORE_GAP');
    return { selected: null, rejected };
  }
  return { selected: { ...top, strategyId: top.strategyId }, rejected };
}

/**
 * Evaluate the universal matrix on the last closed bar.
 * Input: {symbol, timeframe, candles, forming?, source, fetchedAt?, nowSec?,
 *         config?, spec?, spread?, htfCandles?, pairCandles?{symbol,candles}}
 * `spec` (instrument-specific, never assumed): {digits?, tickSize?, pipSize?,
 *         minVolume?, volumeStep?, maxSpread?}
 * Returns a WAIT-safe evaluation object; invalid/insufficient/stale data
 * yields side WAIT with exact rejectionReasons — never fabricated levels.
 */
export function evaluateUniversalMarket(input = {}) {
  const cfg = input.config && input.config.strategies ? input.config : validateUniversalConfig(input.config || {});
  const { symbol = null, timeframe = null, source = null, spec = null } = input;
  const prep = prepareUniversalContext(input.candles || [], cfg);
  const tfSec = TREND_TIMEFRAME_SECONDS[timeframe] || null;
  const waitBase = (extra = {}) => ({
    status: 'INSUFFICIENT', side: 'WAIT', strategyId: null, instrument: symbol, timeframe,
    marketRegime: 'UNCERTAIN', buyScore: null, sellScore: null, scores: null,
    signal: null, strategies: [], pairs: null, evidence: [], rejectionReasons: [],
    dataSource: source, freshness: null, session: null, htf: [], createdAt: null, ...extra,
  });
  if (prep.error) return waitBase({ status: 'ERROR', rejectionReasons: [`INVALID_CANDLES: ${prep.error}`] });
  const { ctx } = prep;
  const n = ctx.candles.length;
  if (n < ctx.minBars) return waitBase({ rejectionReasons: [`INSUFFICIENT_DATA: ${n} closed candles, need at least ${ctx.minBars} for this configuration`] });
  const lastIdx = n - 1;
  const lastCloseTime = ctx.candles[lastIdx].time + (tfSec || 0);
  const nowSec = fin(input.nowSec) ? input.nowSec : lastCloseTime;
  const ageSec = fin(nowSec) && tfSec ? Math.max(0, nowSec - lastCloseTime) : null;
  const stale = ageSec !== null && tfSec && ageSec > cfg.freshness.maxAgeTfMultiple * tfSec;
  const { m, regimeInfo, scores, strategies } = evaluateAllAt(ctx, lastIdx, spec);
  const spreadTooWide = fin(input.spread) && spec && fin(spec.maxSpread) && input.spread > spec.maxSpread;
  if (input.forming) strategies.forEach((s) => s.evidence.push('forming candle present — excluded from confirmation by design'));
  const auto = autoSelect({ strategies, regime: regimeInfo.regime, scores, cfg });
  let pairs = null;
  if (input.pairCandles) {
    pairs = evaluatePairsMarket({ symbolA: symbol, symbolB: input.pairCandles.symbol || null, candlesA: ctx.candles, candlesB: input.pairCandles.candles, timeframe, source, config: cfg, spec });
  }
  const rejectionReasons = [...auto.rejected];
  if (stale) rejectionReasons.unshift('STALE_DATA');
  if (spreadTooWide) rejectionReasons.unshift('SPREAD_TOO_WIDE_FOR_INSTRUMENT');
  let selected = auto.selected;
  if (stale || spreadTooWide) selected = null;
  const signal = selected ? { ...selected } : null;
  if (signal) {
    signal.instrument = symbol; signal.timeframe = timeframe; signal.dataSource = source;
    signal.marketRegime = regimeInfo.regime;
    signal.freshness = { lastClosedAt: lastCloseTime, ageSec, stale: false, timeframeSeconds: tfSec };
    signal.expiryBars = 10;
  }
  for (const s of strategies) { s.instrument = symbol; s.timeframe = timeframe; s.dataSource = source; s.freshness = { lastClosedAt: lastCloseTime, ageSec, stale, timeframeSeconds: tfSec }; s.expiryBars = 10; }
  const htf = [];
  if (input.htfCandles && typeof input.htfCandles === 'object') {
    for (const [tf, candles] of Object.entries(input.htfCandles)) {
      const p = prepareUniversalContext(candles || [], cfg);
      if (p.error || !p.ctx || p.ctx.candles.length < cfg.emaSlow) { htf.push({ timeframe: tf, direction: 'UNAVAILABLE' }); continue; }
      const mm = p.ctx.metricsAt(p.ctx.candles.length - 1);
      htf.push({ timeframe: tf, direction: mm.emaFast !== null && mm.emaSlow !== null ? (mm.emaFast > mm.emaSlow ? 'UP' : mm.emaFast < mm.emaSlow ? 'DOWN' : 'NEUTRAL') : 'UNAVAILABLE' });
    }
  }
  return {
    status: stale ? 'STALE' : 'READY',
    side: signal ? signal.side : 'WAIT',
    strategyId: signal ? signal.strategyId : null,
    instrument: symbol, timeframe,
    marketRegime: regimeInfo.regime,
    regimeEvidence: regimeInfo.evidence,
    metrics: { adx: r6(m.adx), atr: r6(m.atr), rsi: r6(m.rsi), sepAtr: r6(m.sepAtr), atrRatio: r6(m.atrRatio), volRatio: r6(m.volRatio), efficiency: r6(m.efficiency), structure: m.structure.label },
    buyScore: scores.buyScore, sellScore: scores.sellScore, scores,
    signal,
    strategies,
    pairs,
    evidence: signal ? signal.evidence : [],
    rejectionReasons,
    dataSource: source,
    freshness: { lastClosedAt: lastCloseTime, ageSec, stale, timeframeSeconds: tfSec, closedBars: n, formingExcluded: Boolean(input.forming) },
    session: sessionContext(ctx.candles),
    volume: volumeContext(ctx.candles),
    htf,
    createdAt: m.time,
  };
}

/** Dedupe key: identical (instrument, timeframe, last closed candle, strategy, config) ⇒ identical evaluation inputs. */
export function universalSignalKey({ symbol = '', timeframe = '', lastClosedAt = null, strategyId = 'AUTO', config = undefined } = {}) {
  const cfg = config && config.strategies ? config : validateUniversalConfig(config || {});
  return ['universal-v1', symbol, timeframe, lastClosedAt, strategyId, cfg.emaFast, cfg.emaSlow, cfg.atrPeriod, cfg.adxPeriod].join('|');
}

/**
 * Batch scan helper for a backend worker: evaluates each input independently,
 * dedupes identical signal keys, and sorts actionable signals by score.
 * Bounded concurrency / retry / rate-limiting belong to the calling worker
 * (the existing snipersignalworker pattern) — this core never fetches.
 */
export function scanUniversalEvaluations(inputs) {
  const seen = new Set(), out = [];
  for (const input of Array.isArray(inputs) ? inputs : []) {
    let ev;
    try { ev = evaluateUniversalMarket(input); } catch (e) { out.push({ instrument: input?.symbol || null, timeframe: input?.timeframe || null, status: 'ERROR', side: 'WAIT', rejectionReasons: [String(e?.message || e)] }); continue; }
    const key = universalSignalKey({ symbol: ev.instrument || '', timeframe: ev.timeframe || '', lastClosedAt: ev.freshness?.lastClosedAt ?? null, strategyId: ev.strategyId || 'WAIT', config: input.config });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...ev, dedupeKey: key });
  }
  out.sort((a, b) => ((b.signal?.score ?? -1) - (a.signal?.score ?? -1)));
  return out;
}

/**
 * Execution preflight — NOT an authorization path. Pure checklist over the
 * caller's verified account/quote/risk evidence. Always returns
 * `executionAuthorized: false`. Real mode is always blocked in this phase.
 */
export function executionReadiness({ signal = null, account = null, quote = null, risk = null, nowSec = null } = {}) {
  const checks = [];
  const deny = (code, detail) => checks.push({ code, ok: false, detail });
  const pass = (code) => checks.push({ code, ok: true, detail: '' });
  if (!signal || signal.side === 'WAIT') deny('NO_ACTIONABLE_SIGNAL', 'signal is WAIT or missing');
  else pass('SIGNAL_ACTIONABLE');
  if (!account || account.authenticated !== true) deny('BROKER_AUTH_REQUIRED', 'no authenticated broker account evidence');
  else pass('BROKER_AUTHENTICATED');
  const mode = account?.mode;
  if (mode !== 'DEMO' && mode !== 'REAL') deny('ACCOUNT_MODE_NOT_EXPLICIT', 'demo vs real must be explicit per account');
  else if (mode === 'REAL') deny('REAL_TRADING_NOT_ACTIVATED', 'Phase 4 locked: real-money activation requires separate owner acceptance');
  else pass('DEMO_MODE_EXPLICIT');
  if (!account?.identity?.accountId || !account?.identity?.server) deny('ACCOUNT_IDENTITY_UNVERIFIED', 'account id/server missing — fail closed');
  else pass('ACCOUNT_IDENTITY_PRESENT');
  if (!(fin(account?.balance) && account.balance > 0)) deny('BALANCE_UNVERIFIED', 'balance missing or non-positive');
  else pass('BALANCE_VERIFIED');
  if (!quote || !fin(quote.bid) || !fin(quote.ask)) deny('LIVE_QUOTE_REQUIRED', 'verified bid/ask quote required for execution validation');
  else if (fin(nowSec) && fin(quote.observedAtSec) && nowSec - quote.observedAtSec > 10) deny('QUOTE_STALE', 'quote older than 10 seconds');
  else pass('QUOTE_PRESENT');
  if (fin(quote?.spread) && fin(risk?.maxSpread) && quote.spread > risk.maxSpread) deny('SPREAD_TOO_WIDE', `spread ${quote.spread} exceeds maximum ${risk.maxSpread}`);
  else if (fin(quote?.spread)) pass('SPREAD_WITHIN_LIMIT');
  if (risk?.dailyLossBreached === true) deny('DAILY_LOSS_LIMIT_REACHED', 'daily loss limit reached');
  else if (risk?.drawdownBreached === true) deny('MAX_DRAWDOWN_REACHED', 'maximum drawdown reached');
  else pass('RISK_LIMITS_NOT_BREACHED');
  if (risk?.emergencyStop === true) deny('EMERGENCY_STOP_ACTIVE', 'emergency stop is active');
  else pass('EMERGENCY_STOP_CLEAR');
  const blockedReasons = checks.filter((c) => !c.ok).map((c) => c.code);
  return {
    executionAuthorized: false,
    eligibleForGatewayPreview: blockedReasons.length === 0,
    note: 'Preflight only. Preview/eligibility never authorizes submission; the existing centralized gateway remains the sole order path.',
    mode: mode || null,
    checks, blockedReasons,
  };
}

/* ---------------- Historical simulation (no look-ahead) ---------------- */

function simMetrics(trades, pipSize, cfg) {
  const net = trades.map((t) => t.netPrice);
  let cum = 0, peak = 0, maxDd = 0;
  for (const v of net) { cum += v; peak = Math.max(peak, cum); maxDd = Math.max(maxDd, peak - cum); }
  const wins = trades.filter((t) => t.netPrice > 0), losses = trades.filter((t) => t.netPrice <= 0);
  const grossWin = wins.reduce((s, t) => s + t.netPrice, 0), grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPrice, 0));
  const toPips = (v) => (pipSize ? r6(v / pipSize) : r6(v));
  return {
    trades: trades.length, wins: wins.length, losses: losses.length,
    winRatePct: trades.length ? r6(100 * wins.length / trades.length) : null,
    profitFactor: grossLoss > 0 ? r6(grossWin / grossLoss) : null,
    netPrice: r6(net.reduce((s, v) => s + v, 0)),
    netPips: pipSize ? toPips(net.reduce((s, v) => s + v, 0)) : null,
    expectancyPrice: trades.length ? r6(net.reduce((s, v) => s + v, 0) / trades.length) : null,
    avgR: trades.length ? r6(trades.reduce((s, t) => s + t.rMultiple, 0) / trades.length) : null,
    maxDrawdownPrice: r6(maxDd),
    maxDrawdownPips: pipSize ? toPips(maxDd) : null,
    totalCostsPips: r6(trades.length * (cfg.costs.spreadPips + cfg.costs.commissionPips + cfg.costs.slippagePips)),
  };
}

/**
 * Chronological simulation of one strategy (or AUTO selection) on closed
 * candles: signal at bar i (data ≤ i only), entry at bar i+1 open, SL/TP from
 * the signal's plan, SL-first on same-bar ties, one position at a time,
 * costs deducted once per round trip. Pure: identical inputs ⇒ identical
 * output (refresh-safe, no double counting).
 */
export function simulateUniversalHistory({ candles: input, config = undefined, strategyId = 'AUTO', pipSize = null, spec = null, symbol = null, timeframe = null } = {}) {
  const cfg = config && config.strategies ? config : validateUniversalConfig(config || {});
  const prep = prepareUniversalContext(input || [], cfg);
  const empty = { strategyId, symbol, timeframe, trades: [], metrics: null, rejectionReasons: [] };
  if (prep.error) return { ...empty, rejectionReasons: [`INVALID_CANDLES: ${prep.error}`] };
  const { ctx } = prep;
  const n = ctx.candles.length;
  if (n < ctx.minBars + 2) return { ...empty, rejectionReasons: [`INSUFFICIENT_DATA: ${n} bars`] };
  if (strategyId === 'pairs' || strategyId === 'grid') return { ...empty, rejectionReasons: [`SIMULATION_NOT_DIRECTIONAL_FOR_${strategyId.toUpperCase()}`] };
  let validity = pipSize;
  if (validity === null || validity === undefined) validity = spec && fin(spec.pipSize) ? spec.pipSize : (spec && Number.isInteger(spec.digits) ? pipSizeForDigits(spec.digits) : null);
  if (validity !== null && !(fin(validity) && validity > 0)) validity = null;
  const costPerTrade = (cfg.costs.spreadPips + cfg.costs.commissionPips + cfg.costs.slippagePips) * (validity || 0);
  const trades = [];
  let pos = null, pending = null;
  const pickSignal = (i) => {
    const { strategies } = evaluateAllAt(ctx, i, spec);
    const regime = classifyRegimeAt(ctx, i).regime;
    if (strategyId === 'AUTO') {
      const auto = autoSelect({ strategies, regime, scores: null, cfg });
      return auto.selected;
    }
    const s = strategies.find((x) => x.strategyId === strategyId);
    return s && s.side !== 'WAIT' ? s : null;
  };
  for (let i = ctx.warmup; i < n; i++) {
    const bar = ctx.candles[i];
    if (pos) {
      const hitSL = pos.side === 'BUY' ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss;
      const tp = pos.takeProfits[0];
      const hitTP = pos.side === 'BUY' ? bar.high >= tp : bar.low <= tp;
      if (hitSL || hitTP) {
        const exitPrice = hitSL ? pos.stopLoss : tp;
        const gross = pos.side === 'BUY' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
        trades.push({
          strategyId: pos.strategyId, side: pos.side, signalIndex: pos.signalIndex, entryIndex: pos.entryIndex, exitIndex: i,
          entryPrice: pos.entryPrice, exitPrice: r6(exitPrice), exitReason: hitSL ? 'STOP_LOSS' : 'TAKE_PROFIT',
          grossPrice: r6(gross), netPrice: r6(gross - costPerTrade), rMultiple: r6((gross - costPerTrade) / pos.riskDistance),
          signalTime: ctx.candles[pos.signalIndex].time, entryTime: bar.time,
        });
        pos = null;
      }
    }
    if (!pos && !pending) {
      const sig = pickSignal(i);
      if (sig && i + 1 < n) pending = { ...sig, signalIndex: i };
      continue;
    }
    if (!pos && pending && i === pending.signalIndex + 1) {
      const riskDistance = Math.abs(pending.entry - pending.stopLoss);
      if (riskDistance > 0 && pending.stopLoss !== null) {
        pos = { ...pending, entryPrice: ctx.candles[i].open, entryIndex: i, riskDistance };
      }
      pending = null;
    }
  }
  return { strategyId, symbol, timeframe, trades, metrics: simMetrics(trades, validity, cfg), rejectionReasons: [], pipSize: validity, simulated: true, note: 'Simulated fills at next-bar open; not broker performance.' };
}

/**
 * Fixed-rule holdout split (no parameter fitting is performed — the engine is
 * a fixed rule set, so "walk-forward" here means evaluating the identical
 * rules on a later segment with its own warmup and reporting both segments
 * separately, never blending them into one claim).
 */
export function walkForwardUniversalHistory({ candles: input, config = undefined, strategyId = 'AUTO', pipSize = null, spec = null, symbol = null, timeframe = null, splitRatio = 0.7 } = {}) {
  const cfg = config && config.strategies ? config : validateUniversalConfig(config || {});
  if (!fin(splitRatio) || splitRatio <= 0.1 || splitRatio >= 0.9) throw new TypeError('INVALID_UNIVERSAL_CONFIG: splitRatio must be between 0.1 and 0.9');
  const norm = normalizeUniversalCandles(input || []);
  if (norm.error) return { error: norm.error, inSample: null, outOfSample: null };
  const cut = Math.floor(norm.candles.length * splitRatio);
  const inSample = simulateUniversalHistory({ candles: norm.candles.slice(0, cut), config: cfg, strategyId, pipSize, spec, symbol, timeframe });
  const outOfSample = simulateUniversalHistory({ candles: norm.candles.slice(cut), config: cfg, strategyId, pipSize, spec, symbol, timeframe });
  return {
    splitRatio, splitIndex: cut,
    splitTime: norm.candles[cut]?.time ?? null,
    inSample, outOfSample,
    note: 'Fixed rules, no fitting. The out-of-sample segment is evaluated independently; simulated results are not evidence of live profitability.',
  };
}
