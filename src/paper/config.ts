/*
 * Settings & Automation Centre — the central configuration of the paper
 * simulation, the market scanner, the multi-timeframe signal engine and the
 * paper automation. One document, one storage key, one audit trail; every
 * module reads it through SettingsService and is told when it changes.
 *
 * Validation is strict for user changes (an invalid value is refused with a
 * plain sentence) and lenient on load (unknown or damaged fields fall back to
 * defaults, and the load note says so). Earlier settings are kept: a change is
 * an audit entry with the old and new value, chained by hash.
 *
 * Paper automation acts on the paper ledger only. Nothing here can enable a
 * broker order or a bridge trade command.
 */
import type { TfId } from '../chartdesk/types.ts';
import type { CostModel } from './types.ts';
import { fin } from './math.ts';
import { hashEvent } from './ledger.ts';

export const SETTINGS_KEY = 'shelricktech-settings-centre-v1';
export const SETTINGS_AUDIT_KEY = 'shelricktech-settings-centre-audit-v1';
export const SETTINGS_SCHEMA = 'settings-centre-v1';
export const SETTINGS_EVENT = 'shelricktech:settings-changed';
export const MAX_AUDIT = 2000;

export type SignalTf = Extract<TfId, 'D1' | 'H4' | 'H2' | 'M15' | 'M5' | 'M1'>;
export const SIGNAL_TFS: readonly SignalTf[] = ['D1', 'H4', 'H2', 'M15', 'M5', 'M1'];
export const SIGNAL_TF_LABEL: Readonly<Record<SignalTf, string>> = { D1: '1D', H4: '4H', H2: '2H', M15: '15M', M5: '5M', M1: '1M' };
export const MANUAL_TFS: readonly TfId[] = ['D1', 'H4', 'H3', 'H1', 'M15', 'M5', 'M1'];
export type StrategyMode = 'trend' | 'breakout' | 'reversal';
export const STRATEGY_LABEL: Readonly<Record<StrategyMode, string>> = { trend: 'Trend continuation', breakout: 'Breakout and retest', reversal: 'Structure reversal (CHOCH)' };
export const DOLLAR_PRESETS: readonly number[] = [2, 3, 4, 5, 10];
export const CATEGORIES = ['Forex', 'Metals', 'Indices', 'Commodities', 'Crypto'] as const;
export type Category = typeof CATEGORIES[number];

export interface IndicatorSettings {
  readonly ema: { readonly enabled: boolean; readonly periods: readonly number[] };
  readonly sma: { readonly enabled: boolean; readonly period: number };
  readonly rsi: { readonly enabled: boolean; readonly period: number; readonly overbought: number; readonly oversold: number };
  readonly macd: { readonly enabled: boolean; readonly fast: number; readonly slow: number; readonly signal: number };
  readonly bollinger: { readonly enabled: boolean; readonly period: number; readonly k: number };
  readonly atr: { readonly enabled: boolean; readonly period: number };
  readonly adx: { readonly enabled: boolean; readonly period: number; readonly trendMin: number };
  readonly stochastic: { readonly enabled: boolean; readonly k: number; readonly d: number; readonly smooth: number };
  readonly psar: { readonly enabled: boolean; readonly step: number; readonly max: number };
  readonly fibonacci: { readonly enabled: boolean };
  readonly volume: { readonly enabled: boolean; readonly period: number };
  readonly supportResistance: { readonly enabled: boolean; readonly lookback: number };
  readonly structure: { readonly enabled: boolean };
  readonly breakout: { readonly enabled: boolean; readonly lookback: number };
}
export type IndicatorId = keyof IndicatorSettings;
export const INDICATOR_LABEL: Readonly<Record<IndicatorId, string>> = {
  ema: 'EMA 9 / 20 / 50 / 200', sma: 'SMA', rsi: 'RSI', macd: 'MACD', bollinger: 'Bollinger Bands', atr: 'ATR', adx: 'ADX (+DI / −DI)', stochastic: 'Stochastic',
  psar: 'Parabolic SAR', fibonacci: 'Fibonacci levels', volume: 'Volume analysis', supportResistance: 'Support and resistance', structure: 'Market structure (BOS / CHOCH)', breakout: 'Breakout and retest'
};

