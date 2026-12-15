/*
 * Chart Desk instruments: the app's market list (the Manual Trading Centre's
 * MARKETS — the same 19 markets with broker aliases the Watchlist uses), then
 * every other instrument of the app catalogue (server/lib/symbols.js). New
 * markets added to the catalogue appear here without code changes.
 *
 * Candle availability is stated, never assumed:
 *   - app: the catalogue symbol has a public candle provider (Deriv) that the
 *     app's history path serves;
 *   - mt5: the local MT5 bridge can be asked for the broker's own candles
 *     (base name; the bridge resolves the broker variant or refuses);
 *   - neither: the chart shows UNAVAILABLE — nothing is drawn in its place.
 */

export interface CatalogueItem { readonly s: string; readonly n: string; readonly d?: number; readonly c?: string; readonly deriv?: string; readonly tv?: string }

export type AssetGroup = 'Forex' | 'Metals' | 'Indices' | 'Commodities' | 'Crypto' | 'Synthetics' | 'Other';
export const GROUP_ORDER: readonly AssetGroup[] = ['Forex', 'Metals', 'Indices', 'Commodities', 'Crypto', 'Synthetics', 'Other'];

/** The core markets of the desk (same display names, catalogue symbols and broker aliases as the
 *  Manual Trading Centre's list; kept here so the chart module does not import a trading module). */
export interface CoreMarket { readonly display: string; readonly symbol: string; readonly category: AssetGroup; readonly aliases: readonly string[]; readonly name?: string }
export const CORE_MARKETS: readonly CoreMarket[] = [
  { display: 'EURUSD', symbol: 'EUR/USD', category: 'Forex', aliases: ['EURUSD'] },
  { display: 'GBPUSD', symbol: 'GBP/USD', category: 'Forex', aliases: ['GBPUSD'] },
  { display: 'USDJPY', symbol: 'USD/JPY', category: 'Forex', aliases: ['USDJPY'] },
  { display: 'GBPJPY', symbol: 'GBP/JPY', category: 'Forex', aliases: ['GBPJPY'] },
  { display: 'AUDUSD', symbol: 'AUD/USD', category: 'Forex', aliases: ['AUDUSD'] },
  { display: 'USDCAD', symbol: 'USD/CAD', category: 'Forex', aliases: ['USDCAD'] },
  { display: 'USDCHF', symbol: 'USD/CHF', category: 'Forex', aliases: ['USDCHF'] },
  { display: 'NZDUSD', symbol: 'NZD/USD', category: 'Forex', aliases: ['NZDUSD'] },
  { display: 'XAUUSD', symbol: 'XAU/USD', category: 'Metals', aliases: ['XAUUSD'] },
  { display: 'XAGUSD', symbol: 'XAG/USD', category: 'Metals', aliases: ['XAGUSD'] },
  { display: 'US30', symbol: 'US30', category: 'Indices', aliases: ['US30'] },
  { display: 'NAS100', symbol: 'NAS100', category: 'Indices', aliases: ['NAS100', 'USTEC', 'US100'] },
  { display: 'US500', symbol: 'SPX500', category: 'Indices', aliases: ['US500', 'SPX500'] },
  { display: 'GER40', symbol: 'GER40', category: 'Indices', aliases: ['GER40', 'DE40', 'DE30'] },
  { display: 'UK100', symbol: 'UK100', category: 'Indices', aliases: ['UK100'] },
  { display: 'USOIL', symbol: 'USOIL', category: 'Commodities', aliases: ['USOIL', 'XTIUSD', 'WTI'], name: 'WTI crude oil' },
  { display: 'UKOIL', symbol: 'UKOIL', category: 'Commodities', aliases: ['UKOIL', 'XBRUSD', 'BRENT'], name: 'Brent crude oil' },
  { display: 'BTCUSD', symbol: 'BTC/USD', category: 'Crypto', aliases: ['BTCUSD'] },
  { display: 'ETHUSD', symbol: 'ETH/USD', category: 'Crypto', aliases: ['ETHUSD'] }
];

