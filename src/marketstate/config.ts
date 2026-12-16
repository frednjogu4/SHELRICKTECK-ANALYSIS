/*
 * Market State settings: classification thresholds (configurable, validated)
 * and the view preferences. Stored in this browser only
 * (localStorage `shelricktech-market-state-v1`). Structure / liquidity rules
 * (swing sensitivity, BOS / CHOCH confirmation, equal-level tolerance) are the
 * Strategy Builder's saved settings, read through strategy/matrix.matrixConfig —
 * they are not copied here.
 */
import type { MsTf } from './types.ts';
import { MS_TFS } from './types.ts';

export const MS_STORAGE_KEY = 'shelricktech-market-state-v1';
export const MS_ALERTS_KEY = 'shelricktech-market-state-alerts-v1';
export const MS_REGIMES_KEY = 'shelricktech-market-state-regimes-v1';

export interface MsThresholds {
  /** ATR percentile class boundaries (percent of the previous ATR values that were smaller). */
  readonly volVeryLow: number;
  readonly volLow: number;
  readonly volHigh: number;
  readonly volExtreme: number;
  /** ATR change over `volLookback` closed candles that counts as expanding / compressing (fraction). */
  readonly volChange: number;
  readonly volLookback: number;
  /** A closed candle range of at least this many ATR is a sudden change (ABNORMAL). */
  readonly abnormalRangeAtr: number;
  /** ADX at or above = trending; below `adxRange` = ranging. */
  readonly adxTrend: number;
  readonly adxRange: number;
  /** Net trend vote (−1 … +1) needed for an up / down trend. */
  readonly trendVote: number;
  /** Pressure score distance from neutral (−1 … +1) needed to name buyers / sellers. */
  readonly pressureEdge: number;
  /** Weighted multi-timeframe direction needed for BULLISH / BEARISH. */
  readonly alignEdge: number;
  /** S/R: levels within this many ATR are one level. */
  readonly srMergeAtr: number;
  /** S/R: a reaction is a move of at least this many ATR away from the level within `srReactBars` candles. */
  readonly srReactAtr: number;
  readonly srReactBars: number;
  /** S/R: reactions needed for a MAJOR level. */
  readonly srMajorReactions: number;
}

export const DEFAULT_THRESHOLDS: MsThresholds = Object.freeze({
  volVeryLow: 10, volLow: 30, volHigh: 70, volExtreme: 90,
  volChange: 0.15, volLookback: 10, abnormalRangeAtr: 3,
  adxTrend: 25, adxRange: 20, trendVote: 0.4, pressureEdge: 0.2, alignEdge: 0.35,
  srMergeAtr: 0.3, srReactAtr: 1, srReactBars: 5, srMajorReactions: 3
});

interface Rule { readonly min: number; readonly max: number; readonly int?: boolean; readonly label: string }
export const THRESHOLD_RULES: Readonly<Record<keyof MsThresholds, Rule>> = {
  volVeryLow: { min: 1, max: 40, int: true, label: 'Volatility VERY LOW below percentile' },
  volLow: { min: 5, max: 60, int: true, label: 'Volatility LOW below percentile' },
  volHigh: { min: 50, max: 95, int: true, label: 'Volatility HIGH from percentile' },
  volExtreme: { min: 60, max: 99, int: true, label: 'Volatility EXTREME from percentile' },
  volChange: { min: 0.02, max: 1, label: 'Expansion / compression ATR change (fraction)' },
  volLookback: { min: 3, max: 50, int: true, label: 'Expansion lookback (candles)' },
  abnormalRangeAtr: { min: 1.5, max: 10, label: 'Sudden-change candle range (ATR)' },
  adxTrend: { min: 15, max: 50, int: true, label: 'ADX trending from' },
  adxRange: { min: 5, max: 30, int: true, label: 'ADX ranging below' },
  trendVote: { min: 0.1, max: 1, label: 'Trend vote needed (0–1)' },
  pressureEdge: { min: 0.05, max: 0.8, label: 'Pressure edge (0–1)' },
  alignEdge: { min: 0.1, max: 1, label: 'Alignment edge (0–1)' },
  srMergeAtr: { min: 0.05, max: 2, label: 'S/R merge distance (ATR)' },
  srReactAtr: { min: 0.2, max: 5, label: 'S/R reaction size (ATR)' },
  srReactBars: { min: 1, max: 30, int: true, label: 'S/R reaction window (candles)' },
  srMajorReactions: { min: 2, max: 10, int: true, label: 'S/R reactions for a MAJOR level' }
};