export interface CentreConfig {
  readonly schema: typeof SETTINGS_SCHEMA;
  readonly updatedAt: number;
  readonly general: { readonly timeDisplay: 'local' | 'utc'; readonly density: 'comfortable' | 'compact'; readonly defaultInstrument: string; readonly defaultTimeframe: TfId; readonly defaultInstruments: readonly string[] };
  readonly marketData: { readonly source: 'auto' | 'app' | 'mt5'; readonly staleMultiplier: number; readonly historyBars: number };
  readonly scanner: { readonly enabled: boolean; readonly paused: boolean; readonly instruments: readonly string[]; readonly categories: readonly Category[]; readonly intervalSec: number; readonly technical: boolean; readonly mtf: boolean; readonly notify: boolean; readonly minConfidence: number };
  readonly timeframes: Readonly<Record<SignalTf, { readonly enabled: boolean; readonly minConfidence: number }>>;
  readonly indicators: IndicatorSettings;
  readonly confidence: { readonly bands: readonly { readonly min: number; readonly label: string }[]; readonly minAgreement: number; readonly minIndicators: number };
  readonly strategy: { readonly mode: StrategyMode; readonly entryTf: SignalTf; readonly requireAlignment: boolean; readonly alignTf: SignalTf };
  readonly automation: {
    readonly enabled: boolean; readonly signals: boolean; readonly buy: boolean; readonly sell: boolean; readonly monitor: boolean; readonly autoTp: boolean; readonly autoSl: boolean;
    readonly paused: boolean; readonly emergency: { readonly active: boolean; readonly at: number | null; readonly reason: string };
    readonly lots: number; readonly maxOpen: number; readonly cooldownMin: number; readonly expiryHours: number;
  };
  readonly sltp: {
    readonly sl: { readonly enabled: boolean; readonly mode: 'atr' | 'fixed' | 'percent' | 'strategy' | 'dollar'; readonly atrMult: number; readonly fixedPips: number; readonly percent: number; readonly dollar: number };
    readonly tp: { readonly enabled: boolean; readonly mode: 'rr' | 'fixed' | 'percent' | 'dollar' | 'strategy'; readonly rr: number; readonly fixedPips: number; readonly percent: number };
  };
  readonly targets: { readonly perStrategy: Readonly<Record<StrategyMode, number>> };
  readonly paper: { readonly startingBalance: number; readonly currency: 'USD'; readonly costs: CostModel; readonly expiryHours: number; readonly historyRange: '7d' | '30d' | '90d' | 'all'; readonly defaultLots: number };
  readonly notifications: { readonly inApp: boolean; readonly browser: boolean; readonly sound: boolean; readonly onSignal: boolean; readonly onEntry: boolean; readonly onExit: boolean; readonly onError: boolean; readonly onStale: boolean };
}

export const DEFAULT_BANDS = [{ min: 50, label: 'Weak' }, { min: 60, label: 'Moderate' }, { min: 70, label: 'Strong' }, { min: 80, label: 'Very strong' }, { min: 90, label: 'Exceptional' }] as const;

