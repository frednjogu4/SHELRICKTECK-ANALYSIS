/**
 * Moving-average crossover intelligence (analysis only, educational simulation).
 *
 * One reusable calculation core for the configurable fast/slow MA monitor used by
 * the Market Command Centre dashboard and the Chart Desk overlay: aligned fast/slow
 * series (EMA 9 / EMA 21 by default, SMA optional), slopes, separation (raw and
 * ATR-relative), trend state, a composite sideways classification, confirmed vs
 * developing (intrabar) crossover signals, and a transparent historical simulation
 * with costs, a follow-through definition of false signals, and drawdown.
 *
 * Relationship to the existing engines (no duplication):
 * - `indicators.js` supplies the EMA convention (SMA seed, k = 2/(n+1)) and
 * - `trendcore.js` supplies series alignment/SMA and remains the gated scanner
 *   signal engine (MTF/MACD/structure/RR plans) — this module never decides a
 *   scanner direction.
 * - `mastrategy.js` is the fixed EMA 20/50 persistent evidence state; this module
 *   is the configurable-period monitor with history that the dashboard needs.
 *
 * Rules that keep the numbers honest:
 * - Signals are evaluated on CLOSED candles only. A still-forming bar can only
 *   ever produce a `developing` (unconfirmed) reading, never a confirmed signal.
 * - No look-ahead: a crossover on bar i is entered at bar i+1's open in the
 *   simulation, and every classification uses bars up to i only.
 * - A losing simulated trade is NOT automatically a false signal. False means
 *   the follow-through test failed (adverse excursion reached its ATR threshold
 *   before favourable excursion reached its own, within the horizon) — see
 *   `falseSignal` in the config and the simulation output.
 * - Pips are instrument-aware: all pip results use the caller-supplied `pipSize`
 *   for the selected instrument. Nothing here assumes a Gold pip value.
 * - Prices in/out are plain numbers; costs are configured in pips and deducted
 *   once per round trip from gross pips.
 *
 * This module fetches nothing, sends nothing and places no orders.
 */
import { emaSeries } from './indicators.js';
import { wilder } from './indicators.ext.js';
import { alignSeries, smaSeries } from './trendcore.js';

const fin = v => typeof v === 'number' && Number.isFinite(v);
const clamp01 = v => Math.min(1, Math.max(0, v));

export const MA_CROSSOVER_DEFAULTS = Object.freeze({
  method: 'EMA',
  fastPeriod: 9,
  slowPeriod: 21,
  atrPeriod: 14,
  adxPeriod: 14,
  slopeBars: 3,
  filters: Object.freeze({
    sideways: true,
    adx: true,
    separation: true,
    slope: true,
    repeatedCrossovers: true,
    priceSide: true,
  }),
  sideways: Object.freeze({
    adxMax: 20,
    minSeparationAtr: 0.25,
    maxSlopeAtrPerBar: 0.15,
    lookbackBars: 20,
    maxCrossovers: 3,
  }),
  falseSignal: Object.freeze({
    horizonBars: 10,
    favorableAtr: 0.5,
    adverseAtr: 1.0,
  }),
  costs: Object.freeze({
    spreadPips: 0,
    commissionPips: 0,
    slippagePips: 0,
  }),
});

const FILTER_KEYS = ['sideways', 'adx', 'separation', 'slope', 'repeatedCrossovers', 'priceSide'];
const SIDEWAYS_KEYS = ['adxMax', 'minSeparationAtr', 'maxSlopeAtrPerBar', 'lookbackBars', 'maxCrossovers'];
const FALSE_KEYS = ['horizonBars', 'favorableAtr', 'adverseAtr'];
const COST_KEYS = ['spreadPips', 'commissionPips', 'slippagePips'];
const TOP_KEYS = ['method', 'fastPeriod', 'slowPeriod', 'atrPeriod', 'adxPeriod', 'slopeBars', 'filters', 'sideways', 'falseSignal', 'costs', 'includeHistory'];

function fail(name) { throw new Error('INVALID_MA_CONFIGURATION:' + name); }
function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function checkKeys(obj, allowed, name) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) fail(name + '.' + k);
}
function intIn(v, lo, hi, name) {
  if (!Number.isInteger(v) || v < lo || v > hi) fail(name);
  return v;
}
function numIn(v, lo, hi, name) {
  if (!fin(v) || v < lo || v > hi) fail(name);
  return v;
}

