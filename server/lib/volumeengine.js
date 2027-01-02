/**
 * SHELRICKTECH — Volume Analysis Engine (Volume Profile, buy/sell imbalance & Fair Value Gaps).
 *
 * One pure, dependency-free implementation shared by the browser app, the PC server and the
 * Cloudflare Worker (imported from src/signalanalyzermodel.js, server/lib/analyzer paths and
 * server/lib/proscalper.js), so every surface reads the SAME volume numbers.
 *
 * Honesty rules enforced here (audit, 30 Dec 2026):
 *  - Volume KIND is always declared, never assumed silently: 'exchange' (provider-published traded
 *    volume: Yahoo/Twelve Data/Finnhub), 'tick' (MT5 tick volume from the local bridge),
 *    'estimated' (Deriv tick-count proxy — quote observations, NOT traded volume) or 'unavailable'
 *    (Deriv public candles publish no volume at all; their legacy wire value 0 with the
 *    non-enumerable `volumeAvailable=false` marker is ABSENT volume, never real zero volume).
 *  - Nothing is fabricated: when the kind is unavailable or coverage is too thin, the volume
 *    blocks are null with an explicit reason — the signal engine keeps working without them.
 *  - Buy/sell split is a BAR-LEVEL estimate from close location within each candle's range. No
 *    aggressor-side tick data exists in any app feed, so the split is always labelled an estimate
 *    in the UI note (`splitMethod`), for every kind.
 *  - Only the candles handed in are used (callers pass CLOSED candles); no look-ahead, no
 *    repainting: every value is a function of bars up to and including the last closed bar.
 *  - FVG geometry is price-only (same detection semantics as src/strategy/zones.ts: three-candle
 *    gap, displacement middle candle body >= 50% of its range, gap >= 0.15 x ATR) and is computed
 *    even when volume is unavailable, because it never depended on volume.
 */

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

export const VOLUME_KINDS = Object.freeze(['exchange', 'tick', 'estimated', 'unavailable']);

export const VOLUME_KIND_LABELS = Object.freeze({
  exchange: 'Exchange volume',
  tick: 'Tick volume',
  estimated: 'Estimated volume (tick-count proxy)',
  unavailable: 'Volume unavailable',
});

const PROFILE_BARS = 100;
const PROFILE_ROWS = 30;
const VALUE_AREA_PCT = 0.7;
const SESSION_MIN_BARS = 3;
const IMBALANCE_WINDOW = 20;
const CVD_BARS = 100;
const FVG_SCAN_BARS = 120;
const FVG_MIN_ATR = 0.15; /* matches src/strategy/config.ts fvgMinAtr default */
const MIN_PROFILE_BARS = 20;
const MIN_IMBALANCE_BARS = 21;

/** Candle times may arrive in seconds (app contract) or milliseconds (Pro Scalper rows). */
function toSec(time) {
  const t = Number(time);
  if (!Number.isFinite(t) || t <= 0) return null;
  return Math.floor(t > 1e11 ? t / 1000 : t);
}

/**
 * Normalise + validate a candle series for the engine. Returns null when the series cannot be
 * used at all (non-array, empty, unordered, duplicate timestamps, corrupt OHLC). Rows are NEVER
 * sorted or dropped silently — a corrupt series rejects the whole volume block, mirroring the
 * shared analysis contract.
 */
export function normalizeVolumeCandles(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const out = [];
  let previous = -Infinity;
  for (const row of rows) {
    if (!row || typeof row !== 'object') return null;
    const t = toSec(row.time ?? row.t);
    const o = Number(row.open ?? row.o), h = Number(row.high ?? row.h), l = Number(row.low ?? row.l), c = Number(row.close ?? row.c);
    if (t === null || ![o, h, l, c].every((v) => Number.isFinite(v) && v > 0)) return null;
    if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) return null;
    if (t <= previous) return null; /* duplicate or out of order: reject, never sort away */
    previous = t;
    const rawV = row.volume ?? row.v;
    const v = rawV === undefined || rawV === null || rawV === '' ? 0 : Number(rawV);
    out.push({ time: t, open: o, high: h, low: l, close: c, volume: Number.isFinite(v) && v > 0 ? v : 0 });
  }
  return out;
}

/**
 * Declare what kind of volume (if any) a candle series really carries.
 * Precedence: explicit caller declaration -> per-candle volumeSource -> history source text ->
 * conservative 'tick' for undeclared positive volume. Deriv sources always win as 'unavailable'
 * (their candles publish no volume; a positive-looking value there would be the legacy 0 wire).
 * Coverage < 50% positive bars means the provider does not really publish volume for this series.
 */
