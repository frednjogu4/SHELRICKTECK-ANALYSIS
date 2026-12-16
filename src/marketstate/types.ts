/*
 * Market State Intelligence Centre — shared types and the timeframe table.
 *
 * Analysis and education only: every value here is a description computed from
 * closed provider candles. Nothing in src/marketstate can place, modify or close
 * an order, and nothing here is a trading instruction or a probability of profit.
 */
import type { TfId } from '../chartdesk/types.ts';
import type { Candle, Tf } from '../strategy/types.ts';

/** The seven Market State timeframes, larger picture first. */
export type MsTf = 'D1' | 'H4' | 'H2' | 'H1' | 'M15' | 'M5' | 'M1';
export const MS_TFS: readonly MsTf[] = ['D1', 'H4', 'H2', 'H1', 'M15', 'M5', 'M1'];

export interface MsTfDef {
  readonly id: MsTf;
  /** Display label (1D, 4H …). */
  readonly label: string;
  readonly name: string;
  readonly sec: number;
  /** Chart Desk timeframe id (render / SMC engine). */
  readonly desk: TfId;
  /** Provider request: the native strategy timeframe, or null when the series is built from another. */
  readonly native: Exclude<Tf, 'H3'> | null;
  /** Built from closed candles of this timeframe (H2 from H1). */
  readonly from: MsTf | null;
  /** Candles requested from the provider (native timeframes only). */
  readonly count: number;
  /** Weight of this timeframe in the multi-timeframe alignment (M1 can never outweigh the higher timeframes). */
  readonly weight: number;
  readonly group: 'HTF' | 'MTF' | 'LTF';
}

export const MS_TF: Readonly<Record<MsTf, MsTfDef>> = Object.freeze({
  D1: { id: 'D1', label: '1D', name: 'Daily', sec: 86400, desk: 'D1', native: 'D1', from: null, count: 400, weight: 25, group: 'HTF' },
  H4: { id: 'H4', label: '4H', name: '4-hour', sec: 14400, desk: 'H4', native: 'H4', from: null, count: 400, weight: 20, group: 'HTF' },
  H2: { id: 'H2', label: '2H', name: '2-hour', sec: 7200, desk: 'H2', native: null, from: 'H1', count: 0, weight: 15, group: 'HTF' },
  H1: { id: 'H1', label: '1H', name: '1-hour', sec: 3600, desk: 'H1', native: 'H1', from: null, count: 600, weight: 15, group: 'MTF' },
  M15: { id: 'M15', label: '15M', name: '15-minute', sec: 900, desk: 'M15', native: 'M15', from: null, count: 400, weight: 12, group: 'LTF' },
  M5: { id: 'M5', label: '5M', name: '5-minute', sec: 300, desk: 'M5', native: 'M5', from: null, count: 400, weight: 8, group: 'LTF' },
  M1: { id: 'M1', label: '1M', name: '1-minute', sec: 60, desk: 'M1', native: 'M1', from: null, count: 400, weight: 5, group: 'LTF' }
});

/** Series state as loaded: provider status plus the loader's own states. */
export type MsSeriesStatus = 'LOADING' | 'OK' | 'STALE' | 'INSUFFICIENT' | 'UNAVAILABLE' | 'INVALID';
/** What the TF matrix shows as data status. */
export type DataStatus = 'LIVE' | 'DELAYED' | 'CACHED' | 'STALE' | 'UNAVAILABLE' | 'LOADING';

export interface MsSeries {
  readonly tf: MsTf;
  readonly status: MsSeriesStatus;
  /** Closed candles only — the only candles any calculation uses. */
  readonly closed: readonly Candle[];
  /** The forming candle (drawn on the chart, never used in a calculation). */
  readonly forming: Candle | null;
  readonly source: string | null;
  /** When the candles were received (epoch ms). */
  readonly fetchedAt: number | null;
  readonly reason: string | null;
  /** Provider rows that failed validation (dropped, never repaired). */
  readonly rejected: number;
  /** Gaps between consecutive closed candles larger than one period (closures included). */
  readonly gaps: number;
  /** End (UTC s) of the newest closed candle. */
  readonly lastCloseEnd: number | null;
  /** The newest refresh failed; the candles shown are the ones received before. */
  readonly refreshFailed: string | null;
  /** How a derived series was built (H2 from H1). */
  readonly derived: { readonly from: MsTf; readonly rule: string; readonly complete: number; readonly shortened: number; readonly dropped: number } | null;
}

export type Dir = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type TrendWord = 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS' | 'UNKNOWN';
export type VolClass = 'VERY LOW' | 'LOW' | 'NORMAL' | 'HIGH' | 'EXTREME' | 'UNKNOWN';
export type VolTrend = 'COMPRESSING' | 'EXPANDING' | 'STABILISING' | 'ABNORMAL' | 'UNKNOWN';
export type PressureSide = 'BUYERS' | 'SELLERS' | 'NEUTRAL' | 'UNKNOWN';
export type LiqStatus = 'UNTESTED' | 'SWEPT' | 'MITIGATED' | 'INVALIDATED';
export type Basis = 'DETECTED' | 'INFERRED';
export type OverallState = 'BULLISH' | 'BEARISH' | 'RANGING' | 'VOLATILE' | 'TRANSITIONAL' | 'UNKNOWN';

export type RegimeId =
  | 'STRONG_BULL' | 'WEAK_BULL' | 'STRONG_BEAR' | 'WEAK_BEAR' | 'SIDEWAYS'
  | 'VOL_EXPANSION' | 'VOL_CONTRACTION' | 'BREAKOUT_DEVELOPMENT' | 'POTENTIAL_REVERSAL' | 'UNCERTAIN';

export const REGIME_LABEL: Readonly<Record<RegimeId, string>> = Object.freeze({
  STRONG_BULL: 'Strong bullish trend',
  WEAK_BULL: 'Weak bullish trend',
  STRONG_BEAR: 'Strong bearish trend',
  WEAK_BEAR: 'Weak bearish trend',
  SIDEWAYS: 'Sideways / ranging',
  VOL_EXPANSION: 'Volatility expansion',
  VOL_CONTRACTION: 'Volatility contraction',
  BREAKOUT_DEVELOPMENT: 'Breakout development',
  POTENTIAL_REVERSAL: 'Potential reversal',
  UNCERTAIN: 'Uncertain / insufficient data'
});

export interface MsInstrument { readonly symbol: string; readonly name: string; readonly digits: number }

/** Read-only page inputs. There is no order, bridge or broker function here. */
export interface MsDeps {
  /** The instruments with intraday candle history in this app. */
  instruments(): readonly MsInstrument[];
  /** The app's candle history path ({ source, candles } or rows); rejects when unavailable. */
  candles(symbol: string, granularity: number, count: number): Promise<unknown>;
  /** Latest price of the app's price stream for a symbol, with its observation time (epoch ms; 0 = none). */
  quote(symbol: string): { price: number | null; at: number };
  /** Optional: subscribe to the symbol's live tick stream (returns an unsubscribe function). */
  subscribe?(symbol: string, onTick: () => void): (() => void) | null;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Desktop / in-app notification through the app's notification policy (Settings & Control Centre). */
  notify(title: string, body: string): void;
  now(): number;
  hidden(): boolean;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}
