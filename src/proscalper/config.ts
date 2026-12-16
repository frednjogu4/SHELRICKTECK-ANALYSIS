/*
 * Pro Scalper — settings, defaults and validation.
 *
 * Analysis and simulation only. Nothing in src/proscalper can place, modify
 * or close an order: there is no bridge, broker or order function anywhere in
 * this module, and the hypothetical entry / target maths never leaves the page.
 *
 * Every setting is validated before it is saved; an invalid stored value falls
 * back to its documented default (never a guess) and the user is told.
 */
import type { MsTf } from '../marketstate/types.ts';

export const PS_STORAGE_KEY = 'shelricktech-proscalper-v1';
export const PS_SCHEMA = 'proscalper-v1';
export const PS_ENGINE = 'proscalper-2.0.0';
/** Records of the classic Pro Scalper (server/lib/proscalper.js view). Read, never rewritten or deleted. */
export const LEGACY_AUDIT_KEY = 'aurum-proscalper-audit-v1';
export const LEGACY_PAPER_KEY = 'aurum-proscalper-paper-v1';

/** Timeframes a signal can be evaluated on (scalping / setup timeframes). */
export type SignalTf = 'M1' | 'M5' | 'M15';
export const SIGNAL_TFS: readonly SignalTf[] = ['M1', 'M5', 'M15'];
/** Chart timeframe buttons. */
export type ChartTf = 'M1' | 'M5' | 'M15' | 'H1' | 'H4';
export const CHART_TFS: readonly ChartTf[] = ['M1', 'M5', 'M15', 'H1', 'H4'];
/** Higher timeframes that can confirm a signal (M1 / M5 never represent the higher-timeframe bias). */
export type HtfId = 'D1' | 'H4' | 'H1';
export const HTFS: readonly HtfId[] = ['D1', 'H4', 'H1'];

export type FactorId = 'htf' | 'ema' | 'structure' | 'macd' | 'rsi' | 'psar' | 'liquidity' | 'volatility';
export const FACTORS: readonly FactorId[] = ['htf', 'ema', 'structure', 'macd', 'rsi', 'psar', 'liquidity', 'volatility'];
export const FACTOR_LABEL: Readonly<Record<FactorId, string>> = {
  htf: 'Higher-timeframe trend', ema: 'EMA alignment', structure: 'Market structure', macd: 'MACD', rsi: 'RSI',
  psar: 'Parabolic SAR', liquidity: 'Liquidity / price action', volatility: 'Volatility conditions'
};
/** The documented default weights (sum 100). */
export const DEFAULT_WEIGHTS: Readonly<Record<FactorId, number>> = Object.freeze({ htf: 20, ema: 15, structure: 15, macd: 15, rsi: 10, psar: 10, liquidity: 10, volatility: 5 });

export type Ema200Mode = 'require' | 'allow-near' | 'info';
export const EMA200_MODE_LABEL: Readonly<Record<Ema200Mode, string>> = {
  require: 'Required — BUY only ABOVE, SELL only BELOW (NEAR = WAIT)',
  'allow-near': 'Required, NEAR allowed — blocks only the opposite side',
  info: 'Informational — shown, never blocks'
};

export type PsLayer = 'ema' | 'psar' | 'sr' | 'swings' | 'bos' | 'liquidity' | 'levels' | 'macd' | 'rsi' | 'atr' | 'volume';
export const PS_LAYERS: readonly PsLayer[] = ['ema', 'psar', 'sr', 'swings', 'bos', 'liquidity', 'levels', 'macd', 'rsi', 'atr', 'volume'];
export const PS_LAYER_LABEL: Readonly<Record<PsLayer, string>> = {
  ema: 'EMA 9/20/50/200', psar: 'PSAR', sr: 'S/R', swings: 'Swings', bos: 'BOS / CHOCH', liquidity: 'Liquidity', levels: 'Hypothetical levels',
  macd: 'MACD', rsi: 'RSI', atr: 'ATR', volume: 'Volume'
};