export function deriveVolumeKind(history, candles) {
  const rows = Array.isArray(candles) ? candles : [];
  const source = history && typeof history === 'object' && typeof history.source === 'string' ? history.source : '';
  const declared = history && typeof history === 'object' && VOLUME_KINDS.includes(history.volumeKind) ? history.volumeKind : null;
  const positive = rows.filter((c) => Number(c && c.volume) > 0).length;
  const coverage = rows.length ? positive / rows.length : 0;

  /* Per-candle provenance (Pro Scalper's Deriv tick-count proxy stamps every row). */
  let candleSource = '';
  if (rows.length) {
    const tagged = rows.filter((c) => c && typeof c.volumeSource === 'string' && c.volumeSource);
    if (tagged.length / rows.length >= 0.9) candleSource = tagged[0].volumeSource;
  }

  const finish = (kind, reason) => ({ kind, label: VOLUME_KIND_LABELS[kind], source: source || candleSource || '', coverage, reason });
  if (coverage < 0.5) {
    return finish('unavailable', /deriv/i.test(source) || /deriv/i.test(candleSource)
      ? 'Deriv public candles publish no traded volume. Volume analytics are withheld rather than estimated as exchange volume; Fair Value Gaps (price geometry) are still shown.'
      : 'Provider candles carry positive volume on fewer than half the bars, so no volume kind can be declared honestly. Volume analytics are withheld.');
  }
  if (/deriv/i.test(source) && !/proxy|tick-count/i.test(candleSource)) {
    return finish('unavailable', 'Deriv public candles publish no traded volume. Volume analytics are withheld rather than estimated as exchange volume; Fair Value Gaps (price geometry) are still shown.');
  }
  if (declared && declared !== 'unavailable') return finish(declared, '');
  if (candleSource) {
    if (/proxy|tick-count|estimated/i.test(candleSource)) return finish('estimated', 'Tick-count proxy: Deriv quote observations counted per candle. This is activity, not traded volume.');
    if (/tick/i.test(candleSource)) return finish('tick', '');
    return finish('unavailable', 'Candles carry an unrecognised volume provenance; treated as unavailable rather than guessed.');
  }
  const src = source.toLowerCase();
  if (/mt5|exness|bridge/.test(src)) return finish('tick', 'MT5 tick volume from the local broker terminal (tick counts, not exchange traded volume).');
  if (/yahoo|twelve|finnhub|alpha|exchange/.test(src)) return finish('exchange', '');
  return finish('tick', 'Provider volume arrived without a declared kind; treated conservatively as tick volume.');
}

/* ------------------------------------------------------------------ profile */

function atr14(bars) {
  if (bars.length < 15) return null;
  /* Mean true range over the last 14 bars. Only used to size FVG significance, where the app's
     own chart layer uses Wilder ATR; the 0.15x threshold is identical, so borderline gaps near
     the cut can differ between the two layers — documented, not hidden. */
  const trs = [];
  for (let i = Math.max(1, bars.length - 14); i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1];
    trs.push(Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close)));
  }
  return trs.length ? trs.reduce((a, v) => a + v, 0) / trs.length : null;
}

/**
 * Volume profile over `bars`: each candle's volume is spread across the price bins it overlaps,
 * pro-rata by overlap (the same distribution the chartdesk visible-range profile uses).
 * POC = highest-volume bin centre. Value area = smallest bin set around the POC covering 70% of
 * volume (expanded to the larger neighbour, standard construction). HVN/LVN from bin-volume
 * multiples of the mean bin volume.
 */
