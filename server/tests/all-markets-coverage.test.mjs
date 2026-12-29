import test from 'node:test';
import assert from 'node:assert/strict';
import { isDerivSupported, getUniversalInstruments, PROVIDER_SYMBOLS, providerSymbolsFor, resolveSymbolInput } from '../lib/symbols.js';
import { buildUniversalRegistry, buildSignalCatalog, resolveSignalProvider, PROVIDER_CAPABILITIES } from '../lib/universalregistry.js';
import { createProviderAdapters, normalizeProviderCandles } from '../lib/marketproviders.js';
import { SIGNAL_RESULT_CLASSIFICATIONS, signalResultClassification, canonicalTimeframe } from '../lib/signalcontract.js';
import { dailyYahooSource } from '../lib/indices.js';
import { buildMarketCoverage } from '../lib/marketcoverage.js';

/* All-market coverage: every requested category resolves a provider and
   timeframe honestly WITHOUT any network or provider key. Keyless paths
   (Deriv public, Yahoo public chart) must work; keyed providers without a
   server key must report NOT_CONFIGURED instead of being silently used.
   No network access occurs in this file: builders and pure resolvers only. */

const AVAILABLE = new Set(['LISTED', 'UNVERIFIED']);

test('Deriv restriction preserved: index CFDs intentionally have no Deriv code', () => {
  const bySymbol = Object.fromEntries(getUniversalInstruments().map((i) => [i.s, i]));
  for (const s of ['US30', 'NAS100', 'SPX500', 'US100', 'GER40', 'UK100', 'WTI', 'BRENT', 'AAPL', 'MSFT', 'NVDA']) {
    assert.equal(isDerivSupported(s), false, s);
    assert.equal(bySymbol[s].deriv, undefined, s);
  }
  assert.equal(isDerivSupported('EUR/USD'), true);
  assert.equal(isDerivSupported('XAU/USD'), true);
});

test('universal catalogue: every requested category is present with exact provider mappings', () => {
  const all = Object.fromEntries(getUniversalInstruments().map((i) => [i.s, i]));
  for (const s of ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'XAU/USD', 'XAG/USD', 'US30', 'NAS100', 'SPX500', 'GER40', 'WTI', 'BRENT', 'BTC/USD', 'ETH/USD', 'AAPL', 'MSFT', 'NVDA']) assert.ok(all[s], s);
  // aliases resolve to the canonical instruments
  assert.equal(resolveSymbolInput('USOIL'), 'WTI');
  assert.equal(resolveSymbolInput('XTIUSD'), 'WTI');
  assert.equal(resolveSymbolInput('UKOIL'), 'BRENT');
  assert.equal(resolveSymbolInput('XBRUSD'), 'BRENT');
  // exact provider mappings, no assumptions (keys are the short provider names)
  assert.equal(PROVIDER_SYMBOLS.AAPL.yahoo, 'AAPL');
  assert.equal(PROVIDER_SYMBOLS.MSFT.finnhub, 'MSFT');
  assert.equal(PROVIDER_SYMBOLS['EUR/USD'].finnhub, 'OANDA:EUR_USD');
  assert.equal(PROVIDER_SYMBOLS['BTC/USD'].finnhub, 'BINANCE:BTCUSDT');
  assert.equal(PROVIDER_SYMBOLS.US30.yahoo, '^DJI');
  assert.equal(PROVIDER_SYMBOLS.GER40.yahoo, '^GDAXI');
  assert.equal(PROVIDER_SYMBOLS.WTI.yahoo, 'CL=F');
  assert.equal(providerSymbolsFor('NAS100').yahoo, '^NDX');
  // asset class + exchange live on the registry entries
  const reg = buildUniversalRegistry({ env: {} });
  const byId = Object.fromEntries(reg.instruments.map((i) => [i.id, i]));
  assert.equal(byId['XAU/USD'].assetClass, 'metals');
  assert.equal(byId['GER40'].assetClass, 'indices');
  assert.equal(byId['WTI'].assetClass, 'oil');
  assert.equal(byId['BRENT'].assetClass, 'oil');
  assert.equal(byId['AAPL'].assetClass, 'stocks');
  assert.equal(byId['AAPL'].exchange, 'NASDAQ');
  assert.match(byId['WTI'].exchange, /NYMEX/);
  assert.match(byId['BRENT'].exchange, /ICE/);
});

