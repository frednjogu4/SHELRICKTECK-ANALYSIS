/*
 * Watchlist terminal — shared types.
 *
 * The Watchlist is a monitoring and discovery module. It computes no
 * BUY / SELL / WAIT of its own: signals come from the app's engine scan
 * (state.mktScan via the Market Scanner's signal cell), timeframe readings
 * from the shared, de-duplicated analyzer (sharedAnalysis → buildAnalysis),
 * prices from the page's existing price stream and, on the PC, the MT5
 * bridge's own bid / ask. It has no order path.
 */
import type { Category, EngineTf, LiveQuote, TfAnalysis, WatchInstrument } from '../command/types.ts';
import type { WatchRow } from '../command/model.ts';

export type { Category, EngineTf, LiveQuote, TfAnalysis, WatchRow };

/** Asset classes of the tabs. Deriv synthetic indices are not real markets: they are listed only under ALL. */
export type AssetClass = Category | 'Synthetics';
export type AssetTab = 'ALL' | Category;
export const ASSET_TABS: readonly AssetTab[] = ['ALL', 'Forex', 'Metals', 'Indices', 'Commodities', 'Crypto'];
export const TAB_LABEL: Readonly<Record<AssetTab, string>> = { ALL: 'All markets', Forex: 'Forex', Metals: 'Metals', Indices: 'Indices', Commodities: 'Commodities', Crypto: 'Crypto' };

/**
 * One instrument of the universe. `category` (from the Command Centre type)
 * is kept for the shared row model; tabs and filters use `asset`.
 */
export interface Instrument extends WatchInstrument {
  readonly asset: AssetClass;
  /** Broker names tried in order against the MT5 terminal (the bridge also resolves suffixes such as "m" or "Cash"). */
  readonly aliases: readonly string[];
  /** One of the 19 markets of the brief. */
  readonly core: boolean;
  /** TradingView symbol used by the chart workspace, when the catalogue has one. */
  readonly tv: string | null;
}

/** Timeframes of the multi-timeframe monitor (spec order, lowest first). */
export const MONITOR_TFS: readonly EngineTf[] = ['M5', 'M15', 'H1', 'H4', 'D1'];

/* ------------------------------------------------------------- lists */

export const CORE_LIST_ID = 'core';
export const FAVOURITES_LIST_ID = 'favourites';
export const MAX_LISTS = 50;
export const MAX_LIST_SYMBOLS = 60;
export const MAX_LIST_NAME = 40;

export interface WatchlistDef {
  readonly id: string;
  readonly name: string;
  /** Display symbols, in the user's order, without duplicates. */
  readonly symbols: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Built-in lists (Core markets, Favourites) cannot be renamed or deleted. */
  readonly builtIn: boolean;
}

/* ------------------------------------------------------------- alerts */

export type AlertKind =
  | 'PRICE_ABOVE' | 'PRICE_BELOW' | 'PCT_CHANGE' | 'DAY_HIGH_BREAK' | 'DAY_LOW_BREAK'
  | 'RSI_ABOVE' | 'RSI_BELOW' | 'EMA_CROSS_UP' | 'EMA_CROSS_DOWN' | 'ATR_ABOVE';