export function computeProfile(bars, rows = PROFILE_ROWS) {
  const usable = (bars || []).filter((b) => b && b.volume > 0);
  if (usable.length < 3) return null;
  let lo = Infinity, hi = -Infinity, total = 0;
  for (const b of usable) { lo = Math.min(lo, b.low); hi = Math.max(hi, b.high); total += b.volume; }
  if (!(hi > lo) || !(total > 0)) return null;
  const width = (hi - lo) / rows;
  const bins = new Array(rows).fill(0);
  for (const b of usable) {
    const span = b.high - b.low;
    if (!(span > 0)) { const i = Math.min(rows - 1, Math.max(0, Math.floor((b.close - lo) / width))); bins[i] += b.volume; continue; }
    const from = Math.max(0, Math.floor((b.low - lo) / width)), to = Math.min(rows - 1, Math.floor((b.high - lo) / width));
    for (let i = from; i <= to; i++) {
      const binLo = lo + i * width, binHi = binLo + width;
      const overlap = Math.min(b.high, binHi) - Math.max(b.low, binLo);
      if (overlap > 0) bins[i] += b.volume * (overlap / span);
    }
  }
  let pocIdx = 0;
  for (let i = 1; i < rows; i++) if (bins[i] > bins[pocIdx]) pocIdx = i;
  const centre = (i) => lo + (i + 0.5) * width;
  const target = total * VALUE_AREA_PCT;
  let vaLo = pocIdx, vaHi = pocIdx, vaVol = bins[pocIdx];
  while (vaVol < target && (vaLo > 0 || vaHi < rows - 1)) {
    const up = vaHi < rows - 1 ? bins[vaHi + 1] : -Infinity;
    const down = vaLo > 0 ? bins[vaLo - 1] : -Infinity;
    if (up >= down) { vaHi++; vaVol += bins[vaHi]; } else { vaLo--; vaVol += bins[vaLo]; }
  }
  const mean = total / rows;
  const hvn = [], lvn = [];
  for (let i = 0; i < rows; i++) {
    if (bins[i] >= mean * 1.5) hvn.push({ price: centre(i), volume: bins[i] });
    else if (bins[i] > 0 && bins[i] <= mean * 0.5) lvn.push({ price: centre(i), volume: bins[i] });
  }
  hvn.sort((a, b) => b.volume - a.volume);
  lvn.sort((a, b) => a.volume - b.volume);
  const sum = bins.reduce((a, v) => a + v, 0) || total;
  return {
    poc: centre(pocIdx),
    vah: lo + (vaHi + 1) * width,
    val: lo + vaLo * width,
    valueAreaPct: Math.round(VALUE_AREA_PCT * 100),
    valueAreaSharePct: Math.round((vaVol / sum) * 1000) / 10,
    totalVolume: total,
    barCount: usable.length,
    nodeCount: rows,
    hvn: hvn.slice(0, 5),
    lvn: lvn.slice(0, 5),
    histogram: bins.map((v, i) => ({ lo: lo + i * width, hi: lo + (i + 1) * width, volume: v, poc: i === pocIdx })),
  };
}

/* ------------------------------------------------------------------ imbalance */

/** Bar-level buy/sell split estimate: volume weighted by where the candle closed in its range. */
function splitBar(b) {
  const range = b.high - b.low;
  const loc = range > 0 ? Math.min(1, Math.max(0, (b.close - b.low) / range)) : 0.5;
  const buy = b.volume * loc;
  return { buy, sell: b.volume - buy, delta: buy - (b.volume - buy), loc };
}

function obvSeries(bars) {
  const out = new Array(bars.length).fill(0);
  let obv = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i > 0) obv += bars[i].close > bars[i - 1].close ? bars[i].volume : bars[i].close < bars[i - 1].close ? -bars[i].volume : 0;
    out[i] = obv;
  }
  return out;
}

