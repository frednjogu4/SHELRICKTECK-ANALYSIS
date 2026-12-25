/* ================================================================
 * Deterministic candle scripts for the ORB / SMC suites.
 *
 * EVERYTHING here is a synthetic fixture. These are not market data and
 * they are not claimed to resemble any real instrument. They exist so a
 * rule can be shown to fire, and — just as importantly — so a rule can
 * be shown NOT to fire when the evidence is missing.
 *
 * Bars are { time, open, high, low, close, volume } with `time` in UTC
 * seconds, always ascending and always complete (closed candles only).
 * ================================================================ */

export const T = (iso) => Math.floor(Date.parse(iso) / 1000);

/** Build bars from a compact script of [deltaOpen, deltaClose, wickHigh, wickLow]. */
export function script({ startSec, stepSec = 300, start = 100, bars }) {
  let px = start;
  const out = [];
  let t = startSec;
  for (const b of bars) {
    const [move, wickUp = 0.1, wickDown = 0.1, forceOpen] = Array.isArray(b) ? b : [b, 0.1, 0.1];
    const open = forceOpen != null ? forceOpen : px;
    const close = open + move;
    out.push({
      time: t,
      open: round(open), high: round(Math.max(open, close) + wickUp),
      low: round(Math.min(open, close) - wickDown), close: round(close),
      volume: 100 + Math.round(Math.abs(move) * 500)
    });
    px = close;
    t += stepSec;
  }
  return out;
}

const round = (v) => Math.round(v * 1e5) / 1e5;

/** Flat drift used as the "quiet market" WAIT fixture. */
export function flatSeries({ startSec, count = 200, stepSec = 300, base = 100 }) {
  return script({
    startSec, stepSec, start: base,
    bars: Array.from({ length: count }, (_, i) => [Math.sin(i / 5) * 0.05, 0.06, 0.06])
  });
}

/**
 * A textbook BULLISH liquidity sweep sequence (fixture, not a claim):
 *   1. a swing low is established
 *   2. price wicks below it and closes back above  → sweep + reclaim
 *   3. two large bullish bodies                     → displacement
 *   4. a close above the previous swing high        → BOS
 *   5. a three-candle gap inside the leg            → FVG
 *   6. price drifts back into the gap midpoint      → retrace
 */
export function bullishSweepSeries({ startSec, stepSec = 300, base = 100 }) {
  const bars = [];
  let px = base;
  const at = () => startSec + bars.length * stepSec;
  const bar = (open, high, low, close, volume) => {
    bars.push({ time: at(), open: round(open), high: round(high), low: round(low), close: round(close), volume });
    px = close;
  };
  const push = (move, wu = 0.04, wd = 0.04, vol = 100) => bar(px, px + Math.max(0, move) + wu, px + Math.min(0, move) - wd, px + move, vol);

  /* ---- context chop: keeps ATR and the median body small ---- */
  for (let i = 0; i < 20; i++) push(i % 2 ? 0.06 : -0.06);

  /* ---- swing low, confirmed by two higher lows after it ---- */
  push(-0.25, 0.03, 0.05);
  push(-0.30, 0.03, 0.05);
  const swingLow = px - 0.12;
  bar(px, px + 0.05, swingLow, px + 0.02, 160);
  push(0.14, 0.04, 0.03);
  push(0.12, 0.04, 0.03);

  /* ---- swing high, confirmed by two lower highs after it ---- */
  push(0.30, 0.10, 0.02);
  const swingHigh = px + 0.10;
  push(-0.18, 0.04, 0.04);
  push(-0.16, 0.04, 0.04);
  /* ---- drift back down but holding above the swing low ---- */
  for (let i = 0; i < 4; i++) push(-0.06, 0.03, 0.05);

  /* 1) SELL-SIDE LIQUIDITY SWEEP: a wick under the swing low, closed back above */
  const sweepOpen = px;
  bar(sweepOpen, sweepOpen + 0.06, swingLow - 0.18, sweepOpen + 0.20, 520);

  /* 2) DISPLACEMENT: three large bullish bodies.
        3) BOS: the first of them already closes above the swing high.
        The D1 high / D3 low pair leaves the fair value gap. */
  const d1 = px;
  bar(d1, d1 + 0.90, d1 - 0.03, d1 + 0.86, 900);
  const d2 = px;
  bar(d2, d2 + 0.90, d2 - 0.02, d2 + 0.84, 980);
  const d3 = px;
  bar(d3, d3 + 0.74, d3 - 0.02, d3 + 0.70, 860);

  /* a final follow-through bar above the gap */
  push(0.52, 0.04, 0.02, 700);

  /* 4) RETRACEMENT: seven easing bars back down into the gap midpoint */
  for (let i = 0; i < 7; i++) push(-0.26, 0.03, 0.05, 320);

  return {
    candles: bars,
    meta: {
      swingLow: round(swingLow), swingHigh: round(swingHigh),
      sweepExtreme: round(swingLow - 0.18),
      /* the gap the fixture is built to create */
      gapLower: round(d1 + 0.90), gapUpper: round(d3 - 0.02), gapMidpoint: round((d1 + 0.90 + d3 - 0.02) / 2)
    }
  };
}

