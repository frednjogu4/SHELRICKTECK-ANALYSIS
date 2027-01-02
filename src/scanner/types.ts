/*
 * Market Scanner — shared types.
 *
 * The scanner does not compute BUY / SELL / WAIT or trade levels. Those come
 * from the app's existing engine (server/lib/analyzer.js + localdecision.js,
 * reached through scanSignalsPreferred in src/main.js). Indicator values come
 * from the same analyzer through src/signalanalyzermodel.js buildAnalysis.
 * These types describe what the scanner receives and what it derives.
 */

import type { MaStrategy } from '../../server/lib/mastrategy.js';

export type AssetClass = 'Forex' | 'Metals' | 'Indices' | 'Commodities' | 'Crypto';
export const ASSET_CLASSES: readonly AssetClass[] = ['Forex', 'Metals', 'Indices', 'Commodities', 'Crypto'];

export type Timeframe = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H2' | 'H4' | 'D1';
export const TIMEFRAMES: readonly Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1'];
export const TF_SECONDS: Readonly<Record<Timeframe, number>> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400 };
/** Higher-first order, all eight frames; selected primary remains independent of missing optional context. */
export const MTF_TIMEFRAMES: readonly Timeframe[] = ['D1', 'H4', 'H2', 'H1', 'M30', 'M15', 'M5', 'M1'];

export type Side = 'BUY' | 'SELL' | 'WAIT';
export type Direction = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type Tone = 'good' | 'bad' | 'warn' | 'muted' | 'gold';

/** One instrument of the scanner universe (model.ts SCANNER_UNIVERSE). */
export interface ScannerInstrument {
  /** App symbol used by every feed and engine call, e.g. "XAU/USD", "SPX500". */
  readonly symbol: string;
  /** Symbol as shown to the user, e.g. "XAUUSD", "US500". */
  readonly display: string;
  readonly name: string;
  readonly assetClass: AssetClass;
  readonly digits: number;
  /** TradingView symbol for the external chart link. */
  readonly tv: string;
  /** True when a public Deriv feed exists (live in the browser and on the PC); false for index CFDs (Exness MT5 on the PC only). */
  readonly publicFeed: boolean;
}

/**
 * A reading of the existing signal engine, as stored in state.mktScan.
 * Every field is optional: readings come over the network and are validated
 * before use (see model.ts validReading).
 */
export interface EngineReading {
  readonly symbol?: unknown;
  readonly signal?: unknown;
  readonly bias?: unknown;
  readonly confidence?: unknown;
  readonly entry?: unknown;
  readonly stop_loss?: unknown;
  readonly tp1?: unknown;
  readonly tp2?: unknown;
  readonly tp3?: unknown;
  readonly rrr?: unknown;
  readonly votes?: unknown;
  readonly mtf_signal?: unknown;
  readonly maStrategy?: unknown;
  readonly maStrategyTimeframe?: unknown;
  readonly maStrategies?: unknown;
  readonly wait_reason?: unknown;
  readonly wait_detail?: unknown;
  readonly data_ok?: unknown;
  readonly data_state?: unknown;
  readonly data_source?: unknown;
  readonly source?: unknown;
  readonly tf?: unknown;
  readonly model?: unknown;
  readonly error?: unknown;
  readonly detail?: unknown;
  readonly ts?: unknown;
  readonly latest_candle_time?: unknown;
}

/** Validated subset of an engine reading. */
export interface Reading {
  readonly symbol: string;
  readonly ok: boolean;
  readonly side: Side;
  readonly bias: Direction;
  readonly confidence: number | null;
  readonly entry: number | null;
  readonly stopLoss: number | null;
  readonly tp1: number | null;
  readonly tp2: number | null;
  readonly tp3: number | null;
  readonly votes: string;
  readonly mtfSignal: string;
  readonly maStrategy?: MaStrategy;
  readonly maStrategyTimeframe?: Timeframe;
  readonly maStrategies?: Partial<Record<Timeframe, MaStrategy>>;
  readonly waitReason: string;
  readonly waitDetail: string;
  readonly dailyOnly: boolean;
  readonly dataState: string;
  readonly source: string;
  readonly engineTf: string;
  readonly error: string;
  readonly detail: string;
  /** When the engine produced the reading (ms), or null when it did not say. */
  readonly generatedAt: number | null;
  /** Newest candle the reading was made from (ms), or null. */
  readonly candleAt: number | null;
}