function computeImbalance(bars, lastAtr) {
  if (bars.length < MIN_IMBALANCE_BARS) return null;
  const last = bars[bars.length - 1];
  const priorVol = bars.slice(-(IMBALANCE_WINDOW + 1), -1).map((b) => b.volume);
  const volumeMA = priorVol.length ? priorVol.reduce((a, v) => a + v, 0) / priorVol.length : null;
  const relativeVolume = volumeMA && volumeMA > 0 ? last.volume / volumeMA : null;

  const window = bars.slice(-IMBALANCE_WINDOW);
  let buy20 = 0, sell20 = 0;
  for (const b of window) { const s = splitBar(b); buy20 += s.buy; sell20 += s.sell; }
  const gross20 = buy20 + sell20;
  const delta20 = buy20 - sell20;
  const deltaPct20 = gross20 > 0 ? (delta20 / gross20) * 100 : 0;
  const bias = deltaPct20 >= 10 ? 'BULLISH' : deltaPct20 <= -10 ? 'BEARISH' : 'NEUTRAL';

  const cur = splitBar(last);
  const gross1 = cur.buy + cur.sell;
  const deltaPct1 = gross1 > 0 ? (cur.delta / gross1) * 100 : 0;

  /* CVD over the last CVD_BARS bars (the window restarts at each analysis — labelled as such). */
  const cvdBars = bars.slice(-CVD_BARS);
  let cvd = 0, cvd10 = 0;
  cvdBars.forEach((b, i) => { const d = splitBar(b).delta; cvd += d; if (i >= cvdBars.length - 10) cvd10 += d; });

  const obv = obvSeries(bars);
  const obvLast = obv[obv.length - 1];
  const obvPrev20 = obv.length > IMBALANCE_WINDOW ? obv[obv.length - 1 - IMBALANCE_WINDOW] : obv[0];
  const priceChg = last.close - bars[Math.max(0, bars.length - 1 - IMBALANCE_WINDOW)].close;
  const obvChg = obvLast - obvPrev20;
  let divergence = null;
  if (priceChg > 0 && obvChg < 0) divergence = 'BEARISH';
  else if (priceChg < 0 && obvChg > 0) divergence = 'BULLISH';

  /* Absorption / exhaustion on the last closed bar (documented thresholds, never guessed). */
  const range = last.high - last.low;
  const body = Math.abs(last.close - last.open);
  let absorption = null, exhaustion = null;
  if (relativeVolume !== null && relativeVolume >= 1.5 && range > 0 && body <= 0.3 * range) {
    if (last.close > last.open && cur.loc <= 0.35) absorption = 'SELLING_ABSORPTION';
    else if (last.close < last.open && cur.loc >= 0.65) absorption = 'BUYING_ABSORPTION';
  }
  if (relativeVolume !== null && relativeVolume >= 2 && lastAtr && lastAtr > 0 && bars.length >= 4) {
    const seq = bars.slice(-4);
    const upRun = seq.every((b, i) => i === 0 || b.close > seq[i - 1].close) && last.close > last.open;
    const dnRun = seq.every((b, i) => i === 0 || b.close < seq[i - 1].close) && last.close < last.open;
    const move = Math.abs(last.close - seq[0].close);
    if ((upRun || dnRun) && move >= 1.5 * lastAtr) exhaustion = upRun ? 'BUYING_CLIMAX' : 'SELLING_CLIMAX';
  }

  return {
    currentVolume: last.volume,
    volumeMA20: volumeMA,
    relativeVolume,
    buyVolume: cur.buy,
    sellVolume: cur.sell,
    delta: cur.delta,
    deltaPct: deltaPct1,
    buyVolume20: buy20,
    sellVolume20: sell20,
    delta20,
    deltaPct20,
    imbalanceBias: bias,
    imbalanceStrengthPct: Math.min(100, Math.abs(deltaPct20) * 2),
    cvd,
    cvdLast10: cvd10,
    cvdSlope: cvd10 > 0 ? 'RISING' : cvd10 < 0 ? 'FALLING' : 'FLAT',
    cvdBars: cvdBars.length,
    obv: obvLast,
    obvChange20: obvChg,
    divergence,
    absorption,
    exhaustion,
    splitMethod: 'Bar-level estimate: each candle volume split by its close location in the range (no aggressor-side tick data in any app feed).',
    windowBars: IMBALANCE_WINDOW,
  };
}

/* ------------------------------------------------------------------ fair value gaps */

/**
 * Displacement Fair Value Gaps with a full lifecycle (mirrors src/strategy/zones.ts detection:
 * middle-candle body >= 50% of range, gap >= FVG_MIN_ATR x ATR at formation).
 * status: UNFILLED (untouched since formation) / PARTIAL (entered, not fully filled) /
 * FILLED (traded through the far side). mitigated = a later candle reached the midpoint before
 * full fill. invalidated = filled through; invalidationPrice is that far side.
 */