/**
 * Validate + normalise a monitor configuration. Throws
 * `INVALID_MA_CONFIGURATION:<field>` on any bad value (trendcore precedent).
 * Unknown keys are rejected so a typo can never silently disable a filter.
 */
export function validateMaConfig(input = {}) {
  if (!isObj(input)) fail('config');
  checkKeys(input, TOP_KEYS, 'config');
  const d = MA_CROSSOVER_DEFAULTS;
  const method = input.method === undefined ? d.method : input.method;
  if (method !== 'EMA' && method !== 'SMA') fail('method');
  const fastPeriod = input.fastPeriod === undefined ? d.fastPeriod : intIn(input.fastPeriod, 2, 200, 'fastPeriod');
  const slowPeriod = input.slowPeriod === undefined ? d.slowPeriod : intIn(input.slowPeriod, 3, 500, 'slowPeriod');
  if (slowPeriod <= fastPeriod) fail('slowPeriod<=fastPeriod');
  const filtersIn = input.filters === undefined ? {} : input.filters;
  if (!isObj(filtersIn)) fail('filters');
  checkKeys(filtersIn, FILTER_KEYS, 'filters');
  const filters = {};
  for (const k of FILTER_KEYS) {
    const v = filtersIn[k] === undefined ? d.filters[k] : filtersIn[k];
    if (typeof v !== 'boolean') fail('filters.' + k);
    filters[k] = v;
  }
  const swIn = input.sideways === undefined ? {} : input.sideways;
  if (!isObj(swIn)) fail('sideways');
  checkKeys(swIn, SIDEWAYS_KEYS, 'sideways');
  const sideways = {
    adxMax: swIn.adxMax === undefined ? d.sideways.adxMax : numIn(swIn.adxMax, 0, 60, 'sideways.adxMax'),
    minSeparationAtr: swIn.minSeparationAtr === undefined ? d.sideways.minSeparationAtr : numIn(swIn.minSeparationAtr, 0, 5, 'sideways.minSeparationAtr'),
    maxSlopeAtrPerBar: swIn.maxSlopeAtrPerBar === undefined ? d.sideways.maxSlopeAtrPerBar : numIn(swIn.maxSlopeAtrPerBar, 0, 1, 'sideways.maxSlopeAtrPerBar'),
    lookbackBars: swIn.lookbackBars === undefined ? d.sideways.lookbackBars : intIn(swIn.lookbackBars, 3, 500, 'sideways.lookbackBars'),
    maxCrossovers: swIn.maxCrossovers === undefined ? d.sideways.maxCrossovers : intIn(swIn.maxCrossovers, 1, 50, 'sideways.maxCrossovers'),
  };
  const fsIn = input.falseSignal === undefined ? {} : input.falseSignal;
  if (!isObj(fsIn)) fail('falseSignal');
  checkKeys(fsIn, FALSE_KEYS, 'falseSignal');
  const falseSignal = {
    horizonBars: fsIn.horizonBars === undefined ? d.falseSignal.horizonBars : intIn(fsIn.horizonBars, 1, 500, 'falseSignal.horizonBars'),
    favorableAtr: fsIn.favorableAtr === undefined ? d.falseSignal.favorableAtr : numIn(fsIn.favorableAtr, 0.01, 20, 'falseSignal.favorableAtr'),
    adverseAtr: fsIn.adverseAtr === undefined ? d.falseSignal.adverseAtr : numIn(fsIn.adverseAtr, 0.01, 20, 'falseSignal.adverseAtr'),
  };
  const cIn = input.costs === undefined ? {} : input.costs;
  if (!isObj(cIn)) fail('costs');
  checkKeys(cIn, COST_KEYS, 'costs');
  const costs = {};
  for (const k of COST_KEYS) costs[k] = cIn[k] === undefined ? d.costs[k] : numIn(cIn[k], 0, 10000, 'costs.' + k);
  const includeHistory = input.includeHistory === undefined ? true : input.includeHistory;
  if (typeof includeHistory !== 'boolean') fail('includeHistory');
  return Object.freeze({
    method, fastPeriod, slowPeriod,
    atrPeriod: input.atrPeriod === undefined ? d.atrPeriod : intIn(input.atrPeriod, 2, 100, 'atrPeriod'),
    adxPeriod: input.adxPeriod === undefined ? d.adxPeriod : intIn(input.adxPeriod, 2, 100, 'adxPeriod'),
    slopeBars: input.slopeBars === undefined ? d.slopeBars : intIn(input.slopeBars, 1, 50, 'slopeBars'),
    filters: Object.freeze(filters),
    sideways: Object.freeze(sideways),
    falseSignal: Object.freeze(falseSignal),
    costs: Object.freeze(costs),
    includeHistory,
  });
}

