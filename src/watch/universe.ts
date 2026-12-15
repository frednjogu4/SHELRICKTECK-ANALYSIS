/*
 * Watchlist universe: the 19 markets of the brief (the Command Centre's
 * WATCHLIST_SPEC, with the Manual Trading Centre's broker aliases), then the
 * rest of the app catalogue (server/lib/symbols.js). Nothing outside the
 * catalogue is added: an instrument needs a candle provider to be analysed,
 * and a market the app has no provider for (USOIL, UKOIL) stays listed as
 * "No provider" instead of being filled with an estimate.
 */
import type { Category, SentimentGroupId } from '../command/types.ts';
import { WATCHLIST_SPEC, NAMES } from '../command/universe.ts';
import { MARKETS } from '../manual/store.ts';
import type { AssetClass, Instrument } from './types.ts';

export interface CatalogueItem { readonly s: string; readonly n: string; readonly d: number; readonly c?: string; readonly deriv?: string; readonly tv?: string }

/** Catalogue symbols that are another name of a core market (one row per market, never two). */
export const DUPLICATE_OF: Readonly<Record<string, string>> = { US100: 'NAS100', NASDAQ: 'NAS100', SPX500: 'US500', 'NAS100': 'NAS100' };

const ASSET_OF: Readonly<Record<string, AssetClass>> = { forex: 'Forex', indices: 'Indices', crypto: 'Crypto', synthetics: 'Synthetics' };

/** Display symbol of a catalogue symbol: "EUR/USD" → "EURUSD", "VOL 75" → "VOL75", SPX500 → US500. */
export function displayOf(appSymbol: string): string {
  const core = WATCHLIST_SPEC.find(s => s.symbol === appSymbol);
  if (core) return core.display;
  const dup = DUPLICATE_OF[appSymbol];
  if (dup) return dup;
  return appSymbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const norm = (s: string): string => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function buildUniverse(catalogue: readonly CatalogueItem[]): Instrument[] {
  const by = new Map(catalogue.map(i => [i.s, i]));
  const out: Instrument[] = [];
  for (const spec of WATCHLIST_SPEC) {
    const entry = by.get(spec.symbol);
    const aliases = MARKETS.find(m => m.display === spec.display)?.aliases ?? [spec.display];
    out.push({
      display: spec.display,
      symbol: entry ? entry.s : null,
      name: entry ? entry.n : (NAMES[spec.display] ?? spec.display),
      category: spec.category, asset: spec.category, group: spec.group,
      digits: entry && Number.isInteger(entry.d) ? entry.d : 2,
      publicFeed: !!entry?.deriv,
      unavailableReason: entry ? '' : 'No price or candle provider for ' + spec.display + ' is configured in this app (not in the instrument catalogue). Nothing is shown rather than an estimate.',
      aliases, core: true, tv: entry?.tv ?? null
    });
  }
  const seen = new Set(out.map(i => i.display));
  for (const entry of catalogue) {
    const display = displayOf(entry.s);
    if (seen.has(display) || DUPLICATE_OF[entry.s]) continue;
    const asset: AssetClass = ASSET_OF[String(entry.c)] ?? (/^X(AU|AG)/.test(display) ? 'Metals' : 'Forex');
    /* The shared row model types `category` as a real-market category; synthetics keep their own `asset`. */
    const category: Category = asset === 'Synthetics' ? 'Indices' : asset;
    const group: SentimentGroupId = asset === 'Crypto' ? 'CRYPTO' : asset === 'Indices' ? 'US_INDICES' : 'FOREX';
    out.push({
      display, symbol: entry.s, name: entry.n, category, asset, group,
      digits: Number.isInteger(entry.d) ? entry.d : 2, publicFeed: !!entry.deriv, unavailableReason: '',
      aliases: asset === 'Synthetics' ? [] : [display], core: false, tv: entry.tv ?? null
    });
    seen.add(display);
  }
  return out;
}

/**
 * Map a stored or legacy identifier onto a universe display symbol:
 * display ("XAUUSD"), app symbol ("XAU/USD"), the old watchlist ids
 * (NASDAQ / US100 → NAS100, SPX500 → US500) or a broker name with a suffix
 * ("XAUUSDm", "US30Cash", "USTEC"). Returns null when nothing matches.
 */
export function resolveId(universe: readonly Instrument[], raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const s = raw.trim();
  const direct = universe.find(i => i.display === s.toUpperCase() || i.symbol === s);
  if (direct) return direct.display;
  const dup = DUPLICATE_OF[s.toUpperCase()];
  if (dup && universe.some(i => i.display === dup)) return dup;
  const k = norm(s);
  if (!k) return null;
  const exact = universe.find(i => norm(i.display) === k || (i.symbol && norm(i.symbol) === k) || i.aliases.some(a => norm(a) === k));
  if (exact) return exact.display;
  return brokerMatch(universe, s);
}

/** Broker name → instrument: the name must start with one of the instrument's aliases (longest alias wins), e.g. "US30Cash" → US30. */
export function brokerMatch(universe: readonly Instrument[], brokerName: string): string | null {
  const k = norm(brokerName);
  let best: { display: string; len: number } | null = null;
  for (const i of universe) {
    for (const a of i.aliases) {
      const ak = norm(a);
      if (ak.length >= 4 && k.startsWith(ak) && k.length - ak.length <= 6 && (!best || ak.length > best.len)) best = { display: i.display, len: ak.length };
    }
  }
  return best ? best.display : null;
}