/** Mirror image of bullishSweepSeries for the SELL read. */
export function bearishSweepSeries({ startSec, stepSec = 300, base = 100 }) {
  const built = bullishSweepSeries({ startSec, stepSec, base });
  /* Reflect every price around a mirror axis. Times are untouched, so the
     sequence order is identical and only the direction flips. */
  const anchor = base + 10;
  const inv = (p) => round(2 * anchor - p);
  const candles = built.candles.map((c) => ({
    time: c.time, open: inv(c.open), high: inv(c.low), low: inv(c.high), close: inv(c.close), volume: c.volume
  }));
  return { candles, meta: { swingLow: inv(built.meta.swingHigh), swingHigh: inv(built.meta.swingLow) } };
}

/**
 * Opening-range fixtures on a fixed UTC day:
 *   quiet pre-session → tight 15-minute range → breakout close beyond it.
 */
export function orbSeries({ dayUtcMs, durationMinutes = 15, breakout = 'UP', confirm = true, preBars = 40, stepSec = 300, base = 1.0800 }) {
  const day = Math.floor(dayUtcMs / 1000);
  const sessionOpen = day + 8 * 3600;                       // 08:00 UTC anchor
  const bars = [];
  let px = base;
  let t = sessionOpen - preBars * stepSec;
  for (let i = 0; i < preBars; i++) {
    const move = 0.0002;
    const open = px, close = px + (i % 2 ? -move : move);
    bars.push({ time: t, open: r5(open), high: r5(Math.max(open, close) + 0.0003), low: r5(Math.min(open, close) - 0.0003), close: r5(close), volume: 120 });
    px = close; t += stepSec;
  }
  /* the range itself */
  const rangeStart = t;
  const rangeBars = Math.max(2, Math.round((durationMinutes * 60) / stepSec));
  for (let i = 0; i < rangeBars; i++) {
    const open = px, close = px + (i % 2 ? -0.0001 : 0.00012);
    bars.push({ time: t, open: r5(open), high: r5(Math.max(open, close) + 0.0002), low: r5(Math.min(open, close) - 0.0002), close: r5(close), volume: 100 });
    px = close; t += stepSec;
  }
  const rangeEnd = t;
  const hi = Math.max.apply(null, bars.filter((b) => b.time >= rangeStart && b.time < rangeEnd).map((b) => b.high));
  const lo = Math.min.apply(null, bars.filter((b) => b.time >= rangeStart && b.time < rangeEnd).map((b) => b.low));
  if (breakout === 'NONE') return { candles: bars, range: { hi: r5(hi), lo: r5(lo), sessionOpen, rangeStart, rangeEnd } };
  if (breakout === 'UP') {
    if (confirm) {
      bars.push({ time: t, open: r5(px), high: r5(hi + 0.0012), low: r5(px - 0.0002), close: r5(hi + 0.0009), volume: 640 });
    } else {
      /* wick-only breach: high beyond ORH, close back inside */
      bars.push({ time: t, open: r5(px), high: r5(hi + 0.0010), low: r5(px - 0.0003), close: r5(hi - 0.0004), volume: 410 });
    }
  } else {
    if (confirm) bars.push({ time: t, open: r5(px), high: r5(px + 0.0002), low: r5(lo - 0.0012), close: r5(lo - 0.0009), volume: 640 });
    else bars.push({ time: t, open: r5(px), high: r5(px + 0.0004), low: r5(lo - 0.0010), close: r5(lo + 0.0004), volume: 410 });
  }
  const after = bars[bars.length - 1].close;
  px = after; t += stepSec;
  return {
    candles: bars,
    range: { hi: r5(hi), lo: r5(lo), sessionOpen, rangeStart, rangeEnd },
    nextTime: t
  };
}