export interface Periods {
  readonly rsi: number; readonly macdFast: number; readonly macdSlow: number; readonly macdSignal: number;
  readonly stochK: number; readonly stochSmooth: number; readonly stochD: number;
  readonly momentum: number; readonly roc: number; readonly atr: number; readonly bb: number; readonly bbMult: number;
  readonly stdev: number; readonly adx: number; readonly range: number;
}

export interface PsSettings {
  readonly mode: 'centre' | 'classic';
  readonly symbol: string;
  readonly signalTf: SignalTf;
  readonly chartTf: ChartTf;
  readonly periods: Periods;
  /** EMA 200 filter. */
  readonly ema200: { readonly period: number; readonly mode: Ema200Mode; readonly nearAtr: number; readonly confirmBars: number; readonly slopeBars: number };
  readonly rsi: { readonly bull: number; readonly bear: number; readonly overbought: number; readonly oversold: number };
  readonly psar: { readonly step: number; readonly max: number; readonly confirmBars: number; readonly whipsawFlips: number };
  readonly confidence: { readonly threshold: number; readonly weights: Readonly<Record<FactorId, number>>; readonly penalty: number; readonly minFactors: number; readonly minCoverage: number };
  /** Timeframe confirmation rules. */
  readonly tfRules: { readonly htf: Readonly<Record<HtfId, boolean>>; readonly requireHtfAgreement: boolean; readonly requireSetupAgreement: boolean; readonly requireCandle: boolean };
  readonly volatility: { readonly blockExtreme: boolean; readonly blockVeryLow: boolean };
  readonly spread: { readonly maxAtr: number; readonly requireVerified: boolean };
  readonly freshness: { readonly blockStaleQuote: boolean };
  readonly alerts: { readonly notify: boolean; readonly minConfidence: number };
  /** UI refresh cadence (s). Candles are re-requested only when a newer candle can have closed. */
  readonly refreshSec: number;
  readonly history: { readonly recordWait: boolean; readonly max: number };
  /** Hypothetical target panel. */
  readonly targets: { readonly lots: number; readonly custom: number; readonly atrStop: number; readonly maxStopAtr: number };
  readonly layers: Readonly<Record<PsLayer, boolean>>;
  /** Market Direction board: confidence from which a lean counts as a clear direction, and its candle-request budget. */
  readonly board: { readonly leanMin: number; readonly budgetPerMin: number };
}

export const DEFAULT_PERIODS: Periods = Object.freeze({ rsi: 14, macdFast: 12, macdSlow: 26, macdSignal: 9, stochK: 14, stochSmooth: 3, stochD: 3, momentum: 10, roc: 12, atr: 14, bb: 20, bbMult: 2, stdev: 20, adx: 14, range: 14 });

export const DEFAULT_SETTINGS: PsSettings = Object.freeze({
  mode: 'centre',
  symbol: '',
  signalTf: 'M5',
  chartTf: 'M5',
  periods: DEFAULT_PERIODS,
  ema200: Object.freeze({ period: 200, mode: 'require' as Ema200Mode, nearAtr: 0.25, confirmBars: 3, slopeBars: 10 }),
  rsi: Object.freeze({ bull: 55, bear: 45, overbought: 70, oversold: 30 }),
  psar: Object.freeze({ step: 0.02, max: 0.2, confirmBars: 2, whipsawFlips: 4 }),
  confidence: Object.freeze({ threshold: 70, weights: DEFAULT_WEIGHTS, penalty: 0.5, minFactors: 4, minCoverage: 0.7 }),
  tfRules: Object.freeze({ htf: Object.freeze({ D1: false, H4: true, H1: true }), requireHtfAgreement: true, requireSetupAgreement: true, requireCandle: true }),
  volatility: Object.freeze({ blockExtreme: true, blockVeryLow: true }),
  spread: Object.freeze({ maxAtr: 0.3, requireVerified: false }),
  freshness: Object.freeze({ blockStaleQuote: true }),
  alerts: Object.freeze({ notify: false, minConfidence: 70 }),
  refreshSec: 2,
  history: Object.freeze({ recordWait: false, max: 500 }),
  targets: Object.freeze({ lots: 0.01, custom: 7, atrStop: 1.5, maxStopAtr: 3 }),
  layers: Object.freeze({ ema: true, psar: true, sr: true, swings: true, bos: true, liquidity: true, levels: true, macd: true, rsi: true, atr: false, volume: false }),
  board: Object.freeze({ leanMin: 40, budgetPerMin: 8 })
});

