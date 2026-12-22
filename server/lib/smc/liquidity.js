/* ================================================================
 * SMC — Liquidity pools and sweep detection (pure, browser-safe).
 *
 * A liquidity LEVEL is a price where resting orders are commonly
 * assumed to sit. This platform has NO order-book feed, so a level is
 * always a reference price — never a claim about real orders.
 *
 * Pools built here (Part B item 8):
 *   external  swing highs / swing lows, previous day high/low,
 *             previous week high/low, session highs/lows
 *   internal  equal highs / equal lows (clustered within a tolerance)
 *
 * A SWEEP is: price trades beyond the level and is RECLAIMED on the
 * close back to the original side. A close beyond the level is an
 * ordinary BREAK, which this module records separately and never
 * labels a sweep. That distinction is the whole point — it is what
 * keeps a liquidity grab from being confused with a breakout.
 * ================================================================ */

import { atr as atrFn } from '../indicators.js';

export const LIQUIDITY_ENGINE_VERSION = 'orb-liquidity-v1';

export const LIQUIDITY_DEFAULTS = Object.freeze({
  swingSpan: 2,           /* fractal neighbours each side */
  equalTolAtr: 0.25,      /* two swings within this ATR fraction are "equal" */
  minSweepAtr: 0.02,      /* a wick must pierce by at least this much */
  maxSweepAtr: 1.6,       /* beyond this the "sweep" is really a break */
  recencyLevels: 12
});

const round = (v, dp = 6) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);

/** Confirmed swing points: a swing at index i is only known from i+span. */
export function swingPoints(candles, span = 2) {
  const out = [];
  if (!Array.isArray(candles) || candles.length < span * 2 + 1) return out;
  for (let i = span; i < candles.length - span; i++) {
    const c = candles[i];
    let hi = true, lo = true;
    for (let j = i - span; j < i; j++) { if (candles[j].high >= c.high) hi = false; if (candles[j].low <= c.low) lo = false; }
    for (let j = i + 1; j <= i + span; j++) { if (candles[j].high > c.high) hi = false; if (candles[j].low < c.low) lo = false; }
    if (hi) out.push({ index: i, time: c.time, price: c.high, kind: 'HIGH', confirmedAt: candles[i + span].time, scope: 'external' });
    if (lo) out.push({ index: i, time: c.time, price: c.low, kind: 'LOW', confirmedAt: candles[i + span].time, scope: 'external' });
  }
  return out;
}

/**
 * Build the liquidity map.
 *
 * @param {object} o
 * @param {object[]} o.candles closed ascending candles of the analysis timeframe
 * @param {object[]} [o.daily] closed daily candles → PDH / PDL / PWH / PWL
 * @param {object[]} [o.sessionWindows] resolved session windows from sessions.js
 * @param {object[]} [o.asianWindow]  { openSec, closeSec } — Asian high/low pool
 * @param {number}   [o.atr]
 * @param {object}   [o.config]
 */
