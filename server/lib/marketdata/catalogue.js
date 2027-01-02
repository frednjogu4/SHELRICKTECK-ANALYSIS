/* ================================================================
 * Market data — central instrument catalogue (ANALYSIS ONLY)
 *
 * Each canonical instrument lists CANDIDATE provider mappings. A candidate
 * is only a hypothesis until the provider's own reference data confirms it
 * (providers/*.verifyInstrument) — nothing here is "supported" by being
 * written down. The live status of every candidate is kept by the service
 * (VERIFIED · NOT_LISTED · NOT_CONFIGURED · UNVERIFIED) together with the
 * evidence (endpoint, matched fields, time) and the last successful,
 * validated candle time.
 *
 * Identity rules (never substituted):
 *   - `identity` names exactly what the price is. Fallback between
 *     providers is allowed only between candidates with the SAME identity.
 *   - Spot gold is never a gold future; the DAX index is labelled as the
 *     index underlying GER40 CFDs, not as a broker CFD price; WTI is never
 *     Brent; a crypto quote always names its venue; a stock names its
 *     listing country/exchange.
 *   - Candidates with different identities may be COMPARED (differences
 *     reported), never averaged and never used as a silent fallback.
 * ================================================================ */

export const ASSET_CLASSES = Object.freeze(['FOREX', 'METALS', 'INDICES', 'ENERGY', 'CRYPTO', 'STOCKS']);
/** The seven requested categories mapped onto asset classes (GER40 is listed on its own). */
export const COVERAGE_GROUPS = Object.freeze([
  { id: 'forex', label: 'Forex', asset_class: 'FOREX' },
  { id: 'metals', label: 'Gold and Silver', asset_class: 'METALS' },
  { id: 'us_indices', label: 'US indices', asset_class: 'INDICES', symbols: ['US30', 'SPX500', 'NAS100'] },
  { id: 'oil', label: 'Oil', asset_class: 'ENERGY' },
  { id: 'crypto', label: 'Crypto', asset_class: 'CRYPTO' },
  { id: 'stocks', label: 'Stocks', asset_class: 'STOCKS' },
  { id: 'ger40', label: 'GER40', asset_class: 'INDICES', symbols: ['GER40'] }
]);

const fx = (base, quote, name) => ({
  symbol: base + quote, canonical: base + '/' + quote, name, asset_class: 'FOREX', instrument_type: 'CURRENCY_PAIR', quote_currency: quote,
  candidates: [
    { provider: 'deriv', provider_symbol: 'frx' + base + quote, exchange: 'Deriv', identity: 'fx-spot:' + base + quote, match: { code: 'frx' + base + quote, market: 'forex' } },
    { provider: 'twelve_data', provider_symbol: base + '/' + quote, exchange: null, identity: 'fx-spot:' + base + quote, match: { list: 'forex_pairs', symbol: base + '/' + quote } },
    { provider: 'finnhub', provider_symbol: 'OANDA:' + base + '_' + quote, exchange: 'OANDA', identity: 'fx-spot:' + base + quote, match: { list: 'forex', exchange: 'oanda', symbol: 'OANDA:' + base + '_' + quote } },
    { provider: 'alpha_vantage', provider_symbol: base + '/' + quote, exchange: null, identity: 'fx-spot:' + base + quote, match: { kind: 'fx', from: base, to: quote } }
  ]
});

const metal = (code, name) => ({
  symbol: code + 'USD', canonical: code + '/USD', name, asset_class: 'METALS', instrument_type: 'SPOT_METAL', quote_currency: 'USD',
  candidates: [
    { provider: 'deriv', provider_symbol: 'frx' + code + 'USD', exchange: 'Deriv', identity: 'metal-spot:' + code + 'USD', match: { code: 'frx' + code + 'USD' } },
    { provider: 'twelve_data', provider_symbol: code + '/USD', exchange: null, identity: 'metal-spot:' + code + 'USD', match: { list: 'commodities', symbol: code + '/USD', nameIncludes: code === 'XAU' ? 'gold' : 'silver', nameExcludes: 'futures' } }
  ]
});