/** A confirmed breakout that then closes back inside the range (false breakout). */
export function orbFalseBreakoutSeries(opts) {
  const f = orbSeries(Object.assign({}, opts, { breakout: 'UP', confirm: true }));
  let t = f.nextTime;
  let px = f.candles[f.candles.length - 1].close;
  f.candles.push({ time: t, open: r5(px), high: r5(px + 0.0003), low: r5(f.range.lo + 0.0002), close: r5((f.range.hi + f.range.lo) / 2), volume: 500 });
  return { candles: f.candles, range: f.range, nextTime: t + 300 };
}

/** A breakout, a retest of ORH that holds (RETEST_ACCEPTED). */
export function orbRetestAcceptedSeries(opts) {
  const f = orbSeries(Object.assign({}, opts, { breakout: 'UP', confirm: true }));
  let t = f.nextTime;
  let px = f.candles[f.candles.length - 1].close;
  const r = (p) => r5(p);
  f.candles.push({ time: t, open: r(px), high: r(px + 0.0002), low: r(f.range.hi - 0.0001), close: r(f.range.hi + 0.0004), volume: 300 }); t += 300;
  px = f.candles[f.candles.length - 1].close;
  f.candles.push({ time: t, open: r(px), high: r(px + 0.0006), low: r(px - 0.0002), close: r(px + 0.0005), volume: 380 });
  return { candles: f.candles, range: f.range, nextTime: t + 300 };
}

const r5 = (v) => Math.round(v * 1e5) / 1e5;

/**
 * A fixture where ONE move satisfies both engines:
 *   1. a 15-minute London opening range forms (ORH / ORL)
 *   2. price WICKS below ORL and closes back inside  → the liquidity sweep
 *      of the opening-range low (no ORB downside breakout: no close below)
 *   3. three large bullish candles drive back through ORH → displacement +
 *      a confirmed ORB close-above breakout + BOS above the pre-range swing
 *   4. the leg leaves a bullish fair value gap
 *   5. price eases back to the gap midpoint, staying above ORL
 */