export type AlertKind = 'TREND' | 'BOS' | 'CHOCH' | 'SWEEP' | 'BREAKOUT' | 'VOLATILITY' | 'SR_BREAK' | 'ALIGNMENT' | 'REGIME';
export const ALERT_KINDS: readonly AlertKind[] = ['TREND', 'BOS', 'CHOCH', 'SWEEP', 'BREAKOUT', 'VOLATILITY', 'SR_BREAK', 'ALIGNMENT', 'REGIME'];
export const ALERT_LABEL: Readonly<Record<AlertKind, string>> = {
  TREND: 'Trend change', BOS: 'Break of structure', CHOCH: 'Change of character', SWEEP: 'Liquidity sweep', BREAKOUT: 'Range breakout',
  VOLATILITY: 'Volatility expansion', SR_BREAK: 'Support / resistance break', ALIGNMENT: 'Alignment change', REGIME: 'Regime change'
};

export interface AlertPrefs {
  readonly enabled: Readonly<Record<AlertKind, boolean>>;
  /** Timeframes whose events raise alerts (M1 off by default: it is noisy). */
  readonly tfs: Readonly<Record<MsTf, boolean>>;
  /** Also send through the app's notification policy (otherwise the history only). */
  readonly notify: boolean;
}

export type Layer = 'ema' | 'sma' | 'sr' | 'liquidity' | 'swings' | 'bos' | 'choch' | 'zones' | 'sweeps' | 'rsi' | 'macd' | 'atr' | 'volume';
export const LAYERS: readonly Layer[] = ['ema', 'sma', 'sr', 'liquidity', 'swings', 'bos', 'choch', 'zones', 'sweeps', 'rsi', 'macd', 'atr', 'volume'];
export const LAYER_LABEL: Readonly<Record<Layer, string>> = {
  ema: 'EMA 9/20/50/100/200', sma: 'SMA 50/200', sr: 'S/R levels', liquidity: 'Liquidity', swings: 'Swings', bos: 'BOS', choch: 'CHOCH',
  zones: 'OB / FVG', sweeps: 'Sweeps', rsi: 'RSI pane', macd: 'MACD pane', atr: 'ATR pane', volume: 'Volume'
};

export interface MsPrefs {
  /** 'centre' = Market State Intelligence Centre; 'classic' = the earlier four-timeframe live-tick view. */
  readonly mode: 'centre' | 'classic';
  readonly symbol: string;
  readonly tf: MsTf;
  readonly layers: Readonly<Record<Layer, boolean>>;
  readonly thresholds: MsThresholds;
  readonly alerts: AlertPrefs;
}

const allTrue = <K extends string>(keys: readonly K[]): Record<K, boolean> => Object.fromEntries(keys.map(k => [k, true])) as Record<K, boolean>;

