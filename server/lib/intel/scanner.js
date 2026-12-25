/* ================================================================
 * Market Intelligence — background scanner (ANALYSIS ONLY)
 *
 * Scans every available registry instrument, analyses it on all timeframes,
 * records one result per instrument per scan, detects classification changes
 * and fills in later price outcomes for research.
 *
 * Resource rules:
 *  - one scan at a time (single-flight); a scan for an interval slot that
 *    already COMPLETED is skipped, also after a restart (store slot check)
 *  - scans left RUNNING by a crash are marked ABANDONED on start
 *  - bounded concurrency over instruments
 *  - per-provider token-bucket rate limit
 *  - retry with exponential backoff + jitter per instrument
 *  - per-provider circuit breaker (opens after N consecutive failures)
 *  - structured log lines; a provider failure never throws out of a scan
 *
 * Honest runtime note: continuous scanning needs a long-running process. The
 * PC local server can run it; the Cloudflare Worker cannot (no background
 * execution) and a sleeping free Render instance does not scan while asleep.
 * status().environment says which applies.
 * ================================================================ */

import { analyzeInstrument, TF_ORDER, TF_SEC, READ_ONLY_FLAGS } from './engine.js';
import { filterRegistry } from './registry.js';

export function createRateLimiter({ ratePerMin, clock, sleep }) {
  const capacity = Math.max(1, Math.ceil(ratePerMin / 6)); /* bursts of up to 10 s worth */
  let tokens = capacity, last = clock();
  return async function acquire() {
    for (;;) {
      const now = clock();
      tokens = Math.min(capacity, tokens + ((now - last) / 60000) * ratePerMin);
      last = now;
      if (tokens >= 1) { tokens -= 1; return; }
      await sleep(Math.ceil(((1 - tokens) / ratePerMin) * 60000));
    }
  };
}

export function createCircuitBreaker({ failureThreshold = 5, cooldownMs = 300000, clock }) {
  let failures = 0, openedAt = null;
  return {
    canPass() { if (openedAt == null) return true; if (clock() - openedAt >= cooldownMs) return true; /* half-open trial */ return false; },
    success() { failures = 0; openedAt = null; },
    failure() { failures++; if (failures >= failureThreshold) openedAt = clock(); },
    state() { return openedAt == null ? 'CLOSED' : clock() - openedAt >= cooldownMs ? 'HALF_OPEN' : 'OPEN'; },
    snapshot() { return { state: this.state(), consecutiveFailures: failures, openedAt }; }
  };
}

const DEFAULT_LIMITS = { 'deriv-public': { ratePerMin: 120 }, 'yahoo-public-daily': { ratePerMin: 20 } };