export function combinedOrbSmcSeries({ dayUtcMs, stepSec = 300, base = 1.0800, durationMinutes = 15, anchorSec = null }) {
  /* The caller passes the session open resolved through sessions.js so the
     fixture follows the real DST-adjusted London clock (07:00Z in winter,
     08:00Z in summer) instead of a hard-coded UTC hour. */
  const sessionOpen = Number.isFinite(anchorSec) ? anchorSec : Math.floor(dayUtcMs / 1000) + 8 * 3600;
  const rangeBars = Math.max(2, Math.round((durationMinutes * 60) / stepSec));
  const preBars = 33;                                   // 30 chop + swing high + 2 confirmations
  const bars = [];
  let px = base;
  let t = sessionOpen - preBars * stepSec;              // the range starts exactly at sessionOpen
  const bar = (open, high, low, close, volume) => { bars.push({ time: t, open: r5(open), high: r5(high), low: r5(low), close: r5(close), volume }); px = close; t += stepSec; };
  const push = (move, wu = 0.0003, wd = 0.0003, vol = 120) => bar(px, px + Math.max(0, move) + wu, px + Math.min(0, move) - wd, px + move, vol);

  /* pre-session chop that leaves a swing high above the later range */
  for (let i = 0; i < 30; i++) push(i % 2 ? 0.0004 : -0.0004);
  /* a modest pre-session swing high — the break target sits below the
     fair value gap that the displacement leg will leave */
  push(0.0005, 0.0003, 0.0002);
  const preSwingHigh = bars[bars.length - 1].high;
  push(-0.0004, 0.0002, 0.0004);
  push(-0.0003, 0.0002, 0.0004);

  /* 1) the opening range, aligned to the session open */
  const rangeStart = t;
  for (let i = 0; i < rangeBars; i++) {
    const open = px, close = px + (i % 2 ? -0.00012 : 0.00014);
    bar(open, Math.max(open, close) + 0.0002, Math.min(open, close) - 0.0002, close, 110);
  }
  const rangeEnd = t;
  const inRange = bars.filter((b) => b.time >= rangeStart && b.time < rangeEnd);
  const orh = Math.max.apply(null, inRange.map((b) => b.high));
  const orl = Math.min.apply(null, inRange.map((b) => b.low));

  /* 2) SELL-SIDE SWEEP of the opening-range low, reclaimed on the close.
        No candle CLOSES below ORL, so the ORB engine records no downside
        breakout — only the liquidity grab. */
  const sweepLow = orl - 0.0009;
  bar(px, px + 0.0003, sweepLow, orl + 0.0004, 520);

  /* 3) DISPLACEMENT through ORH: each bar is a large bullish close and the
        d1-high / d3-low pair leaves the fair value gap. */
  const d1 = px;
  bar(d1, d1 + 0.0026, d1 - 0.0001, d1 + 0.0025, 900);
  const d2 = px;
  bar(d2, d2 + 0.0023, d2 - 0.0001, d2 + 0.0022, 980);
  const d3 = px;
  bar(d3, d3 + 0.0021, d3 - 0.0001, d3 + 0.0020, 860);
  const gapLower = d1 + 0.0026, gapUpper = d3 - 0.0001, gapMid = (gapLower + gapUpper) / 2;
  push(0.0012, 0.0002, 0.0001, 700);

  /* 5) retracement that reaches the gap midpoint but never closes back
        inside the range — the breakout has to survive its own retest. */
  const step = 0.0006;
  const toMid = px - gapMid;
  const nBars = Math.max(1, Math.ceil(toMid / step) + 1);
  for (let i = 0; i < nBars; i++) {
    const open = px, close = px - step;
    if (close <= gapMid) { bar(open, open + 0.0001, Math.min(close, gapMid) - 0.00006, Math.max(gapMid, orl + 0.0006), 320); break; }
    bar(open, open + 0.0001, close - 0.0002, close, 320);
  }

  return {
    candles: bars,
    anchorSec: sessionOpen,
    meta: { orh: r5(orh), orl: r5(orl), preSwingHigh: r5(preSwingHigh), sweepLow: r5(sweepLow), rangeStart, rangeEnd, gapLower: r5(gapLower), gapUpper: r5(gapUpper), gapMid: r5(gapMid) }
  };
}

/** Closed daily candles with a persistent direction, for the bias engine. */
/**
 * Daily candles for bias / PDH-PDL / weekly-level context.
 *
 * The series ENDS at `base` — the price the intraday fixtures trade at — so
 * the daily context is always on the same scale and at the same level as the
 * session under review. A level 20% away from the traded price is not context,
 * it is a bug, and the engines now refuse to use it.
 * `driftRate` is a per-session compound rate (0.0008 ≈ +23% over a year).
 */
export function dailySeries({ endSec, count = 260, stepSec = 86400, base = 100, driftRate = 0.0008, wiggleRate = 0.004 }) {
  const bars = new Array(count);
  let close = base;
  let t = endSec;
  for (let i = count - 1; i >= 0; i--) {
    const g = driftRate + wiggleRate * Math.sin(i / 12);
    const open = close / (1 + g);
    const span = Math.abs(close) * wiggleRate * 0.6;
    bars[i] = {
      time: t,
      open: r5(open),
      high: r5(Math.max(open, close) + span),
      low: r5(Math.min(open, close) - span),
      close: r5(close),
      volume: 1000 + i
    };
    close = open;
    t -= stepSec;
  }
  return bars;
}

/**
 * Equal-lows sweep: two swing lows at the SAME price (internal liquidity),
 * then a wick through both and a close back above — the classic liquidity grab.
 */