/**
 * Instrument pip size from a display-digit count (documented convention, used
 * only when the caller has no broker spec): forex-style precision of 3+ digits
 * uses the pipette rule (5 digits → 0.0001, JPY 3 digits → 0.01); 1–2 digit
 * instruments (gold, indices) use the last digit as one pip (0.01). Callers with
 * a real broker spec should pass that pipSize explicitly instead.
 */
export function pipSizeForDigits(digits) {
  if (!Number.isInteger(digits) || digits < 0 || digits > 10) return null;
  if (digits === 0) return 1;
  return digits >= 3 ? Math.pow(10, -(digits - 1)) : Math.pow(10, -digits);
}

export function toPips(priceDelta, pipSize) {
  if (!fin(priceDelta) || !fin(pipSize) || pipSize <= 0) return null;
  return priceDelta / pipSize;
}

/** Normalise {time|t,open|o,high|h,low|l,close|c} rows; null + reason when unusable. */
function normalizeCandles(input) {
  if (!Array.isArray(input) || !input.length) return { candles: null, reason: 'NO_CANDLES' };
  const out = [];
  let prevTime = -Infinity;
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return { candles: null, reason: 'INVALID_CANDLES' };
    const time = Number(raw.time ?? raw.t), open = Number(raw.open ?? raw.o), high = Number(raw.high ?? raw.h), low = Number(raw.low ?? raw.l), close = Number(raw.close ?? raw.c);
    if (![time, open, high, low, close].every(Number.isFinite) || time <= prevTime || open <= 0 || high <= 0 || low <= 0 || close <= 0 || high < low)
      return { candles: null, reason: 'INVALID_CANDLES' };
    prevTime = time;
    out.push({ time, open, high, low, close });
  }
  return { candles: out, reason: null };
}

/** Aligned (full-length, null-padded) moving-average series. */
export function maAlignedSeries(closes, period, method) {
  if (method === 'SMA') return smaSeries(closes, period);
  return alignSeries(emaSeries(closes, period), closes.length);
}

/**
 * Aligned Wilder ATR series with the lib convention (TR[0] = h−l, seed =
 * mean(TR[0..n−1]) at index n−1, Wilder afterwards). The last value equals
 * `atr(candles, period)` wherever that is defined.
 */
export function atrSeries(candles, period) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (!Number.isInteger(period) || period < 1 || n < period) return out;
  const trs = candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const p = candles[i - 1];
    return Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
  });
  const sm = wilder(trs, period);
  if (!sm) return out;
  for (let i = 0; i < sm.length; i++) out[period - 1 + i] = sm[i];
  return out;
}

/**
 * Aligned Wilder ADX series matching `adx()` in lib/indicators.ext.js (whose
 * DM/TR arrays start at bar 1). The last value equals `adx().adx` wherever
 * that is defined.
 */
export function adxSeries(candles, period) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (!Number.isInteger(period) || period < 1 || n < 2 * period + 1) return out;
  const plusDM = [], minusDM = [], trs = [];
  for (let i = 1; i < n; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const dn = candles[i - 1].low - candles[i].low;
    plusDM.push(up > dn && up > 0 ? up : 0);
    minusDM.push(dn > up && dn > 0 ? dn : 0);
    trs.push(Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - candles[i - 1].close), Math.abs(candles[i].low - candles[i - 1].close)));
  }
  const trS = wilder(trs, period), pS = wilder(plusDM, period), mS = wilder(minusDM, period);
  if (!trS || !pS || !mS) return out;
  const dx = trS.map((tr, i) => {
    const pdi = tr > 0 ? (100 * pS[i]) / tr : 0;
    const mdi = tr > 0 ? (100 * mS[i]) / tr : 0;
    return pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
  });
  const adxS = wilder(dx, period);
  if (!adxS) return out;
  /* Alignment: dx[j] sits at bar period+j (the first smoothed DM/TR value is at
     bar `period`), and wilder() places its first output at input index
     period−1 — so adxS[0] sits at bar 2·period−1, and the last value lands on
     the final bar, matching `adx()`. */
  for (let i = 0; i < adxS.length; i++) out[2 * period - 1 + i] = adxS[i];
  return out;
}