export const ALERT_KINDS: readonly AlertKind[] = ['PRICE_ABOVE', 'PRICE_BELOW', 'PCT_CHANGE', 'DAY_HIGH_BREAK', 'DAY_LOW_BREAK', 'RSI_ABOVE', 'RSI_BELOW', 'EMA_CROSS_UP', 'EMA_CROSS_DOWN', 'ATR_ABOVE'];
export const ALERT_LABEL: Readonly<Record<AlertKind, string>> = {
  PRICE_ABOVE: 'Price rises to or above', PRICE_BELOW: 'Price falls to or below', PCT_CHANGE: 'Daily move of at least (±%)',
  DAY_HIGH_BREAK: 'Breaks today\'s high', DAY_LOW_BREAK: 'Breaks today\'s low', RSI_ABOVE: 'RSI 14 crosses above', RSI_BELOW: 'RSI 14 crosses below',
  EMA_CROSS_UP: 'EMA 20 crosses above EMA 50', EMA_CROSS_DOWN: 'EMA 20 crosses below EMA 50', ATR_ABOVE: 'ATR 14 rises above (% of price)'
};
/** Kinds evaluated on closed candles of a timeframe. */
export const BAR_KINDS: readonly AlertKind[] = ['RSI_ABOVE', 'RSI_BELOW', 'EMA_CROSS_UP', 'EMA_CROSS_DOWN', 'ATR_ABOVE'];
/** Kinds that need a threshold. */
export const THRESHOLD_KINDS: readonly AlertKind[] = ['PRICE_ABOVE', 'PRICE_BELOW', 'PCT_CHANGE', 'RSI_ABOVE', 'RSI_BELOW', 'ATR_ABOVE'];
export const ALERT_TFS: readonly EngineTf[] = ['M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
export const MAX_ALERTS = 200;
export const MAX_TRIGGERS_PER_ALERT = 20;

export interface AlertTrigger {
  readonly at: number;
  /** The value that met the condition (price, %, RSI …). */
  readonly value: number;
  readonly detail: string;
  /** De-duplication key of this occurrence (one notification per key). */
  readonly key: string;
}

export interface AlertRule {
  readonly id: string;
  readonly display: string;
  readonly kind: AlertKind;
  readonly threshold: number | null;
  readonly tf: EngineTf | null;
  /** ONCE: the alert switches itself off after it fires. REARM: it fires again after the condition resets. */
  readonly repeat: 'ONCE' | 'REARM';
  readonly createdAt: number;
  readonly active: boolean;
  readonly note: string;
  readonly history: readonly AlertTrigger[];
}

/** Device-local runtime state of a rule (not synced: it describes what this device last observed). */
export interface AlertRuntime {
  /** Last observed value of the condition (null until first observed with fresh data). */
  readonly prev: boolean | null;
  readonly lastKey: string | null;
  readonly lastFiredAt: number | null;
  readonly status: string;
}
export const EMPTY_RUNTIME: AlertRuntime = { prev: null, lastKey: null, lastFiredAt: null, status: 'Waiting for data' };

/* ------------------------------------------------------------- settings */

export type ColKey = 'spark' | 'bid' | 'ask' | 'spread' | 'last' | 'change' | 'high' | 'low' | 'trend' | 'rsi' | 'vol' | 'signal';
export const OPTIONAL_COLS: readonly ColKey[] = ['spark', 'bid', 'ask', 'spread', 'last', 'change', 'high', 'low', 'trend', 'rsi', 'vol', 'signal'];
export const COL_LABEL: Readonly<Record<ColKey, string>> = {
  spark: '48h', bid: 'Bid', ask: 'Ask', spread: 'Spread', last: 'Last', change: 'Change', high: 'High', low: 'Low', trend: 'Trend', rsi: 'RSI', vol: 'Volatility', signal: 'Signal'
};
export type SortKey = 'list' | 'symbol' | ColKey;
export type SignalFilter = 'ALL' | 'BUY' | 'SELL' | 'WAIT' | 'OTHER';

export interface WatchSettings {
  readonly defaultTab: AssetTab;
  readonly sort: { readonly key: SortKey; readonly dir: 'asc' | 'desc' };
  readonly columns: Readonly<Record<ColKey, boolean>>;
  readonly widths: Readonly<Partial<Record<ColKey | 'symbol', number>>>;
  readonly sparklines: boolean;
  /** 'instrument': the catalogue / broker digits. 'reduced': one decimal fewer (hides FX pipettes). */
  readonly precision: 'instrument' | 'reduced';
  /** Screen refresh and MT5 quote cadence while the Watchlist is on screen. */
  readonly refreshMs: 1000 | 2000 | 5000;
  readonly alertSound: boolean;
  readonly browserNotify: boolean;
  readonly externalNotify: boolean;
  readonly defaultTf: EngineTf;
  readonly density: 'compact' | 'comfortable';
  readonly colours: 'standard' | 'colourblind';
}

export const DEFAULT_SETTINGS: WatchSettings = {
  defaultTab: 'ALL',
  sort: { key: 'list', dir: 'asc' },
  columns: { spark: true, bid: true, ask: true, spread: true, last: true, change: true, high: true, low: true, trend: true, rsi: true, vol: true, signal: true },
  widths: {},
  sparklines: true,
  precision: 'instrument',
  refreshMs: 2000,
  alertSound: true,
  browserNotify: true,
  externalNotify: false,
  defaultTf: 'H1',
  density: 'compact',
  colours: 'standard'
};

/** The synced document (local storage and, when signed in, Supabase watchlist_state). */
export interface WatchDoc {
  readonly v: 2;
  readonly lists: readonly WatchlistDef[];
  readonly defaultListId: string;
  readonly settings: WatchSettings;
  readonly alerts: readonly AlertRule[];
  readonly updatedAt: number;
}

/** A broker-side quote from the MT5 bridge (exact requested_symbol mapping). */
export interface BrokerQuote {
  readonly symbol: string;
  readonly bid: number;
  readonly ask: number;
  readonly at: number;
  readonly point: number | null;
  readonly digits: number | null;
  readonly tradeMode: number | null;
  readonly dayHigh: number | null;
  readonly dayLow: number | null;
  readonly changePct: number | null;
}