export function equalLowSweepSeries({ startSec, stepSec = 300, base = 2000 }) {
  const bars = [];
  let t = startSec;
  const bar = (open, high, low, close, volume) => { bars.push({ time: t, open: r5(open), high: r5(high), low: r5(low), close: r5(close), volume }); t += stepSec; };
  /* ramp down to the first equal low */
  bar(base + 1.0, base + 1.2, base + 0.6, base + 0.7, 100);
  bar(base + 0.7, base + 0.9, base + 0.3, base + 0.5, 100);
  const eql = base + 0.20;
  bar(base + 0.5, base + 0.6, eql, base + 0.45, 140);          /* swing low #1 */
  bar(base + 0.45, base + 0.9, base + 0.40, base + 0.85, 120);
  bar(base + 0.85, base + 1.1, base + 0.60, base + 0.70, 120);
  bar(base + 0.70, base + 0.95, base + 0.50, base + 0.80, 120);
  bar(base + 0.80, base + 0.90, eql, base + 0.75, 150);         /* swing low #2, same price */
  bar(base + 0.75, base + 1.0, base + 0.55, base + 0.95, 120);
  bar(base + 0.95, base + 1.2, base + 0.70, base + 0.80, 120);
  bar(base + 0.80, base + 1.05, base + 0.60, base + 0.95, 120);
  bar(base + 0.95, base + 1.30, eql - 0.22, base + 1.20, 900);  /* the grab + reclaim */
  for (let i = 0; i < 4; i++) bar(base + 1.2 + i * 0.1, base + 1.45 + i * 0.1, base + 1.1 + i * 0.1, base + 1.4 + i * 0.1, 200);
  return { candles: bars, meta: { equalLow: r5(eql), sweepExtreme: r5(eql - 0.22) } };
}

/**
 * A series whose volatility changes deliberately: quiet, then expanded, then
 * abnormally wide. Used to prove the backtest reports regimes separately
 * instead of blending them into one average.
 */
export function regimeShiftSeries({ startSec, stepSec = 300, base = 1.08, blocks = [[0.00006, 0.00012], [0.0005, 0.0012], [0.0018, 0.004]], perBlock = 400 }) {
  const bars = [];
  let t = startSec;
  let px = base;
  let i = 0;
  for (const [drift, wiggle] of blocks) {
    for (let k = 0; k < perBlock; k++, i++) {
      const dir = k % 2 === 0 ? 1 : -1;
      const move = drift * dir + Math.sin(i / 5) * wiggle * 0.5;
      const open = px, close = r5(px + move);
      bars.push({ time: t, open: r5(open), high: r5(Math.max(open, close) + wiggle * 0.35), low: r5(Math.min(open, close) - wiggle * 0.35), close, volume: 100 + (i % 7) * 10 });
      px = close; t += stepSec;
    }
  }
  return bars;
}

/* ================================================================
 * Playbook fixtures (smc-playbooks-v1) — synthetic scripts for the
 * five chart playbooks in server/lib/smc/playbooks.js.
 * ================================================================ */
function pathBuilder(startSec, stepSec = 900) {
  const bars = [];
  let t = startSec, prev = null;
  const at = (close, { hi = null, lo = null, w = 0.25 } = {}) => {
    const open = prev == null ? close : prev;
    bars.push({ time: t, open: round(open), high: round(hi == null ? Math.max(open, close) + w : hi), low: round(lo == null ? Math.min(open, close) - w : lo), close: round(close), volume: 100 });
    t += stepSec; prev = close;
  };
  const run = (to, steps, w = 0.25) => { const from = prev; for (let i = 1; i <= steps; i++) at(from + (to - from) * i / steps, { w }); };
  const pad = (around, n = 25) => { at(around); for (let i = 0; i < n; i++) at(around + (i % 2 ? 0.12 : -0.12), { w: 0.08 }); };
  return { bars, at, run, pad, last: () => prev };
}

