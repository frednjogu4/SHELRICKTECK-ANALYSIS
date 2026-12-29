/* ================================================================
 * AURUM — instrument universe (single source of truth, browser-safe)
 * ONLY instruments with a verified/live path:
 *   - Deriv public feed  -> live prices + candles (no key)
 *   - TradingView widget  -> charting (no key)
 * No fake base prices anywhere: `d` = display decimals only.
 * ================================================================ */

/* ---------------- early-exit (resale) families ----------------
   Deriv decides resale per contract ("Sell early … only when a fair market
   price can be established" — Deriv glossary). Evidence basis:
   - 'rarely'  : forex binaries — live-tested 15m AND daily contracts refused
                 resale (InvalidToSell) for their whole life.
   - 'usually' : synthetics — 15m contracts resale-tested as allowed.
   - 'unknown' : metals/crypto binaries — NOT yet live-tested; honest until then.
   GUIDANCE ONLY, never a promise: the truth arrives per contract from
   proposal_open_contract.can_sell (polled live every 5s while open). */
export const INSTRUMENTS = [
  // ——— Forex (Deriv frx*) ———
  { s: 'EUR/USD', n: 'Euro · US Dollar',  c: 'forex',       d: 5, deriv: 'frxEURUSD', tv: 'FX:EURUSD', resale: 'rarely' },
  { s: 'GBP/USD', n: 'Pound · US Dollar', c: 'forex',       d: 5, deriv: 'frxGBPUSD', tv: 'FX:GBPUSD', resale: 'rarely' },
  { s: 'USD/JPY', n: 'US Dollar · Yen',   c: 'forex',       d: 3, deriv: 'frxUSDJPY', tv: 'FX:USDJPY', resale: 'rarely' },
  { s: 'AUD/USD', n: 'Aussie · US Dollar',c: 'forex',       d: 5, deriv: 'frxAUDUSD', tv: 'FX:AUDUSD', resale: 'rarely' },
  { s: 'USD/CHF', n: 'US Dollar · Franc', c: 'forex',       d: 5, deriv: 'frxUSDCHF', tv: 'FX:USDCHF', resale: 'rarely' },
  { s: 'USD/CAD', n: 'US Dollar · Loonie',c: 'forex',       d: 5, deriv: 'frxUSDCAD', tv: 'FX:USDCAD', resale: 'rarely' },
  { s: 'NZD/USD', n: 'Kiwi · US Dollar',  c: 'forex',       d: 5, deriv: 'frxNZDUSD', tv: 'FX:NZDUSD', resale: 'rarely' },
  { s: 'EUR/JPY', n: 'Euro · Yen',        c: 'forex',       d: 3, deriv: 'frxEURJPY', tv: 'FX:EURJPY', resale: 'rarely' },
  { s: 'GBP/JPY', n: 'Pound · Yen',       c: 'forex',       d: 3, deriv: 'frxGBPJPY', tv: 'FX:GBPJPY', resale: 'rarely' },
  { s: 'EUR/GBP', n: 'Euro · Pound',      c: 'forex',       d: 5, deriv: 'frxEURGBP', tv: 'FX:EURGBP', resale: 'rarely' },
  // ——— Metals ———
  { s: 'XAU/USD', n: 'Gold spot',         c: 'commodities', d: 2, deriv: 'frxXAUUSD', tv: 'OANDA:XAUUSD', resale: 'unknown' },
  { s: 'XAG/USD', n: 'Silver spot',       c: 'commodities', d: 3, deriv: 'frxXAGUSD', tv: 'OANDA:XAGUSD', resale: 'unknown' },
  // ——— Crypto (Deriv live prices; TV chart via Coinbase) ———
  { s: 'BTC/USD', n: 'Bitcoin',           c: 'crypto',      d: 2, deriv: 'cryBTCUSD', tv: 'COINBASE:BTCUSD', resale: 'unknown' },
  { s: 'ETH/USD', n: 'Ethereum',          c: 'crypto',      d: 2, deriv: 'cryETHUSD', tv: 'COINBASE:ETHUSD', resale: 'unknown' },
  // ——— Stock index CFDs (Exness bridge ONLY — never Deriv-orderable; Deriv's
  //     options API rejects them, probe-verified). `mt5` is the base name the
  //     bridge resolves against the broker's real variants (US30Cash, US30M…).
  //     Charts via TradingView; live quotes from the local MT5 bridge. ———
  { s: 'US30',    n: 'Dow Jones 30 CFD',     c: 'indices', d: 1, tv: 'TVC:DJI', resale: 'unknown' },
  { s: 'NAS100',  n: 'Nasdaq 100 CFD',       c: 'indices', d: 1, tv: 'TVC:NDX', resale: 'unknown' },
  { s: 'SPX500',  n: 'S&P 500 CFD',          c: 'indices', d: 2, tv: 'TVC:SPX', resale: 'unknown' },
  { s: 'US100',   n: 'US Tech 100 CFD',      c: 'indices', d: 1, tv: 'TVC:NDX', resale: 'unknown' },
  { s: 'GER40',   n: 'Germany 40 CFD (DAX)', c: 'indices', d: 1, tv: 'XETR:DAX', resale: 'unknown' },
  { s: 'UK100',   n: 'UK 100 CFD (FTSE)',    c: 'indices', d: 1, tv: 'TVC:UKX', resale: 'unknown' },
  // ——— Deriv volatility / synthetic indices ———
  { s: 'VOL 25',     n: 'Volatility 25 Index',   c: 'synthetics', d: 2, deriv: 'R_25',     tv: 'DERIV:VOLATILITY_25_INDEX', resale: 'usually' },
  { s: 'VOL 75',     n: 'Volatility 75 Index',   c: 'synthetics', d: 2, deriv: 'R_75',     tv: 'DERIV:VOLATILITY_75_INDEX', resale: 'usually' },
  { s: 'VOL 100',    n: 'Volatility 100 Index',  c: 'synthetics', d: 2, deriv: 'R_100',    tv: 'DERIV:VOLATILITY_100_INDEX', resale: 'usually' },
  { s: 'BOOM 1000',  n: 'Boom 1000 Index',       c: 'synthetics', d: 2, deriv: 'BOOM1000', tv: 'DERIV:BOOM_1000_INDEX', resale: 'usually' },
  { s: 'CRASH 1000', n: 'Crash 1000 Index',      c: 'synthetics', d: 2, deriv: 'CRASH1000',tv: 'DERIV:CRASH_1000_INDEX', resale: 'usually' },
  { s: 'STEP',       n: 'Step Index',            c: 'synthetics', d: 2, deriv: 'stpRNG',   tv: 'DERIV:STEP_INDEX', resale: 'usually' }
];