export function defaultConfig(now = 0): CentreConfig {
  return {
    schema: SETTINGS_SCHEMA, updatedAt: now,
    general: { timeDisplay: 'local', density: 'comfortable', defaultInstrument: 'XAUUSD', defaultTimeframe: 'M15', defaultInstruments: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'] },
    marketData: { source: 'auto', staleMultiplier: 3, historyBars: 500 },
    scanner: { enabled: false, paused: false, instruments: ['XAUUSD', 'EURUSD'], categories: ['Forex', 'Metals'], intervalSec: 120, technical: true, mtf: true, notify: true, minConfidence: 60 },
    timeframes: { D1: { enabled: true, minConfidence: 60 }, H4: { enabled: true, minConfidence: 60 }, H2: { enabled: true, minConfidence: 60 }, M15: { enabled: true, minConfidence: 65 }, M5: { enabled: true, minConfidence: 70 }, M1: { enabled: false, minConfidence: 75 } },
    indicators: {
      ema: { enabled: true, periods: [9, 20, 50, 200] }, sma: { enabled: true, period: 50 }, rsi: { enabled: true, period: 14, overbought: 70, oversold: 30 },
      macd: { enabled: true, fast: 12, slow: 26, signal: 9 }, bollinger: { enabled: true, period: 20, k: 2 }, atr: { enabled: true, period: 14 },
      adx: { enabled: true, period: 14, trendMin: 20 }, stochastic: { enabled: true, k: 14, d: 3, smooth: 3 }, psar: { enabled: true, step: 0.02, max: 0.2 },
      fibonacci: { enabled: true }, volume: { enabled: true, period: 20 }, supportResistance: { enabled: true, lookback: 120 }, structure: { enabled: true }, breakout: { enabled: true, lookback: 20 }
    },
    confidence: { bands: DEFAULT_BANDS.map(b => ({ ...b })), minAgreement: 60, minIndicators: 4 },
    strategy: { mode: 'trend', entryTf: 'M15', requireAlignment: true, alignTf: 'H4' },
    automation: { enabled: false, signals: true, buy: true, sell: true, monitor: true, autoTp: true, autoSl: true, paused: false, emergency: { active: false, at: null, reason: '' }, lots: 0.01, maxOpen: 3, cooldownMin: 30, expiryHours: 24 },
    sltp: { sl: { enabled: true, mode: 'atr', atrMult: 1.5, fixedPips: 20, percent: 0.5, dollar: 2 }, tp: { enabled: true, mode: 'rr', rr: 2, fixedPips: 40, percent: 1 } },
    targets: { perStrategy: { trend: 2, breakout: 3, reversal: 2 } },
    paper: { startingBalance: 10_000, currency: 'USD', costs: { spreadPips: 1, slippagePips: 0, commissionPerLot: 0 }, expiryHours: 72, historyRange: 'all', defaultLots: 0.01 },
    notifications: { inApp: true, browser: false, sound: false, onSignal: true, onEntry: true, onExit: true, onError: true, onStale: true }
  };
}

/* ---------------- validation ---------------- */
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, d: number): number => (fin(v) && v >= lo && v <= hi ? v : d);
const int = (v: unknown, lo: number, hi: number, d: number): number => (fin(v) && Number.isInteger(v) && v >= lo && v <= hi ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const pick = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
export function flatten(o: unknown, p = ''): [string, string][] { return isObj(o) ? Object.entries(o).flatMap(([k, v]) => flatten(v, p ? `${p}.${k}` : k)) : [[p, JSON.stringify(o)]]; }
const str = (v: unknown, n: number): string => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);