/** BUY structure chain: HH 110 → LL 98 → MSS above 104.2 → HL 103.2 → BOS above 107.2. */
export function structureBuySeries({ startSec, stepSec = 900 }) {
  const b = pathBuilder(startSec, stepSec);
  b.pad(108.5, 25);
  b.at(108.5);
  b.at(109, { hi: 110, lo: 108.6 });
  b.at(108.2, { w: 0.4 }); b.at(108.6, { w: 0.3 });
  b.run(102, 4, 0.3);
  b.at(101, { lo: 100 });
  b.at(102.3, { w: 0.3 }); b.at(103.4, { w: 0.3 });
  b.at(103.9, { hi: 104.2 });
  b.at(103, { w: 0.3 }); b.at(101.8, { w: 0.3 }); b.at(100.6);
  b.at(99.6, { lo: 98, hi: 100.2 });
  b.at(100.6, { w: 0.3 }); b.at(101.9, { w: 0.3 });
  b.at(105.6, { hi: 106.1, lo: 104.9 });           /* MSS close above 104.2 */
  b.at(106.6, { hi: 107.2, lo: 106.2 });
  b.at(105.8, { w: 0.35 }); b.at(105.2, { w: 0.3 });
  b.at(104.2, { lo: 103.2, hi: 105 });             /* HL 103.2 */
  b.at(104.9, { w: 0.3 }); b.at(105.7, { w: 0.3 });
  b.at(108, { hi: 108.4, lo: 107.6 });             /* BOS close above 107.2 */
  b.at(108.6);
  return { candles: b.bars, meta: { hh: 110, ll: 98, hl: 103.2 } };
}

/** BUY ICT reversal: HH/HL expansion → SSL sweep 102.3 → MSS above 107.3 → leg to 110 → OTE rejection. */
export function ictBullReversalSeries({ startSec, stepSec = 900 }) {
  const b = pathBuilder(startSec, stepSec);
  b.pad(100.5, 40);
  b.at(100.5);
  b.at(99.9, { lo: 99.4 });                        /* swing low 99.4 */
  b.at(101.2); b.at(102.6);
  b.at(104.6, { hi: 105.1 });                      /* swing high 105.1 */
  b.at(103.8, { w: 0.3 }); b.at(103.1, { w: 0.3 });
  b.at(101.6, { lo: 101.2 });                      /* HL 101.2 */
  b.at(102.7); b.at(103.9);
  b.at(106.8, { hi: 107.3 });                      /* HH 107.3 */
  b.at(106, { w: 0.3 }); b.at(105.4, { w: 0.3 });
  b.at(103.2, { lo: 102.8 });                      /* HL #2 = the pool, 102.8 */
  b.at(103.9, { w: 0.3 }); b.at(104.1, { w: 0.3 });
  b.at(104.5, { lo: 102.3, hi: 105 });             /* sweep: wick 102.3, close back above */
  b.at(106.5, { w: 0.4 });
  b.at(108.2, { hi: 108.7, lo: 107.9 });           /* MSS close above 107.3 */
  b.at(109.5, { hi: 110, lo: 109.1 });             /* leg top 110 */
  b.at(109.8, { w: 0.3 });
  b.at(106, { w: 0.4 });
  b.at(104.8, { lo: 104.4, hi: 106.2 });           /* into the OTE zone */
  b.at(105.8, { lo: 105, hi: 106 });               /* rejection close above the zone */
  return { candles: b.bars, meta: { pool: 102.8, sweepExtreme: 102.3, legTop: 110, internalHigh: 107.3 } };
}

/** BUY EMA-cross chain: long decline from 140 (9<21) → demand sweep at 111.9 → rally BOS + golden cross → deep FVG retest rejection. */
export function emaCrossBuySeries({ startSec, stepSec = 900 }) {
  const b = pathBuilder(startSec, stepSec);
  b.pad(140, 40);
  b.at(140);
  b.run(112.6, 40, 0.3);                           /* steep decline, 9 EMA below 21 EMA */
  b.at(112.6, { lo: 112.3 });                      /* demand pool 112.3 */
  b.at(113.4, { w: 0.3 }); b.at(114.1, { w: 0.3 });
  b.at(114.7, { hi: 115 });                        /* internal swing high 115 */
  b.at(114.2, { w: 0.3 }); b.at(113.5, { w: 0.3 });
  b.at(113.8, { lo: 111.9 });                      /* sweep: wick 111.9, close back above 112.3 */
  b.at(114.8, { hi: 115.1, lo: 113.9 });
  b.at(116.8, { hi: 117.1, lo: 115.9 });           /* BOS close above 115 */
  b.at(118.6, { w: 0.5 });
  b.at(120.4, { w: 0.5 });                         /* golden cross zone */
  b.at(122.2, { w: 0.5 });
  b.at(120.5, { w: 0.5 });
  b.at(118.8, { w: 0.4 });
  b.at(117.2, { w: 0.4 });
  b.at(115.9, { lo: 115.4 });
  b.at(116.7, { lo: 115.5, hi: 117 });             /* FVG retest rejection close */
  return { candles: b.bars, meta: { pool: 112.3, sweepExtreme: 111.9, internalHigh: 115 } };
}