function slopeSeries(series, bars) {
  return series.map((v, i) => {
    if (v === null || i < bars || series[i - bars] === null) return null;
    return (v - series[i - bars]) / bars;
  });
}

function crossoverList(fast, slow) {
  const out = [];
  for (let i = 1; i < fast.length; i++) {
    const f0 = fast[i - 1], s0 = slow[i - 1], f1 = fast[i], s1 = slow[i];
    if (f0 === null || s0 === null || f1 === null || s1 === null) continue;
    if (f0 <= s0 && f1 > s1) out.push({ index: i, side: 'UP' });
    else if (f0 >= s0 && f1 < s1) out.push({ index: i, side: 'DOWN' });
  }
  return out;
}

/** Sideways sub-tests at bar i. `ranging: null` means the measure has no data yet (abstains). */
function sidewaysAt(ctx, i, cfg) {
  const { fast, slow, atr, adx, slowSlope, crossIndexes } = ctx;
  const sw = cfg.sideways, fl = cfg.filters;
  const sepAtr = atr[i] !== null && atr[i] > 0 && fast[i] !== null && slow[i] !== null
    ? Math.abs(fast[i] - slow[i]) / atr[i] : null;
  /* The slope test uses the SLOW average and acts as a GUARD, not a vote: in a
     tight range the fast slope is still large relative to ATR (ATR shrinks with
     the range), and even the slow slope peaks exactly where a sine crosses its
     mean — where crossovers happen. So a strongly trending slow slope vetoes a
     sideways classification; a flat slow slope never declares sideways alone.
     The sideways core is the unanimous agreement of ADX + separation +
     repeated crossovers (each abstaining without data / without recent crosses). */
  const slopeSlowAtr = atr[i] !== null && atr[i] > 0 && slowSlope[i] !== null
    ? Math.abs(slowSlope[i]) / atr[i] : null;
  let crossCount = 0;
  for (const ci of crossIndexes) { if (ci > i) break; if (ci > i - sw.lookbackBars) crossCount++; }
  const tests = [
    { id: 'ADX', enabled: fl.adx, ranging: adx[i] === null ? null : adx[i] <= sw.adxMax, value: adx[i] },
    { id: 'SEPARATION', enabled: fl.separation, ranging: sepAtr === null ? null : sepAtr < sw.minSeparationAtr, value: sepAtr },
    { id: 'SLOPE', enabled: fl.slope, ranging: slopeSlowAtr === null ? null : slopeSlowAtr < sw.maxSlopeAtrPerBar, value: slopeSlowAtr },
    /* No recent crossover at all is not evidence either way (abstains); the
       whipsaw evidence only exists once crosses start repeating. */
    { id: 'REPEATED_CROSSOVERS', enabled: fl.repeatedCrossovers, ranging: crossCount === 0 ? null : crossCount >= sw.maxCrossovers, value: crossCount },
  ];
  const core = tests.filter(t => t.id !== 'SLOPE' && t.enabled && t.ranging !== null);
  const slopeTest = tests.find(t => t.id === 'SLOPE');
  const slopeVeto = slopeTest.enabled && slopeTest.ranging === false;
  const sideways = fl.sideways && core.length > 0 && core.every(t => t.ranging === true) && !slopeVeto;
  return { sideways, tests, crossCount };
}

function classifyCrossover(ctx, cross, cfg) {
  const i = cross.index;
  const sw = sidewaysAt(ctx, i, cfg);
  const reasons = [];
  if (cfg.filters.sideways && sw.sideways) reasons.push('SIDEWAYS_MARKET');
  const close = ctx.candles[i].close, slowV = ctx.slow[i];
  let priceSideOk = true;
  if (cfg.filters.priceSide && slowV !== null) {
    priceSideOk = cross.side === 'UP' ? close >= slowV : close <= slowV;
    if (!priceSideOk) reasons.push(cross.side === 'UP' ? 'PRICE_BELOW_SLOW_MA' : 'PRICE_ABOVE_SLOW_MA');
  }
  return {
    index: i, time: ctx.candles[i].time, side: cross.side,
    direction: cross.side === 'UP' ? 'BUY' : 'SELL',
    sideways: sw.sideways, sidewaysTests: sw.tests, priceSideOk,
    taken: reasons.length === 0, filteredReasons: reasons,
  };
}

