/* ================================================================
 * Universal Market Registry (ANALYSIS ONLY, server-side).
 *
 * One registry for every advertised market category. It unions the Deriv
 * catalogue (lib/symbols.js INSTRUMENTS, restrictions intact) with the
 * added oil/stock instruments and the exact per-provider symbol mappings
 * (PROVIDER_SYMBOLS). For each instrument it records the canonical symbol,
 * asset class, exchange, and — per provider — the provider symbol, the
 * timeframes that provider actually publishes, whether the provider is
 * configured on this server, and its verification status:
 *
 *   LISTED               provider's own live list carries the instrument
 *   UNVERIFIED           keyless provider; attemptable, not yet proven live
 *   CONFIGURED_UNVERIFIED keyed provider, key present, no live proof yet
 *   NOT_CONFIGURED       keyed provider, no key on this server
 *   NOT_LISTED/SUSPENDED provider's live list does not carry it / suspended
 *
 * Presence in this registry is never, by itself, a claim that a market is
 * live-supported: lib/marketcoverage.js reports configured/verified/
 * last-successful-retrieval separately from mere registration.
 * ================================================================ */

import { INSTRUMENTS, EXTRA_INSTRUMENTS, PROVIDER_SYMBOLS, resolveSymbolInput } from './symbols.js';
import { INDEX_MAP, EUROPE_INDEX_MAP, INDEX_ALIASES } from './indices.js';
import { DERIV_TIMEFRAMES, YAHOO_INTERVALS, TWELVEDATA_INTERVALS, FINNHUB_RESOLUTIONS, ALPHAVANTAGE_INTERVALS, finnhubEndpointType, isProviderConfigured, envKeyForProvider } from './marketproviders.js';
import { canonicalTimeframe, apiTimeframe } from './signalcontract.js';

/** Preference order when several providers can serve a symbol/timeframe. */
export const PROVIDER_PREFERENCE = Object.freeze(['deriv-public', 'twelvedata', 'finnhub', 'alphavantage', 'yahoo-public']);
const preferenceIndex = (id) => { const i = PROVIDER_PREFERENCE.indexOf(id); return i < 0 ? PROVIDER_PREFERENCE.length : i; };

export const PROVIDER_CAPABILITIES = Object.freeze({
  'deriv-public': Object.freeze({ name: 'Deriv public market data (keyless WebSocket)', source: 'Deriv public candles', keyless: true, volumeKind: 'unavailable', alignment: 'utc', timeframes: DERIV_TIMEFRAMES, notes: 'Candles carry no traded volume. Index CFDs, oil and stocks are never sent to Deriv.' }),
  'yahoo-public': Object.freeze({ name: 'Yahoo Finance public chart data', source: 'Yahoo Finance public chart data', keyless: true, volumeKind: 'exchange', alignment: 'session', timeframes: Object.freeze(Object.keys(YAHOO_INTERVALS)), notes: 'Keyless public chart endpoint; intraday windows are limited (1m 7d, 5m/15m/30m 59d, 60m 180d). No 2h/4h interval exists.' }),
  twelvedata: Object.freeze({ name: 'Twelve Data time series', source: 'Twelve Data time series', keyless: false, volumeKind: 'exchange', alignment: 'session', timeframes: Object.freeze(Object.keys(TWELVEDATA_INTERVALS)), notes: 'Server API key (TWELVEDATA_API_KEY) required. Market-index symbols require a Grow-or-higher plan.' }),
  finnhub: Object.freeze({ name: 'Finnhub candles', source: 'Finnhub candles', keyless: false, volumeKind: 'exchange', alignment: 'session', timeframes: Object.freeze(Object.keys(FINNHUB_RESOLUTIONS)), notes: 'Server API key (FINNHUB_API_KEY) required. Resolutions are 1/5/15/30/60/D only.' }),
  alphavantage: Object.freeze({ name: 'Alpha Vantage time series', source: 'Alpha Vantage time series', keyless: false, volumeKind: 'mixed', alignment: 'session', timeframes: Object.freeze([...Object.keys(ALPHAVANTAGE_INTERVALS), 'D1']), notes: 'Server API key (ALPHA_VANTAGE_API_KEY) required. Equities and FX only; no 2h/4h intervals.' })
});
/** Legacy id kept resolvable for older payloads/logs. */
export const LEGACY_PROVIDER_ALIASES = Object.freeze({ 'yahoo-public-daily': 'yahoo-public' });
export function canonicalProviderId(id) { return LEGACY_PROVIDER_ALIASES[id] || id; }