export function buildLiquidityMap(o) {
  const cfg = Object.assign({}, LIQUIDITY_DEFAULTS, o.config || {});
  const candles = Array.isArray(o.candles) ? o.candles : [];
  const out = [];
  if (candles.length < cfg.swingSpan * 2 + 3) {
    return { engineVersion: LIQUIDITY_ENGINE_VERSION, levels: [], reason: 'insufficient_candles' };
  }
  const atrV = Number.isFinite(o.atr) && o.atr > 0 ? o.atr : atrFn(candles.slice(-60), 14);
  const swings = swingPoints(candles, cfg.swingSpan);
  const highs = swings.filter((s) => s.kind === 'HIGH');
  const lows = swings.filter((s) => s.kind === 'LOW');

  const push = (level) => out.push(Object.assign({ sweptAt: null, brokenAt: null }, level));

  for (const s of highs.slice(-cfg.recencyLevels)) {
    push({
      id: 'SWING_HIGH-' + s.time, kind: 'SWING_HIGH', label: 'Swing high', side: 'BUY_SIDE', scope: 'external',
      price: round(s.price), formedAt: s.time, confirmedAt: s.confirmedAt, source: 'swing', note: 'Fractal high of ' + iso(s.time) + ', confirmed on the candle closing at ' + iso(s.confirmedAt) + '.'
    });
  }
  for (const s of lows.slice(-cfg.recencyLevels)) {
    push({
      id: 'SWING_LOW-' + s.time, kind: 'SWING_LOW', label: 'Swing low', side: 'SELL_SIDE', scope: 'external',
      price: round(s.price), formedAt: s.time, confirmedAt: s.confirmedAt, source: 'swing', note: 'Fractal low of ' + iso(s.time) + ', confirmed on the candle closing at ' + iso(s.confirmedAt) + '.'
    });
  }

  /* equal highs / equal lows — internal liquidity */
  if (atrV > 0) {
    const tol = cfg.equalTolAtr * atrV;
    for (const [list, kind, side, scope] of [[highs, 'EQH', 'BUY_SIDE', 'internal'], [lows, 'EQL', 'SELL_SIDE', 'internal']]) {
      for (let x = 1; x < list.length; x++) {
        const a = list[x - 1], b = list[x];
        if (Math.abs(a.price - b.price) > tol) continue;
        const price = kind === 'EQH' ? Math.max(a.price, b.price) : Math.min(a.price, b.price);
        push({
          id: kind + '-' + b.time, kind, label: kind === 'EQH' ? 'Equal highs' : 'Equal lows', side, scope,
          price: round(price), formedAt: b.time, confirmedAt: b.confirmedAt, source: 'equal',
          note: (kind === 'EQH' ? 'Two swing highs' : 'Two swing lows') + ' at ' + round(a.price) + ' and ' + round(b.price) + ' within ' + round(Math.abs(a.price - b.price)) + ' (\u2264 ' + cfg.equalTolAtr + ' ATR).'
        });
      }
    }
  }

  /* previous day / week extremes from CLOSED daily candles only — a daily
     candle is used once its own session has ended, never while forming */
  const daily = (Array.isArray(o.daily) ? o.daily : [])
    .filter((c) => c && Number.isFinite(c.time) && Number.isFinite(c.high) && Number.isFinite(c.low))
    .filter((c) => !Number.isFinite(o.nowSec) || c.time + 86400 <= o.nowSec);
  if (daily.length >= 2) {
    const pd = daily[daily.length - 1];
    push({ id: 'PDH-' + pd.time, kind: 'PDH', label: 'Previous day high', side: 'BUY_SIDE', scope: 'external', price: round(pd.high), formedAt: pd.time, confirmedAt: pd.time + 86400, source: 'daily', note: 'Daily candle of ' + iso(pd.time) + '.' });
    push({ id: 'PDL-' + pd.time, kind: 'PDL', label: 'Previous day low', side: 'SELL_SIDE', scope: 'external', price: round(pd.low), formedAt: pd.time, confirmedAt: pd.time + 86400, source: 'daily', note: 'Daily candle of ' + iso(pd.time) + '.' });
    const weeks = weeklyFromDaily(daily);
    const pw = weeks[weeks.length - 1];
    if (pw) {
      push({ id: 'PWH-' + pw.t, kind: 'PWH', label: 'Previous week high', side: 'BUY_SIDE', scope: 'external', price: round(pw.h), formedAt: pw.t, confirmedAt: pw.t + 7 * 86400, source: 'weekly', note: 'Finished week starting ' + iso(pw.t) + ' (built from closed daily candles).' });
      push({ id: 'PWL-' + pw.t, kind: 'PWL', label: 'Previous week low', side: 'SELL_SIDE', scope: 'external', price: round(pw.l), formedAt: pw.t, confirmedAt: pw.t + 7 * 86400, source: 'weekly', note: 'Finished week starting ' + iso(pw.t) + ' (built from closed daily candles).' });
    }
  }

  /* Asian session high / low — internal-external bridge the ICT way */
  const asian = o.asianWindow || (Array.isArray(o.sessionWindows) ? o.sessionWindows.find((w) => w.id === 'asian' && w.ok !== false) : null);
  if (asian && Number.isFinite(asian.openSec) && Number.isFinite(asian.closeSec)) {
    const bars = candles.filter((c) => c.time >= asian.openSec && c.time < asian.closeSec);
    if (bars.length >= 2) {
      const h = Math.max.apply(null, bars.map((c) => c.high)), l = Math.min.apply(null, bars.map((c) => c.low));
      push({ id: 'ASH-' + asian.openSec, kind: 'SESSION_HIGH', label: 'Asian session high', side: 'BUY_SIDE', scope: 'external', price: round(h), formedAt: asian.openSec, confirmedAt: asian.closeSec, source: 'session', note: bars.length + ' Asian-session candles (' + (asian.tz || 'session') + ') peaked at ' + round(h) + '.' });
      push({ id: 'ASL-' + asian.openSec, kind: 'SESSION_LOW', label: 'Asian session low', side: 'SELL_SIDE', scope: 'external', price: round(l), formedAt: asian.openSec, confirmedAt: asian.closeSec, source: 'session', note: bars.length + ' Asian-session candles (' + (asian.tz || 'session') + ') bottomed at ' + round(l) + '.' });
    }
  }

  /* opening-range edges are liquidity too when supplied */
  if (o.openingRange && Number.isFinite(o.openingRange.high)) {
    push({ id: 'ORH-' + o.openingRange.anchorSec, kind: 'SESSION_HIGH', label: 'Opening range high', side: 'BUY_SIDE', scope: 'external', price: o.openingRange.high, formedAt: o.openingRange.anchorSec, confirmedAt: o.openingRange.endSec, source: 'opening_range', note: o.openingRange.durationMinutes + '-minute opening range high.' });
    push({ id: 'ORL-' + o.openingRange.anchorSec, kind: 'SESSION_LOW', label: 'Opening range low', side: 'SELL_SIDE', scope: 'external', price: o.openingRange.low, formedAt: o.openingRange.anchorSec, confirmedAt: o.openingRange.endSec, source: 'opening_range', note: o.openingRange.durationMinutes + '-minute opening range low.' });
  }

  /* resolve each level's status using ONLY candles closed after it formed */
  const idxByTime = new Map(candles.map((c, i) => [c.time, i]));
  for (const level of out) {
    const from = idxByTime.get(level.confirmedAt);
    const after = from === undefined
      ? candles.filter((c) => c.time > level.confirmedAt)
      : candles.slice(firstIndexAfter(candles, level.confirmedAt));
    const res = classifyLevel(level, after, atrV, cfg);
    Object.assign(level, res);
  }
  out.sort((a, b) => b.formedAt - a.formedAt);
  return { engineVersion: LIQUIDITY_ENGINE_VERSION, atr: round(atrV), levels: out, counts: tally(out) };
}