function buildContext(candles, cfg) {
  const closes = candles.map(c => c.close);
  const fast = maAlignedSeries(closes, cfg.fastPeriod, cfg.method);
  const slow = maAlignedSeries(closes, cfg.slowPeriod, cfg.method);
  const atr = atrSeries(candles, cfg.atrPeriod);
  const adx = adxSeries(candles, cfg.adxPeriod);
  const fastSlope = slopeSeries(fast, cfg.slopeBars);
  const slowSlope = slopeSeries(slow, cfg.slopeBars);
  const crosses = crossoverList(fast, slow);
  const ctx = { candles, closes, fast, slow, atr, adx, fastSlope, slowSlope, crossIndexes: crosses.map(c => c.index) };
  const classified = crosses.map(c => classifyCrossover(ctx, c, cfg));
  return { ctx, crosses, classified };
}

function trendRead(ctx, cfg) {
  const L = ctx.candles.length - 1;
  const f = ctx.fast[L], s = ctx.slow[L], a = ctx.atr[L];
  if (f === null || s === null) return { direction: 'FLAT', strength: null, separation: null, separationAtr: null, fastSlope: null, slowSlope: null };
  const sep = f - s;
  const direction = sep > 0 ? 'UP' : sep < 0 ? 'DOWN' : 'FLAT';
  const sepAtr = a !== null && a > 0 ? sep / a : null;
  let strength = null;
  if (sepAtr !== null && direction !== 'FLAT') {
    /* Documented formula: separation strength saturates at 2×ATR; an opposing
       fast slope discounts it (both slopes opposing halves it). */
    strength = Math.min(Math.abs(sepAtr) / 2, 1) * 100;
    const want = direction === 'UP' ? 1 : -1;
    const fs = ctx.fastSlope[L], ss = ctx.slowSlope[L];
    const oppose = v => v !== null && v !== 0 && Math.sign(v) !== want;
    if (oppose(fs) && oppose(ss)) strength *= 0.5;
    else if (oppose(fs) || oppose(ss)) strength *= 0.75;
    strength = Math.round(strength);
  }
  return { direction, strength, separation: sep, separationAtr: sepAtr, fastSlope: ctx.fastSlope[L], slowSlope: ctx.slowSlope[L] };
}

/**
 * Follow-through (false-signal) test for one taken simulated trade.
 * From the entry bar, scan forward up to horizonBars bars: the first threshold
 * reached decides — favourable excursion ≥ favourableAtr×ATR(signal) means the
 * signal worked (false=false); adverse excursion ≥ adverseAtr×ATR first means
 * it failed (false=true). On the same bar adverse wins (conservative). Neither
 * reached → null (unresolved, never guessed).
 */
function followThrough(candles, entryIndex, dir, atrAtSignal, cfg) {
  if (!fin(atrAtSignal) || atrAtSignal <= 0) return null;
  const thrF = cfg.falseSignal.favorableAtr * atrAtSignal;
  const thrA = cfg.falseSignal.adverseAtr * atrAtSignal;
  const entry = candles[entryIndex].open;
  const end = Math.min(candles.length - 1, entryIndex + cfg.falseSignal.horizonBars - 1);
  for (let j = entryIndex; j <= end; j++) {
    const c = candles[j];
    const fav = dir === 1 ? c.high - entry : entry - c.low;
    const adv = dir === 1 ? entry - c.low : c.high - entry;
    if (adv >= thrA) return true;
    if (fav >= thrF) return false;
  }
  return null;
}

/** A stable identity for a simulation run: identical inputs always produce the same key (refresh-safe dedupe). */
export function maSimulationKey({ symbol = '', timeframe = '', candles, config, pipSize } = {}) {
  const cfg = config && config.method ? config : validateMaConfig(config || {});
  const list = Array.isArray(candles) ? candles : [];
  const first = list[0], last = list[list.length - 1];
  const tOf = c => (c ? (c.time ?? c.t ?? '') : '');
  return [symbol, timeframe, cfg.method, cfg.fastPeriod, cfg.slowPeriod, cfg.atrPeriod, cfg.adxPeriod,
    cfg.filters.sideways ? 1 : 0, cfg.filters.priceSide ? 1 : 0, fin(pipSize) ? pipSize : '',
    list.length, tOf(first), tOf(last)].join('|');
}

