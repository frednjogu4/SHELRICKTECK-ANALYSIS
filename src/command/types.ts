/*
 * Market Command Centre — shared types.
 *
 * The Command Centre is a presentation and monitoring layer. It computes no
 * BUY / SELL / WAIT of its own: signals and trade levels come from the app's
 * existing engine (scanSignalsPreferred → state.mktScan), timeframe readings
 * from the existing analyzer (historyCandles + analyzeTimeframe +
 * buildAnalysis). Everything it derives (counts, sentiment percentages, risk
 * class, the briefing) is a documented calculation over those inputs.
 */
import type { ChartPoint, Direction, EngineReading, Reading, TfAnalysis, Tone } from '../scanner/types.ts';

export type { ChartPoint, Direction, EngineReading, Reading, TfAnalysis, Tone };

export type Category = 'Forex' | 'Metals' | 'Indices' | 'Commodities' | 'Crypto';
export const CATEGORIES: readonly Category[] = ['Forex', 'Metals', 'Indices', 'Commodities', 'Crypto'];

/** Timeframes the engine analyses. W1 is chart-only: weekly bars are built from verified D1 candles. */
export type EngineTf = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H2' | 'H4' | 'D1';
export type ChartTf = EngineTf | 'W1';
export const CHART_TIMEFRAMES: readonly ChartTf[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1', 'W1'];
export const TF_SEC: Readonly<Record<ChartTf, number>> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400, W1: 604800 };
/** Columns of the multi-timeframe matrix, highest first. */
export const MATRIX_TIMEFRAMES: readonly EngineTf[] = ['D1', 'H4', 'H1', 'M30', 'M15', 'M5'];
/** Timeframes every watchlist market is read on (trend, sentiment, KPIs). */
export const CORE_TIMEFRAMES: readonly EngineTf[] = ['H1', 'H4', 'D1'];

/** One market of the Command Centre watchlist. */
export interface WatchInstrument {
  /** Display symbol, e.g. "XAUUSD", "US500". */
  readonly display: string;
  /** App symbol used by every feed and engine call ("XAU/USD", "SPX500"), or null when the app has no provider for it. */
  readonly symbol: string | null;
  readonly name: string;
  readonly category: Category;
  readonly digits: number;
  /** Sentiment group the market belongs to. */
  readonly group: SentimentGroupId;
  /** True when a public Deriv price stream exists for it. */
  readonly publicFeed: boolean;
  /** Why there is no data, when `symbol` is null. */
  readonly unavailableReason: string;
}

export type SentimentGroupId = 'FOREX' | 'GOLD' | 'SILVER' | 'US_INDICES' | 'EU_INDICES' | 'ENERGY' | 'CRYPTO';

/** Live quote held by the page's price stream. Bid / ask are present only when the feed supplied them. */
export interface LiveQuote {
  readonly price: number | null;
  readonly bid: number | null;
  readonly ask: number | null;
  /** Tick time in ms, 0 when no tick has arrived. */
  readonly at: number;
  /** The shared quote store identifies the provider only when a price actually arrived. */
  readonly source?: string | null;
  readonly sourceLabel?: string | null;
  readonly freshness?: string;
}

/** A raw candle as returned by the app's candle history (seconds). */
export interface RawCandle { readonly time: number; readonly open: number; readonly high: number; readonly low: number; readonly close: number; readonly volume?: number }

/** One chart bar with its indicator values (null until enough history exists). */
export interface ChartBar extends ChartPoint {
  readonly v?: number | null;
  readonly ema9?: number | null; readonly ema21?: number | null;
  readonly ema20?: number | null; readonly ema50?: number | null; readonly ema200?: number | null;
  readonly bbUpper?: number | null; readonly bbMid?: number | null; readonly bbLower?: number | null;
  readonly rsi?: number | null; readonly macd?: number | null; readonly macdSignal?: number | null; readonly macdHist?: number | null;
  readonly atr?: number | null;
}

export type AnalysisState = 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported';

export type Trend = 'BULLISH' | 'BEARISH' | 'SIDEWAYS' | 'UNKNOWN';
export type VolClass = 'HIGH' | 'MODERATE' | 'LOW' | 'UNKNOWN';
export type MatrixCell = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'CONFLICT' | 'UNAVAILABLE' | 'LOADING';

export type HealthState = 'OPERATIONAL' | 'DEGRADED' | 'DOWN' | 'OFFLINE' | 'CHECKING' | 'NOT_AVAILABLE' | 'DISABLED';

export interface HealthItem {
  readonly id: string;
  readonly label: string;
  readonly group: 'analysis' | 'execution';
  readonly state: HealthState;
  readonly detail: string;
  /** Last successful heartbeat (ms) or null when none was observed. */
  readonly heartbeatAt: number | null;
  readonly lastError: string;
  /** Measured round trip (ms) or null when not measurable. */
  readonly latencyMs: number | null;
}

/** Status of the price stream, as reported by the page's feed (src/marketdata.js). */
export interface FeedStatus {
  readonly status: string;
  readonly detail: string;
  readonly lastTickAt: number;
}

/** Facts about the broker side, from src/systemstatus.js and the MT5 bridge. Nothing here is inferred. */
export interface BrokerFacts {
  readonly hosted: boolean;
  /** MT5 bridge socket: CONNECTED / CONNECTING / DISCONNECTED / ERROR / UNAVAILABLE. */
  readonly transport: string;
  /** Exness account: CONNECTED only with a fresh, identity-verified snapshot. */
  readonly broker: string;
  readonly mode: string | null;
  readonly snapshotAt: number | null;
  readonly execution: string;
  readonly releaseCode: string;
}

export interface ScanFacts {
  readonly busy: boolean;
  /** Last completed scan attempt (ms), 0 if none. */
  readonly lastAt: number;
  /** True when the last completed scan returned no verified reading (markets closed/stale counts here). */
  readonly failed: boolean;
  /** Last scan that returned at least one verified reading (ms), 0 if none. Optional: older producers omit it. */
  readonly lastOkAt?: number;
  /** Last scan attempt that hard-failed — the signal service was unreachable or busy (ms), 0 if none.
      A completed scan where markets were closed or stale is NOT a hard failure. */
  readonly lastFailAt?: number;
}

/** Answer of a JSON probe of the app's own API, timed by the caller. */
export interface ProbeResult { readonly ok: boolean; readonly status: number; readonly body: unknown; readonly ms: number; readonly error: string }

/** A calendar entry from /api/news/calendar (ForexFactory weekly calendar), with its time as `t` (ms) or null for all-day. */
export interface CalendarEntry {
  readonly event: string;
  readonly country: string;
  readonly impact: string;
  readonly forecast: string;
  readonly previous: string;
  readonly actual?: string;
  readonly t: number | null;
}
export interface CalendarFacts {
  /** null while the calendar has not loaded (unknown, not empty). */
  readonly entries: readonly CalendarEntry[] | null;
  readonly source: string;
  readonly fetchedAt: number | null;
  readonly error: string;
}

export interface NewsItem { readonly title: string; readonly link: string; readonly source: string; readonly t: number | null }
export interface NewsFacts { readonly items: readonly NewsItem[] | null; readonly error: string }
