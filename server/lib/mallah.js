/**
 * SHELRICKTECH — Mallah Unified confluence DIAGNOSTICS (additive only).
 *
 * One collapsed ICT/Smart-Money sequence (S.T.D.P.E.), evaluated purely from
 * finished candles and reported as OBSERVATIONAL diagnostics next to the
 * existing signal: it never changes a gate, threshold, confidence, level or
 * verdict anywhere (server/lib/signalgates.js + gateddecision.js remain the
 * only authority). Educational analysis only: analysisOnly:true,
 * executionImplied:false on every result; no order language.
 *
 * Sequence (Model A, reversal; BUY and SELL mirror exactly):
 *   S  Sweep        — equal highs/lows (or prior swing) wicked beyond and closed back inside
 *   T  MSS/CHOCH    — close breaks the last opposing swing after the sweep
 *   D  Displacement — the MSS candle (or its immediate leg) has body >= 0.5*ATR14 and leaves an FVG
 *   P  POI tap      — retracement into the overlap of the last opposing order block and that FVG
 *   E  Confirmation — engulfing / rejection wick / reclaim close AT the POI (5m in MTF scope)
 * Premium/discount (HTF bias) gates location: longs only below the dealing-range
 * midpoint, shorts only above it; ~50% equilibrium is a stand-aside veto.
 *
 * Grades: A+ = every mandatory step + >= 2 bonuses; A = every mandatory step;
 * B = any mandatory step missing or any trap veto — no setup (journal the skip).
 * Trap vetoes: V1 zone without sweep+MSS behind it, V2 against HTF bias deep in
 * premium/discount, V3 POI at ~50% equilibrium, V4 MSS without displacement FVG,
 * V5 stale repeat tap without fresh confirmation, V6 news-style sweep wick with
 * no close-through (range proxy — see LIMITATIONS in docs/MALLAH_UNIFIED_MODEL.md).
 *
 * Hygiene mirrors evaluateSingleTimeframe: finite OHLC only, timestamps must be
 * strictly increasing as given (never sorted), fewer than 40 valid bars is
 * unavailable. Missing inputs stay null with a reason; nothing is estimated.
 */

export const MALLAH_ENGINE = 'mallah-unified-v1';
export const MALLAH_VERSION = 1;

const MIN_BARS = 40;
const PD_BARS = 120;
const TARGET_LOOKBACK = 80;
const PIVOT_HALF = 2; // centred 5-bar pivots: two bars each side
const ATR_PERIOD = 14;
const DISPLACEMENT_BODY_ATR = 0.5;
const EQUAL_POOL_ATR = 0.1;
const STOP_BUFFER_ATR = 0.1;
const V2_EXTREME_PCT = 65;
const EQUILIBRIUM_LO = 48;
const EQUILIBRIUM_HI = 52;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(5)) : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The honest empty result. `scope` is 'mtf' or 'single'. */
export function mallahUnavailable(reason, scope = 'mtf') {
  return {
    engine: MALLAH_ENGINE, version: MALLAH_VERSION, analysisOnly: true, executionImplied: false,
    scope, available: false, reason: String(reason || 'Mallah Unified unavailable.'), buy: null, sell: null,
  };
}

function startSec(candle) {
  const raw = candle && typeof candle === 'object' ? num(candle.time ?? candle.t ?? candle.openTime ?? candle.timestamp) : null;
  if (raw === null) return null;
  return raw > 1e12 ? raw / 1000 : raw;
}

/**
 * Normalise a candle series fail-closed: finite OHLC rows only, timestamps
 * required and strictly increasing as supplied (never sorted). Returns
 * { bars } or { error }.
 */
function cleanSeries(input) {
  if (!Array.isArray(input)) return { error: 'INSUFFICIENT_CANDLES: no candle series supplied.' };
  const bars = [];
  for (const c of input) {
    if (!c || typeof c !== 'object') continue;
    const o = num(Number(c.open ?? c.o)), h = num(Number(c.high ?? c.h)), l = num(Number(c.low ?? c.l)), cl = num(Number(c.close ?? c.c));
    if (o === null || h === null || l === null || cl === null || h < l) continue;
    const t = startSec(c);
    if (t === null) return { error: 'MISSING_TIMESTAMPS: every candle must carry a timestamp; nothing was inferred.' };
    bars.push({ t, o, h, l, c: cl });
  }
  for (let i = 1; i < bars.length; i++) {
    if (!(bars[i].t > bars[i - 1].t)) return { error: 'NON_INCREASING_TIMESTAMPS: candle timestamps must strictly increase as supplied; series was not reordered.' };
  }
  if (bars.length < MIN_BARS) return { error: `INSUFFICIENT_CANDLES: ${bars.length} valid bars (needs ${MIN_BARS}).` };
  return { bars };
}