/**
 * Transparent historical simulation over closed candles.
 *
 * Entry: next bar's open after a taken (filter-passing) crossover. Exit: next
 * bar's open after the next taken opposite crossover; a still-open position at
 * the end is reported separately as developing/unrealized (never inside the
 * realized cumulative). One position at a time; costs (spread + commission +
 * slippage, in pips) are deducted once per round trip.
 */
export function simulateMaCrossoverHistory({ candles: input, config, pipSize } = {}) {
  const cfg = config && config.method && config.filters ? config : validateMaConfig(config || {});
  const { candles, reason } = normalizeCandles(input);
  const empty = r => ({
    available: false, reason: r, simulationKey: null, periodStart: null, periodEnd: null, sampleSize: 0,
    signalsEvaluated: 0, taken: 0, filtered: 0, filteredReasons: [], wins: 0, losses: 0, flats: 0, winRate: null,
    grossPips: null, netPips: null, cumulativePips: null, maxDrawdownPips: null, maxDrawdownPct: null,
    falseSignals: 0, falseSignalRate: null, sidewaysOccurrences: 0, sidewaysBars: 0, filteredBySideways: 0,
    pendingNoBar: 0, trades: [], equityPips: [], developingPosition: null, lastSignal: null, lastConfirmedSignal: null,
  });
  if (!candles) return empty(reason);
  if (candles.length < cfg.slowPeriod + 1) return empty('INSUFFICIENT_HISTORY');
  const key = maSimulationKey({ candles, config: cfg, pipSize });
  const { ctx, classified } = buildContext(candles, cfg);
  const n = candles.length;
  const costPips = cfg.costs.spreadPips + cfg.costs.commissionPips + cfg.costs.slippagePips;
  const hasPips = fin(pipSize) && pipSize > 0;

  /* Sideways episodes over all bars (contiguous runs where classifiable). */
  let sidewaysBars = 0, sidewaysOccurrences = 0, inRun = false;
  for (let i = 0; i < n; i++) {
    const sw = sidewaysAt(ctx, i, cfg).sideways;
    if (sw) sidewaysBars++;
    if (sw && !inRun) sidewaysOccurrences++;
    inRun = sw;
  }

  const trades = [];
  const equityPips = new Array(n).fill(null);
  let position = null; // {side:'UP'|'DOWN', dir, signalIndex, entryIndex, entryPrice, entryTime, atrAtSignal}
  let cumulativeNet = 0, cumulativeGross = 0, peak = null, maxDdPips = 0, maxDdPct = null;
  let taken = 0, filtered = 0, filteredBySideways = 0, pendingNoBar = 0;
  const filteredReasons = [];

  const closePosition = (exitIndex, exitPrice, exitReason) => {
    const grossPrice = (exitPrice - position.entryPrice) * position.dir;
    const grossPips = hasPips ? grossPrice / pipSize : null;
    const netPips = grossPips === null ? null : grossPips - costPips;
    const netPrice = grossPrice - (grossPips === null ? 0 : costPips * pipSize);
    trades.push({
      side: position.side, direction: position.dir === 1 ? 'BUY' : 'SELL',
      signalIndex: position.signalIndex, signalTime: candles[position.signalIndex].time,
      entryIndex: position.entryIndex, entryTime: position.entryTime, entryPrice: position.entryPrice,
      exitIndex, exitTime: candles[exitIndex].time, exitPrice, exitReason,
      grossPips, netPips, grossPrice, netPrice,
      outcome: netPips === null ? (netPrice > 0 ? 'WIN' : netPrice < 0 ? 'LOSS' : 'FLAT') : (netPips > 0 ? 'WIN' : netPips < 0 ? 'LOSS' : 'FLAT'),
      falseSignal: followThrough(candles, position.entryIndex, position.dir, position.atrAtSignal, cfg),
      open: false,
    });
    if (grossPips !== null) {
      cumulativeGross += grossPips;
      cumulativeNet += netPips;
      equityPips[exitIndex] = cumulativeNet;
      peak = peak === null ? cumulativeNet : Math.max(peak, cumulativeNet);
      if (peak !== null) {
        const dd = peak - cumulativeNet;
        if (dd > maxDdPips) maxDdPips = dd;
        if (peak > 0) {
          const pct = (dd / peak) * 100;
          if (maxDdPct === null || pct > maxDdPct) maxDdPct = pct;
        }
      }
    }
    position = null;
  };

  for (const c of classified) {
    const entryIndex = c.index + 1;
    if (entryIndex >= n) { pendingNoBar++; continue; }
    if (position && position.side !== c.side && c.taken) {
      closePosition(entryIndex, candles[entryIndex].open, 'OPPOSITE_CROSSOVER');
    }
    if (!c.taken) {
      filtered++;
      if (c.filteredReasons.includes('SIDEWAYS_MARKET')) filteredBySideways++;
      for (const r of c.filteredReasons) filteredReasons.push(r);
      continue;
    }
    if (position) continue; // same-direction confirmed signal while already in: no duplicate entry
    taken++;
    position = {
      side: c.side, dir: c.side === 'UP' ? 1 : -1,
      signalIndex: c.index, entryIndex, entryTime: candles[entryIndex].time,
      entryPrice: candles[entryIndex].open, atrAtSignal: ctx.atr[c.index],
    };
  }

  let developingPosition = null;
  if (position) {
    const lastClose = candles[n - 1].close;
    const grossPrice = (lastClose - position.entryPrice) * position.dir;
    const grossPips = hasPips ? grossPrice / pipSize : null;
    developingPosition = {
      side: position.side, direction: position.dir === 1 ? 'BUY' : 'SELL',
      signalIndex: position.signalIndex, signalTime: candles[position.signalIndex].time,
      entryIndex: position.entryIndex, entryTime: position.entryTime, entryPrice: position.entryPrice,
      markPrice: lastClose,
      unrealizedGrossPips: grossPips,
      unrealizedNetPips: grossPips === null ? null : grossPips - costPips,
      unrealizedPrice: grossPrice,
      falseSignal: followThrough(candles, position.entryIndex, position.dir, position.atrAtSignal, cfg),
      open: true,
    };
  }

  const wins = trades.filter(t => t.outcome === 'WIN').length;
  const losses = trades.filter(t => t.outcome === 'LOSS').length;
  const flats = trades.filter(t => t.outcome === 'FLAT').length;
  const decided = trades.filter(t => t.falseSignal !== null);
  const falseSignals = decided.filter(t => t.falseSignal === true).length;
  const confirmedTaken = classified.filter(c => c.taken && c.index + 1 < n);
  const lastC = classified[classified.length - 1] || null;
  const lastTaken = [...classified].reverse().find(c => c.taken) || null;
  const summarize = c => c === null ? null : {
    direction: c.direction, side: c.side, index: c.index, time: c.time,
    confirmed: c.taken, filteredReasons: [...c.filteredReasons], sideways: c.sideways,
  };

  return {
    available: true, reason: 'AVAILABLE', simulationKey: key,
    periodStart: candles[0].time, periodEnd: candles[n - 1].time, sampleSize: n,
    signalsEvaluated: classified.length, taken, filtered, filteredReasons,
    wins, losses, flats,
    winRate: wins + losses > 0 ? wins / (wins + losses) : null,
    grossPips: hasPips ? cumulativeGross : null,
    netPips: hasPips ? cumulativeNet : null,
    cumulativePips: hasPips ? cumulativeNet : null,
    maxDrawdownPips: hasPips ? maxDdPips : null,
    maxDrawdownPct: maxDdPct,
    falseSignals, falseSignalRate: decided.length > 0 ? falseSignals / decided.length : null,
    sidewaysOccurrences, sidewaysBars, filteredBySideways, pendingNoBar,
    trades, equityPips, developingPosition,
    lastSignal: summarize(lastC), lastConfirmedSignal: summarize(lastTaken),
    confirmedCrossovers: confirmedTaken.length,
  };
}