interface Rule { readonly min: number; readonly max: number; readonly int?: boolean; readonly label: string }
const R = (min: number, max: number, label: string, int = false): Rule => ({ min, max, int, label });

export const PERIOD_RULES: Readonly<Record<keyof Periods, Rule>> = {
  rsi: R(2, 100, 'RSI period', true), macdFast: R(2, 100, 'MACD fast', true), macdSlow: R(3, 200, 'MACD slow', true), macdSignal: R(2, 100, 'MACD signal', true),
  stochK: R(2, 100, 'Stochastic %K', true), stochSmooth: R(1, 20, 'Stochastic smoothing', true), stochD: R(1, 20, 'Stochastic %D', true),
  momentum: R(1, 200, 'Momentum period', true), roc: R(1, 200, 'ROC period', true), atr: R(2, 200, 'ATR period', true), bb: R(2, 200, 'Bollinger period', true),
  bbMult: R(0.5, 5, 'Bollinger deviations'), stdev: R(2, 200, 'Standard deviation period', true), adx: R(2, 100, 'ADX period', true), range: R(2, 200, 'Candle range average', true)
};

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function check(errs: string[], v: unknown, r: Rule): void {
  if (!fin(v)) { errs.push(`${r.label}: a number is required.`); return; }
  if (v < r.min || v > r.max) errs.push(`${r.label}: must be between ${r.min} and ${r.max}.`);
  else if (r.int && !Number.isInteger(v)) errs.push(`${r.label}: must be a whole number.`);
}

