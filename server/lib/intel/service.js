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
import { canonicalTimeframe, apiTimeframe } from '../signalcontract.js';
import { buildMarketCoverage } from '../marketcoverage.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_STORE_PATH = join(REPO_ROOT, 'server', 'data', 'intel.sqlite');

/**
 * Background-scanner settings. On the PC (a local process) scanning is ON by default every 15 minutes, as the owner
 * chose on 2026-12-25; INTEL_SCANNER_MINUTES=0 (or off/false) turns it off. A hosted copy (Render/Railway) never
 * scans unless an interval is set explicitly: it may sleep between requests, so a background schedule would be a
 * false promise there. Anything else that is not a number keeps scanning off and is reported.
 */
export function scannerConfigFromEnv(env = process.env, { hosted = false } = {}) {
  const raw = env.INTEL_SCANNER_MINUTES == null ? '' : String(env.INTEL_SCANNER_MINUTES).trim().toLowerCase();
  const conc = Number(env.INTEL_SCANNER_CONCURRENCY);
  const tf = apiTimeframe(env.INTEL_ANALYSIS_TIMEFRAME || '1H') || '1H';
  let enabled, minutes = 15, source, note = null;
  if (raw === '') { enabled = !hosted; source = hosted ? 'hosted-default-off' : 'pc-default-on'; }
  else if (['0', 'off', 'false', 'no'].includes(raw)) { enabled = false; source = 'turned-off'; }
  else if (Number.isFinite(Number(raw)) && Number(raw) > 0) { enabled = true; minutes = Math.max(5, Number(raw)); source = 'configured'; if (Number(raw) < 5) note = 'INTEL_SCANNER_MINUTES below 5 is raised to 5.'; }
  else { enabled = false; source = 'invalid-setting'; note = 'INTEL_SCANNER_MINUTES is not a number of minutes; background scanning stays off.'; }
  return {
    enabled, source, note,
    intervalMs: minutes * 60000,
    startDelayMs: 60000, /* first scan one minute after start-up, so it never competes with the server starting */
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
  environment = 'local-process', signalService = null
} = {}) {
  let store = injectedStore, scanner = null, registryCache = null, newsCache = null, registryPending = null, newsPending = null;
  const inflight = new Map(), resultCache = new Map();
  const frames = createFrameFetcher({ fetchCandlesByCode, fetchImpl, clock, log, env });
  const cfg = scannerConfigFromEnv(env, { hosted: environment !== 'local-process' });
  let startTimer = null;

  const getStore = () => {
    if (store) return store;
    try { store = openIntelStore(storePath); }
    catch (e) { log({ level: 'warn', scope: 'intel.store', event: 'sqlite_unavailable_using_memory', message: String(e && e.message || e).slice(0, 120) }); store = createMemoryIntelStore(); }
    return store;
  };

  function loadRegistry({ force = false } = {}) {
    if (!force && registryCache && clock() - registryCache.at < 5 * 60000) return Promise.resolve(registryCache.value);
    if (registryPending) return registryPending;
    registryPending = (async () => {
      let activeSymbols = null, activeSymbolsError = null;
      try { activeSymbols = await fetchActiveSymbols(); }
      catch (e) { activeSymbolsError = 'Deriv active-symbol list could not be read; built-in instruments are shown as UNVERIFIED.'; log({ level: 'warn', scope: 'intel.registry', event: 'active_symbols_failed', message: String(e && e.message || e).slice(0, 120) }); }
      const value = buildRegistry({ activeSymbols, activeSymbolsError, nowMs: clock(), env });
      registryCache = { at: clock(), value };
      return value;
    })().finally(() => { registryPending = null; });
    return registryPending;
  }

  function news() {
    if (newsCache && clock() - newsCache.at < 10 * 60000) return Promise.resolve(newsCache.value);
    if (newsPending) return newsPending;
    newsPending = (async () => {
      let value = { events: [], status: 'UNAVAILABLE', provider: null, stale: null };
      try {
        if (newsService && typeof newsService.calendar === 'function') {
          const r = await newsService.calendar({});
          if (r && r.status === 200) value = { events: eventsFromNewsBody(r.body), status: r.body.stale ? 'STALE' : 'OK', provider: r.body.provider || null, stale: !!r.body.stale, fetchedAt: r.body.fetched_at || null };
        }
      } catch { /* economic context missing is reported, never invented */ }
      newsCache = { at: clock(), value };
      return value;
    })().finally(() => { newsPending = null; });
    return newsPending;
  }

  function economicContext(symbol, category, newsValue, nowMs) {
    const ccys = instrumentCurrencies(symbol, category);
    const events = newsValue.events.filter((e) => ccys.includes(String(e.currency || '').toUpperCase()) && e.time >= nowMs - 6 * 3600000 && e.time <= nowMs + 24 * 3600000)
      .sort((a, b) => a.time - b.time);
    return { status: newsValue.status, provider: newsValue.provider, currencies: ccys, timezoneNote: 'Times are UTC (ISO 8601); the dashboard shows Africa/Nairobi.', events: events.map((e) => ({ ...e, time: new Date(e.time).toISOString() })) };
  }

  async function analyze(symbol, { timeframe = '1H', classificationMode = 'legacy' } = {}) {
    const tf = apiTimeframe(timeframe || '1H');
    if (!tf) return { status: 400, body: { error: 'timeframe_invalid', detail: 'Timeframe must be one of ' + TF_ORDER.join(', ') + ' (aliases H1, M5, etc. are accepted).' } };
    const reg = await loadRegistry();
    const inst = filterRegistry(reg, { symbols: [symbol] })[0];
    if (!inst) return { status: 404, body: { error: 'instrument_unknown', detail: 'Not in the market registry.' } };
    const key = inst.id + '|' + tf + '|' + (classificationMode === 'canonical' ? 'canonical' : 'legacy');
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
      const result = analyzeInstrument({ instrument: { symbol: inst.id, category: inst.category, volumeKind: inst.volumeKind, marketOpen: inst.marketOpen !== false }, frames: fr, nowMs, analysisTimeframe: analysisTf, news: newsValue.events, classificationMode });
      const body = {
        ...result,
        requestedTimeframe: tf,
        canonicalTimeframe: canonicalTimeframe(tf),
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
    const counts = {}, signalCounts = {};
    for (const r of latest) { counts[r.classification] = (counts[r.classification] || 0) + 1; const cls = r.signalClassification || r.classification; signalCounts[cls] = (signalCounts[cls] || 0) + 1; }
    const latestScan = s.recentScans[0] || null;
    const warnings = [];
    if (reg.providers[0].status !== 'ACTIVE_SYMBOLS_RETRIEVED') warnings.push(reg.providers[0].error);
    const stale = latest.filter((r) => r.signalClassification === 'STALE' || (r.reasons || []).includes('DATA_STALE')).map((r) => r.symbol);
    if (stale.length) warnings.push('Stale data: ' + stale.join(', ') + '.');
    if (latestScan?.status === 'FAILED' || latestScan?.status === 'ABANDONED') warnings.push('Latest scan ' + latestScan.status.toLowerCase() + (latestScan.stats?.reason ? ': ' + latestScan.stats.reason : '') + '.');
    const offWhy = cfg.source === 'hosted-default-off' ? 'Background scanning is off on a hosted server (it can sleep between requests); set INTEL_SCANNER_MINUTES to enable.'
      : cfg.source === 'invalid-setting' ? cfg.note : 'Background scanning is turned off (INTEL_SCANNER_MINUTES=0).';
    if (!s.lastSuccessfulScan) warnings.push(cfg.enabled ? (s.background ? 'No completed scan yet.' : 'Background scanning starts one minute after the server starts.') : offWhy + ' Rows below come from on-demand analyses only.');
    return {
      ...READ_ONLY_FLAGS,
      totalInstruments: reg.instruments.length,
      availableInstruments: reg.instruments.filter((i) => i.available).length,
      analysedInstruments: latest.filter((r) => r.classification !== 'UNAVAILABLE' && r.signalClassification !== 'INVALID_DATA').length,
      providers: reg.providers.map((p) => ({ id: p.id, name: p.name, status: p.status, error: p.error, breaker: s.providers[p.id] || null })),
      lastSuccessfulUpdate: s.lastSuccessfulScan ? s.lastSuccessfulScan.finishedAt : null,
      conditions: counts, signalClassifications: signalCounts,
      warnings,
      scanner: { enabled: cfg.enabled, source: cfg.source, settingNote: cfg.note, background: s.background, scanning: s.scanning, intervalMinutes: cfg.intervalMs / 60000, environment: s.environment, note: s.environmentNote, lastAttemptAt: s.lastAttemptAt, nextScanAt: s.nextScanAt, lastScanStatus: latestScan?.status || null, diagnostics: latestScan?.stats || null, frameStats: frames.stats() },
      table: latest.map((r) => {
        const rec = r.record || {};
        const prim = (rec.matrix || []).find((m) => m.timeframe === r.timeframe) || {};
        return { symbol: r.symbol, category: rec.category, timeframe: r.timeframe, direction: r.classification, signalClassification: r.signalClassification, trend: prim.structure || null, momentum: prim.momentum || null, volatility: prim.volatility || null, confidence: r.confidence, status: (r.reasons || []).join(', ') || 'OK', dataStatus: prim.status || (r.signalClassification === 'STALE' ? 'STALE' : null), reasons: r.reasons || [], analysedAt: new Date(r.analysedAt).toISOString() };
      })
    };
  }

  const researchCache = new Map();
  let researchBusy = false;
  async function research(symbol, { timeframe = '1H', horizonBars = 12 } = {}) {
    const tf = apiTimeframe(timeframe);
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

  /** Market coverage diagnostics: registry mappings joined with durable
   *  scanner jobs and per-provider health (see lib/marketcoverage.js). */
  async function coverage() {
    const reg = await loadRegistry();
    let jobs = [];
    try { jobs = signalService?.store?.diagnostics?.() || signalService?.worker?.status?.().jobs || []; }
    catch { jobs = []; }
    let health = {};
    try { health = { ...(frames.stats().providers || {}), ...(typeof signalService?.providerHealth === 'function' ? signalService.providerHealth() : {}) }; }
    catch { health = {}; }
    return buildMarketCoverage({ registry: reg, jobs, providerHealth: health, nowMs: clock() });
  }

  return {
    config: cfg,
    loadRegistry, analyze, overview, research, coverage,
    frameStats: () => frames.stats(),
    history: (symbol, opts) => getStore().history(symbol, opts),
    scannerStatus: () => ({ ...getScanner().status(), enabled: cfg.enabled, source: cfg.source, frameStats: frames.stats() }),
    peekScannerStatus: () => scanner ? { ...scanner.status(), enabled: cfg.enabled, source: cfg.source, frameStats: frames.stats() } : { enabled: cfg.enabled, source: cfg.source, background: false, scanning: false, recentScans: [], lastAttemptAt: null, lastSuccessfulScan: null, frameStats: frames.stats() },
    /** Start the schedule (called once by server/server.js at start-up; requests never start background work). */
    startBackground({ delayMs = cfg.startDelayMs } = {}) {
      if (!cfg.enabled || startTimer || (scanner && scanner.running)) return { enabled: cfg.enabled, source: cfg.source };
      const go = () => { startTimer = null; getScanner().start(); log({ level: 'info', scope: 'intel.scanner', event: 'background_started', source: cfg.source, intervalMinutes: cfg.intervalMs / 60000 }); };
      if (delayMs > 0) { startTimer = setTimeout(go, delayMs); startTimer.unref?.(); } else go();
      return { enabled: true, source: cfg.source, startsInMs: Math.max(0, delayMs) };
    },
    stopBackground() { if (startTimer) { clearTimeout(startTimer); startTimer = null; } if (scanner) scanner.stop(); },
    close() { if (startTimer) { clearTimeout(startTimer); startTimer = null; } if (scanner) scanner.stop(); if (store && store.close) store.close(); }
  };
}