test('registry without keys: keyless providers available, keyed NOT_CONFIGURED, nothing fabricated', () => {
  const reg = buildUniversalRegistry({ env: {} });
  const byId = Object.fromEntries(reg.instruments.map((i) => [i.id, i]));
  const st = (sym, prov) => byId[sym].providers.find((p) => p.provider === prov)?.status;
  // Deriv public (no key needed) where listed; UNVERIFIED until the live list is read
  assert.ok(AVAILABLE.has(st('EUR/USD', 'deriv-public')), st('EUR/USD', 'deriv-public'));
  assert.ok(AVAILABLE.has(st('XAU/USD', 'deriv-public')));
  assert.equal(byId['EUR/USD'].available, true);
  // indices deliberately unmapped on Deriv: never presented as Deriv-available
  assert.equal(AVAILABLE.has(st('US30', 'deriv-public')), false);
  // keyed providers unused without a server key
  assert.equal(st('EUR/USD', 'twelvedata'), 'NOT_CONFIGURED');
  assert.equal(st('EUR/USD', 'finnhub'), 'NOT_CONFIGURED');
  assert.equal(st('EUR/USD', 'alphavantage'), 'NOT_CONFIGURED');
  // Yahoo public chart is keyless and available for indices/oil/stocks
  assert.ok(AVAILABLE.has(st('US30', 'yahoo-public')));
  assert.ok(AVAILABLE.has(st('AAPL', 'yahoo-public')));
  assert.ok(AVAILABLE.has(st('WTI', 'yahoo-public')));
  assert.equal(byId['US30'].available, true);
  assert.equal(byId['AAPL'].available, true);
  // with a key, the provider becomes available honestly (not auto-verified)
  const regKeyed = buildUniversalRegistry({ env: { TWELVEDATA_API_KEY: 'test-key' } });
  const td = regKeyed.instruments.find((i) => i.id === 'EUR/USD').providers.find((p) => p.provider === 'twelvedata');
  assert.ok(AVAILABLE.has(td.status) || td.status === 'CONFIGURED_UNVERIFIED', td.status);
  assert.equal(regKeyed.providers.find((p) => p.id === 'twelvedata').configured, true);
});

test('provider capabilities are explicit and honest per timeframe', () => {
  // Yahoo: no 2H/4H. Finnhub/Alpha: no 2H/4H. Twelve Data: all eight.
  assert.equal(PROVIDER_CAPABILITIES['yahoo-public'].timeframes.includes('H2'), false);
  assert.equal(PROVIDER_CAPABILITIES['yahoo-public'].timeframes.includes('H4'), false);
  assert.equal(PROVIDER_CAPABILITIES['twelvedata'].timeframes.length, 8);
  assert.equal(PROVIDER_CAPABILITIES.finnhub.timeframes.includes('H4'), false);
  assert.equal(PROVIDER_CAPABILITIES.alphavantage.timeframes.includes('H2'), false);
  // every capability the engine relies on has a real adapter implementing it
  const adapters = createProviderAdapters({ env: {} });
  for (const id of ['deriv-public', 'yahoo-public', 'twelvedata', 'finnhub', 'alphavantage']) assert.equal(typeof adapters[id].fetchCandles, 'function', id);
  assert.equal(adapters['yahoo-public'].configured, true, 'Yahoo public chart needs no key');
  assert.equal(adapters.twelvedata.configured, false, 'no key in env -> not configured');
  assert.equal(adapters.finnhub.configured, false);
  assert.equal(adapters.alphavantage.configured, false);
  // Deriv adapter is configured only when a candle fetcher is wired in
  assert.equal(adapters['deriv-public'].configured, false);
  const withDeriv = createProviderAdapters({ env: {}, fetchCandlesByCode: async () => [] });
  assert.equal(withDeriv['deriv-public'].configured, true);
  const withKeys = createProviderAdapters({ env: { TWELVEDATA_API_KEY: 'k', FINNHUB_API_KEY: 'k', ALPHA_VANTAGE_API_KEY: 'k' } });
  assert.equal(withKeys.twelvedata.configured, true);
  assert.equal(withKeys.finnhub.configured, true);
  assert.equal(withKeys.alphavantage.configured, true);
});