export interface DeskInstrument {
  /** Display id, e.g. XAUUSD, US500. */
  readonly id: string;
  readonly name: string;
  readonly group: AssetGroup;
  readonly digits: number;
  /** App catalogue symbol (quotes, history requests), e.g. 'XAU/USD', 'SPX500'; null when the app has none. */
  readonly appSymbol: string | null;
  /** True when the app's history path can serve candles (public provider). */
  readonly appCandles: boolean;
  /** Base name the MT5 bridge is asked for. */
  readonly mt5: string;
  readonly aliases: readonly string[];
  /** Currencies whose scheduled news moves this market (for news markers). */
  readonly currencies: readonly string[];
  readonly core: boolean;
}

const CAT_GROUP: Readonly<Record<string, AssetGroup>> = { forex: 'Forex', indices: 'Indices', crypto: 'Crypto', synthetics: 'Synthetics', commodities: 'Metals' };

export const norm = (s: string): string => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function currenciesOf(id: string, group: AssetGroup): string[] {
  if (group === 'Forex' && /^[A-Z]{6}$/.test(id)) return [id.slice(0, 3), id.slice(3, 6)];
  if (id === 'GER40' || id === 'DE40') return ['EUR'];
  if (id === 'UK100') return ['GBP'];
  if (group === 'Synthetics') return [];
  return ['USD'];
}

export function buildInstruments(catalogue: readonly CatalogueItem[]): DeskInstrument[] {
  const by = new Map(catalogue.map(i => [i.s, i]));
  const out: DeskInstrument[] = [];
  const seenApp = new Set<string>();
  for (const m of CORE_MARKETS) {
    const entry = by.get(m.symbol) ?? null;
    const group: AssetGroup = m.category;
    out.push({
      id: m.display,
      name: entry?.n ?? m.name ?? m.display,
      group,
      digits: entry && Number.isInteger(entry.d) ? entry.d as number : group === 'Forex' ? (m.display.endsWith('JPY') ? 3 : 5) : 2,
      appSymbol: entry ? entry.s : null,
      appCandles: !!entry?.deriv,
      mt5: (m.aliases[0] ?? m.display),
      aliases: m.aliases,
      currencies: currenciesOf(m.display, group),
      core: true
    });
    if (entry) seenApp.add(entry.s);
  }
  /* other names of a core market are not listed twice */
  const dup = new Set(['US100', 'NASDAQ', 'SPX500']);
  for (const entry of catalogue) {
    if (seenApp.has(entry.s) || dup.has(entry.s)) continue;
    const id = norm(entry.s);
    if (!id || out.some(i => i.id === id)) continue;
    const group: AssetGroup = /^X(AU|AG)/.test(id) ? 'Metals' : (CAT_GROUP[String(entry.c)] ?? 'Other');
    out.push({
      id, name: entry.n, group, digits: Number.isInteger(entry.d) ? entry.d as number : 2,
      appSymbol: entry.s, appCandles: !!entry.deriv, mt5: id, aliases: [id], currencies: currenciesOf(id, group), core: false
    });
  }
  return out;
}

/** Resolve user input ('xauusd', 'XAU/USD', 'Gold', a broker alias) to an instrument id. */
export function resolveInstrument(list: readonly DeskInstrument[], raw: unknown): string | null {
  const k = norm(String(raw ?? ''));
  if (!k) return null;
  const hit = list.find(i => i.id === k || norm(i.appSymbol ?? '') === k || i.aliases.some(a => norm(a) === k));
  return hit ? hit.id : null;
}

/** Instruments matching a search text, best match first. */
export function searchInstruments(list: readonly DeskInstrument[], q: string): DeskInstrument[] {
  const k = norm(q), words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!k) return list.slice();
  const score = (i: DeskInstrument): number => {
    if (i.id === k) return 0;
    if (i.id.startsWith(k)) return 1;
    if (i.aliases.some(a => norm(a).startsWith(k))) return 2;
    if (i.id.includes(k)) return 3;
    const n = i.name.toLowerCase();
    if (words.every(w => n.includes(w))) return 4;
    return 99;
  };
  return list.map(i => ({ i, s: score(i) })).filter(x => x.s < 99).sort((a, b) => a.s - b.s).map(x => x.i);
}