const MAJORS = new Set(['EUR/USD', 'GBP/USD', 'USD/JPY', 'USD/CHF', 'AUD/USD', 'USD/CAD', 'NZD/USD']);
export function assetClassFor(instrument) {
  const s = instrument.s;
  if (/^X(AU|AG)\//.test(s)) return 'metals';
  return { forex: 'forex', indices: 'indices', crypto: 'crypto', synthetics: 'synthetics', commodities: 'commodities', oil: 'oil', stocks: 'stocks' }[instrument.c] || instrument.c || 'unknown';
}
export function categoryFor(instrument) {
  const cls = assetClassFor(instrument);
  // Intel-registry category vocabulary (existing UI/contracts): oil sits in
  // commodities with an 'oil' subcategory; its assetClass stays 'oil'.
  return cls === 'oil' ? 'commodities' : cls;
}
function subcategoryFor(instrument) {
  const cls = assetClassFor(instrument);
  if (cls === 'forex') return MAJORS.has(instrument.s) ? 'major' : 'minor';
  if (cls === 'oil') return 'oil';
  return cls;
}

const derivListedMap = (activeSymbols) => (Array.isArray(activeSymbols) ? new Map(activeSymbols.map((r) => [r.code, r])) : null);

/**
 * Build the universal registry.
 * @param {object} p
 * @param {object} p.env server env (API keys are read here, never exposed)
 * @param {Array|null} p.activeSymbols Deriv active-symbol rows, or null when not retrieved
 * @param {string|null} p.activeSymbolsError sanitised reason
 * @param {number} p.nowMs
 * @param {Array} p.staticInstruments defaults to catalogue + extras
 * @param {object} p.providerHealth runtime health snapshot by provider id
 */
export function buildUniversalRegistry({ env = process.env, activeSymbols = null, activeSymbolsError = null, nowMs = Date.now(), staticInstruments = [...INSTRUMENTS, ...EXTRA_INSTRUMENTS], providerHealth = {} } = {}) {
  const listed = derivListedMap(activeSymbols);
  const indexSources = { ...INDEX_MAP, ...EUROPE_INDEX_MAP };
  const instruments = [];
  for (const i of staticInstruments) {
    const providers = [];
    if (i.deriv) {
      const row = listed ? listed.get(i.deriv) : null;
      providers.push({
        provider: 'deriv-public', code: i.deriv, providerSymbol: i.deriv,
        exchange: null, timeframes: [...PROVIDER_CAPABILITIES['deriv-public'].timeframes],
        volumeKind: 'unavailable', configured: true, status: !listed ? 'UNVERIFIED' : !row ? 'NOT_LISTED' : row.suspended ? 'SUSPENDED' : 'LISTED',
        marketOpen: row ? row.open : null, endpointType: null
      });
    }
    const mapped = PROVIDER_SYMBOLS[i.s] || {};
    // Yahoo codes for the original index CFDs come from lib/indices.js (single source).
    const yahooCode = mapped.yahoo || (indexSources[INDEX_ALIASES[i.s] || i.s] || {}).yahoo || null;
    const perProvider = [
      ['yahoo-public', yahooCode],
      ['twelvedata', mapped.twelvedata || null],
      ['finnhub', mapped.finnhub || null],
      ['alphavantage', mapped.alphavantage || null]
    ];
    for (const [pid, code] of perProvider) {
      if (!code) continue;
      const configured = isProviderConfigured(pid, env);
      providers.push({
        provider: pid, code, providerSymbol: code,
        exchange: pid === 'alphavantage' || pid === 'finnhub' || pid === 'twelvedata' ? (i.exchange || null) : (i.exchange || null),
        timeframes: [...PROVIDER_CAPABILITIES[pid].timeframes],
        volumeKind: PROVIDER_CAPABILITIES[pid].volumeKind,
        configured,
        status: configured ? 'UNVERIFIED' : 'NOT_CONFIGURED',
        marketOpen: null,
        endpointType: pid === 'finnhub' ? finnhubEndpointType(code) : pid === 'alphavantage' ? (/^[A-Z]{3}\//.test(code) ? 'forex' : 'stock') : null
      });
    }
    providers.sort((a, b) => preferenceIndex(a.provider) - preferenceIndex(b.provider));
    const usable = providers.filter((p) => ['LISTED', 'UNVERIFIED'].includes(p.status));
    const union = [...new Set(usable.flatMap((p) => p.timeframes))];
    const order = ['D1', 'H4', 'H2', 'H1', 'M30', 'M15', 'M5', 'M1'];
    instruments.push({
      id: i.s, symbol: i.s, name: i.n,
      category: categoryFor(i), assetClass: assetClassFor(i), subcategory: subcategoryFor(i),
      exchange: i.exchange || null,
      aliasOf: Object.hasOwn(INDEX_ALIASES, i.s) ? INDEX_ALIASES[i.s] : undefined,
      origin: 'catalogue',
      providers,
      available: usable.length > 0,
      unavailableReason: usable.length ? null : providers.length ? 'PROVIDER_DOES_NOT_LIST_' + providers[0].status : 'NO_CONFIGURED_PROVIDER',
      timeframes: order.filter((t) => union.includes(t)),
      volumeKind: usable[0] ? usable[0].volumeKind : 'unavailable',
      marketOpen: usable[0] ? usable[0].marketOpen : null,
      verified: providers.some((p) => p.status === 'LISTED')
    });
  }
  const providers = Object.entries(PROVIDER_CAPABILITIES).map(([id, cap]) => {
    const health = providerHealth[id] || providerHealth[LEGACY_PROVIDER_ALIASES[id]] || null;
    const configured = cap.keyless ? true : isProviderConfigured(id, env);
    const entries = instruments.flatMap((i) => i.providers.filter((p) => p.provider === id));
    return {
      id, name: cap.name, source: cap.source, keyless: cap.keyless, configured,
      envKey: envKeyForProvider(id, env),
      timeframes: [...cap.timeframes], volumeKind: cap.volumeKind, alignment: cap.alignment, notes: cap.notes,
      status: id === 'deriv-public' ? (listed ? 'ACTIVE_SYMBOLS_RETRIEVED' : 'ACTIVE_SYMBOLS_UNAVAILABLE') : configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
      error: id === 'deriv-public' && !listed ? (activeSymbolsError || 'not retrieved') : !configured ? 'No server API key configured for this provider.' : null,
      listed: id === 'deriv-public' ? (listed ? listed.size : null) : entries.length,
      mapped: entries.length,
      lastSuccessAt: health?.lastSuccessAt ?? null,
      lastError: health?.lastError ?? null
    };
  }).sort((a, b) => preferenceIndex(a.id) - preferenceIndex(b.id));
  return {
    mode: 'ANALYSIS_ONLY', executionAvailable: false, automaticEntries: false, automaticClosures: false, realExecution: false,
    schema: 'shelricktech-universal-market-registry-v1',
    generatedAt: new Date(nowMs).toISOString(),
    providers, instruments
  };
}

/** Signal-catalogue entries for the durable scanner (provider-aware replacement
 *  for the old `supported: !!i.deriv` derivation). `supported` now means the
 *  instrument has at least one exact provider mapping; per-timeframe and
 *  configured/verified state is carried on each provider entry. */
export function buildSignalCatalog(opts = {}) {
  const reg = buildUniversalRegistry(opts);
  const sourceOf = (pid) => PROVIDER_CAPABILITIES[pid]?.source || null;
  return Object.freeze(reg.instruments.map((i) => ({
    symbol: i.symbol, name: i.name, assetClass: i.assetClass, category: i.category, exchange: i.exchange,
    supported: i.providers.length > 0,
    configured: i.providers.some((p) => p.configured),
    providers: i.providers,
    timeframes: i.timeframes,
    source: i.providers.length ? sourceOf(i.providers.find((p) => p.configured)?.provider || i.providers[0].provider) : null
  })));
}

/**
 * Resolve the provider for one symbol/timeframe job.
 * Returns { provider, providerSymbol, timeframes, alignment, endpointType, source }
 * or { unsupported: true, code } — TIMEFRAME_NOT_SUPPORTED when a mapping
 * exists but no configured provider publishes that timeframe,
 * NO_PROVIDER_FOR_SYMBOL when nothing maps the symbol at all.
 * Legacy catalogue entries without a providers[] list resolve to the
 * worker's configured legacy fetcher for backwards compatibility.
 */
export function resolveSignalProvider(entry, timeframe, { requireConfigured = true } = {}) {
  const tf = canonicalTimeframe(timeframe);
  if (!entry) return { unsupported: true, code: 'NO_PROVIDER_FOR_SYMBOL' };
  if (!Array.isArray(entry.providers) || !entry.providers.length) {
    return { provider: entry.provider || 'configured', providerSymbol: entry.providerSymbol || (entry.deriv || null) || entry.symbol, timeframes: entry.timeframes || null, alignment: 'utc', endpointType: null, source: entry.source || null, legacy: true };
  }
  if (!tf) return { unsupported: true, code: 'TIMEFRAME_NOT_SUPPORTED' };
  const candidates = entry.providers
    .filter((p) => p.timeframes.includes(tf))
    .sort((a, b) => preferenceIndex(a.provider) - preferenceIndex(b.provider));
  const usable = candidates.find((p) => !requireConfigured || p.configured || p.status === 'LISTED' || p.status === 'UNVERIFIED');
  if (usable) {
    return {
      provider: usable.provider, providerSymbol: usable.providerSymbol || usable.code,
      timeframes: usable.timeframes, alignment: PROVIDER_CAPABILITIES[usable.provider]?.alignment || 'session',
      endpointType: usable.endpointType || null, source: PROVIDER_CAPABILITIES[usable.provider]?.source || null,
      exchange: usable.exchange || entry.exchange || null
    };
  }
  if (candidates.length) return { unsupported: true, code: 'PROVIDER_NOT_CONFIGURED', mappedTimeframes: [...new Set(entry.providers.flatMap((p) => p.timeframes))] };
  return { unsupported: true, code: 'TIMEFRAME_NOT_SUPPORTED', mappedTimeframes: [...new Set(entry.providers.flatMap((p) => p.timeframes))] };
}

/** Intel TF_ORDER-format ('1H','15M',...) view of a canonical timeframe list. */
export function toIntelTimeframes(canonicalList) {
  const order = ['1D', '4H', '2H', '1H', '30M', '15M', '5M', '1M'];
  const set = new Set((canonicalList || []).map((t) => apiTimeframe(t)).filter(Boolean));
  return order.filter((t) => set.has(t));
}

export { resolveSymbolInput };