export function computeFvgs(bars, lastAtr) {
  if (!bars || bars.length < 10) return null;
  const atr = lastAtr && lastAtr > 0 ? lastAtr : atr14(bars);
  const last = bars[bars.length - 1];
  const start = Math.max(2, bars.length - FVG_SCAN_BARS);
  const bullish = [], bearish = [];
  for (let i = start; i < bars.length; i++) {
    const A = bars[i - 2], B = bars[i - 1], C = bars[i];
    const rangeB = B.high - B.low;
    if (!(rangeB > 0) || Math.abs(B.close - B.open) < 0.5 * rangeB) continue;
    for (const bull of [true, false]) {
      if (bull ? !(B.close > B.open && A.high < C.low) : !(B.close < B.open && A.low > C.high)) continue;
      const bottom = bull ? A.high : C.high;
      const top = bull ? C.low : A.low;
      const size = top - bottom;
      if (!(size > 0)) continue;
      if (atr && size < FVG_MIN_ATR * atr) continue;
      const midpoint = (top + bottom) / 2;
      let fillPct = 0, mitigated = false, mitigationAtSec = null, invalidated = false;
      for (let x = i + 1; x < bars.length; x++) {
        const b = bars[x];
        if (bull) {
          if (b.low <= midpoint && !mitigated) { mitigated = true; mitigationAtSec = b.time; }
          if (b.low < top) fillPct = Math.max(fillPct, Math.min(100, ((top - b.low) / size) * 100));
          if (b.low <= bottom) invalidated = true;
        } else {
          if (b.high >= midpoint && !mitigated) { mitigated = true; mitigationAtSec = b.time; }
          if (b.high > bottom) fillPct = Math.max(fillPct, Math.min(100, ((b.high - bottom) / size) * 100));
          if (b.high >= top) invalidated = true;
        }
      }
      const status = fillPct >= 100 ? 'FILLED' : fillPct > 0 ? 'PARTIAL' : 'UNFILLED';
      const entry = {
        direction: bull ? 'BULLISH' : 'BEARISH',
        top, bottom, midpoint,
        size,
        sizeAtr: atr ? Math.round((size / atr) * 100) / 100 : null,
        formedAtSec: B.time,
        ageBars: bars.length - 1 - (i - 1),
        status,
        fillPct: Math.round(fillPct),
        mitigated,
        mitigationAtSec,
        invalidated,
        invalidationPrice: bull ? bottom : top,
        distanceFromClose: last.close - midpoint,
        distancePct: midpoint !== 0 ? Math.round(((last.close - midpoint) / midpoint) * 10000) / 100 : null,
      };
      (bull ? bullish : bearish).push(entry);
    }
  }
  const nearest = (list) => {
    const live = list.filter((f) => f.status !== 'FILLED');
    if (!live.length) return null;
    return live.reduce((best, f) => (Math.abs(f.distanceFromClose) < Math.abs(best.distanceFromClose) ? f : best), live[0]);
  };
  return {
    bullishCount: bullish.length,
    bearishCount: bearish.length,
    unfilledBullish: bullish.filter((f) => f.status === 'UNFILLED').length,
    unfilledBearish: bearish.filter((f) => f.status === 'UNFILLED').length,
    nearestBullish: nearest(bullish),
    nearestBearish: nearest(bearish),
    bullish: bullish.slice(-8),
    bearish: bearish.slice(-8),
    method: 'Three-candle displacement gaps (middle body >= 50% of range, gap >= 0.15 x ATR), same detection as the chart SMC layer; lifecycle tracked per gap.',
  };
}

/* ------------------------------------------------------------------ main entry */

/**
 * Full volume block for one timeframe's CLOSED candles.
 * opts: { volumeKind, kindLabel, source, timeframe, stale, atr }
 * When volumeKind is omitted it is derived from the candles themselves (conservative).
 */