test('signal resolution: provider+timeframe or explicit unsupported, never daily-for-intraday', () => {
  const cat = buildSignalCatalog({ env: {} });
  const g = (s) => cat.find((i) => i.symbol === s);
  assert.equal(g('EUR/USD').supported, true);
  assert.equal(g('US30').supported, true, 'index CFDs are now scannable without a Deriv symbol');
  assert.equal(resolveSignalProvider(g('US30'), 'H1').provider, 'yahoo-public');
  assert.equal(resolveSignalProvider(g('AAPL'), 'H1').provider, 'yahoo-public');
  assert.equal(resolveSignalProvider(g('EUR/USD'), 'H4').provider, 'deriv-public');
  assert.equal(resolveSignalProvider(g('WTI'), 'D1').provider, 'yahoo-public');
  // WTI is Yahoo-only and Yahoo publishes no H4: explicit TIMEFRAME_NOT_SUPPORTED
  assert.equal(resolveSignalProvider(g('WTI'), 'H4').code, 'TIMEFRAME_NOT_SUPPORTED');
  // US30 H4 could be served by Twelve Data (mapped) but no key is configured:
  // the honest answer is PROVIDER_NOT_CONFIGURED, never a daily substitution
  assert.equal(resolveSignalProvider(g('US30'), 'H4').code, 'PROVIDER_NOT_CONFIGURED');
  // with a Twelve Data key the same resolution succeeds against the mapped symbol
  const catKeyed = buildSignalCatalog({ env: { TWELVEDATA_API_KEY: 'k' } });
  const us30Keyed = catKeyed.find((i) => i.symbol === 'US30');
  const r = resolveSignalProvider(us30Keyed, 'H4');
  assert.equal(r.provider, 'twelvedata');
  assert.equal(r.providerSymbol, 'DJI');
});

test('standardised result vocabulary', () => {
  assert.deepEqual([...SIGNAL_RESULT_CLASSIFICATIONS].sort(), ['ANALYSIS_ERROR', 'BUY', 'DATA_UNAVAILABLE', 'NO_SIGNAL', 'SELL', 'STALE_DATA', 'UNSUPPORTED', 'WAIT'].sort());
  assert.equal(signalResultClassification({ signal: 'BUY', side: 'BUY', ok: true }), 'BUY');
  assert.equal(signalResultClassification({ signal: 'SELL', side: 'SELL', ok: true }), 'SELL');
  // a bare signal label without side evidence is never forced into a direction
  assert.equal(signalResultClassification({ signal: 'BUY', ok: true }), 'WAIT');
  assert.equal(signalResultClassification({ code: 'TIMEFRAME_NOT_SUPPORTED' }), 'UNSUPPORTED');
  assert.equal(signalResultClassification({ code: 'STALE_DATA' }), 'STALE_DATA');
  assert.equal(signalResultClassification({ code: 'EMPTY_CANDLES' }), 'DATA_UNAVAILABLE');
  assert.equal(signalResultClassification({ code: 'PROVIDER_ERROR' }), 'DATA_UNAVAILABLE');
  // a completed analysis with no setup is WAIT (worker passes ok:true), never a forced direction
  assert.equal(signalResultClassification({ signal: 'NO_SETUP', ok: true }), 'WAIT');
  assert.equal(signalResultClassification({ ok: true }), 'WAIT');
});

test('daily Yahoo sources for the new categories stay single-sourced', () => {
  assert.equal(dailyYahooSource('US30')?.yahoo, '^DJI');
  assert.equal(dailyYahooSource('GER40')?.yahoo, '^GDAXI');
  assert.equal(dailyYahooSource('WTI')?.yahoo, 'CL=F');
  assert.equal(dailyYahooSource('BRENT')?.yahoo, 'BZ=F');
  assert.equal(dailyYahooSource('USOIL')?.yahoo, 'CL=F');
  assert.equal(dailyYahooSource('AAPL')?.yahoo, 'AAPL');
  assert.equal(dailyYahooSource('EUR/USD'), null);
});