/** Cup & handle: rounded base 80 under a ~100.5 neckline + contracting handle. Variant via `append`. */
export function cupHandleSeries({ startSec, stepSec = 14400, append = 'forming' }) {
  const b = pathBuilder(startSec, stepSec);
  const total = 130, bottomAt = 65;
  for (let i = 0; i < total; i++) {
    const ph = i / total;
    const base = 90 - 10 * Math.cos((ph - 0.5) * Math.PI * 1.9);
    const close = i === 5 ? 100.1 : base;
    const hi = i === 5 ? 100.5 : close + 0.35;
    const lo = i === bottomAt ? 79.6 : close - 0.35;
    b.at(i === bottomAt ? 80.2 : close, { hi, lo: i === bottomAt ? 79.6 : lo });
  }
  /* right rim touch */
  b.at(100.2, { hi: 100.6, lo: 99.4 });
  /* handle: 12 contracting bars drifting down 98.6 → 96.8 */
  for (let i = 0; i < 12; i++) {
    const c = 98.6 - i * 0.16;
    b.at(c, { hi: c + 0.55 - i * 0.02, lo: c - 0.55 + i * 0.02 });
  }
  if (append === 'breakout') { b.at(101.3, { hi: 101.7, lo: 100.2 }); b.at(101.6, { hi: 102, lo: 100.7 }); }
  if (append === 'rejection') { b.at(96.2, { hi: 100.4, lo: 95.9 }); b.at(95.8, { hi: 96.6, lo: 95.5 }); }
  return { candles: b.bars, meta: { cupLow: 79.6, necklineApprox: 100.5 } };
}

/** Rising staircase for HTF direction layers. */
export function risingStairSeries({ startSec, stepSec = 3600, bars = 120, from = 100 }) {
  const b = pathBuilder(startSec, stepSec);
  let px = from;
  b.at(px);
  for (let i = 1; i < bars; i++) {
    px += 0.55 + Math.sin(i / 4) * 0.5;
    if (i % 9 === 4) b.at(px, { hi: px + 1.2, lo: px - 0.5 });
    else if (i % 9 === 7) b.at(px, { lo: px - 1.1, hi: px + 0.5 });
    else b.at(px, { w: 0.3 });
  }
  return { candles: b.bars };
}

/** BUY MACD chain: long decline from 140 → bottom near 112 → rally; MACD(12,26,9) crosses up with expanding histogram. */
export function macdBuySeries({ startSec, stepSec = 900 }) {
  const b = pathBuilder(startSec, stepSec);
  b.pad(140, 35);
  b.at(140, { hi: 140.4 });
  b.run(112.4, 38, 0.3);                           /* steep decline: MACD below signal */
  b.at(112.9, { lo: 112.2 });                      /* swing support ~112.2 */
  b.at(114.2, { w: 0.4 });
  b.at(116, { w: 0.45 });
  b.at(117.8, { w: 0.45 });
  b.at(119.6, { w: 0.45 });
  b.at(121.2, { w: 0.45 });
  return { candles: b.bars, meta: { support: 112.2 } };
}

