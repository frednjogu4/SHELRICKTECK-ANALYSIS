/* ================================================================
 * Market Intelligence — service wiring (ANALYSIS ONLY)
 *
 * Joins registry + frame fetching + engine + store + scanner + research behind
 * one object the HTTP routes call. Everything is lazy: nothing connects,
 * opens a database or starts a timer until it is first used, so creating the
 * app (and every existing test that does) has no side effects.
 *
 * Background scanning starts only when INTEL_SCANNER_MINUTES is a positive
 * number (default: off). It never starts in the Cloudflare Worker (this module
 * is not part of the Worker bundle).
 * ================================================================ */

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeInstrument, TF_ORDER, TF_SEC, READ_ONLY_FLAGS, instrumentCurrencies, INTEL_RULES } from './engine.js';
import { buildRegistry, filterRegistry } from './registry.js';
import { createFrameFetcher } from './frames.js';
import { createIntelScanner } from './scanner.js';
import { openIntelStore, createMemoryIntelStore } from './store.js';
import { researchReport } from './research.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_STORE_PATH = join(REPO_ROOT, 'server', 'data', 'intel.sqlite');

export function scannerConfigFromEnv(env = process.env) {
  const minutes = Number(env.INTEL_SCANNER_MINUTES);
  const conc = Number(env.INTEL_SCANNER_CONCURRENCY);
  const tf = String(env.INTEL_ANALYSIS_TIMEFRAME || '1H').toUpperCase();
  return {
    enabled: Number.isFinite(minutes) && minutes > 0,
    intervalMs: Math.max(5, Number.isFinite(minutes) && minutes > 0 ? minutes : 15) * 60000,
    concurrency: Number.isInteger(conc) && conc >= 1 && conc <= 6 ? conc : 2,
    analysisTimeframe: TF_SEC[tf] ? tf : '1H'
  };
}

/** Economic events from the existing news-intelligence service, reduced to what the engine reads. */
export function eventsFromNewsBody(body) {
  const rows = body && Array.isArray(body.events) ? body.events : [];
  return rows.filter((e) => e && Number.isFinite(e.at) && !e.allDay).map((e) => ({
    title: e.title, currency: e.currency, impact: e.impact, time: e.at, previous: e.previous ?? null, forecast: e.forecast ?? null,
    actual: e.actual ?? null, source: e.sourceName || e.provider || null, verification: e.verification || null, retrievedAt: e.retrievedAt || null
  }));
}

