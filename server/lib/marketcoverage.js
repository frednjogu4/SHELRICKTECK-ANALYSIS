/* ================================================================
 * Market coverage diagnostics (ANALYSIS ONLY).
 *
 * Joins the universal registry (what is mapped, to which provider, on
 * which timeframes) with durable scanner jobs (what actually happened)
 * and per-provider health (what succeeded/failed at runtime), and reports
 * every instrument/timeframe combination transparently — including the
 * ones that are waiting, stale, unsupported or unavailable, with the
 * reason. Nothing here invents a candle, a quote or a success: a
 * combination with no job is NOT_RUN, a mapped-but-unconfigured provider
 * is NOT_CONFIGURED, and "supported" only ever means "has an exact
 * provider mapping", never "live-verified".
 * ================================================================ */

import { candleFreshness, canonicalTimeframe, signalResultClassification } from './signalcontract.js';
import { READ_ONLY_FLAGS } from './intel/engine.js';

const TF_ORDER_CANONICAL = ['D1', 'H4', 'H2', 'H1', 'M30', 'M15', 'M5', 'M1'];
const normHealth = (input) => {
  if (!input || typeof input !== 'object') return {};
  const src = input.providers && typeof input.providers === 'object' ? input.providers : input;
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (!v || typeof v !== 'object') continue;
    out[k] = {
      requests: Number(v.requests) || 0, successes: Number(v.successes) || 0, failures: Number(v.failures) || 0,
      consecutiveFailures: Number(v.consecutiveFailures) || 0,
      lastAttemptAt: v.lastAttemptAt ?? null, lastSuccessAt: v.lastSuccessAt ?? null,
      lastError: v.lastError ?? null, lastErrorAt: v.lastErrorAt ?? null, configured: v.configured ?? null
    };
  }
  return out;
};
const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null);

/**
 * @param {object} p
 * @param {object} p.registry universal/intel registry ({instruments, providers?})
 * @param {Array} p.jobs durable scanner jobs (latest per symbol|timeframe)
 * @param {object} p.providerHealth per-provider runtime health
 * @param {number} p.nowMs
 */