export interface ChartPoint {
  readonly t: number; readonly o: number; readonly h: number; readonly l: number; readonly c: number;
}

/** Output of src/signalanalyzermodel.js buildAnalysis (subset used by the scanner). */
export interface TfAnalysis {
  readonly status: 'AVAILABLE' | 'STALE' | 'UNAVAILABLE' | 'INVALID_DATA';
  readonly symbol: string;
  readonly timeframe: string;
  readonly detail?: string;
  readonly reason?: string;
  readonly source?: string;
  readonly price?: number | null;
  readonly digits?: number;
  readonly analysedAt?: number;
  readonly ageMs?: number;
  readonly stale?: boolean;
  readonly candleCount?: number;
  readonly snapshot?: unknown;
  readonly trend?: string;
  readonly direction?: Direction;
  readonly biasScore?: number | null;
  readonly maStrategy?: MaStrategy | null;
  readonly ema20?: number | null;
  readonly ema50?: number | null;
  readonly ema200?: number | null;
  readonly rsi?: number | null;
  readonly macd?: { readonly line: number | null; readonly signal: number | null; readonly histogram: number | null };
  readonly atr?: number | null;
  readonly bb?: { readonly upper: number | null; readonly mid: number | null; readonly lower: number | null };
  readonly volatility?: { readonly label: string; readonly ratio: number | null; readonly percentile?: number | null; readonly baseline?: number; readonly method?: string; readonly detail?: string };
  readonly ema9?: number | null;
  readonly ema21?: number | null;
  readonly sma20?: number | null;
  readonly sma50?: number | null;
  readonly sma200?: number | null;
  readonly structure?: string;
  readonly support?: readonly number[];
  readonly resistance?: readonly number[];
  readonly chart?: readonly ChartPoint[];
  /** Volume Analysis Engine summary (server/lib/volumeengine.js via buildAnalysis). */
  readonly volume?: VolumeSummaryLike | null;
}

/** Declared-kind volume summary carried on an analysis (fields checked again before use). */
export interface VolumeSummaryLike {
  readonly available?: boolean;
  readonly kind?: string;
  readonly kindLabel?: string;
  readonly stale?: boolean;
  readonly imbalance?: { readonly deltaPct20?: number | null; readonly imbalanceBias?: string | null } | null;
  readonly fvg?: { readonly unfilledBullish?: number; readonly unfilledBearish?: number } | null;
}

/** Live quote of one instrument as held by the page's price stream. */
export interface Quote {
  readonly price: number | null;
  /** Tick time in ms, or 0 when no tick has arrived. */
  readonly at: number;
  readonly changePct: number | null;
}

/** The signal cell of a row: the engine's own state, worded as the app always has. */
export interface SignalCell {
  readonly kind: 'buy' | 'sell' | 'lean-up' | 'lean-down' | 'wait' | 'stale' | 'nodata' | 'unavailable' | 'scan-failed' | 'scanning';
  readonly text: string;
  readonly title: string;
  readonly retry: boolean;
  /** Live score element attributes (data-live-*), kept current by the page on every tick. */
  readonly live: Readonly<Record<string, string>> | null;
  readonly liveText: string;
  readonly source: string;
}

/** Session state of a market (open / closed / quiet), worded by the app's market-hours rules. */
export interface MarketState {
  readonly label: string;
  readonly tone: Tone;
  readonly detail: string;
}

export type ConnectionState = 'CONNECTED' | 'DEGRADED' | 'DISCONNECTED' | 'CHECKING';
export interface ConnectionStatus {
  readonly backend: { readonly state: ConnectionState; readonly detail: string };
  readonly feed: { readonly state: ConnectionState; readonly detail: string; readonly lastTickAt: number };
  readonly mode: 'PC' | 'WEB';
  readonly broker: string;
}

export interface CalendarRisk {
  /** 'clear' = no high-impact release near; 'ahead' = one within 3 h; 'aside' = inside a stand-aside window; 'unknown' = calendar not loaded. */
  readonly phase: 'clear' | 'ahead' | 'aside' | 'unknown';
  readonly detail: string;
}