export const INSTRUMENT_MAP = Object.fromEntries(INSTRUMENTS.map((i) => [i.s, i]));

/* ---------------- owner watchlist (2026-10-14 screenshot) ----------------
   Stock indices are NOT on Deriv's options API (probe-verified:
   US30/NAS100/SPX500/US100 -> InvalidSymbol; NDX/DJI recognized, 0 public ticks),
   so these entries quote via TradingView (may be delayed) — never Deriv-labelled. */
export const WATCHLIST_DEFAULTS = [
  { id: 'NAS100', n: 'NASDAQ 100 Index', tv: 'TVC:NDX' },
  { id: 'NASDAQ', n: 'US Tech 100 Cash', tv: 'TVC:NDX' },
  { id: 'US30',   n: 'Dow Jones Industrial Average', tv: 'TVC:DJI' },
  { id: 'SPX500', n: 'S&P 500 Index', tv: 'TVC:SPX' },
  { id: 'US100',  n: 'US100 · Nasdaq-100 CFD', tv: 'TVC:NDX' }
];
export const DERIV_CODE_MAP = Object.fromEntries(INSTRUMENTS.map((i) => [i.s, i.deriv]));
export const TV_MAP = Object.fromEntries(INSTRUMENTS.map((i) => [i.s, i.tv]));

/* ---------------- input aliases (spec: EURUSD, XAUUSD, ...) --------------- */
/** Uppercase, strip spaces/slashes/dots: 'EURUSD' | 'EUR/USD' | 'eur usd' -> internal symbol or null */
const ALIAS = {};
for (const i of INSTRUMENTS) {
  ALIAS[i.s.toUpperCase()] = i.s;
  ALIAS[i.s.replace(/[^A-Z0-9]/gi, '').toUpperCase()] = i.s;
}
/* Other common names of the listed index CFDs (Exness and most charting sites call SPX500 "US500"). */
Object.assign(ALIAS, { US500: 'SPX500', SP500: 'SPX500', USTEC: 'NAS100', DE40: 'GER40', DAX40: 'GER40', GOLD: 'XAU/USD' });
export function resolveSymbolInput(raw) {
  if (!raw) return null;
  const key = String(raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const [k, v] of Object.entries(ALIAS)) {
    if (k.replace(/[^A-Z0-9]/g, '').toUpperCase() === key) return v;
  }
  return null;
}