/** Wilder ATR(14) at the last bar (null until 15 bars of true range exist). */
function wilderAtr(bars) {
  if (bars.length < ATR_PERIOD + 1) return null;
  let tr = 0;
  for (let i = 1; i <= ATR_PERIOD; i++) {
    const b = bars[i], p = bars[i - 1];
    tr += Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c));
  }
  let value = tr / ATR_PERIOD;
  for (let i = ATR_PERIOD + 1; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1];
    const t = Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c));
    value = (value * (ATR_PERIOD - 1) + t) / ATR_PERIOD;
  }
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Centred 5-bar pivots: { i, kind: 'H'|'L', price }. */
function pivotsOf(bars) {
  const out = [];
  for (let i = PIVOT_HALF; i < bars.length - PIVOT_HALF; i++) {
    const w = bars.slice(i - PIVOT_HALF, i + PIVOT_HALF + 1);
    const hi = w.every((b) => b.h <= bars[i].h) && bars[i].h > bars[i - PIVOT_HALF].h && bars[i].h > bars[i + PIVOT_HALF].h;
    const lo = w.every((b) => b.l >= bars[i].l) && bars[i].l < bars[i - PIVOT_HALF].l && bars[i].l < bars[i + PIVOT_HALF].l;
    if (hi) out.push({ i, kind: 'H', price: bars[i].h });
    if (lo) out.push({ i, kind: 'L', price: bars[i].l });
  }
  return out;
}

/** Dealing-range position (0-100%) of the last close over the last PD_BARS bars. */
function pdPosition(bars) {
  const w = bars.slice(-PD_BARS);
  let hi = -Infinity, lo = Infinity;
  for (const b of w) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  if (!Number.isFinite(hi) || !Number.isFinite(lo) || hi <= lo) return null;
  return clamp(((bars[bars.length - 1].c - lo) / (hi - lo)) * 100, 0, 100);
}

/** Bullish FVGs: middle index i where bars[i+1].low > bars[i-1].high; gap { bottom, top }. */
function bullishFvgs(bars) {
  const out = [];
  for (let i = 1; i < bars.length - 1; i++) {
    const bottom = bars[i - 1].h, top = bars[i + 1].l;
    if (top > bottom) out.push({ i, bottom, top, mid: (bottom + top) / 2 });
  }
  return out;
}

const bodyOf = (b) => Math.abs(b.c - b.o);
const touches = (b, zb, zt) => b.l <= zt && b.h >= zb;

/** Most recent pivot high strictly before index j (anywhere in the series). */
function lastPivotHighBefore(pivots, j) {
  let best = null;
  for (const p of pivots) { if (p.kind === 'H' && p.i < j) best = p; else if (p.i >= j) break; }
  return best;
}

/**
 * BUY-side sequence evaluation on plain bars. SELL is evaluated by mirroring
 * prices (x -> -x with h/l swapped) through this same function, so the mirror
 * is exact by construction; reported prices are un-mirrored by the caller.
 * ctx: { single, triggerWidthSec, confBars (cleaned confirmation series|null), confInTimeWindow }
 */
