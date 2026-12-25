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

/** Frames for every timeframe; `driftByTf` overrides the drift per timeframe key. */
export function frames({ drift = 0, driftByTf = {}, n = 300, nowMs = NOW, seed = 7, wave = 0, omit = [] } = {}) {
  const out = {};
  for (const t of TIMEFRAMES) {
    if (omit.includes(t.key)) continue;
    out[t.key] = { candles: series(t.sec, n, { drift: driftByTf[t.key] ?? drift, seed: seed + t.sec, nowMs, wave }), source: 'generated test candles', fetchedAt: nowMs };
  }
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