test('coverage diagnostics join registry, jobs and health honestly', () => {
  const reg = buildUniversalRegistry({ env: {} });
  const now = Date.now();
  const jobs = [
    { symbol: 'EUR/USD', timeframe: 'H1', classification: 'WAIT', provider: 'deriv-public', checkedAt: now, candleCount: 120, lastCandleTimestamp: 1760000000, dataQuality: { status: 'OK', candleCount: 120, lastCandleTimestamp: 1760000000 }, indicators: { rsi: 51 } },
    { symbol: 'US30', timeframe: 'H4', classification: 'UNSUPPORTED', code: 'TIMEFRAME_NOT_SUPPORTED', provider: 'yahoo-public', checkedAt: now }
  ];
  const cov = buildMarketCoverage({ registry: reg, jobs, providerHealth: { 'deriv-public': { requests: 5, successes: 5, failures: 0 } }, nowMs: now });
  assert.equal(cov.summary.totalInstruments, 31);
  assert.equal(cov.summary.instrumentsSupported, 31);
  const combo = (sym, tf) => cov.instruments.find((i) => i.symbol === sym).combinations.find((c) => c.timeframe === tf);
  const eurH1 = combo('EUR/USD', 'H1');
  assert.equal(eurH1.provider, 'deriv-public');
  assert.equal(eurH1.analysisStatus, 'WAIT');
  assert.equal(eurH1.dataQuality.candleCount, 120);
  assert.equal(eurH1.instrumentSupported, true);
  assert.equal(eurH1.timeframeSupported, true);
  const us30H4 = combo('US30', 'H4');
  assert.equal(us30H4.analysisStatus, 'UNSUPPORTED');
  assert.equal(us30H4.code, 'TIMEFRAME_NOT_SUPPORTED');
  assert.equal(us30H4.providerConfigured, false, 'Twelve Data H4 mapping without a key must be shown unconfigured');
  const wtiH4 = combo('WTI', 'H4');
  assert.equal(wtiH4.timeframeSupported, false, 'Yahoo-only instrument has no H4 anywhere');
  const aapl = cov.instruments.find((i) => i.symbol === 'AAPL');
  assert.equal(aapl.assetClass, 'stocks');
  assert.ok(aapl.providers.some((p) => p.provider === 'yahoo-public' && AVAILABLE.has(p.status)));
  assert.ok(aapl.providers.some((p) => p.provider === 'twelvedata' && p.status === 'NOT_CONFIGURED'));
  for (const k of ['mode', 'executionAvailable', 'realExecution']) assert.ok(k in cov);
  assert.equal(cov.executionAvailable, false);
  assert.equal(cov.realExecution, false);
});

test('provider candle normalisation drops malformed rows instead of repairing them', () => {
  const rows = normalizeProviderCandles([
    { time: 1760000000, open: 1, high: 1.2, low: 0.9, close: 1.1, volume: 3 },
    { time: 1760000060, open: 'bad', high: 1, low: 1, close: 1 },
    { time: 1760000060, open: 2, high: 1, low: 1, close: 1 }, // high < open: invalid
    { time: 1760000120, open: 5, high: 0.5, low: 4, close: 4.5 } // high < low: invalid
  ], { timeframeSec: 60 });
  assert.equal(rows.length, 1, 'only the well-formed row survives');
  assert.equal(rows[0].close, 1.1);
  assert.ok(rows[0].high >= Math.max(rows[0].open, rows[0].close));
  assert.ok(rows[0].low <= Math.min(rows[0].open, rows[0].close));
  assert.equal(canonicalTimeframe('1D'), 'D1');
  assert.equal(canonicalTimeframe('4H'), 'H4');
  assert.equal(canonicalTimeframe('H1'), 'H1');
});

test('each category: forex, metals, indices, germany, oil, crypto, stocks resolve', () => {
  const cat = buildSignalCatalog({ env: {} });
  const expect = {
    'EUR/USD': 'deriv-public', 'GBP/USD': 'deriv-public', 'USD/JPY': 'deriv-public', 'AUD/USD': 'deriv-public',
    'XAU/USD': 'deriv-public', 'XAG/USD': 'deriv-public',
    'US30': 'yahoo-public', 'NAS100': 'yahoo-public', 'SPX500': 'yahoo-public', 'GER40': 'yahoo-public',
    'WTI': 'yahoo-public', 'BRENT': 'yahoo-public',
    'BTC/USD': 'deriv-public', 'ETH/USD': 'deriv-public',
    'AAPL': 'yahoo-public', 'MSFT': 'yahoo-public', 'NVDA': 'yahoo-public'
  };
  for (const [sym, provider] of Object.entries(expect)) {
    const entry = cat.find((i) => i.symbol === sym);
    assert.ok(entry, sym);
    assert.equal(resolveSignalProvider(entry, 'H1').provider, provider, sym);
    assert.equal(resolveSignalProvider(entry, 'D1').provider, provider, sym);
  }
});