/**
 * Current monitor state for one instrument/timeframe: series, trend, sideways
 * classification, the latest signal (confirmed, filtered, or developing from a
 * supplied still-forming bar), and — unless disabled — the historical simulation.
 * `currentCandle` (forming bar) only ever yields a developing reading.
 */
export function evaluateMaCrossover({ candles: input, config, pipSize, currentCandle } = {}) {
  const cfg = config && config.method && config.filters ? config : validateMaConfig(config || {});
  const { candles, reason } = normalizeCandles(input);
  const base = {
    available: false, reason: reason || 'INSUFFICIENT_HISTORY', candleCount: Array.isArray(input) ? input.length : 0,
    method: cfg.method, fastPeriod: cfg.fastPeriod, slowPeriod: cfg.slowPeriod,
    fast: null, slow: null, atr: null, adx: null, separation: null, separationAtr: null,
    fastSlope: null, slowSlope: null, crossovers: [], classified: [],
    trend: { direction: 'FLAT', strength: null, separation: null, separationAtr: null, fastSlope: null, slowSlope: null },
    sideways: { atLastBar: false, reasons: [], tests: [] },
    signal: { state: 'WAIT', confirmed: false, filtered: null, developing: null, reasons: ['NO_DATA'] },
    lastSignal: null, lastConfirmedSignal: null, history: null,
  };
  if (!candles) return base;
  if (candles.length < cfg.slowPeriod + 1) return base;
  const { ctx, crosses, classified } = buildContext(candles, cfg);
  const L = candles.length - 1;
  const swLast = sidewaysAt(ctx, L, cfg);
  const crossAtLast = classified.find(c => c.index === L) || null;

  let signal;
  if (crossAtLast) {
    if (crossAtLast.taken) {
      signal = { state: crossAtLast.direction, confirmed: true, filtered: null, developing: null, reasons: ['CONFIRMED_CROSSOVER_ON_LAST_CLOSED_BAR'] };
    } else {
      signal = { state: 'WAIT', confirmed: false, filtered: { reasons: [...crossAtLast.filteredReasons], sideways: crossAtLast.sideways }, developing: null, reasons: [...crossAtLast.filteredReasons] };
    }
  } else {
    signal = { state: 'WAIT', confirmed: false, filtered: null, developing: null, reasons: ['NO_CROSSOVER_ON_LAST_CLOSED_BAR'] };
  }

  /* Developing (intrabar) reading: provisional cross using the forming bar's
     latest close. Never confirmed, never fed to the simulation. */
  let developing = null;
  if (currentCandle && typeof currentCandle === 'object') {
    const cc = Number(currentCandle.close ?? currentCandle.c);
    const fL = ctx.fast[L], sL = ctx.slow[L];
    if (fin(cc) && fL !== null && sL !== null) {
      const closes2 = [...ctx.closes, cc];
      const f2 = maAlignedSeries(closes2, cfg.fastPeriod, cfg.method)[closes2.length - 1];
      const s2 = maAlignedSeries(closes2, cfg.slowPeriod, cfg.method)[closes2.length - 1];
      if (f2 !== null && s2 !== null) {
        const closedSide = Math.sign(fL - sL), provSide = Math.sign(f2 - s2);
        if (provSide !== 0 && closedSide !== provSide) {
          developing = {
            direction: provSide > 0 ? 'BUY' : 'SELL', confirmed: false,
            detail: 'Intrabar ' + cfg.method + ' crossover forming on the still-open candle — unconfirmed until the candle closes.',
          };
        }
      }
    }
  }
  signal.developing = developing;

  const separation = ctx.fast.map((f, i) => (f === null || ctx.slow[i] === null) ? null : f - ctx.slow[i]);
  const separationAtr = separation.map((v, i) => (v === null || ctx.atr[i] === null || ctx.atr[i] <= 0) ? null : v / ctx.atr[i]);
  const lastC = classified[classified.length - 1] || null;
  const lastTaken = [...classified].reverse().find(c => c.taken) || null;
  const summarize = c => c === null ? null : {
    direction: c.direction, side: c.side, index: c.index, time: c.time,
    confirmed: c.taken, filteredReasons: [...c.filteredReasons], sideways: c.sideways,
  };

  return {
    available: true, reason: 'AVAILABLE', candleCount: candles.length,
    method: cfg.method, fastPeriod: cfg.fastPeriod, slowPeriod: cfg.slowPeriod,
    fast: ctx.fast, slow: ctx.slow, atr: ctx.atr, adx: ctx.adx,
    separation, separationAtr, fastSlope: ctx.fastSlope, slowSlope: ctx.slowSlope,
    crossovers: crosses.map(c => ({ index: c.index, time: candles[c.index].time, side: c.side })),
    classified: classified.map(c => ({ ...c, sidewaysTests: c.sidewaysTests.map(t => ({ ...t })) })),
    trend: trendRead(ctx, cfg),
    sideways: {
      atLastBar: swLast.sideways,
      reasons: swLast.sideways ? swLast.tests.filter(t => t.enabled && t.ranging === true).map(t => t.id) : [],
      tests: swLast.tests.map(t => ({ ...t })),
    },
    signal,
    lastSignal: summarize(lastC),
    lastConfirmedSignal: summarize(lastTaken),
    history: cfg.includeHistory ? simulateMaCrossoverHistory({ candles, config: cfg, pipSize }) : null,
  };
}