export function createIntelService({
  fetchCandlesByCode, fetchActiveSymbols, fetchImpl = globalThis.fetch, newsService = null,
  env = process.env, clock = () => Date.now(), log = () => {}, storePath = DEFAULT_STORE_PATH, store: injectedStore = null,
  environment = 'local-process'
} = {}) {
  let store = injectedStore, scanner = null, registryCache = null, newsCache = null;
  const inflight = new Map(), resultCache = new Map();
  const frames = createFrameFetcher({ fetchCandlesByCode, fetchImpl, clock, log });
  const cfg = scannerConfigFromEnv(env);

  const getStore = () => {
    if (store) return store;
    try { store = openIntelStore(storePath); }
    catch (e) { log({ level: 'warn', scope: 'intel.store', event: 'sqlite_unavailable_using_memory', message: String(e && e.message || e).slice(0, 120) }); store = createMemoryIntelStore(); }
    return store;
  };

  async function loadRegistry({ force = false } = {}) {
    if (!force && registryCache && clock() - registryCache.at < 5 * 60000) return registryCache.value;
    let activeSymbols = null, activeSymbolsError = null;
    try { activeSymbols = await fetchActiveSymbols(); }
    catch (e) { activeSymbolsError = 'Deriv active-symbol list could not be read; built-in instruments are shown as UNVERIFIED.'; log({ level: 'warn', scope: 'intel.registry', event: 'active_symbols_failed', message: String(e && e.message || e).slice(0, 120) }); }
    const value = buildRegistry({ activeSymbols, activeSymbolsError, nowMs: clock() });
    registryCache = { at: clock(), value };
    return value;
  }

  async function news() {
    if (newsCache && clock() - newsCache.at < 10 * 60000) return newsCache.value;
    let value = { events: [], status: 'UNAVAILABLE', provider: null, stale: null };
    try {
      if (newsService && typeof newsService.calendar === 'function') {
        const r = await newsService.calendar({});
        if (r && r.status === 200) value = { events: eventsFromNewsBody(r.body), status: r.body.stale ? 'STALE' : 'OK', provider: r.body.provider || null, stale: !!r.body.stale, fetchedAt: r.body.fetched_at || null };
      }
    } catch { /* economic context missing is reported, never invented */ }
    newsCache = { at: clock(), value };
    return value;
  }

  function economicContext(symbol, category, newsValue, nowMs) {
    const ccys = instrumentCurrencies(symbol, category);
    const events = newsValue.events.filter((e) => ccys.includes(String(e.currency || '').toUpperCase()) && e.time >= nowMs - 6 * 3600000 && e.time <= nowMs + 24 * 3600000)
      .sort((a, b) => a.time - b.time);
    return { status: newsValue.status, provider: newsValue.provider, currencies: ccys, timezoneNote: 'Times are UTC (ISO 8601); the dashboard shows Africa/Nairobi.', events: events.map((e) => ({ ...e, time: new Date(e.time).toISOString() })) };
  }

  async function analyze(symbol, { timeframe = '1H' } = {}) {
    const tf = String(timeframe || '1H').toUpperCase();
    if (!TF_SEC[tf]) return { status: 400, body: { error: 'timeframe_invalid', detail: 'Timeframe must be one of ' + TF_ORDER.join(', ') + '.' } };
    const reg = await loadRegistry();
    const inst = filterRegistry(reg, { symbols: [symbol] })[0];
    if (!inst) return { status: 404, body: { error: 'instrument_unknown', detail: 'Not in the market registry.' } };
    const key = inst.id + '|' + tf;
    const hit = resultCache.get(key);
    if (hit && clock() - hit.at < 30000) return { status: 200, body: hit.body };
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      const nowMs = clock();
      const newsValue = await news();
      if (!inst.available) {
        const body = { ...READ_ONLY_FLAGS, symbol: inst.id, category: inst.category, classification: 'UNAVAILABLE', reasons: [inst.unavailableReason], explanation: ['No configured provider currently serves ' + inst.id + '; nothing is estimated.'], registry: inst };
        return { status: 200, body };
      }
      const analysisTf = inst.timeframes.includes(tf) ? tf : inst.timeframes[0];
      const fr = await frames.fetchFrames(inst, TF_ORDER.filter((x) => inst.timeframes.includes(x)));
      const result = analyzeInstrument({ instrument: { symbol: inst.id, category: inst.category, volumeKind: inst.volumeKind, marketOpen: inst.marketOpen !== false }, frames: fr, nowMs, analysisTimeframe: analysisTf, news: newsValue.events });
      const body = {
        ...result,
        requestedTimeframe: tf,
        timeframeNote: analysisTf !== tf ? `${inst.id} is only published on ${inst.timeframes.join(', ')} by its provider; analysed on ${analysisTf}.` : null,
        registry: { id: inst.id, category: inst.category, subcategory: inst.subcategory, provider: inst.providers[0] && inst.providers[0].provider, verified: inst.verified, volumeKind: inst.volumeKind, marketOpen: inst.marketOpen },
        economicContext: economicContext(inst.id, inst.category, newsValue, nowMs)
      };
      resultCache.set(key, { at: clock(), body });
      return { status: 200, body };
    })().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  function getScanner() {
    if (scanner) return scanner;
    scanner = createIntelScanner({
      loadRegistry, fetchFrames: frames.fetchFrames, store: getStore(), newsProvider: async () => (await news()).events,
      clock, intervalMs: cfg.intervalMs, concurrency: cfg.concurrency, analysisTimeframe: cfg.analysisTimeframe, environment, log
    });
    return scanner;
  }

  async function overview() {
    const reg = await loadRegistry();
    const s = getScanner().status();
    const latest = getStore().latestRecords();
    const counts = {};
    for (const r of latest) counts[r.classification] = (counts[r.classification] || 0) + 1;
    const warnings = [];
    if (reg.providers[0].status !== 'ACTIVE_SYMBOLS_RETRIEVED') warnings.push(reg.providers[0].error);
    const stale = latest.filter((r) => (r.reasons || []).includes('DATA_STALE')).map((r) => r.symbol);
    if (stale.length) warnings.push('Stale data: ' + stale.join(', ') + '.');
    if (!s.lastSuccessfulScan) warnings.push(cfg.enabled ? 'No completed scan yet.' : 'Background scanning is off (set INTEL_SCANNER_MINUTES to enable). Rows below come from on-demand analyses only.');
    return {
      ...READ_ONLY_FLAGS,
      totalInstruments: reg.instruments.length,
      availableInstruments: reg.instruments.filter((i) => i.available).length,
      analysedInstruments: latest.filter((r) => r.classification !== 'UNAVAILABLE').length,
      providers: reg.providers.map((p) => ({ id: p.id, name: p.name, status: p.status, error: p.error, breaker: s.providers[p.id] || null })),
      lastSuccessfulUpdate: s.lastSuccessfulScan ? s.lastSuccessfulScan.finishedAt : null,
      conditions: counts,
      warnings,
      scanner: { enabled: cfg.enabled, background: s.background, intervalMinutes: cfg.intervalMs / 60000, environment: s.environment, note: s.environmentNote },
      table: latest.map((r) => {
        const rec = r.record || {};
        const prim = (rec.matrix || []).find((m) => m.timeframe === r.timeframe) || {};
        return { symbol: r.symbol, category: rec.category, timeframe: r.timeframe, direction: r.classification, trend: prim.structure || null, momentum: prim.momentum || null, volatility: prim.volatility || null, confidence: r.confidence, status: (r.reasons || []).join(', ') || 'OK', analysedAt: new Date(r.analysedAt).toISOString() };
      })
    };
  }

  const researchCache = new Map();
  let researchBusy = false;
  async function research(symbol, { timeframe = '1H', horizonBars = 12 } = {}) {
    const tf = String(timeframe).toUpperCase();
    if (!['1H', '4H', '1D'].includes(tf)) return { status: 400, body: { error: 'timeframe_invalid', detail: 'Research runs on 1H, 4H or 1D.' } };
    const h = Math.max(1, Math.min(48, Number(horizonBars) || 12));
    const reg = await loadRegistry();
    const inst = filterRegistry(reg, { symbols: [symbol], available: true })[0];
    if (!inst) return { status: 404, body: { error: 'instrument_unavailable', detail: 'Not available in the market registry.' } };
    if (!inst.timeframes.includes(tf)) return { status: 400, body: { error: 'timeframe_unpublished', detail: inst.id + ' is published on ' + inst.timeframes.join(', ') + ' only.' } };
    const key = `${inst.id}|${tf}|${h}`;
    const hit = researchCache.get(key);
    if (hit && clock() - hit.at < 3600000) return { status: 200, body: hit.body };
    if (researchBusy) return { status: 429, body: { error: 'research_busy', detail: 'One research run at a time; try again shortly.' } };
    researchBusy = true;
    try {
      const tfs = Object.keys(INTEL_RULES.htfWeights).filter((k) => TF_SEC[k] > TF_SEC[tf] && inst.timeframes.includes(k)).concat(tf);
      const candlesByTf = {};
      for (const k of tfs) {
        const f = await frames.fetchFrames(inst, [k], { count: 1000 });
        if (f[k] && !f[k].error) candlesByTf[k] = f[k].candles.filter((c) => c.time + TF_SEC[k] <= clock() / 1000);
      }
      if (!candlesByTf[tf]) return { status: 502, body: { error: 'history_unavailable', detail: 'The provider did not return history for ' + tf + '.' } };
      const body = { ...READ_ONLY_FLAGS, ...researchReport({ instrument: { symbol: inst.id, category: inst.category, volumeKind: inst.volumeKind }, candlesByTf, analysisTimeframe: tf, horizonBars: h, step: 2, warmup: 100 }) };
      researchCache.set(key, { at: clock(), body });
      return { status: 200, body };
    } finally { researchBusy = false; }
  }

  return {
    config: cfg,
    loadRegistry, analyze, overview, research,
    history: (symbol, opts) => getStore().history(symbol, opts),
    scannerStatus: () => getScanner().status(),
    startBackground() { if (cfg.enabled) getScanner().start(); return cfg.enabled; },
    stopBackground() { if (scanner) scanner.stop(); },
    close() { if (scanner) scanner.stop(); if (store && store.close) store.close(); }
  };
}