const usIndex = (symbol, name, yahoo, td) => ({
  symbol, canonical: symbol, name, asset_class: 'INDICES', instrument_type: 'CASH_INDEX', quote_currency: 'USD',
  note: 'The published index level, not a broker CFD price (CFDs add spread and financing and can differ).',
  candidates: [
    { provider: 'yahoo', provider_symbol: yahoo, exchange: 'Yahoo Finance (index)', identity: 'index:' + symbol, match: { chart: yahoo }, timeframes: ['D1'] },
    { provider: 'twelve_data', provider_symbol: td, exchange: null, identity: 'index:' + symbol, match: { list: 'symbol_search', symbol: td, instrumentType: 'index', country: 'United States' } }
  ]
});

const crypto = (base, name) => ({
  symbol: base + 'USD', canonical: base + '/USD', name, asset_class: 'CRYPTO', instrument_type: 'CRYPTO_PAIR', quote_currency: 'USD',
  note: 'Each source is a different venue or index; they are compared, never merged.',
  candidates: [
    { provider: 'deriv', provider_symbol: 'cry' + base + 'USD', exchange: 'Deriv (own index)', identity: 'crypto:' + base + 'USD@deriv', match: { code: 'cry' + base + 'USD' } },
    { provider: 'twelve_data', provider_symbol: base + '/USD', exchange: 'Coinbase Pro', identity: 'crypto:' + base + 'USD@coinbase', match: { list: 'cryptocurrencies', symbol: base + '/USD', exchange: 'Coinbase Pro' } },
    { provider: 'finnhub', provider_symbol: 'COINBASE:' + base + '-USD', exchange: 'Coinbase', identity: 'crypto:' + base + 'USD@coinbase', match: { list: 'crypto', exchange: 'coinbase', symbol: 'COINBASE:' + base + '-USD' } }
  ]
});

const stock = (ticker, name, exchange, mic) => ({
  symbol: ticker, canonical: ticker + ':' + exchange, name, asset_class: 'STOCKS', instrument_type: 'COMMON_STOCK', quote_currency: 'USD', exchange,
  candidates: [
    { provider: 'twelve_data', provider_symbol: ticker, exchange, identity: 'equity:' + ticker + '@' + mic, match: { list: 'stocks', symbol: ticker, exchange, mic } },
    { provider: 'finnhub', provider_symbol: ticker, exchange: 'US', identity: 'equity:' + ticker + '@US-consolidated', match: { list: 'stock', exchange: 'US', symbol: ticker, mic } },
    { provider: 'alpha_vantage', provider_symbol: ticker, exchange: 'US', identity: 'equity:' + ticker + '@US-consolidated', match: { kind: 'equity', symbol: ticker, region: 'United States' } }
  ]
});