function evaluateBuy(T, C, P, ctx) {
  const atr = wilderAtr(T);
  const pivots = pivotsOf(T);
  const pivotLows = pivots.filter((p) => p.kind === 'L');
  const pivotHighs = pivots.filter((p) => p.kind === 'H');

  /* --- Premium/discount (HTF bias location) --- */
  const pos = pdPosition(P);
  const pdZone = pos === null ? 'UNAVAILABLE' : pos < EQUILIBRIUM_LO ? 'DISCOUNT' : pos > EQUILIBRIUM_HI ? 'PREMIUM' : 'EQUILIBRIUM';
  const checks = {
    premiumDiscount: pos !== null && pos < 50,
    sweep: false, mss: false, displacementFvg: false, poiTap: false, confirmation: false,
  };

  /* --- Sweep: equal-low pool (preferred) or prior swing low, wicked and closed back --- */
  let sweep = null;
  const pools = [];
  for (let k = 1; k < pivotLows.length; k++) {
    const a = pivotLows[k - 1], b = pivotLows[k];
    if (atr !== null && Math.abs(b.price - a.price) <= EQUAL_POOL_ATR * atr) {
      pools.push({ level: b.price, firstIdx: a.i, confirmIdx: b.i, equal: true });
    }
  }
  for (const p of pivotLows) pools.push({ level: p.price, firstIdx: p.i, confirmIdx: p.i, equal: false });
  for (const pool of pools) {
    const from = Math.min(T.length - 1, pool.confirmIdx + PIVOT_HALF);
    for (let i = from; i < T.length; i++) {
      if (T[i].l < pool.level && T[i].c > pool.level) {
        if (!sweep || i > sweep.index) sweep = { poolLevel: pool.level, firstIdx: pool.firstIdx, confirmIdx: pool.confirmIdx, index: i, equalPool: pool.equal };
        break;
      }
    }
  }
  if (sweep) checks.sweep = true;

  /* Inducement: a minor high trap between pool confirmation and the sweep bar. */
  let inducement = false;
  if (sweep) {
    let runMax = -Infinity;
    for (let i = sweep.confirmIdx; i < sweep.index; i++) {
      if (T[i].h > runMax && i > sweep.confirmIdx && T[i].c < runMax) inducement = true;
      if (T[i].h > runMax) runMax = T[i].h;
    }
  }

  /* --- MSS: first close beyond the last opposing (high) pivot after the sweep --- */
  let mss = null;
  if (sweep) {
    for (let j = sweep.index + 1; j < T.length; j++) {
      const lvl = lastPivotHighBefore(pivots, j);
      if (lvl && T[j].c > lvl.price) { mss = { index: j, level: lvl.price }; break; }
    }
  }
  if (mss) checks.mss = true;

  /* --- Displacement FVG: middle candle of the gap at/just after the MSS close, body >= 0.5 ATR --- */
  let fvg = null;
  if (mss && atr !== null) {
    for (const g of bullishFvgs(T)) {
      if (g.i >= mss.index - 1 && g.i <= mss.index + 2 && bodyOf(T[g.i]) >= DISPLACEMENT_BODY_ATR * atr) { fvg = g; break; }
    }
  }
  if (fvg) checks.displacementFvg = true;

  /* --- POI: last down candle (order block) overlapping the FVG; first tap after it --- */
  let orderBlock = null, zone = null, tapIndex = null, tapCount = 0;
  if (fvg) {
    for (let i = fvg.i - 1; i >= Math.max(0, fvg.i - 40); i--) {
      if (T[i].c < T[i].o) { orderBlock = { index: i, top: T[i].h, bottom: T[i].l }; break; }
    }
    if (orderBlock) {
      const zb = Math.max(orderBlock.bottom, fvg.bottom), zt = Math.min(orderBlock.top, fvg.top);
      if (zt > zb) zone = { top: zt, bottom: zb, mid: (zb + zt) / 2 };
    }
  }
  if (zone) {
    for (let i = fvg.i + 1; i < T.length; i++) {
      if (touches(T[i], zone.bottom, zone.top)) { if (tapIndex === null) tapIndex = i; tapCount++; }
    }
  }
  if (tapIndex !== null) checks.poiTap = true;

  /* --- Confirmation at the POI (confirmation series in MTF scope; same series single-TF) --- */
  let confirmation = null;
  if (zone && tapIndex !== null) {
    const series = ctx.single ? T : C;
    if (series) {
      const inWindow = (b, idx) => ctx.single
        ? idx > tapIndex && idx <= tapIndex + 6
        : b.t >= T[tapIndex].t && b.t < T[tapIndex].t + 2 * ctx.triggerWidthSec;
      for (let i = 1; i < series.length; i++) {
        const b = series[i], prev = series[i - 1];
        if (!inWindow(b, i) || !touches(b, zone.bottom, zone.top)) continue;
        const range = b.h - b.l;
        if (b.c > b.o && b.c >= prev.o && b.o <= prev.c) { confirmation = { kind: 'engulfing', index: i }; break; }
        if (range > 0 && b.c > b.o && (Math.min(b.o, b.c) - b.l) / range >= 0.6) { confirmation = { kind: 'rejection-wick', index: i }; break; }
        if (b.c > zone.top && b.l <= zone.top) { confirmation = { kind: 'reclaim-close', index: i }; break; }
      }
    }
  }
  if (confirmation) checks.confirmation = true;

  /* --- Bonuses --- */
  let bosAfterMss = false;
  if (mss) {
    let runHigh = -Infinity;
    for (let j = mss.index + 1; j < T.length && !bosAfterMss; j++) {
      if (T[j].c > runHigh) bosAfterMss = true;
      if (T[j].h > runHigh) runHigh = T[j].h;
    }
  }
  let priorPoiReactions = 0;
  if (zone && fvg) {
    for (let i = 0; i < fvg.i; i++) if (touches(T[i], zone.bottom, zone.top)) priorPoiReactions++;
  }
  let htfFvgAligned = false;
  if (zone && fvg) {
    for (const g of bullishFvgs(P)) {
      if (!ctx.single || g.i < fvg.i) {
        let filled = false;
        for (let i = g.i + 2; i < P.length; i++) { if (P[i].l <= g.top) { filled = true; break; } }
        if (!filled) { htfFvgAligned = true; break; }
      }
    }
  }
  const bonuses = {
    equalPoolSwept: Boolean(sweep && sweep.equalPool),
    inducementBeforeMss: inducement,
    bosAfterMss,
    priorPoiReactions: priorPoiReactions > 0,
    mtfConfirmationAgreement: Boolean(!ctx.single && ctx.m1LastBullish),
    htfFvgAligned,
  };
  const bonusCount = Object.values(bonuses).filter(Boolean).length;

  /* --- Trap vetoes --- */
  const vetoes = [];
  if (zone && (!sweep || !mss)) vetoes.push('V1_ZONE_WITHOUT_SWEEP_MSS');
  if (pos !== null && pos >= V2_EXTREME_PCT) vetoes.push('V2_AGAINST_HTF_BIAS');
  if (zone && pos !== null && pos >= EQUILIBRIUM_LO && pos <= EQUILIBRIUM_HI) vetoes.push('V3_EQUILIBRIUM_POI');
  if (mss && !fvg) vetoes.push('V4_MSS_WITHOUT_DISPLACEMENT_FVG');
  if (tapCount >= 2 && !confirmation) vetoes.push('V5_STALE_TAP_WITHOUT_CONFIRMATION');
  if (sweep && atr !== null) {
    const b = T[sweep.index], range = b.h - b.l;
    if (range >= 2.5 * atr && b.c - sweep.poolLevel < 0.1 * range) vetoes.push('V6_NEWS_WICK_NO_CLOSE_THROUGH');
  }

  /* --- References (diagnostic only; null when geometry is unreadable) --- */
  let references = null;
  if (zone && tapIndex !== null && atr !== null) {
    const entry = zone.mid;
    const stop = sweep ? T[sweep.index].l - STOP_BUFFER_ATR * atr : zone.bottom - STOP_BUFFER_ATR * atr;
    let target = null;
    for (const p of pivotHighs) {
      if (p.i >= tapIndex - TARGET_LOOKBACK && p.i < tapIndex && (target === null || p.price > target)) target = p.price;
    }
    if (target !== null && target > entry && stop < entry) {
      references = {
        entry: round(entry), stop: round(stop), target: round(target),
        rewardRiskToTarget: round((target - entry) / (entry - stop)),
        entryBasis: 'POI midpoint (order-block/FVG overlap)',
        stopBasis: sweep ? 'beyond sweep extreme + 0.1 ATR buffer' : 'POI edge - 0.1 ATR buffer (no sweep)',
        targetBasis: 'strongest opposing swing high, 80-bar lookback',
      };
    }
  }

  const mandatory = [
    ['premiumDiscount', 'PREMIUM_DISCOUNT_MISSING'],
    ['sweep', 'SWEEP_MISSING'],
    ['mss', 'MSS_MISSING'],
    ['displacementFvg', 'DISPLACEMENT_FVG_MISSING'],
    ['poiTap', 'POI_TAP_MISSING'],
    ['confirmation', 'CONFIRMATION_MISSING'],
  ];
  const firstMissing = mandatory.find(([k]) => !checks[k]);
  const grade = !firstMissing && vetoes.length === 0 ? (bonusCount >= 2 ? 'A+' : 'A') : 'B';

  return {
    side: 'BUY',
    grade,
    checks,
    bonuses,
    bonusCount,
    vetoes,
    nextRequiredCondition: firstMissing ? firstMissing[1] : null,
    premiumDiscount: { positionPct: pos === null ? null : round(pos), zone: pdZone },
    poi: zone ? { top: round(zone.top), bottom: round(zone.bottom), mid: round(zone.mid), type: 'OB+FVG' } : null,
    orderBlock: orderBlock ? { top: round(orderBlock.top), bottom: round(orderBlock.bottom), index: orderBlock.index } : null,
    fvg: fvg ? { top: round(fvg.top), bottom: round(fvg.bottom), index: fvg.i } : null,
    sweep: sweep ? { poolLevel: round(sweep.poolLevel), index: sweep.index, equalPool: sweep.equalPool } : null,
    mss: mss ? { index: mss.index, level: round(mss.level) } : null,
    confirmation,
    references,
  };
}

