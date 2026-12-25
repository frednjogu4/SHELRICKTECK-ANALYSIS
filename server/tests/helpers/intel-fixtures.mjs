/* Deterministic generated candles for the Market Intelligence tests (never presented as market data). */
import { TIMEFRAMES } from '../../lib/intel/engine.js';

export const NOW = Date.UTC(2026, 11, 23, 12, 0, 0); // a Wednesday, markets open

export function series(sec, n, { drift = 0, seed = 7, nowMs = NOW, noise = 0.004, wave = 0 } = {}) {
  let s = seed, x = 100; const out = [];
  const start = Math.floor(nowMs / 1000 / sec) * sec - n * sec; // last candle closes exactly at/before now
  for (let i = 0; i < n; i++) {
    s = (s * 16807) % 2147483647; const r = s / 2147483647 - 0.5;
    const o = x; x = wave ? 100 + Math.sin(i / 6) * wave + r * noise * 50 : x * (1 + drift + r * noise);
    const h = Math.max(o, x) * (1 + Math.abs(r) * 0.002), l = Math.min(o, x) * (1 - Math.abs(r) * 0.002);
    out.push({ time: start + i * sec, open: o, high: h, low: l, close: x, volume: null });
  }
  return out;
}

/** Frames for every timeframe; `driftByTf` overrides the drift per timeframe key.
 *  By default each timeframe is drawn independently, so the timeframes do NOT add up to each other and the
 *  engine's cross-timeframe check reports TIMEFRAMES_DISAGREE (tests that care say so). With `nested: true`
 *  every timeframe is built bottom-up: wherever the next smaller timeframe has complete buckets, the larger
 *  candles are those buckets aggregated exactly; only the older history beyond that is drawn. */
export function frames({ drift = 0, driftByTf = {}, n = 300, nowMs = NOW, seed = 7, wave = 0, omit = [], nested = false } = {}) {
  if (nested) return nestedFrames({ drift, driftByTf, n, nowMs, seed, wave, omit });
  const out = {};
  for (const t of TIMEFRAMES) {
    if (omit.includes(t.key)) continue;
    out[t.key] = { candles: series(t.sec, n, { drift: driftByTf[t.key] ?? drift, seed: seed + t.sec, nowMs, wave }), source: 'generated test candles', fetchedAt: nowMs };
  }
  return out;
}

export function aggregate(lower, lowerSec, sec) {
  const per = sec / lowerSec, out = [];
  for (let i = 0; i < lower.length; i++) {
    if (lower[i].time % sec !== 0) continue;
    const part = lower.slice(i, i + per);
    if (part.length < per || part[per - 1].time !== lower[i].time + sec - lowerSec) continue;
    out.push({ time: lower[i].time, open: part[0].open, high: Math.max(...part.map((c) => c.high)), low: Math.min(...part.map((c) => c.low)), close: part[per - 1].close, volume: null });
    i += per - 1;
  }
  return out;
}

function nestedFrames({ drift, driftByTf, n, nowMs, seed, wave, omit }) {
  const tfs = [...TIMEFRAMES].sort((a, b) => a.sec - b.sec);
  const built = {};
  let prev = null;
  for (const t of tfs) {
    const opts = { drift: driftByTf[t.key] ?? drift, seed: seed + t.sec, wave };
    let candles;
    if (!prev) candles = series(t.sec, n, { ...opts, nowMs });
    else {
      const recent = aggregate(prev.candles, prev.sec, t.sec).slice(-n);
      const m = n - recent.length;
      const older = m > 0 ? series(t.sec, m, { ...opts, nowMs: recent[0].time * 1000 }) : [];
      const k = older.length ? recent[0].open / older[older.length - 1].close : 1;
      candles = [...older.map((c) => ({ ...c, open: c.open * k, high: c.high * k, low: c.low * k, close: c.close * k })), ...recent];
    }
    built[t.key] = { candles, source: 'generated test candles (nested)', fetchedAt: nowMs };
    prev = { sec: t.sec, candles };
  }
  const out = {};
  for (const t of TIMEFRAMES) if (!omit.includes(t.key)) out[t.key] = built[t.key];
  return out;
}

/** A fake provider pair for registry/scanner/service tests. Candles are anchored to absolute time, so a later
 *  call returns the same past candles plus the newer ones, as a real feed does. */
export function fakeProviders({ failCodes = new Set(), now = () => NOW, drift = 0.0015, calls = [] } = {}) {
  const longSeries = new Map();
  const seriesFor = (code, sec) => {
    const key = code + '|' + sec;
    if (!longSeries.has(key)) longSeries.set(key, series(sec, 600, { drift, seed: code.length * 31 + sec, nowMs: NOW + 300 * sec * 1000 }));
    return longSeries.get(key);
  };
  return {
    fetchActiveSymbols: async () => [
      { code: 'frxEURUSD', name: 'EUR/USD', market: 'forex', submarket: 'major_pairs', open: true, suspended: false },
      { code: 'frxXAUUSD', name: 'Gold/USD', market: 'commodities', submarket: 'metals', open: true, suspended: false },
      { code: 'frxUSDZAR', name: 'USD/ZAR', market: 'forex', submarket: 'exotic_pairs', open: true, suspended: false },
      { code: 'R_75', name: 'Volatility 75 Index', market: 'synthetic_index', submarket: 'random_index', open: true, suspended: false }
    ],
    fetchCandlesByCode: async (code, sec, count) => {
      calls.push({ code, sec, count });
      if (failCodes.has(code)) throw new Error('simulated outage for ' + code);
      const nowSec = now() / 1000;
      return seriesFor(code, sec).filter((c) => c.time + sec <= nowSec).slice(-Math.min(count, 300));
    },
    /* The tests never reach Yahoo: the daily index source answers with an outage. */
    fetchImpl: async () => { throw new Error('offline test: no index source'); }
  };
}
