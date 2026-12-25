/* All-markets signal check on generated candles (no network). Evidence for docs/ALL_MARKETS_SIGNAL_CHECK.md.
 *   node tests/tools/all-markets-synthetic-check.mjs            (SEEDS=60 by default)
 * TEST FIXTURE prices only: a seeded random walk scaled to each market's price level, never market data.
 * Builds one 1-minute random-walk path per seed, aggregates it to 5m/15m/1h, scales it to each
 * market's price level, and runs the REAL PC server (/api/signals/scan + /api/signals/analyze)
 * and the REAL Cloudflare Worker (/api/signals/scan) on every built-in market. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INSTRUMENTS } from '../../server/lib/symbols.js';
import { createCandleFetcher, DERIV_SYMBOLS } from '../../server/lib/derivfeed.js';
import { createApp, configFromEnv, authenticatedFetch } from '../../server/tests/helpers/authenticated-api.mjs';
import { createStore } from '../../server/lib/store.js';
import { createReadOnlyWorker } from '../../cloudflare/worker.js';

const SEEDS = Number(process.env.SEEDS || 60);
const BASE = { 'EUR/USD': 1.08, 'GBP/USD': 1.27, 'USD/JPY': 150.2, 'AUD/USD': 0.66, 'USD/CHF': 0.88, 'USD/CAD': 1.36, 'NZD/USD': 0.6,
  'EUR/JPY': 162.4, 'GBP/JPY': 190.6, 'EUR/GBP': 0.85, 'XAU/USD': 2650, 'XAG/USD': 31.2, 'BTC/USD': 95000, 'ETH/USD': 3300,
  'VOL 25': 1500, 'VOL 75': 400000, 'VOL 100': 900, 'BOOM 1000': 12000, 'CRASH 1000': 5000, 'STEP': 8000 };
const codeToSym = Object.fromEntries(Object.entries(DERIV_SYMBOLS).map(([s, c]) => [c, s]));

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296); }; }
function gauss(r) { const u = Math.max(1e-12, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

/* One relative 1-minute path (starts at 1.0), with regime changes so trends, pullbacks and ranges all occur. */
function pathFor(seed, minutes = 8200) {
  const r = rng(seed * 7919 + 17), out = [];
  let p = 1, drift = 0, vol = 0.00025;
  for (let i = 0; i < minutes; i++) {
    if (i % 600 === 0) { drift = (r() - 0.5) * 0.00008; vol = 0.00012 + r() * 0.0003; }
    const o = p; p = p * (1 + drift + vol * gauss(r));
    const h = Math.max(o, p) * (1 + Math.abs(gauss(r)) * vol * 0.4), l = Math.min(o, p) * (1 - Math.abs(gauss(r)) * vol * 0.4);
    out.push({ o, h, l, c: p });
  }
  return out;
}
const nowSec = Math.floor(Date.now() / 1000);
const newestMin = Math.floor(nowSec / 60) * 60;
function rows(path, base, gran, count) {
  const per = gran / 60, newest = Math.floor(newestMin / gran) * gran;
  const res = [];
  for (let k = count - 1; k >= 0; k--) {
    const start = newest - k * gran;               // bucket start epoch
    const first = path.length - 1 - Math.round((newestMin - start) / 60);
    const slice = path.slice(Math.max(0, first), Math.max(0, first) + per).filter(Boolean);
    if (!slice.length || first < 0) continue;
    const dp = base >= 1000 ? 2 : base >= 10 ? 3 : 5;
    const f = (x) => Number((x * base).toFixed(dp));
    res.push({ epoch: start, open: f(slice[0].o), high: f(Math.max(...slice.map((b) => b.h))), low: f(Math.min(...slice.map((b) => b.l))), close: f(slice.at(-1).c) });
  }
  return res;
}

function yahooFor(path, base) {
  const timestamp = [], open = [], high = [], low = [], close = [], volume = [];
  const day = 86400, n = 120;
  for (let i = 0; i < n; i++) {
    const b = path[Math.floor(i * (path.length - 1) / n)];
    timestamp.push(nowSec - (n - 1 - i) * day); open.push(b.o * base); high.push(b.h * base * 1.002); low.push(b.l * base * 0.998); close.push(b.c * base); volume.push(1000);
  }
  return { chart: { result: [{ timestamp, indicators: { quote: [{ open, high, low, close, volume }] } }] } };
}

const ALL = INSTRUMENTS.map((i) => i.s);
const tally = new Map(ALL.map((s) => [s, { pc: {}, pcAnalyze: {}, cf: {}, reasons: {}, failedGates: {}, errors: {} }]));
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