/* ---------------- Deriv-supported filtering (master repair) ----------------
   A symbol is Deriv-supported exactly when the catalogue carries a verified
   Deriv code (`deriv`). The index CFDs (US30, NAS100, SPX500, US100, GER40,
   UK100) deliberately have none: Deriv's options API rejects them with
   InvalidSymbol, so they must never be sent to Deriv — they are sourced via
   the MT5 bridge, TradingView or the hosted cloud instead. Aliases resolve
   first ('GOLD' -> 'XAU/USD', 'US500' -> 'SPX500'). */
export function getDerivSupportedSymbols() {
  return INSTRUMENTS.filter((i) => i.deriv).map((i) => i.s);
}
export function isDerivSupported(symbol) {
  const canonical = resolveSymbolInput(symbol);
  return Boolean(canonical && INSTRUMENT_MAP[canonical] && INSTRUMENT_MAP[canonical].deriv);
}

/* ================================================================
 * Universal multi-provider catalogue (server registry layer)
 *
 * The Deriv restrictions above are unchanged: a symbol without a `deriv`
 * code must never be sent to Deriv. What changes is that Deriv support is
 * no longer the ONLY notion of support. Each instrument may carry exact
 * provider symbols for other read-only candle providers; presence of a
 * mapping means "this provider publishes this instrument under that exact
 * symbol", NOT that a live fetch has succeeded in this runtime. Live
 * verification is tracked separately (see lib/universalregistry.js and
 * lib/marketcoverage.js): a mapping whose provider is not configured
 * (no API key) or has never returned candles is reported as such, never
 * as verified coverage.
 *
 * Provider ids are the canonical ids used across the server:
 *   deriv-public, yahoo-public, twelvedata, finnhub, alphavantage
 * ================================================================ */

/** Extra instruments that have no Deriv code and were missing from INSTRUMENTS. */
export const EXTRA_INSTRUMENTS = Object.freeze([
  { s: 'WTI',   n: 'WTI crude oil futures (Yahoo CL=F)', c: 'oil',        d: 2, tv: 'TVC:USOIL', exchange: 'NYMEX (futures)' },
  { s: 'BRENT', n: 'Brent crude oil futures (Yahoo BZ=F)', c: 'oil',      d: 2, tv: 'TVC:UKOIL', exchange: 'ICE (futures)' },
  { s: 'AAPL',  n: 'Apple Inc.',                         c: 'stocks',     d: 2, tv: 'NASDAQ:AAPL', exchange: 'NASDAQ' },
  { s: 'MSFT',  n: 'Microsoft Corp.',                    c: 'stocks',     d: 2, tv: 'NASDAQ:MSFT', exchange: 'NASDAQ' },
  { s: 'NVDA',  n: 'NVIDIA Corp.',                       c: 'stocks',     d: 2, tv: 'NASDAQ:NVDA', exchange: 'NASDAQ' }
]);
export const EXTRA_INSTRUMENT_MAP = Object.fromEntries(EXTRA_INSTRUMENTS.map((i) => [i.s, i]));

/* Exact provider symbols per canonical symbol. Only mappings that follow
 * the provider's documented symbol format are registered; anything not
 * listed here is NOT claimed for that provider. */