export const DEFAULT_PREFS: MsPrefs = Object.freeze({
  mode: 'centre',
  symbol: '',
  tf: 'H1',
  layers: Object.freeze({ ...allTrue(LAYERS), sma: false, zones: false, atr: false, volume: false }),
  thresholds: DEFAULT_THRESHOLDS,
  alerts: Object.freeze({ enabled: Object.freeze(allTrue(ALERT_KINDS)), tfs: Object.freeze({ ...allTrue(MS_TFS), M1: false }), notify: false })
});

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate thresholds: every value inside its range and the volatility classes in order. Returns the errors. */
export function thresholdErrors(t: Partial<Record<keyof MsThresholds, unknown>>): string[] {
  const errs: string[] = [];
  for (const [k, r] of Object.entries(THRESHOLD_RULES) as [keyof MsThresholds, Rule][]) {
    const v = t[k];
    if (!fin(v)) { errs.push(`${r.label}: a number is required.`); continue; }
    if (v < r.min || v > r.max) errs.push(`${r.label}: must be between ${r.min} and ${r.max}.`);
    else if (r.int && !Number.isInteger(v)) errs.push(`${r.label}: must be a whole number.`);
  }
  if (!errs.length) {
    const x = t as MsThresholds;
    if (!(x.volVeryLow < x.volLow && x.volLow < x.volHigh && x.volHigh < x.volExtreme)) errs.push('Volatility classes must increase: VERY LOW < LOW < HIGH < EXTREME.');
    if (!(x.adxRange <= x.adxTrend)) errs.push('ADX ranging threshold must not exceed the trending threshold.');
  }
  return errs;
}

/** Sanitise stored preferences: anything invalid falls back to its default (never a guess). */
export function sanitizePrefs(raw: unknown): MsPrefs {
  const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const mode = o.mode === 'classic' ? 'classic' : 'centre';
  const symbol = typeof o.symbol === 'string' ? o.symbol.slice(0, 32) : '';
  const tf = MS_TFS.includes(o.tf as MsTf) ? o.tf as MsTf : DEFAULT_PREFS.tf;
  const lr = o.layers && typeof o.layers === 'object' ? o.layers as Record<string, unknown> : {};
  const layers = Object.fromEntries(LAYERS.map(k => [k, typeof lr[k] === 'boolean' ? lr[k] : DEFAULT_PREFS.layers[k]])) as Record<Layer, boolean>;
  const tr = o.thresholds && typeof o.thresholds === 'object' ? { ...DEFAULT_THRESHOLDS, ...(o.thresholds as object) } : DEFAULT_THRESHOLDS;
  const thresholds = thresholdErrors(tr as Partial<Record<keyof MsThresholds, unknown>>).length ? DEFAULT_THRESHOLDS : Object.fromEntries(Object.keys(DEFAULT_THRESHOLDS).map(k => [k, (tr as unknown as Record<string, number>)[k]])) as unknown as MsThresholds;
  const ar = o.alerts && typeof o.alerts === 'object' ? o.alerts as Record<string, unknown> : {};
  const en = ar.enabled && typeof ar.enabled === 'object' ? ar.enabled as Record<string, unknown> : {};
  const tfs = ar.tfs && typeof ar.tfs === 'object' ? ar.tfs as Record<string, unknown> : {};
  const alerts: AlertPrefs = {
    enabled: Object.fromEntries(ALERT_KINDS.map(k => [k, typeof en[k] === 'boolean' ? en[k] : true])) as Record<AlertKind, boolean>,
    tfs: Object.fromEntries(MS_TFS.map(k => [k, typeof tfs[k] === 'boolean' ? tfs[k] : DEFAULT_PREFS.alerts.tfs[k]])) as Record<MsTf, boolean>,
    notify: ar.notify === true
  };
  return { mode, symbol, tf, layers, thresholds, alerts };
}

export function loadPrefs(storage: Pick<Storage, 'getItem'> | null): MsPrefs {
  try { return sanitizePrefs(JSON.parse(storage?.getItem(MS_STORAGE_KEY) || 'null')); } catch { return DEFAULT_PREFS; }
}
export function savePrefs(storage: Pick<Storage, 'setItem'> | null, p: MsPrefs): boolean {
  try { storage?.setItem(MS_STORAGE_KEY, JSON.stringify(p)); return !!storage; } catch { return false; }
}