function firstIndexAfter(candles, t) {
  for (let i = 0; i < candles.length; i++) if (candles[i].time > t) return i;
  return candles.length;
}

function tally(levels) {
  const c = { UNTAKEN: 0, SWEPT: 0, TAKEN: 0, PENDING: 0 };
  for (const l of levels) c[l.status] = (c[l.status] || 0) + 1;
  return c;
}

function classifyLevel(level, after, atrV, cfg) {
  if (level.confirmedAt == null) return { status: 'PENDING', sweptAt: null, brokenAt: null, sweepEvidence: null };
  for (const c of after) {
    const beyond = level.side === 'BUY_SIDE' ? c.high > level.price : c.low < level.price;
    const closedBeyond = level.side === 'BUY_SIDE' ? c.close > level.price : c.close < level.price;
    if (!beyond) continue;
    const penetration = level.side === 'BUY_SIDE' ? c.high - level.price : level.price - c.low;
    if (!closedBeyond) {
      /* swept and reclaimed on the close — the liquidity grab */
      if (atrV > 0 && penetration > cfg.maxSweepAtr * atrV) {
        return { status: 'TAKEN', sweptAt: null, brokenAt: c.time, sweepEvidence: 'Traded ' + round(penetration) + ' beyond the level but the excursion exceeded ' + cfg.maxSweepAtr + ' ATR: treated as an expansion through the pool, not a reclaim.' };
      }
      if (atrV > 0 && penetration < cfg.minSweepAtr * atrV) {
        return { status: 'UNTAKEN', sweptAt: null, brokenAt: null, sweepEvidence: 'Touch within ' + cfg.minSweepAtr + ' ATR of the level is inside the feed noise band; not counted.' };
      }
      return { status: 'SWEPT', sweptAt: c.time, brokenAt: null, sweptCandle: c.time, sweptExtreme: round(level.side === 'BUY_SIDE' ? c.high : c.low), sweptClose: round(c.close), penetration: round(penetration), penetrationAtr: atrV > 0 ? round(penetration / atrV, 3) : null, sweepEvidence: 'Wick to ' + round(level.side === 'BUY_SIDE' ? c.high : c.low) + ' beyond ' + level.label + ' ' + level.price + ', close back on the original side at ' + round(c.close) + ': liquidity taken and reclaimed.' };
    }
    return { status: 'TAKEN', sweptAt: null, brokenAt: c.time, brokenClose: round(c.close), sweepEvidence: 'A candle CLOSED beyond ' + level.label + ' ' + level.price + ' at ' + round(c.close) + ': an ordinary break, not a sweep.' };
  }
  return { status: 'UNTAKEN', sweptAt: null, brokenAt: null, sweepEvidence: null };
}

