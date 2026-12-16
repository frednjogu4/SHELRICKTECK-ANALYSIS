/*
 * The intelligence universe: the brief's initial instruments, mapped onto the
 * app catalogue (server/lib/symbols.js), followed by every other market the
 * user pinned in the existing Watchlist (add / remove goes through that same
 * Watchlist — this module keeps no list of its own). A market the catalogue has
 * no provider for stays listed as "No provider" and never gets a made-up price.
 */
import type { AssetClass, IntelInstrument } from './types.ts';

export interface CatalogueItem { readonly s: string; readonly n: string; readonly d?: number; readonly c?: string; readonly deriv?: string }

interface Spec { readonly id: string; readonly symbol: string; readonly cls: AssetClass; readonly name?: string }
/** The brief's initial instruments, in its order. */
export const CORE_SPEC: readonly Spec[] = [
  { id: 'EURUSD', symbol: 'EUR/USD', cls: 'Forex' }, { id: 'GBPUSD', symbol: 'GBP/USD', cls: 'Forex' }, { id: 'USDJPY', symbol: 'USD/JPY', cls: 'Forex' },
  { id: 'USDCHF', symbol: 'USD/CHF', cls: 'Forex' }, { id: 'AUDUSD', symbol: 'AUD/USD', cls: 'Forex' }, { id: 'USDCAD', symbol: 'USD/CAD', cls: 'Forex' },
  { id: 'NZDUSD', symbol: 'NZD/USD', cls: 'Forex' },
  { id: 'XAUUSD', symbol: 'XAU/USD', cls: 'Metals' }, { id: 'XAGUSD', symbol: 'XAG/USD', cls: 'Metals' },
  { id: 'US500', symbol: 'SPX500', cls: 'Indices' }, { id: 'NAS100', symbol: 'NAS100', cls: 'Indices' }, { id: 'US30', symbol: 'US30', cls: 'Indices' }, { id: 'GER40', symbol: 'GER40', cls: 'Indices' },
  { id: 'USOIL', symbol: 'USOIL', cls: 'Commodities', name: 'WTI crude oil' }, { id: 'UKOIL', symbol: 'UKOIL', cls: 'Commodities', name: 'Brent crude oil' },
  { id: 'BTCUSD', symbol: 'BTC/USD', cls: 'Crypto' }, { id: 'ETHUSD', symbol: 'ETH/USD', cls: 'Crypto' }
];

/** Stocks are a class of the brief; the app catalogue has no equity provider, which is stated rather than hidden. */
export const STOCKS_NOTE = 'Stocks: the app catalogue has no individual-equity price or candle provider, so no stock can be analysed here. Equity exposure is covered by the index CFDs (US500, NAS100, US30, GER40).';

const INDEX_CCY: Readonly<Record<string, string>> = { US30: 'USD', NAS100: 'USD', SPX500: 'USD', US100: 'USD', GER40: 'EUR', UK100: 'GBP', USOIL: 'USD', UKOIL: 'USD' };
const CLASS_OF: Readonly<Record<string, AssetClass>> = { forex: 'Forex', metals: 'Metals', indices: 'Indices', commodities: 'Commodities', energy: 'Commodities', crypto: 'Crypto' };

export const displayOf = (symbol: string): string => (symbol === 'SPX500' ? 'US500' : symbol.replace('/', ''));

export function currenciesOf(id: string, cls: AssetClass, symbol: string | null): string[] {
  if (cls === 'Forex' && /^[A-Z]{6}$/.test(id)) return [id.slice(0, 3), id.slice(3, 6)];
  if ((cls === 'Metals' || cls === 'Crypto') && id.length >= 6) return [id.slice(3, 6)];
  const c = INDEX_CCY[symbol ?? id] ?? INDEX_CCY[id];
  return c ? [c] : [];
}

export function buildUniverse(catalogue: readonly CatalogueItem[], pinned: readonly string[]): IntelInstrument[] {
  const by = new Map(catalogue.map(i => [i.s, i]));
  const pins = new Set(pinned);
  const out: IntelInstrument[] = CORE_SPEC.map(spec => {
    const e = by.get(spec.symbol);
    return {
      id: spec.id, symbol: e ? e.s : null, name: spec.name ?? e?.n ?? spec.id, cls: spec.cls, digits: e && Number.isInteger(e.d) ? e.d as number : 2,
      currencies: currenciesOf(spec.id, spec.cls, spec.symbol), pinned: pins.has(spec.symbol), core: true,
      reason: e ? '' : 'No price or candle provider for ' + spec.id + ' is configured in this app (not in the instrument catalogue).'
    };
  });
  /* the user's own Watchlist markets that are not core instruments */
  for (const s of pinned) {
    if (out.some(i => i.symbol === s)) continue;
    const e = by.get(s);
    if (!e) continue;
    const cls = CLASS_OF[String(e.c || '').toLowerCase()];
    if (!cls) continue;
    const id = displayOf(e.s);
    out.push({ id, symbol: e.s, name: e.n, cls, digits: Number.isInteger(e.d) ? e.d as number : 2, currencies: currenciesOf(id, cls, e.s), pinned: true, core: false, reason: '' });
  }
  return out;
}

/** Instruments a user may add from the catalogue (non-synthetic classes not already listed). */
export function addable(catalogue: readonly CatalogueItem[], universe: readonly IntelInstrument[]): { symbol: string; label: string }[] {
  const have = new Set(universe.map(i => i.symbol).filter(Boolean));
  return catalogue.filter(e => CLASS_OF[String(e.c || '').toLowerCase()] && !have.has(e.s)).map(e => ({ symbol: e.s, label: displayOf(e.s) + ' · ' + e.n }));
}
