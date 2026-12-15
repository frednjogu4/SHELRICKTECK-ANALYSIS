/*
 * The Command Centre watchlist: the 19 markets of the brief, mapped onto the
 * app catalogue (server/lib/symbols.js). A market the catalogue has no
 * provider for stays on the list with symbol null and is shown as
 * "No provider" — it is never filled with an invented price.
 */
import type { Category, SentimentGroupId, WatchInstrument } from './types.ts';

interface Spec { readonly display: string; readonly symbol: string; readonly category: Category; readonly group: SentimentGroupId }

export const WATCHLIST_SPEC: readonly Spec[] = [
  { display: 'EURUSD', symbol: 'EUR/USD', category: 'Forex', group: 'FOREX' },
  { display: 'GBPUSD', symbol: 'GBP/USD', category: 'Forex', group: 'FOREX' },
  { display: 'USDJPY', symbol: 'USD/JPY', category: 'Forex', group: 'FOREX' },
  { display: 'GBPJPY', symbol: 'GBP/JPY', category: 'Forex', group: 'FOREX' },
  { display: 'AUDUSD', symbol: 'AUD/USD', category: 'Forex', group: 'FOREX' },
  { display: 'USDCAD', symbol: 'USD/CAD', category: 'Forex', group: 'FOREX' },
  { display: 'USDCHF', symbol: 'USD/CHF', category: 'Forex', group: 'FOREX' },
  { display: 'NZDUSD', symbol: 'NZD/USD', category: 'Forex', group: 'FOREX' },
  { display: 'XAUUSD', symbol: 'XAU/USD', category: 'Metals', group: 'GOLD' },
  { display: 'XAGUSD', symbol: 'XAG/USD', category: 'Metals', group: 'SILVER' },
  { display: 'US30', symbol: 'US30', category: 'Indices', group: 'US_INDICES' },
  { display: 'NAS100', symbol: 'NAS100', category: 'Indices', group: 'US_INDICES' },
  { display: 'US500', symbol: 'SPX500', category: 'Indices', group: 'US_INDICES' },
  { display: 'GER40', symbol: 'GER40', category: 'Indices', group: 'EU_INDICES' },
  { display: 'UK100', symbol: 'UK100', category: 'Indices', group: 'EU_INDICES' },
  { display: 'USOIL', symbol: 'USOIL', category: 'Commodities', group: 'ENERGY' },
  { display: 'UKOIL', symbol: 'UKOIL', category: 'Commodities', group: 'ENERGY' },
  { display: 'BTCUSD', symbol: 'BTC/USD', category: 'Crypto', group: 'CRYPTO' },
  { display: 'ETHUSD', symbol: 'ETH/USD', category: 'Crypto', group: 'CRYPTO' }
];

/** Markets of the multi-timeframe matrix (the brief's four, in its order). */
export const MATRIX_SYMBOLS: readonly string[] = ['XAU/USD', 'EUR/USD', 'GBP/USD', 'NAS100'];

export const NAMES: Readonly<Record<string, string>> = { USOIL: 'WTI crude oil', UKOIL: 'Brent crude oil' };

export interface CatalogueEntry { readonly s: string; readonly n: string; readonly d: number; readonly deriv?: string }

/** Map the brief's list onto the catalogue. Order follows the brief. */
export function buildWatchlist(catalogue: readonly CatalogueEntry[]): WatchInstrument[] {
  const by = new Map(catalogue.map(i => [i.s, i]));
  return WATCHLIST_SPEC.map(spec => {
    const entry = by.get(spec.symbol);
    if (!entry) {
      return {
        display: spec.display, symbol: null, name: NAMES[spec.display] ?? spec.display, category: spec.category, digits: 2, group: spec.group, publicFeed: false,
        unavailableReason: 'No price or candle provider for ' + spec.display + ' is configured in this app (not in the instrument catalogue). Nothing is shown rather than an estimate.'
      };
    }
    return {
      display: spec.display, symbol: entry.s, name: entry.n, category: spec.category, digits: Number.isInteger(entry.d) ? entry.d : 2, group: spec.group,
      publicFeed: !!entry.deriv,
      unavailableReason: ''
    };
  });
}

export const GROUP_LABELS: Readonly<Record<SentimentGroupId, string>> = {
  FOREX: 'Forex', GOLD: 'Gold', SILVER: 'Silver', US_INDICES: 'US indices', EU_INDICES: 'European indices', ENERGY: 'Energy', CRYPTO: 'Crypto'
};
/** The six sentiment panels of the brief (energy has no provider, so it is not a panel). */
export const SENTIMENT_GROUPS: readonly SentimentGroupId[] = ['FOREX', 'GOLD', 'SILVER', 'US_INDICES', 'EU_INDICES', 'CRYPTO'];

/** Currency → country, for the calendar (ForexFactory lists currencies in its "country" field). */
export const CURRENCY_COUNTRY: Readonly<Record<string, string>> = {
  USD: 'United States', EUR: 'Euro area', GBP: 'United Kingdom', JPY: 'Japan', AUD: 'Australia', NZD: 'New Zealand', CAD: 'Canada', CHF: 'Switzerland', CNY: 'China', ALL: 'All'
};

/** Watchlist markets priced in a currency (both sides of a pair, quote side of metals and coins, the index currency). */
const INDEX_CCY: Readonly<Record<string, string>> = { US30: 'USD', NAS100: 'USD', SPX500: 'USD', GER40: 'EUR', UK100: 'GBP', USOIL: 'USD', UKOIL: 'USD' };
export function currenciesOfDisplay(inst: WatchInstrument): string[] {
  if (inst.category === 'Forex') return [inst.display.slice(0, 3), inst.display.slice(3, 6)];
  if (inst.category === 'Metals' || inst.category === 'Crypto') return [inst.display.slice(3, 6)];
  const c = INDEX_CCY[inst.symbol ?? inst.display];
  return c ? [c] : [];
}