let currentPath = null;
const rrSamples = [];
const requestImpl = async (payload) => {
  const sym = codeToSym[payload.ticks_history];
  return rows(currentPath, BASE[sym] || 100, payload.granularity, payload.count);
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes('finance.yahoo.com')) return new Response(JSON.stringify(yahooFor(currentPath, 5000)), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, init);
  throw new Error('network blocked in harness: ' + u);
};

const folder = mkdtempSync(join(tmpdir(), 'allmk-'));

for (let seed = 1; seed <= SEEDS; seed++) {
  currentPath = pathFor(seed);
  const config = Object.assign(configFromEnv({ ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PERPLEXITY_API_KEY: '' }), { apiKey: '', backtestRatePerMin: 100000, scanRatePerMin: 100000 });
  const fetcher = createCandleFetcher({ requestImpl, ttlOverrideMs: 0 });
  const server = createApp({ store: createStore(join(folder, 's' + seed + '.json')), config, feed: { symbols: DERIV_SYMBOLS, fetchCandles: fetcher.fetchCandles } }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (p, b) => authenticatedFetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  for (let i = 0; i < ALL.length; i += 14) {
    const res = await post('/api/signals/scan', { symbols: ALL.slice(i, i + 14) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { for (const s of ALL.slice(i, i + 14)) bump(tally.get(s).errors, 'pc-scan HTTP ' + res.status + ' ' + (data.error || '')); continue; }
    for (const r of data.results) {
      const t = tally.get(r.symbol);
      if (r.error) { bump(t.pc, 'ERROR'); bump(t.errors, 'pc-scan ' + r.error); continue; }
      bump(t.pc, r.signal);
      if (r.signal === 'WAIT') bump(t.reasons, r.wait_reason || 'none');
      bump(t.reasons, 'mtf:' + r.mtf_signal);
      if (r.gates) { bump(t.reasons, 'pre-gate:' + r.gates.confluence_verdict); for (const f of r.gates.failed || []) bump(t.failedGates, f.gate + ':' + f.code); if (r.symbol === 'EUR/USD' && r.gates.failed?.length) rrSamples.push(r.rrr); }
    }
  }
  for (const s of ALL) {
    const res = await post('/api/signals/analyze', { symbol: s, force: true });
    const data = await res.json().catch(() => ({}));
    const t = tally.get(s);
    if (!res.ok || data.error) { bump(t.pcAnalyze, 'ERROR'); bump(t.errors, 'pc-analyze ' + res.status + ' ' + (data.error || '')); continue; }
    bump(t.pcAnalyze, String(data.signal || data.decision?.signal || data.analysis?.signal || '?'));
  }
  await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });

  const worker = createReadOnlyWorker({ now: () => Date.now(), requestImpl: async (payload) => ({ candles: await requestImpl(payload) }),
    fetchImpl: async () => Response.json(yahooFor(currentPath, 5000)), log: () => {} });
  const allow = { limit: async () => ({ success: true }) };
  for (let i = 0; i < ALL.length; i += 8) {
    const res = await worker.fetch(new Request('https://aurum-test.workers.dev/api/signals/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbols: ALL.slice(i, i + 8) }) }), { AURUM_SIGNAL_LIMITER: allow, AURUM_MARKET_LIMITER: allow });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { for (const s of ALL.slice(i, i + 8)) bump(tally.get(s).errors, 'cf-scan HTTP ' + res.status + ' ' + (data.error || '')); continue; }
    for (const r of data.results || []) {
      const t = tally.get(r.symbol); if (!t) continue;
      if (r.error) { bump(t.cf, 'ERROR'); bump(t.errors, 'cf ' + r.error); continue; }
      bump(t.cf, r.signal);
    }
  }
}
rmSync(folder, { recursive: true, force: true });
const out = {};
for (const [s, t] of tally) out[s] = t;
writeFileSync(join(tmpdir(), 'all-markets-synthetic.json'), JSON.stringify(out, null, 1));
const fmt = (o) => Object.entries(o).map(([k, v]) => k + ':' + v).join(' ') || '-';
for (const [s, t] of tally) console.log(s.padEnd(11), '| PC scan', fmt(t.pc).padEnd(26), '| PC analyze', fmt(t.pcAnalyze).padEnd(22), '| CF scan', fmt(t.cf).padEnd(22), Object.keys(t.errors).length ? '| ERR ' + fmt(t.errors) : '');
const sorted = rrSamples.filter((x) => x != null).sort((a, b) => a - b);
const e = tally.get('EUR/USD');
console.log('\nEUR/USD engine lean before the gates:', fmt(e.reasons));
console.log('EUR/USD gates that held a BUY/SELL back:', fmt(e.failedGates));
if (sorted.length) console.log('Structural reward:risk of the held-back BUY/SELL: median ' + sorted[sorted.length >> 1] + ', >= 1.5 in ' + sorted.filter((x) => x >= 1.5).length + ' of ' + sorted.length);
process.exit(0);