export function createIntelScanner({
  loadRegistry, fetchFrames, store, newsProvider = async () => [],
  clock = () => Date.now(), sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); }), random = Math.random,
  intervalMs = 15 * 60000, concurrency = 2, analysisTimeframe = '1H', timeframes = TF_ORDER,
  providerLimits = DEFAULT_LIMITS, retry = { attempts: 3, baseMs: 1000 }, breaker = { failureThreshold: 5, cooldownMs: 300000 },
  outcomeHorizonBars = 12, environment = 'local-process', log = () => {}
}) {
  if (!loadRegistry || !fetchFrames || !store) throw new TypeError('loadRegistry, fetchFrames and store are required');
  const limiters = new Map(), breakers = new Map();
  const limiterFor = (p) => { if (!limiters.has(p)) limiters.set(p, createRateLimiter({ ratePerMin: (providerLimits[p] || { ratePerMin: 30 }).ratePerMin, clock, sleep })); return limiters.get(p); };
  const breakerFor = (p) => { if (!breakers.has(p)) breakers.set(p, createCircuitBreaker({ ...breaker, clock })); return breakers.get(p); };
  let inFlight = null, timer = null, nextAt = null, lastRegistry = null, seq = 0;
  const recovered = store.recoverAbandoned(clock());
  if (recovered) log({ level: 'warn', scope: 'intel.scanner', event: 'recovered_abandoned_scans', count: recovered });

  async function analyseOne(instrument, news) {
    const provider = (instrument.providers || []).find((p) => p.status === 'LISTED' || p.status === 'UNVERIFIED');
    const pid = provider ? provider.provider : 'none';
    const br = breakerFor(pid);
    if (!br.canPass()) return { symbol: instrument.id, status: 'SKIPPED', reason: 'PROVIDER_CIRCUIT_OPEN', provider: pid };
    const tfs = timeframes.filter((tf) => instrument.timeframes.includes(tf));
    let frames = null;
    for (let attempt = 0; attempt < retry.attempts; attempt++) {
      for (let i = 0; i < tfs.length; i++) await limiterFor(pid)();
      frames = await fetchFrames(instrument, tfs);
      if (!frames.__allFailed) break;
      if (attempt < retry.attempts - 1) await sleep(retry.baseMs * 2 ** attempt + Math.floor(random() * retry.baseMs));
    }
    if (frames.__allFailed) br.failure(); else br.success();
    const tf = instrument.timeframes.includes(analysisTimeframe) ? analysisTimeframe : instrument.timeframes[0];
    const result = analyzeInstrument({
      instrument: { symbol: instrument.id, category: instrument.category, volumeKind: instrument.volumeKind, marketOpen: instrument.marketOpen !== false },
      frames, nowMs: clock(), analysisTimeframe: tf, news
    });
    return { symbol: instrument.id, status: frames.__allFailed ? 'PROVIDER_FAILED' : 'ANALYSED', provider: pid, result, frames, timeframe: tf };
  }

  function evaluateOutcomes(symbol, timeframe, frame) {
    if (!frame || !Array.isArray(frame.candles)) return 0;
    const sec = TF_SEC[timeframe], nowSec = clock() / 1000;
    const closed = frame.candles.filter((c) => c.time + sec <= nowSec);
    if (!closed.length) return 0;
    const lastClosed = closed[closed.length - 1].time;
    let n = 0;
    for (const p of store.pendingOutcomes(symbol, timeframe, lastClosed - outcomeHorizonBars * sec + 1)) {
      const exit = closed.find((c) => c.time === p.lastClosedTime + outcomeHorizonBars * sec);
      if (!exit) continue; /* a session gap: no exact bar, no outcome — never interpolated */
      store.recordOutcome({ resultId: p.id, horizonBars: outcomeHorizonBars, horizonSec: outcomeHorizonBars * sec, exitTime: exit.time, exitClose: exit.close, returnPct: (100 * (exit.close - p.price)) / p.price, evaluatedAt: clock() });
      n++;
    }
    return n;
  }

  async function doScan({ trigger, symbols }) {
    const startedAt = clock();
    const slot = Math.floor(startedAt / intervalMs);
    if (trigger === 'schedule' && store.slotCompleted(slot)) return { skipped: true, reason: 'SLOT_ALREADY_COMPLETED', slot };
    const id = `scan-${startedAt}-${++seq}`;
    store.beginScan({ id, slot, trigger, startedAt });
    log({ level: 'info', scope: 'intel.scanner', event: 'scan_started', scanId: id, trigger });
    const stats = { instruments: 0, analysed: 0, unavailable: 0, skipped: 0, providerFailures: 0, changes: [], outcomes: 0, byClassification: {} };
    try {
      lastRegistry = await loadRegistry();
      const list = filterRegistry(lastRegistry, { available: true, symbols });
      stats.instruments = list.length;
      let news = [];
      try { news = await newsProvider(); } catch { news = []; stats.newsUnavailable = true; }
      let cursor = 0;
      const worker = async () => {
        while (cursor < list.length) {
          const inst = list[cursor++];
          let out;
          try { out = await analyseOne(inst, news); }
          catch (e) { out = { symbol: inst.id, status: 'ERROR', reason: 'ANALYSIS_ERROR' }; log({ level: 'error', scope: 'intel.scanner', event: 'instrument_error', symbol: inst.id, message: String(e && e.message || e).slice(0, 160) }); }
          if (out.status === 'SKIPPED' || out.status === 'ERROR') { stats.skipped++; continue; }
          if (out.status === 'PROVIDER_FAILED') stats.providerFailures++;
          const rec = store.recordResult(id, out.result);
          const cls = out.result.classification;
          stats.byClassification[cls] = (stats.byClassification[cls] || 0) + 1;
          if (cls === 'UNAVAILABLE') stats.unavailable++; else stats.analysed++;
          if (rec.changed) stats.changes.push({ symbol: out.symbol, from: rec.previous, to: cls });
          try { stats.outcomes += evaluateOutcomes(out.symbol, out.timeframe, out.frames && out.frames[out.timeframe]); } catch { /* research bookkeeping never fails a scan */ }
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, worker));
      store.finishScan(id, { status: 'COMPLETED', finishedAt: clock(), stats });
      log({ level: 'info', scope: 'intel.scanner', event: 'scan_completed', scanId: id, instruments: stats.instruments, analysed: stats.analysed, unavailable: stats.unavailable, changes: stats.changes.length });
      return { skipped: false, scanId: id, stats };
    } catch (e) {
      store.finishScan(id, { status: 'FAILED', finishedAt: clock(), stats: { ...stats, error: 'SCAN_FAILED' } });
      log({ level: 'error', scope: 'intel.scanner', event: 'scan_failed', scanId: id, message: String(e && e.message || e).slice(0, 160) });
      return { skipped: false, scanId: id, failed: true, stats };
    }
  }

  function runScan({ trigger = 'manual', symbols = null } = {}) {
    if (inFlight) return inFlight.then(() => ({ skipped: true, reason: 'SCAN_IN_PROGRESS' }));
    inFlight = doScan({ trigger, symbols }).finally(() => { inFlight = null; });
    return inFlight;
  }

  function schedule() {
    nextAt = (Math.floor(clock() / intervalMs) + 1) * intervalMs + 5000; /* just after each slot boundary, past candle settle */
    timer = setTimeout(async () => { await runScan({ trigger: 'schedule' }).catch(() => {}); if (timer) schedule(); }, Math.max(1000, nextAt - clock()));
    timer.unref?.();
  }

  return {
    runScan,
    start() { if (!timer) { schedule(); runScan({ trigger: 'schedule' }).catch(() => {}); } return this; },
    stop() { if (timer) clearTimeout(timer); timer = null; nextAt = null; },
    get running() { return !!timer; },
    get scanning() { return !!inFlight; },
    registry() { return lastRegistry; },
    status() {
      const scans = store.lastScans(5);
      const lastOk = scans.find((s) => s.status === 'COMPLETED');
      return {
        ...READ_ONLY_FLAGS,
        background: !!timer, scanning: !!inFlight, intervalMs, concurrency, analysisTimeframe, nextScanAt: nextAt ? new Date(nextAt).toISOString() : null,
        environment,
        environmentNote: environment === 'local-process'
          ? 'Runs while this server process runs. Scans pause while the computer sleeps or the server is stopped.'
          : 'This host may suspend the process; scanning is not continuous here.',
        lastSuccessfulScan: lastOk ? { id: lastOk.id, finishedAt: new Date(lastOk.finishedAt).toISOString(), stats: lastOk.stats } : null,
        recentScans: scans.map((s) => ({ id: s.id, trigger: s.trigger, status: s.status, startedAt: new Date(s.startedAt).toISOString(), finishedAt: s.finishedAt ? new Date(s.finishedAt).toISOString() : null })),
        providers: Object.fromEntries([...breakers.entries()].map(([k, b]) => [k, b.snapshot()])),
        store: store.kind
      };
    }
  };
}