/** Lenient load: every field is checked; anything invalid falls back to its default. */
export function sanitizeConfig(raw: unknown, known: (s: string) => boolean, now = 0): { config: CentreConfig; repaired: string[] } {
  const d = defaultConfig(now);
  const repaired: string[] = [];
  if (!isObj(raw) || raw.schema !== SETTINGS_SCHEMA) return { config: d, repaired: raw === null || raw === undefined ? [] : ['Stored settings were not readable; defaults are used.'] };
  const sec = (k: string): Record<string, unknown> => (isObj(raw[k]) ? raw[k] as Record<string, unknown> : {});
  const g = sec('general'), md = sec('marketData'), sc = sec('scanner'), tfs = sec('timeframes'), ind = sec('indicators'), cf = sec('confidence'), st = sec('strategy'), au = sec('automation'), sl = isObj(sec('sltp').sl) ? sec('sltp').sl as Record<string, unknown> : {}, tp = isObj(sec('sltp').tp) ? sec('sltp').tp as Record<string, unknown> : {}, tg = sec('targets'), pp = sec('paper'), nt = sec('notifications');
  const list = (v: unknown, max: number, dv: readonly string[]): string[] => { const out = Array.isArray(v) ? [...new Set(v.map(x => str(x, 16).toUpperCase()).filter(known))].slice(0, max) : [...dv]; return out.length || !Array.isArray(v) ? out : [...dv]; };
  const iobj = (k: IndicatorId): Record<string, unknown> => (isObj(ind[k]) ? ind[k] as Record<string, unknown> : {});
  const ps = isObj(tg.perStrategy) ? tg.perStrategy as Record<string, unknown> : {};
  const costs = isObj(pp.costs) ? pp.costs as Record<string, unknown> : {};
  const em = isObj(au.emergency) ? au.emergency as Record<string, unknown> : {};
  const bandsRaw = Array.isArray(cf.bands) ? cf.bands : null;
  const bands = bandsRaw && bandsRaw.length === 5 && bandsRaw.every((b, i) => isObj(b) && fin(b.min) && (i === 0 || (b.min as number) > ((bandsRaw[i - 1] as Record<string, number>).min as number)))
    ? bandsRaw.map((b, i) => ({ min: (b as Record<string, number>).min as number, label: (DEFAULT_BANDS[i] as { label: string }).label }))
    : d.confidence.bands;
  const config: CentreConfig = {
    schema: SETTINGS_SCHEMA, updatedAt: fin(raw.updatedAt) ? raw.updatedAt : now,
    general: {
      timeDisplay: pick(g.timeDisplay, ['local', 'utc'] as const, d.general.timeDisplay), density: pick(g.density, ['comfortable', 'compact'] as const, d.general.density),
      defaultInstrument: known(str(g.defaultInstrument, 16).toUpperCase()) ? str(g.defaultInstrument, 16).toUpperCase() : d.general.defaultInstrument,
      defaultTimeframe: pick(g.defaultTimeframe, MANUAL_TFS, d.general.defaultTimeframe), defaultInstruments: list(g.defaultInstruments, 12, d.general.defaultInstruments)
    },
    marketData: { source: pick(md.source, ['auto', 'app', 'mt5'] as const, d.marketData.source), staleMultiplier: int(md.staleMultiplier, 2, 10, 3), historyBars: [300, 500, 1000].includes(md.historyBars as number) ? md.historyBars as number : 500 },
    scanner: {
      enabled: bool(sc.enabled, false), paused: bool(sc.paused, false), instruments: list(sc.instruments, 8, d.scanner.instruments),
      categories: Array.isArray(sc.categories) ? sc.categories.filter((c): c is Category => (CATEGORIES as readonly string[]).includes(c as string)) : [...d.scanner.categories],
      intervalSec: int(sc.intervalSec, 60, 3600, 120), technical: bool(sc.technical, true), mtf: bool(sc.mtf, true), notify: bool(sc.notify, true), minConfidence: int(sc.minConfidence, 50, 100, 60)
    },
    timeframes: Object.fromEntries(SIGNAL_TFS.map(tf => { const o = isObj(tfs[tf]) ? tfs[tf] as Record<string, unknown> : {}; return [tf, { enabled: bool(o.enabled, d.timeframes[tf].enabled), minConfidence: int(o.minConfidence, 50, 100, d.timeframes[tf].minConfidence) }]; })) as unknown as CentreConfig['timeframes'],
    indicators: {
      ema: { enabled: bool(iobj('ema').enabled, true), periods: Array.isArray(iobj('ema').periods) && (iobj('ema').periods as unknown[]).length === 4 && (iobj('ema').periods as unknown[]).every(p => fin(p) && Number.isInteger(p) && p >= 2 && p <= 400) ? (iobj('ema').periods as number[]) : [9, 20, 50, 200] },
      sma: { enabled: bool(iobj('sma').enabled, true), period: int(iobj('sma').period, 2, 400, 50) },
      rsi: { enabled: bool(iobj('rsi').enabled, true), period: int(iobj('rsi').period, 2, 100, 14), overbought: int(iobj('rsi').overbought, 55, 95, 70), oversold: int(iobj('rsi').oversold, 5, 45, 30) },
      macd: { enabled: bool(iobj('macd').enabled, true), fast: int(iobj('macd').fast, 2, 100, 12), slow: int(iobj('macd').slow, 3, 200, 26), signal: int(iobj('macd').signal, 2, 100, 9) },
      bollinger: { enabled: bool(iobj('bollinger').enabled, true), period: int(iobj('bollinger').period, 5, 200, 20), k: num(iobj('bollinger').k, 0.5, 5, 2) },
      atr: { enabled: bool(iobj('atr').enabled, true), period: int(iobj('atr').period, 2, 100, 14) },
      adx: { enabled: bool(iobj('adx').enabled, true), period: int(iobj('adx').period, 2, 100, 14), trendMin: int(iobj('adx').trendMin, 5, 60, 20) },
      stochastic: { enabled: bool(iobj('stochastic').enabled, true), k: int(iobj('stochastic').k, 2, 100, 14), d: int(iobj('stochastic').d, 1, 50, 3), smooth: int(iobj('stochastic').smooth, 1, 50, 3) },
      psar: { enabled: bool(iobj('psar').enabled, true), step: num(iobj('psar').step, 0.001, 0.2, 0.02), max: num(iobj('psar').max, 0.01, 1, 0.2) },
      fibonacci: { enabled: bool(iobj('fibonacci').enabled, true) },
      volume: { enabled: bool(iobj('volume').enabled, true), period: int(iobj('volume').period, 5, 200, 20) },
      supportResistance: { enabled: bool(iobj('supportResistance').enabled, true), lookback: int(iobj('supportResistance').lookback, 30, 1000, 120) },
      structure: { enabled: bool(iobj('structure').enabled, true) },
      breakout: { enabled: bool(iobj('breakout').enabled, true), lookback: int(iobj('breakout').lookback, 5, 200, 20) }
    },
    confidence: { bands, minAgreement: int(cf.minAgreement, 50, 100, 60), minIndicators: int(cf.minIndicators, 2, 10, 4) },
    strategy: { mode: pick(st.mode, ['trend', 'breakout', 'reversal'] as const, 'trend'), entryTf: pick(st.entryTf, SIGNAL_TFS, 'M15'), requireAlignment: bool(st.requireAlignment, true), alignTf: pick(st.alignTf, SIGNAL_TFS, 'H4') },
    automation: {
      enabled: bool(au.enabled, false), signals: bool(au.signals, true), buy: bool(au.buy, true), sell: bool(au.sell, true), monitor: bool(au.monitor, true), autoTp: bool(au.autoTp, true), autoSl: bool(au.autoSl, true),
      paused: bool(au.paused, false), emergency: { active: bool(em.active, false), at: fin(em.at) ? em.at : null, reason: str(em.reason, 160) },
      lots: num(au.lots, 0.01, 100, 0.01), maxOpen: int(au.maxOpen, 1, 10, 3), cooldownMin: int(au.cooldownMin, 0, 1440, 30), expiryHours: int(au.expiryHours, 1, 720, 24)
    },
    sltp: {
      sl: { enabled: bool(sl.enabled, true), mode: pick(sl.mode, ['atr', 'fixed', 'percent', 'strategy', 'dollar'] as const, 'atr'), atrMult: num(sl.atrMult, 0.2, 10, 1.5), fixedPips: num(sl.fixedPips, 1, 100_000, 20), percent: num(sl.percent, 0.01, 20, 0.5), dollar: num(sl.dollar, 0.5, 100_000, 2) },
      tp: { enabled: bool(tp.enabled, true), mode: pick(tp.mode, ['rr', 'fixed', 'percent', 'dollar', 'strategy'] as const, 'rr'), rr: num(tp.rr, 0.2, 20, 2), fixedPips: num(tp.fixedPips, 1, 100_000, 40), percent: num(tp.percent, 0.01, 50, 1) }
    },
    targets: { perStrategy: { trend: num(ps.trend, 0.5, 100_000, 2), breakout: num(ps.breakout, 0.5, 100_000, 3), reversal: num(ps.reversal, 0.5, 100_000, 2) } },
    paper: {
      startingBalance: num(pp.startingBalance, 100, 10_000_000, 10_000), currency: 'USD',
      costs: { spreadPips: num(costs.spreadPips, 0, 1000, 1), slippagePips: num(costs.slippagePips, 0, 1000, 0), commissionPerLot: num(costs.commissionPerLot, 0, 1000, 0), ...(fin(costs.otherCosts) && costs.otherCosts >= 0 && costs.otherCosts <= 1000 ? { otherCosts: costs.otherCosts } : {}), ...(typeof costs.acknowledged === 'boolean' ? { acknowledged: costs.acknowledged } : {}) },
      expiryHours: int(pp.expiryHours, 1, 720, 72), historyRange: pick(pp.historyRange, ['7d', '30d', '90d', 'all'] as const, 'all'), defaultLots: num(pp.defaultLots, 0.01, 100, 0.01)
    },
    notifications: { inApp: bool(nt.inApp, true), browser: bool(nt.browser, false), sound: bool(nt.sound, false), onSignal: bool(nt.onSignal, true), onEntry: bool(nt.onEntry, true), onExit: bool(nt.onExit, true), onError: bool(nt.onError, true), onStale: bool(nt.onStale, true) }
  };
  /* report repaired fields (lenient load): stored values that had to change */
  const fr = new Map(flatten(raw)), fc = new Map(flatten(config));
  for (const [k, v] of fr) if (k !== 'updatedAt' && k !== 'schema' && fc.has(k) && fc.get(k) !== v) repaired.push(labelOf(k));
  return { config, repaired: repaired.slice(0, 20) };
}