/** Every validation error of a settings object (empty = valid). */
export function settingsErrors(s: PsSettings): string[] {
  const e: string[] = [];
  for (const [k, r] of Object.entries(PERIOD_RULES) as [keyof Periods, Rule][]) check(e, s.periods?.[k], r);
  if (!e.length && s.periods.macdFast >= s.periods.macdSlow) e.push('MACD fast must be shorter than MACD slow.');
  check(e, s.ema200?.period, R(50, 400, 'EMA filter period', true));
  check(e, s.ema200?.nearAtr, R(0, 2, 'EMA 200 NEAR band (ATR)'));
  check(e, s.ema200?.confirmBars, R(1, 20, 'EMA 200 confirmation closes', true));
  check(e, s.ema200?.slopeBars, R(2, 50, 'EMA 200 slope lookback', true));
  if (!['require', 'allow-near', 'info'].includes(s.ema200?.mode)) e.push('EMA 200 filter mode is not recognised.');
  check(e, s.rsi?.bull, R(50, 70, 'RSI bullish from')); check(e, s.rsi?.bear, R(30, 50, 'RSI bearish below'));
  check(e, s.rsi?.overbought, R(60, 95, 'RSI overbought')); check(e, s.rsi?.oversold, R(5, 40, 'RSI oversold'));
  if (fin(s.rsi?.bull) && fin(s.rsi?.overbought) && s.rsi.bull >= s.rsi.overbought) e.push('RSI bullish level must be below overbought.');
  if (fin(s.rsi?.bear) && fin(s.rsi?.oversold) && s.rsi.bear <= s.rsi.oversold) e.push('RSI bearish level must be above oversold.');
  check(e, s.psar?.step, R(0.005, 0.1, 'PSAR acceleration step')); check(e, s.psar?.max, R(0.05, 0.5, 'PSAR maximum acceleration'));
  if (fin(s.psar?.step) && fin(s.psar?.max) && s.psar.step > s.psar.max) e.push('PSAR step must not exceed the maximum.');
  check(e, s.psar?.confirmBars, R(1, 10, 'PSAR confirmation candles', true)); check(e, s.psar?.whipsawFlips, R(2, 10, 'PSAR whipsaw flips (20 candles)', true));
  check(e, s.confidence?.threshold, R(40, 100, 'Confidence threshold', true));
  check(e, s.confidence?.penalty, R(0, 1, 'Contradiction penalty'));
  check(e, s.confidence?.minFactors, R(3, 8, 'Agreeing factors needed', true));
  check(e, s.confidence?.minCoverage, R(0.4, 1, 'Minimum evidence coverage'));
  let wsum = 0;
  for (const f of FACTORS) { const w = s.confidence?.weights?.[f]; check(e, w, R(0, 50, `Weight · ${FACTOR_LABEL[f]}`, true)); if (fin(w)) wsum += w; }
  if (wsum <= 0) e.push('At least one factor weight must be above zero.');
  if (!HTFS.some(h => s.tfRules?.htf?.[h])) e.push('Choose at least one confirming higher timeframe (1D, 4H or 1H).');
  check(e, s.spread?.maxAtr, R(0.01, 2, 'Maximum spread (ATR)'));
  check(e, s.alerts?.minConfidence, R(40, 100, 'Alert minimum confidence', true));
  check(e, s.refreshSec, R(1, 60, 'Refresh interval (s)', true));
  check(e, s.history?.max, R(50, 1000, 'History entries kept', true));
  check(e, s.targets?.lots, R(0.01, 100, 'Scenario lot size'));
  check(e, s.targets?.custom, R(0.01, 100000, 'Custom target (USD)'));
  check(e, s.targets?.atrStop, R(0.5, 5, 'ATR invalidation multiple'));
  check(e, s.targets?.maxStopAtr, R(1, 10, 'Largest structural invalidation (ATR)'));
  check(e, s.board?.leanMin, R(10, 90, 'Clear-direction confidence (board)', true));
  check(e, s.board?.budgetPerMin, R(2, 60, 'Board candle requests per minute', true));
  if (!SIGNAL_TFS.includes(s.signalTf)) e.push('Signal timeframe must be 1M, 5M or 15M.');
  if (!CHART_TFS.includes(s.chartTf)) e.push('Chart timeframe is not recognised.');
  return e;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
function nums<T extends object>(raw: unknown, def: T): T {
  const o = obj(raw);
  return Object.fromEntries(Object.entries(def).map(([k, d]) => [k, fin(o[k]) ? o[k] : d])) as T;
}

/**
 * Read stored settings. Each group that fails validation falls back to its
 * default as a whole and is named in `reset` (shown to the user) — values are
 * never silently half-repaired.
 */
export function sanitizeSettings(raw: unknown): { settings: PsSettings; reset: string[] } {
  const o = obj(raw), D = DEFAULT_SETTINGS, reset: string[] = [];
  const c = obj(o.confidence), t = obj(o.tfRules), v = obj(o.volatility), sp = obj(o.spread), fr = obj(o.freshness), al = obj(o.alerts), hi = obj(o.history), lay = obj(o.layers), e2 = obj(o.ema200);
  const cand: PsSettings = {
    mode: o.mode === 'classic' ? 'classic' : 'centre',
    symbol: typeof o.symbol === 'string' ? o.symbol.slice(0, 32) : '',
    signalTf: SIGNAL_TFS.includes(o.signalTf as SignalTf) ? o.signalTf as SignalTf : D.signalTf,
    chartTf: CHART_TFS.includes(o.chartTf as ChartTf) ? o.chartTf as ChartTf : D.chartTf,
    periods: nums(o.periods, D.periods),
    ema200: { ...nums(e2, { period: D.ema200.period, nearAtr: D.ema200.nearAtr, confirmBars: D.ema200.confirmBars, slopeBars: D.ema200.slopeBars }), mode: ['require', 'allow-near', 'info'].includes(e2.mode as string) ? e2.mode as Ema200Mode : D.ema200.mode },
    rsi: nums(o.rsi, D.rsi),
    psar: nums(o.psar, D.psar),
    confidence: { ...nums(c, { threshold: D.confidence.threshold, penalty: D.confidence.penalty, minFactors: D.confidence.minFactors, minCoverage: D.confidence.minCoverage }), weights: nums(c.weights, D.confidence.weights) },
    tfRules: { htf: { D1: bool(obj(t.htf).D1, D.tfRules.htf.D1), H4: bool(obj(t.htf).H4, D.tfRules.htf.H4), H1: bool(obj(t.htf).H1, D.tfRules.htf.H1) }, requireHtfAgreement: bool(t.requireHtfAgreement, true), requireSetupAgreement: bool(t.requireSetupAgreement, true), requireCandle: bool(t.requireCandle, true) },
    volatility: { blockExtreme: bool(v.blockExtreme, true), blockVeryLow: bool(v.blockVeryLow, true) },
    spread: { maxAtr: fin(sp.maxAtr) ? sp.maxAtr : D.spread.maxAtr, requireVerified: bool(sp.requireVerified, false) },
    freshness: { blockStaleQuote: bool(fr.blockStaleQuote, true) },
    alerts: { notify: al.notify === true, minConfidence: fin(al.minConfidence) ? al.minConfidence : D.alerts.minConfidence },
    refreshSec: fin(o.refreshSec) ? o.refreshSec : D.refreshSec,
    history: { recordWait: bool(hi.recordWait, false), max: fin(hi.max) ? hi.max : D.history.max },
    targets: nums(o.targets, D.targets),
    layers: Object.fromEntries(PS_LAYERS.map(k => [k, bool(lay[k], D.layers[k])])) as Record<PsLayer, boolean>,
    board: nums(o.board, D.board)
  };
  if (!settingsErrors(cand).length) return { settings: cand, reset };
  /* group-wise fallback: keep every group that is valid on its own */
  let s = cand;
  const groups: [keyof PsSettings, string][] = [['periods', 'indicator periods'], ['ema200', 'EMA 200 filter'], ['rsi', 'RSI levels'], ['psar', 'PSAR'], ['confidence', 'confidence scoring'], ['tfRules', 'timeframe rules'], ['spread', 'spread filter'], ['alerts', 'alerts'], ['refreshSec', 'refresh interval'], ['history', 'history'], ['targets', 'hypothetical targets'], ['board', 'market direction board']];
  for (const [g, label] of groups) {
    const trial = { ...D, [g]: s[g] } as PsSettings;
    if (settingsErrors(trial).length) { s = { ...s, [g]: D[g] } as PsSettings; reset.push(label); }
  }
  if (settingsErrors(s).length) return { settings: { ...D, mode: cand.mode, symbol: cand.symbol }, reset: ['all settings'] };
  return { settings: s, reset };
}

/** Short fingerprint of the settings that change a signal (stored with each history entry). */
export function settingsHash(s: PsSettings): string {
  const core = JSON.stringify([s.signalTf, s.periods, s.ema200, s.rsi, s.psar, s.confidence, s.tfRules, s.volatility, s.spread, s.freshness]);
  let h = 2166136261;
  for (let i = 0; i < core.length; i++) { h ^= core.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export const TF_LABEL: Readonly<Record<MsTf, string>> = { D1: '1D', H4: '4H', H2: '2H', H1: '1H', M15: '15M', M5: '5M', M1: '1M' };
/** The role of each timeframe in the matrix. */
export const TF_ROLE: Readonly<Record<MsTf, string>> = { D1: 'Bias', H4: 'Major trend', H2: 'Intermediate', H1: 'Intraday', M15: 'Setup', M5: 'Momentum', M1: 'Scalping' };