export const CATALOGUE = Object.freeze([
  fx('EUR', 'USD', 'Euro / US Dollar'), fx('GBP', 'USD', 'British Pound / US Dollar'), fx('USD', 'JPY', 'US Dollar / Japanese Yen'),
  fx('AUD', 'USD', 'Australian Dollar / US Dollar'), fx('USD', 'CHF', 'US Dollar / Swiss Franc'), fx('USD', 'CAD', 'US Dollar / Canadian Dollar'),
  metal('XAU', 'Gold spot (troy ounce, USD)'), metal('XAG', 'Silver spot (troy ounce, USD)'),
  usIndex('US30', 'Dow Jones Industrial Average', '^DJI', 'DJI'),
  usIndex('SPX500', 'S&P 500 Index', '^GSPC', 'SPX'),
  usIndex('NAS100', 'Nasdaq-100 Index', '^NDX', 'NDX'),
  {
    symbol: 'GER40', canonical: 'GER40', name: 'DAX 40 index (underlying of GER40 CFDs)', asset_class: 'INDICES', instrument_type: 'CASH_INDEX', quote_currency: 'EUR',
    note: 'The Deutsche Börse DAX 40 index level. A broker GER40 CFD tracks it but is not the same price; no other German index (MDAX, TecDAX, DAX futures) is substituted.',
    candidates: [
      { provider: 'yahoo', provider_symbol: '^GDAXI', exchange: 'Yahoo Finance (index)', identity: 'index:DAX40', match: { chart: '^GDAXI' }, timeframes: ['D1'] },
      { provider: 'twelve_data', provider_symbol: 'GDAXI', exchange: null, identity: 'index:DAX40', match: { list: 'symbol_search', symbol: 'GDAXI', instrumentType: 'index', country: 'Germany' } }
    ]
  },
  {
    symbol: 'WTIUSD', canonical: 'WTI/USD', name: 'WTI crude oil (spot, USD per barrel)', asset_class: 'ENERGY', instrument_type: 'SPOT_COMMODITY', quote_currency: 'USD',
    note: 'West Texas Intermediate only — never Brent, never a futures contract.',
    candidates: [
      { provider: 'twelve_data', provider_symbol: 'WTI/USD', exchange: null, identity: 'oil-spot:WTI', match: { list: 'commodities', symbol: 'WTI/USD', nameIncludes: 'wti', nameExcludes: 'brent' } }
    ]
  },
  {
    symbol: 'BRENTUSD', canonical: 'BRENT/USD', name: 'Brent crude oil (spot, USD per barrel)', asset_class: 'ENERGY', instrument_type: 'SPOT_COMMODITY', quote_currency: 'USD',
    note: 'Brent only — never WTI, never a futures contract.',
    candidates: [
      { provider: 'twelve_data', provider_symbol: 'XBR/USD', exchange: null, identity: 'oil-spot:BRENT', match: { list: 'commodities', symbol: 'XBR/USD', nameIncludes: 'brent', nameExcludes: 'wti' } },
      { provider: 'deriv', provider_symbol: 'frxBROUSD', exchange: 'Deriv', identity: 'oil-deriv:BRENT', match: { code: 'frxBROUSD', nameIncludes: 'brent' } }
    ]
  },
  crypto('BTC', 'Bitcoin / US Dollar'), crypto('ETH', 'Ethereum / US Dollar'),
  stock('AAPL', 'Apple Inc.', 'NASDAQ', 'XNGS'), stock('MSFT', 'Microsoft Corporation', 'NASDAQ', 'XNGS'), stock('NVDA', 'NVIDIA Corporation', 'NASDAQ', 'XNGS')
].map((i) => Object.freeze({ ...i, candidates: Object.freeze(i.candidates.map((c) => Object.freeze({ ...c }))) })));

const ALIASES = Object.freeze({ US100: 'NAS100', USTEC: 'NAS100', NDX: 'NAS100', US500: 'SPX500', SPX: 'SPX500', DJI: 'US30', DE40: 'GER40', DAX: 'GER40', GOLD: 'XAUUSD', SILVER: 'XAGUSD', WTI: 'WTIUSD', USOIL: 'WTIUSD', BRENT: 'BRENTUSD', UKOIL: 'BRENTUSD' });
const BY_KEY = new Map();
for (const i of CATALOGUE) { BY_KEY.set(i.symbol, i); BY_KEY.set(i.canonical.toUpperCase(), i); }

/** Look an instrument up by symbol (EURUSD), canonical form (EUR/USD) or a documented alias (US100). */
export function findInstrument(input) {
  const raw = String(input || '').trim().toUpperCase();
  if (!raw || raw.length > 32 || !/^[A-Z0-9][A-Z0-9 /:._^-]*$/.test(raw)) return null;
  const compact = raw.replace(/[\s/._-]/g, '');
  return BY_KEY.get(raw) || BY_KEY.get(compact) || BY_KEY.get(ALIASES[compact]) || null;
}