export const PROVIDER_SYMBOLS = Object.freeze({
  // Indices (Yahoo tickers are the existing verified daily codes in lib/indices.js;
  // Twelve Data index symbols need a Grow-or-higher plan and stay unverified
  // until a keyed fetch succeeds at runtime).
  US30:    { yahoo: '^DJI',  twelvedata: 'DJI' },
  NAS100:  { yahoo: '^NDX',  twelvedata: 'IXIC' },
  US100:   { yahoo: '^NDX',  twelvedata: 'IXIC' },
  SPX500:  { yahoo: '^GSPC', twelvedata: 'SPX' },
  GER40:   { yahoo: '^GDAXI', twelvedata: 'GDAXI' },
  UK100:   { yahoo: '^FTSE', twelvedata: 'UKX' },
  // Oil futures (Yahoo continuous futures month tickers; labelled as futures).
  WTI:     { yahoo: 'CL=F' },
  BRENT:   { yahoo: 'BZ=F' },
  // US stocks (same ticker on every US equity provider).
  AAPL:    { yahoo: 'AAPL', twelvedata: 'AAPL', finnhub: 'AAPL', alphavantage: 'AAPL' },
  MSFT:    { yahoo: 'MSFT', twelvedata: 'MSFT', finnhub: 'MSFT', alphavantage: 'MSFT' },
  NVDA:    { yahoo: 'NVDA', twelvedata: 'NVDA', finnhub: 'NVDA', alphavantage: 'NVDA' },
  // Forex majors/minors: Twelve Data uses EUR/USD style; Finnhub uses
  // OANDA:EUR_USD; Alpha Vantage splits into from/to currencies in its
  // adapter (FX_INTRADAY / FX_DAILY), so the canonical pair is the mapping.
  'EUR/USD': { twelvedata: 'EUR/USD', finnhub: 'OANDA:EUR_USD', alphavantage: 'EUR/USD' },
  'GBP/USD': { twelvedata: 'GBP/USD', finnhub: 'OANDA:GBP_USD', alphavantage: 'GBP/USD' },
  'USD/JPY': { twelvedata: 'USD/JPY', finnhub: 'OANDA:USD_JPY', alphavantage: 'USD/JPY' },
  'AUD/USD': { twelvedata: 'AUD/USD', finnhub: 'OANDA:AUD_USD', alphavantage: 'AUD/USD' },
  'USD/CHF': { twelvedata: 'USD/CHF', finnhub: 'OANDA:USD_CHF', alphavantage: 'USD/CHF' },
  'USD/CAD': { twelvedata: 'USD/CAD', finnhub: 'OANDA:USD_CAD', alphavantage: 'USD/CAD' },
  'NZD/USD': { twelvedata: 'NZD/USD', finnhub: 'OANDA:NZD_USD', alphavantage: 'NZD/USD' },
  'EUR/JPY': { twelvedata: 'EUR/JPY', finnhub: 'OANDA:EUR_JPY', alphavantage: 'EUR/JPY' },
  'GBP/JPY': { twelvedata: 'GBP/JPY', finnhub: 'OANDA:GBP_JPY', alphavantage: 'GBP/JPY' },
  'EUR/GBP': { twelvedata: 'EUR/GBP', finnhub: 'OANDA:EUR_GBP', alphavantage: 'EUR/GBP' },
  // Metals (spot symbols as published by Twelve Data; no Yahoo futures basis is claimed).
  'XAU/USD': { twelvedata: 'XAU/USD' },
  'XAG/USD': { twelvedata: 'XAG/USD' },
  // Crypto: Finnhub's documented example pair is Binance USDT (the USDT peg is
  // a basis difference from USD and is disclosed in the coverage report).
  'BTC/USD': { twelvedata: 'BTC/USD', finnhub: 'BINANCE:BTCUSDT' },
  'ETH/USD': { twelvedata: 'ETH/USD', finnhub: 'BINANCE:ETHUSDT' }
});

/* Aliases for the added oil/stock instruments. These resolve in the
 * universal registry only; INSTRUMENTS (and therefore the browser Deriv
 * catalogue) is unchanged. */
Object.assign(ALIAS, {
  WTI: 'WTI', USOIL: 'WTI', XTIUSD: 'WTI', WTIUSD: 'WTI',
  BRENT: 'BRENT', UKOIL: 'BRENT', XBRUSD: 'BRENT', BRENTUSD: 'BRENT',
  AAPL: 'AAPL', MSFT: 'MSFT', NVDA: 'NVDA'
});

/** Every instrument the universal registry knows: Deriv catalogue + extras. */
export function getUniversalInstruments() {
  return [...INSTRUMENTS, ...EXTRA_INSTRUMENTS];
}

/** Provider-symbol mapping for a canonical symbol ({} when none registered). */
export function providerSymbolsFor(symbol) {
  const canonical = resolveSymbolInput(symbol) || String(symbol || '');
  return PROVIDER_SYMBOLS[canonical] || {};
}

/** True when the symbol has any registered provider mapping (Deriv or another provider). */
export function hasAnyProviderMapping(symbol) {
  const canonical = resolveSymbolInput(symbol);
  if (!canonical) return false;
  if (INSTRUMENT_MAP[canonical] && INSTRUMENT_MAP[canonical].deriv) return true;
  if (EXTRA_INSTRUMENT_MAP[canonical]) return true;
  return Object.keys(PROVIDER_SYMBOLS[canonical] || {}).length > 0;
}