/** Finished ISO weeks (Monday 00:00 UTC) from daily candles; open week dropped. */
export function weeklyFromDaily(daily, nowSec = Math.floor(Date.now() / 1000)) {
  const map = new Map();
  for (const c of daily) {
    const day = Math.floor(c.time / 86400);
    const monday = (day - (((day + 4) % 7) + 6) % 7) * 86400;
    const w = map.get(monday);
    map.set(monday, w ? { t: monday, h: Math.max(w.h, c.high), l: Math.min(w.l, c.low), c: c.close, days: w.days + 1 } : { t: monday, h: c.high, l: c.low, c: c.close, days: 1 });
  }
  return [...map.values()].filter((w) => w.t + 7 * 86400 <= nowSec).sort((a, b) => a.t - b.t);
}

/**
 * Sweep EVENTS — the Part B input for the sequential validator.
 * Only levels whose status is SWEPT produce an event.
 *
 * A BUY setup needs a SELL_SIDE sweep (below a valid liquidity low,
 * reclaimed upward). A SELL setup needs a BUY_SIDE sweep.
 */
export function sweepEvents(map, candles, { maxAgeBars = 60, untilIndex = null } = {}) {
  const idx = new Map(candles.map((c, i) => [c.time, i]));
  const events = [];
  for (const level of map.levels) {
    if (level.status !== 'SWEPT' || !Number.isFinite(level.sweptAt)) continue;
    const i = idx.get(level.sweptAt);
    if (i === undefined) continue;
    if (untilIndex !== null && i > untilIndex) continue;
    if (untilIndex !== null && untilIndex - i > maxAgeBars) continue;
    const candle = candles[i];
    events.push({
      id: 'SWP-' + level.kind + '-' + level.sweptAt,
      levelId: level.id,
      liquidityType: level.kind,
      liquidityLabel: level.label,
      liquidityScope: level.scope,
      side: level.side,
      /* the direction this sweep is a BUY/SELL candidate for */
      direction: level.side === 'SELL_SIDE' ? 'BUY' : 'SELL',
      sweptPrice: level.price,
      sweepExtreme: level.sweptExtreme,
      sweepClose: level.sweptClose,
      penetration: level.penetration,
      penetrationAtr: level.penetrationAtr,
      sweepCandleIndex: i,
      sweepCandleTime: candle.time,
      timestamp: candle.time,
      reclaimed: true,
      evidence: level.sweepEvidence
    });
  }
  events.sort((a, b) => b.timestamp - a.timestamp);
  return events;
}

const iso = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + 'Z';