const mirrorBars = (bars) => bars.map((b) => ({ t: b.t, o: -b.o, h: -b.l, l: -b.h, c: -b.c }));
const unmirror = (v) => (typeof v === 'number' && Number.isFinite(v) ? -v : v);

function sellFromBuy(buy) {
  const m = { ...buy, side: 'SELL' };
  if (buy.poi) m.poi = { ...buy.poi, top: unmirror(buy.poi.bottom), bottom: unmirror(buy.poi.top), mid: unmirror(buy.poi.mid) };
  if (buy.orderBlock) m.orderBlock = { ...buy.orderBlock, top: unmirror(buy.orderBlock.bottom), bottom: unmirror(buy.orderBlock.top) };
  if (buy.fvg) m.fvg = { ...buy.fvg, top: unmirror(buy.fvg.bottom), bottom: unmirror(buy.fvg.top) };
  if (buy.sweep) m.sweep = { ...buy.sweep, poolLevel: unmirror(buy.sweep.poolLevel) };
  if (buy.mss) m.mss = { ...buy.mss, level: unmirror(buy.mss.level) };
  if (buy.references) {
    m.references = {
      ...buy.references, entry: unmirror(buy.references.entry),
      stop: unmirror(buy.references.stop), target: unmirror(buy.references.target),
      stopBasis: 'beyond sweep extreme + 0.1 ATR buffer',
      targetBasis: 'strongest opposing swing low, 80-bar lookback',
    };
  }
  return m;
}