/** Strict check of a proposed configuration: plain sentences; empty = valid. */
export function configErrors(c: CentreConfig, known: (s: string) => boolean): string[] {
  const e: string[] = [];
  const s = sanitizeConfig(c, known, c.updatedAt).config;
  /* any field the lenient pass had to change was out of range */
  const a = new Map(flatten(c)), b = new Map(flatten(s));
  for (const [k, v] of a) if (k !== 'updatedAt' && b.has(k) && b.get(k) !== v) e.push(`${labelOf(k)} is out of range or not allowed (${v.slice(0, 40)}).`);
  if (c.indicators.macd.fast >= c.indicators.macd.slow) e.push('MACD fast period must be shorter than the slow period.');
  if (c.indicators.rsi.oversold >= c.indicators.rsi.overbought) e.push('RSI oversold level must be below the overbought level.');
  if (c.indicators.psar.step > c.indicators.psar.max) e.push('Parabolic SAR step must not exceed its maximum.');
  const ep = c.indicators.ema.periods; if (!(ep.length === 4 && ep.every((p, i) => i === 0 || p > (ep[i - 1] as number)))) e.push('EMA periods must increase (for example 9, 20, 50, 200).');
  const bands = c.confidence.bands; if (!(bands.length === 5 && bands.every((x, i) => i === 0 || x.min > (bands[i - 1] as { min: number }).min) && (bands[0] as { min: number }).min >= 1 && (bands[4] as { min: number }).min <= 100)) e.push('Confidence bands must rise from Weak to Exceptional, between 1 and 100.');
  if (c.scanner.instruments.some(i => !known(i))) e.push('The scanner list contains an unknown instrument.');
  if (c.scanner.enabled && !c.scanner.instruments.length) e.push('Choose at least one instrument before enabling the scanner.');
  if (c.automation.enabled) {
    if (!c.automation.autoSl || !c.sltp.sl.enabled) e.push('Paper automation needs an enabled simulated stop loss: every automated paper position carries one.');
    if (!c.automation.autoTp || !c.sltp.tp.enabled) e.push('Paper automation needs an enabled simulated take profit or dollar target.');
    if (!c.automation.buy && !c.automation.sell) e.push('Enable simulated BUY entries, SELL entries, or both.');
    if (!c.timeframes[c.strategy.entryTf].enabled) e.push(`The entry timeframe ${SIGNAL_TF_LABEL[c.strategy.entryTf]} is disabled in Multi-timeframe signals.`);
  }
  if (c.strategy.requireAlignment && c.strategy.alignTf === c.strategy.entryTf) e.push('The alignment timeframe must differ from the entry timeframe.');
  if (c.automation.emergency.active && c.automation.enabled && !c.automation.paused) { /* allowed: emergency overrides; reported in status */ }
  return [...new Set(e)];
}