export function analyzeVolume(candles, opts = {}) {
  const bars = normalizeVolumeCandles(candles);
  const timeframe = typeof opts.timeframe === 'string' ? opts.timeframe : null;
  const stale = opts.stale === true;
  if (!bars) {
    return {
      available: false, valid: false, kind: 'unavailable', kindLabel: VOLUME_KIND_LABELS.unavailable,
      source: typeof opts.source === 'string' ? opts.source : '',
      reason: 'Candle series is missing, empty, unordered or corrupt; no volume analytics were computed.',
      timeframe, stale, bars: 0, coveragePct: 0,
      current: null, imbalance: null, profile: null, sessionProfile: null, obv: null, fvg: null,
      notes: ['Invalid candle series: volume block rejected rather than inferred.'],
    };
  }
  /* Derive from the RAW rows: normalization drops per-candle provenance (volumeSource), which is
     exactly what distinguishes a tick-count proxy. An explicitly declared kind wins for kind/label,
     but the REASON always comes from derivation so an unavailable block says WHY (e.g. Deriv
     publishes no volume) instead of a generic line. */
  const derivedRaw = deriveVolumeKind({ source: opts.source || '', volumeKind: opts.declaredKind }, Array.isArray(candles) ? candles : []);
  const derived = opts.volumeKind && VOLUME_KINDS.includes(opts.volumeKind)
    ? { kind: opts.volumeKind, label: opts.kindLabel || VOLUME_KIND_LABELS[opts.volumeKind], reason: derivedRaw.reason }
    : derivedRaw;
  const kind = derived.kind;
  const last = bars[bars.length - 1];
  const positiveBars = bars.filter((b) => b.volume > 0).length;
  const coveragePct = Math.round((positiveBars / bars.length) * 1000) / 10;
  const available = kind !== 'unavailable' && positiveBars >= 3;
  const notes = [];
  if (derived.reason) notes.push(derived.reason);
  if (stale) notes.push('Candles are stale (feed quiet); volume values describe the last closed bars only and must not be read as live.');

  const lastAtr = opts.atr && Number.isFinite(opts.atr) && opts.atr > 0 ? opts.atr : atr14(bars);
  const fvg = computeFvgs(bars, lastAtr);

  if (!available) {
    return {
      available: false, valid: true, kind, kindLabel: derived.label || VOLUME_KIND_LABELS[kind],
      source: typeof opts.source === 'string' ? opts.source : derived.source || '',
      reason: derived.reason || 'This feed publishes no usable volume for these candles.',
      timeframe, stale, bars: bars.length, coveragePct, atSec: last.time,
      current: null, imbalance: null, profile: null, sessionProfile: null, obv: null, fvg,
      notes,
    };
  }

  const profileBars = bars.slice(-PROFILE_BARS);
  const profile = profileBars.length >= MIN_PROFILE_BARS ? computeProfile(profileBars) : null;
  if (!profile && profileBars.length < MIN_PROFILE_BARS) notes.push(`Volume profile needs ${MIN_PROFILE_BARS} bars with volume; only ${profileBars.length} available, so the profile is withheld.`);
  const imbalance = computeImbalance(bars, lastAtr);
  if (!imbalance) notes.push(`Imbalance needs ${MIN_IMBALANCE_BARS} closed bars; only ${bars.length} available.`);

  /* Session (current UTC day) profile + developing POC from the same window. */
  const dayStart = Math.floor(last.time / 86400) * 86400;
  const sessionBars = bars.filter((b) => b.time >= dayStart);
  let sessionProfile = null, developingPoc = null, developingScope = null;
  if (sessionBars.length >= SESSION_MIN_BARS) {
    sessionProfile = computeProfile(sessionBars);
    if (sessionProfile) { developingPoc = sessionProfile.poc; developingScope = 'current UTC session'; }
  }
  if (developingPoc === null) {
    const rolling = profile || computeProfile(bars.slice(-20));
    if (rolling) { developingPoc = rolling.poc; developingScope = 'last ' + rolling.barCount + ' bars (session too short)'; }
  }

  return {
    available: true, valid: true, kind, kindLabel: derived.label || VOLUME_KIND_LABELS[kind],
    source: typeof opts.source === 'string' ? opts.source : derived.source || '',
    reason: derived.reason || '',
    timeframe, stale, bars: bars.length, coveragePct, atSec: last.time,
    current: imbalance ? {
      volume: imbalance.currentVolume, volumeMA20: imbalance.volumeMA20, relativeVolume: imbalance.relativeVolume,
      delta: imbalance.delta, deltaPct: imbalance.deltaPct,
    } : null,
    imbalance,
    profile,
    sessionProfile,
    developingPoc,
    developingScope,
    obv: imbalance ? { value: imbalance.obv, change20: imbalance.obvChange20, divergence: imbalance.divergence } : null,
    fvg,
    notes,
  };
}

/**
 * Multi-timeframe volume agreement for a map of { timeframe -> volume block }.
 * Purely descriptive: counts how many available frames lean bullish/bearish by imbalance.
 */
export function summarizeVolumeMtf(blocksByTf) {
  const entries = Object.entries(blocksByTf || {});
  const biases = {};
  let bullish = 0, bearish = 0, neutral = 0, unavailable = 0;
  for (const [tf, block] of entries) {
    const bias = block && block.available && block.imbalance ? block.imbalance.imbalanceBias : null;
    biases[tf] = bias;
    if (bias === 'BULLISH') bullish++;
    else if (bias === 'BEARISH') bearish++;
    else if (bias === 'NEUTRAL') neutral++;
    else unavailable++;
  }
  const headline = unavailable === entries.length
    ? 'Volume unavailable on every timeframe for this instrument (feed publishes no volume).'
    : bullish && bearish
      ? `Volume imbalance conflicts across timeframes (${bullish} bullish, ${bearish} bearish).`
      : bullish ? `Volume imbalance leans bullish where measured (${bullish} of ${bullish + bearish + neutral} frames).`
      : bearish ? `Volume imbalance leans bearish where measured (${bearish} of ${bullish + bearish + neutral} frames).`
      : 'Volume imbalance is neutral where measured.';
  return { biases, bullish, bearish, neutral, unavailable, headline };
}