/** BUY confluence chain: 3 rising swing lows on a trendline → BOS → pullback to demand/trendline → bullish engulfing (+ live FVG). */
export function confluenceBuySeries({ startSec, stepSec = 900 }) {
  const b = pathBuilder(startSec, stepSec);
  b.pad(100.5, 45);
  b.at(100.4);
  b.at(99.9, { lo: 99.6 });                        /* swing low 1: 99.6 */
  b.at(100.8, { w: 0.3 }); b.at(102, { w: 0.35 });
  b.at(104.4, { w: 0.35 }); b.at(106, { hi: 106.6, lo: 105.4 });
  b.at(105.2, { w: 0.35 }); b.at(104.1, { w: 0.35 });
  b.at(102.2, { lo: 101.7 });                      /* swing low 2: 101.7 (collinear on the trendline) */
  b.at(104, { w: 0.35 }); b.at(105.3, { w: 0.35 });
  b.at(106.6, { hi: 106.9, lo: 106 });             /* BOS leg starts */
  b.at(108.9, { hi: 109.3, lo: 108.3 });
  b.at(109.6, { hi: 110, lo: 109.1 });             /* close above 106.6 = BOS */
  b.at(108.8, { w: 0.4 }); b.at(107.9, { w: 0.4 });
  b.at(106.9, { w: 0.4 }); b.at(106.1, { hi: 106.4, lo: 105.7 });
  b.at(105.5, { hi: 105.9, lo: 105.2 });           /* pullback */
  b.at(105.3, { hi: 105.8, lo: 105 });             /* swing low 3: 105 (third touch) */
  b.at(106.5, { open: undefined, hi: 106.8, lo: 105.1 }); /* bullish engulfing of the prior bar */
  b.at(107.4, { hi: 107.7, lo: 106.6 });           /* live FVG above the pullback highs */
  b.at(108.2, { w: 0.35 });
  return { candles: b.bars, meta: { low1: 99.6, low2: 101.7, low3: 105, bosLevel: 106.6 } };
}

/** BUY FVG-execution chain (15M): bearish structure → CHoCH → displacement → FVG → retracement to midpoint. */
export function fvgModelBuySeries({ startSec, stepSec = 900 }) {
  const b = pathBuilder(startSec, stepSec);
  b.pad(108.5, 40);
  b.at(108.5);
  b.at(109, { hi: 110, lo: 108.6 });                /* HH 110 */
  b.at(108.2, { w: 0.4 }); b.at(108.6, { w: 0.3 });
  b.run(102, 4, 0.3);
  b.at(101, { lo: 100 });                           /* swing low 100 */
  b.at(102.3, { w: 0.3 }); b.at(103.4, { w: 0.3 });
  b.at(103.9, { hi: 104.2 });                       /* internal swing high 104.2 (LH) */
  b.at(103, { w: 0.3 }); b.at(101.8, { w: 0.3 }); b.at(100.6);
  b.at(99.6, { lo: 98, hi: 100.2 });                /* LL 98 */
  b.at(100.6, { w: 0.3 }); b.at(101.9, { w: 0.3 });
  b.at(105.6, { hi: 106.1, lo: 101.5 });            /* CHoCH close > 104.2, wide displacement candle */
  b.at(106.6, { hi: 107.2, lo: 106.2 });            /* FVG forms: [102.2 , 106.2], midpoint 104.2 */
  b.at(105.8, { w: 0.35 });                         /* retracement into the zone */
  b.at(105.2, { w: 0.3 });
  b.at(104.2, { lo: 103.2, hi: 105 });              /* reaches the midpoint exactly */
  b.at(104.9, { w: 0.3 }); b.at(105.7, { w: 0.3 });
  return { candles: b.bars, meta: { hh: 110, gapLower: 102.2, gapUpper: 106.2, gapMidpoint: 104.2, breakLevel: 104.2 } };
}

/** Lower-timeframe (5M vs 15M HTF) script: quiet pad, then a lower-low + MSS close inside the HTF retracement window. */
export function fvgModelLowerBuySeries({ startSec, stepSec = 300 }) {
  const b = pathBuilder(startSec, stepSec);
  b.pad(105, 175);
  b.at(104.6);
  b.at(104, { lo: 103.8 });                         /* LTF swing low 103.8 */
  b.at(105.2, { w: 0.3 }); b.at(106, { hi: 106.4 });/* LTF internal swing high 106.4 */
  b.at(105.4, { w: 0.3 }); b.at(104.8, { w: 0.3 });
  b.at(104.2, { lo: 103.5 });                       /* LTF lower low 103.5 */
  b.at(105, { w: 0.3 });
  b.at(106.8, { hi: 107, lo: 106.5 });              /* LTF MSS close > 106.4 */
  b.at(107.4, { w: 0.3 });
  return { candles: b.bars, meta: { internalHigh: 106.4 } };
}