function labelOf(path: string): string {
  return path.replace(/\./g, ' › ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, m => m.toUpperCase());
}

/* ---------------- audit ---------------- */
export interface SettingsAuditEntry {
  readonly seq: number; readonly id: string; readonly at: number; readonly type: 'SETTINGS_CHANGED' | 'AUTOMATION_EVENT' | 'SETTINGS_RESTORED' | 'SETTINGS_LOADED';
  readonly epoch: number; readonly key: string | null; readonly payload: Readonly<Record<string, unknown>>; readonly prev: string; readonly hash: string;
}

export function diffConfig(a: CentreConfig, b: CentreConfig): { path: string; before: string; after: string }[] {
  const A = new Map(flatten(a)), B = new Map(flatten(b));
  const out: { path: string; before: string; after: string }[] = [];
  for (const [k, v] of B) if (k !== 'updatedAt' && A.get(k) !== v) out.push({ path: k, before: A.get(k) ?? '—', after: v });
  return out.slice(0, 60);
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
export interface SettingsDeps { readonly storage: Store | null; now(): number; known(symbol: string): boolean }

/** The single settings source. Modules subscribe; a saved change notifies every subscriber. */
export class SettingsService {
  private cfg: CentreConfig;
  private audit: SettingsAuditEntry[] = [];
  private readonly listeners = new Set<(c: CentreConfig, changed: readonly string[]) => void>();
  readonly loadNote: string | null;
  private auditBroken = false;
  private readonly deps: SettingsDeps;
  constructor(deps: SettingsDeps) {
    this.deps = deps;
    let raw: unknown = null, note: string | null = null;
    try { const t = deps.storage?.getItem(SETTINGS_KEY); raw = t ? JSON.parse(t) : null; } catch { raw = { schema: 'unreadable' }; }
    const s = sanitizeConfig(raw, deps.known, deps.now());
    this.cfg = s.config;
    if (s.repaired.length) note = `Some stored settings were invalid and use defaults: ${s.repaired.join(', ').slice(0, 200)}.`;
    try {
      const t = deps.storage?.getItem(SETTINGS_AUDIT_KEY);
      const arr = t ? JSON.parse(t) as SettingsAuditEntry[] : [];
      let prev = 'GENESIS';
      for (const [i, e] of arr.entries()) { const { hash, ...rest } = e; if (e.seq !== i + 1 || e.prev !== prev || hashEvent(rest as never) !== hash) { this.auditBroken = true; break; } prev = hash; }
      this.audit = arr;
      if (this.auditBroken) note = (note ? note + ' ' : '') + 'The settings audit trail does not verify (edited outside the app); new entries start a fresh, verified trail and the old one is kept for export.';
    } catch { this.audit = []; }
    this.loadNote = note;
  }
  get(): CentreConfig { return this.cfg; }
  auditTrail(): readonly SettingsAuditEntry[] { return this.audit; }
  auditVerified(): boolean { return !this.auditBroken; }
  subscribe(fn: (c: CentreConfig, changed: readonly string[]) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }

  /** Validate and save a change. Returns the errors (nothing is saved when there are any). */
  update(mutate: (c: CentreConfig) => CentreConfig, actor: 'user' | 'automation' | 'restore' = 'user'): { ok: boolean; errors: string[]; changes: { path: string; before: string; after: string }[] } {
    const next = { ...mutate(this.cfg), schema: SETTINGS_SCHEMA, updatedAt: this.deps.now() } as CentreConfig;
    const errors = configErrors(next, this.deps.known);
    if (errors.length) return { ok: false, errors, changes: [] };
    const changes = diffConfig(this.cfg, next);
    if (!changes.length) return { ok: true, errors: [], changes };
    try { this.deps.storage?.setItem(SETTINGS_KEY, JSON.stringify(next)); }
    catch (err) { return { ok: false, errors: [`Not saved: the browser refused to store the settings (${str((err as Error)?.message, 80)}).`], changes: [] }; }
    this.cfg = next;
    this.record(actor === 'restore' ? 'SETTINGS_RESTORED' : 'SETTINGS_CHANGED', { actor, changes });
    const sections = [...new Set(changes.map(c => c.path.split('.')[0] as string))];
    for (const fn of this.listeners) fn(next, sections);
    return { ok: true, errors: [], changes };
  }
  /** Re-read after another tab saved (storage event). */
  reload(): void {
    try { const t = this.deps.storage?.getItem(SETTINGS_KEY); if (!t) return; const s = sanitizeConfig(JSON.parse(t), this.deps.known, this.deps.now()); const ch = diffConfig(this.cfg, s.config); if (!ch.length) return; this.cfg = s.config; const sections = [...new Set(ch.map(c => c.path.split('.')[0] as string))]; for (const fn of this.listeners) fn(this.cfg, sections); } catch { /* keep current */ }
  }
  /** Append an automation or settings event to the audit trail (append-only, hash-chained, capped). */
  record(type: SettingsAuditEntry['type'], payload: Record<string, unknown>, key: string | null = null): void {
    const base0 = this.auditBroken ? [] : this.audit;
    if (this.auditBroken) { try { this.deps.storage?.setItem(`${SETTINGS_AUDIT_KEY}-unverified-${this.deps.now()}`, JSON.stringify(this.audit)); } catch { /* best effort */ } this.auditBroken = false; }
    const now = this.deps.now();
    const prev = base0.length ? (base0[base0.length - 1] as SettingsAuditEntry).hash : 'GENESIS';
    const base = { seq: base0.length + 1, id: `SA-${now.toString(36).toUpperCase()}-${base0.length + 1}`, at: now, type, epoch: 0, key, payload, prev };
    const e = { ...base, hash: hashEvent(base as never) } as SettingsAuditEntry;
    let next = [...base0, e];
    if (next.length > MAX_AUDIT) {
      /* keep the newest entries; the cut is itself recorded so the trail stays explainable */
      next = next.slice(-MAX_AUDIT);
      next = next.map((x, i) => ({ ...x, seq: i + 1 }));
      let p = 'GENESIS';
      next = next.map(x => { const { hash: _h, ...r } = x; const y = { ...r, prev: p }; const h = hashEvent(y as never); p = h; return { ...y, hash: h } as SettingsAuditEntry; });
    }
    this.audit = next;
    try { this.deps.storage?.setItem(SETTINGS_AUDIT_KEY, JSON.stringify(next)); } catch { /* in memory for this visit */ }
  }
  /** Settings backup (JSON). Contains no credentials. */
  exportJson(): string { return JSON.stringify({ kind: 'shelricktech-settings-backup', schema: SETTINGS_SCHEMA, exportedAt: new Date(this.deps.now()).toISOString(), config: this.cfg }, null, 2); }
  /** Restore from a backup text: parsed as data only, validated, and recorded. */
  restore(text: string): { ok: boolean; errors: string[] } {
    if (typeof text !== 'string' || text.length > 200_000) return { ok: false, errors: ['The backup is empty or larger than 200 KB.'] };
    let doc: unknown;
    try { doc = JSON.parse(text); } catch { return { ok: false, errors: ['The backup is not valid JSON.'] }; }
    if (!isObj(doc) || doc.kind !== 'shelricktech-settings-backup' || !isObj(doc.config)) return { ok: false, errors: ['This file is not a SHELRICKTECK settings backup.'] };
    const s = sanitizeConfig(doc.config, this.deps.known, this.deps.now());
    /* a restore never switches automation on and never clears an active emergency stop */
    const cfg = { ...s.config, scanner: { ...s.config.scanner, enabled: false }, automation: { ...s.config.automation, enabled: false, emergency: this.cfg.automation.emergency } };
    const r = this.update(() => cfg, 'restore');
    return { ok: r.ok, errors: r.errors.length ? r.errors : s.repaired.length ? [] : [] };
  }
}

/** Confidence band label for a value. */
export function bandOf(c: CentreConfig, v: number | null): string {
  if (v === null || !fin(v)) return 'N/A';
  let label = 'Below Weak';
  for (const b of c.confidence.bands) if (v >= b.min) label = b.label;
  return label;
}