export function buildMarketCoverage({ registry, jobs = [], providerHealth = {}, nowMs = Date.now() } = {}) {
  const instruments = Array.isArray(registry?.instruments) ? registry.instruments : [];
  const health = normHealth(providerHealth);
  const jobByKey = new Map();
  for (const j of jobs || []) {
    if (!j || !j.symbol || !j.timeframe) continue;
    jobByKey.set(j.symbol + '|' + j.timeframe, j);
  }
  const symbolLastSuccess = new Map();
  for (const j of jobs || []) {
    if (j?.available === true && j.symbol && Number.isFinite(j.checkedAt)) {
      symbolLastSuccess.set(j.symbol, Math.max(symbolLastSuccess.get(j.symbol) || 0, j.checkedAt));
    }
  }
  const summary = {
    totalInstruments: instruments.length, instrumentsSupported: 0, instrumentsConfigured: 0,
    instrumentsAnalysed: 0, instrumentsWaiting: 0, instrumentsUnavailable: 0, instrumentsStale: 0,
    totalCombinations: 0, analysedCombinations: 0, waitingCombinations: 0,
    unavailableCombinations: 0, staleCombinations: 0, unsupportedCombinations: 0,
    providerFailures: 0, providerFailureEvents: 0
  };
  const rows = instruments.map((inst) => {
    const symbol = inst.symbol || inst.id;
    const providers = Array.isArray(inst.providers) ? inst.providers : [];
    const supported = providers.length > 0;
    const configured = providers.some((p) => p.configured === true || ['LISTED', 'UNVERIFIED'].includes(p.status));
    if (supported) summary.instrumentsSupported++;
    if (configured) summary.instrumentsConfigured++;
    /* Every canonical timeframe gets a row for every instrument, even when no
       provider publishes it: timeframeSupported=false is the honest answer,
       and silently omitting the row would hide unsupported combinations. */
    const jobTfs = [...new Set([...jobByKey.keys()].filter((k) => k.startsWith(symbol + '|')).map((k) => k.slice(symbol.length + 1)))];
    const tfs = [...new Set([...TF_ORDER_CANONICAL, ...jobTfs.map((t) => canonicalTimeframe(t) || t)])]
      .sort((a, b) => TF_ORDER_CANONICAL.indexOf(a) - TF_ORDER_CANONICAL.indexOf(b));
    let anyAvailable = false, anyStale = false, anyUnavailable = false;
    const combinations = tfs.map((tf) => {
      summary.totalCombinations++;
      const job = jobByKey.get(symbol + '|' + tf) || null;
      const supporting = providers.filter((p) => (p.timeframes || []).map((t) => canonicalTimeframe(t)).includes(tf));
      const selected = (job?.provider ? supporting.find((p) => p.provider === job.provider) : null) || supporting[0] || null;
      const pid = selected?.provider || job?.provider || null;
      const h = pid ? (health[pid] || null) : null;
      const classification = job ? (job.classification || job.result || signalResultClassification({ ok: job.available === true, code: job.code })) : 'NOT_RUN';
      if (job?.available === true) { anyAvailable = true; summary.analysedCombinations++; }
      else if (classification === 'STALE_DATA' || classification === 'STALE') { anyStale = true; summary.staleCombinations++; }
      else if (classification === 'UNSUPPORTED') { anyUnavailable = true; summary.unsupportedCombinations++; }
      else if (classification === 'DATA_UNAVAILABLE' || classification === 'ANALYSIS_ERROR' || classification === 'UNAVAILABLE') { anyUnavailable = true; summary.unavailableCombinations++; }
      else summary.waitingCombinations++;
      const lastCandleSec = job ? (Number(job.lastCandleTime) || (job.lastCandleTimestamp ? Math.floor(Number(job.lastCandleTimestamp) / 1000) : null)) : null;
      const freshness = job && lastCandleSec ? candleFreshness({ timeframe: tf, lastClosedTime: lastCandleSec, nowMs }) : { status: 'UNKNOWN', ageMs: null, thresholdMs: null };
      return {
        timeframe: tf,
        canonicalTimeframe: tf,
        provider: pid,
        providerSymbol: job?.providerSymbol || selected?.providerSymbol || selected?.code || null,
        exchange: selected?.exchange || inst.exchange || null,
        providerConfigured: selected ? (selected.configured === true || ['LISTED', 'UNVERIFIED'].includes(selected.status)) : false,
        providerConnected: h ? (h.lastSuccessAt !== null && (h.lastErrorAt === null || h.lastSuccessAt >= h.lastErrorAt)) : null,
        instrumentSupported: supported,
        timeframeSupported: supporting.length > 0,
        candleCount: job ? (Number(job.candleCount) || 0) : null,
        latestCandleTimestamp: job?.lastCandleTimestamp ? iso(Number(job.lastCandleTimestamp)) : (lastCandleSec ? iso(lastCandleSec * 1000) : null),
        latestCandleTime: lastCandleSec,
        dataFreshness: freshness.status,
        freshness,
        dataQuality: job?.dataQuality || null,
        validationResult: job ? (job.dataQuality?.status || job.code || null) : 'NOT_RUN',
        analysisStatus: classification,
        classification,
        result: classification,
        reason: job ? (job.reason || job.code || null) : (supporting.length ? 'NOT_RUN' : 'TIMEFRAME_NOT_SUPPORTED'),
        code: job?.code || null,
        lastError: job && job.available !== true ? (job.code || null) : (h?.lastError && h.lastSuccessAt !== null && h.lastErrorAt !== null && h.lastErrorAt > h.lastSuccessAt ? h.lastError : null),
        lastSuccessfulAnalysis: job?.available === true ? iso(Number(job.checkedAt)) : null,
        checkedAt: job ? iso(Number(job.checkedAt)) : null,
        indicators: job?.indicators || null,
        available: job?.available === true
      };
    });
    if (anyAvailable) summary.instrumentsAnalysed++;
    else if (anyStale) summary.instrumentsStale++;
    else if (anyUnavailable) summary.instrumentsUnavailable++;
    else summary.instrumentsWaiting++;
    return {
      symbol, id: symbol, name: inst.name || symbol,
      assetClass: inst.assetClass || inst.category || null, category: inst.category || inst.assetClass || null,
      exchange: inst.exchange || null,
      supported, configured,
      available: inst.available === true,
      unavailableReason: inst.unavailableReason || null,
      providers: providers.map((p) => ({
        provider: p.provider, providerSymbol: p.providerSymbol || p.code, code: p.code || p.providerSymbol,
        exchange: p.exchange || inst.exchange || null, status: p.status, configured: p.configured === true,
        timeframes: (p.timeframes || []).map((t) => canonicalTimeframe(t) || t),
        lastSuccessAt: health[p.provider]?.lastSuccessAt ?? null,
        lastError: health[p.provider]?.lastError ?? null
      })),
      lastSuccessfulAnalysis: symbolLastSuccess.has(symbol) ? iso(symbolLastSuccess.get(symbol)) : null,
      combinations
    };
  });
  for (const h of Object.values(health)) summary.providerFailureEvents += h.failures || 0;
  summary.providerFailures = summary.providerFailureEvents;
  const providerRows = (Array.isArray(registry?.providers) && registry.providers.length ? registry.providers : []).map((p) => {
    const h = health[p.id] || {};
    return {
      id: p.id, name: p.name, configured: p.configured ?? null, status: p.status || null,
      timeframes: (p.timeframes || []).map((t) => canonicalTimeframe(t) || t),
      requests: h.requests || 0, successes: h.successes || 0, failures: h.failures || 0,
      consecutiveFailures: h.consecutiveFailures || 0,
      lastAttemptAt: iso(h.lastAttemptAt), lastSuccessAt: iso(h.lastSuccessAt),
      lastError: h.lastError || p.error || null, lastErrorAt: iso(h.lastErrorAt)
    };
  });
  // Providers with health but no registry row still surface.
  for (const [pid, h] of Object.entries(health)) {
    if (!providerRows.some((r) => r.id === pid)) providerRows.push({ id: pid, name: pid, configured: h.configured, status: null, timeframes: [], requests: h.requests, successes: h.successes, failures: h.failures, consecutiveFailures: h.consecutiveFailures, lastAttemptAt: iso(h.lastAttemptAt), lastSuccessAt: iso(h.lastSuccessAt), lastError: h.lastError, lastErrorAt: iso(h.lastErrorAt) });
  }
  return {
    ...READ_ONLY_FLAGS,
    schema: 'shelricktech-market-coverage-v1',
    generatedAt: new Date(nowMs).toISOString(),
    summary,
    providers: providerRows,
    instruments: rows
  };
}