function medianWidthSec(bars) {
  const diffs = [];
  for (let i = 1; i < bars.length; i++) { const d = bars[i].t - bars[i - 1].t; if (d > 0) diffs.push(d); }
  if (!diffs.length) return 900;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] || 900;
}

function bothSides(T, C, P, ctx) {
  const buy = evaluateBuy(T, C, P, ctx);
  const sell = sellFromBuy(evaluateBuy(mirrorBars(T), C ? mirrorBars(C) : null, mirrorBars(P), ctx));
  return { buy, sell };
}

/**
 * MTF scope: M15 trigger series, M5 confirmation series, premium/discount from
 * H1 when it carries >= 40 valid bars else from M15. Both sides always evaluated.
 */
export function evaluateMallahUnified(input = {}) {
  const scope = 'mtf';
  const { m1, m5, m15, h1 } = input || {};
  const trig = cleanSeries(m15);
  if (trig.error) return mallahUnavailable(`M15 trigger series unavailable (${trig.error})`, scope);
  const conf = cleanSeries(m5);
  const pdH1 = cleanSeries(h1);
  const P = pdH1.bars && pdH1.bars.length >= MIN_BARS ? pdH1.bars : trig.bars;
  const m1Bars = cleanSeries(m1).bars || null;
  const ctx = {
    single: false,
    triggerWidthSec: medianWidthSec(trig.bars),
    m1LastBullish: Boolean(m1Bars && m1Bars.length && m1Bars[m1Bars.length - 1].c > m1Bars[m1Bars.length - 1].o),
  };
  const { buy, sell } = bothSides(trig.bars, conf.bars || null, P, ctx);
  return {
    engine: MALLAH_ENGINE, version: MALLAH_VERSION, analysisOnly: true, executionImplied: false,
    scope, available: true, reason: null, buy, sell,
  };
}

/** Single-timeframe scope (Signal Analyzer screen): every step on one series. */
export function evaluateMallahSingleTf(candles, { timeframe } = {}) {
  const scope = 'single';
  const cleaned = cleanSeries(candles);
  if (cleaned.error) return mallahUnavailable(cleaned.error, scope);
  const ctx = { single: true, triggerWidthSec: medianWidthSec(cleaned.bars), m1LastBullish: false };
  const { buy, sell } = bothSides(cleaned.bars, null, cleaned.bars, ctx);
  return {
    engine: MALLAH_ENGINE, version: MALLAH_VERSION, analysisOnly: true, executionImplied: false,
    scope, available: true, reason: null, timeframe: timeframe || null, buy, sell,
  };
}

/** The preferred side's result ('BUY'/'SELL'); without a preference, the higher-graded side (BUY on a tie). */
export function selectMallahSide(result, preferredSide) {
  if (!result || result.available !== true || !result.buy || !result.sell) return null;
  if (preferredSide === 'BUY') return result.buy;
  if (preferredSide === 'SELL') return result.sell;
  const rank = (g) => (g === 'A+' ? 2 : g === 'A' ? 1 : 0);
  return rank(result.sell.grade) > rank(result.buy.grade) ? result.sell : result.buy;
}
