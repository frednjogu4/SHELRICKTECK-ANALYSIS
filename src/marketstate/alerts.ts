/*
 * Market State alerts: changes between two successive analyses of the same
 * instrument (trend, BOS, CHOCH, sweep, range breakout, volatility expansion,
 * S/R break, alignment, regime). The first analysis of an instrument is the
 * baseline and raises nothing, so opening the view never floods the history.
 * Alerts are descriptions of what the candles did — never instructions — and
 * are delivered only through the app's notification policy when enabled.
 * History: localStorage `shelricktech-market-state-alerts-v1`, newest 200.
 */
import type { TfAnalysis } from './analysis.ts';
import type { AlertKind, AlertPrefs } from './config.ts';
import { MS_ALERTS_KEY } from './config.ts';
import type { MsSeries, MsTf, OverallState, RegimeId } from './types.ts';
import { MS_TF, MS_TFS, REGIME_LABEL } from './types.ts';

export interface MsAlert {
  readonly id: string;
  readonly kind: AlertKind;
  readonly symbol: string;
  readonly tf: MsTf | null;
  /** Detection time (epoch ms). */
  readonly at: number;
  /** Source candle time (UTC s) when the alert comes from a candle. */
  readonly candleT: number | null;
  readonly title: string;
  readonly detail: string;
}

export interface AlertMemory {
  readonly symbol: string;
  readonly trend: Partial<Record<MsTf, string>>;
  readonly events: readonly string[];
  readonly sweeps: readonly string[];
  readonly breakout: Partial<Record<MsTf, string>>;
  readonly vol: Partial<Record<MsTf, string>>;
  readonly sr: Partial<Record<MsTf, readonly { readonly price: number; readonly kind: 'SUPPORT' | 'RESISTANCE' }[]>>;
  readonly overall: OverallState | null;
  readonly regime: Partial<Record<MsTf, RegimeId>>;
}

export const ALERT_HISTORY_MAX = 200;

function memoryOf(symbol: string, a: Readonly<Record<MsTf, TfAnalysis>>, series: Readonly<Record<MsTf, MsSeries>>, overall: OverallState): AlertMemory {
  const trend: Partial<Record<MsTf, string>> = {}, breakout: Partial<Record<MsTf, string>> = {}, vol: Partial<Record<MsTf, string>> = {}, regime: Partial<Record<MsTf, RegimeId>> = {};
  const sr: Partial<Record<MsTf, { price: number; kind: 'SUPPORT' | 'RESISTANCE' }[]>> = {};
  const events: string[] = [], sweeps: string[] = [];
  for (const tf of MS_TFS) {
    const x = a[tf];
    if (!x.ok || series[tf].status !== 'OK') continue;
    trend[tf] = x.trend.word;
    breakout[tf] = x.smc?.range?.state === 'RANGE_BREAKOUT' ? `${x.smc.range.high}|${x.smc.range.low}` : '';
    vol[tf] = `${x.volatility.cls}|${x.volatility.trend}`;
    regime[tf] = x.regime.id;
    sr[tf] = x.sr.filter(l => l.strength === 'MAJOR').map(l => ({ price: l.price, kind: l.kind }));
    for (const e of x.structure.events) events.push(e.id);
    for (const s of x.smc?.sweeps ?? []) sweeps.push(s.id);
  }
  return { symbol, trend, events: events.slice(-400), sweeps: sweeps.slice(-400), breakout, vol, sr, overall, regime };
}

/** Compare a new analysis with the previous memory of the same instrument. */
export function detectAlerts(prev: AlertMemory | null, symbol: string, a: Readonly<Record<MsTf, TfAnalysis>>, series: Readonly<Record<MsTf, MsSeries>>, overall: OverallState, prefs: AlertPrefs, nowMs: number): { alerts: MsAlert[]; memory: AlertMemory } {
  const memory = memoryOf(symbol, a, series, overall);
  if (!prev || prev.symbol !== symbol) return { alerts: [], memory };
  const out: MsAlert[] = [];
  const push = (kind: AlertKind, tf: MsTf | null, title: string, detail: string, candleT: number | null, key: string) => {
    if (!prefs.enabled[kind] || (tf && !prefs.tfs[tf])) return;
    out.push({ id: `${symbol}|${kind}|${tf ?? '-'}|${key}`, kind, symbol, tf, at: nowMs, candleT, title, detail });
  };
  const seenEv = new Set(prev.events), seenSw = new Set(prev.sweeps);
  for (const tf of MS_TFS) {
    const x = a[tf];
    if (!x.ok || series[tf].status !== 'OK') continue;
    const L = MS_TF[tf].label;
    const pt = prev.trend[tf];
    if (pt && pt !== x.trend.word && x.trend.word !== 'UNKNOWN') push('TREND', tf, `${symbol} ${L}: trend ${pt.toLowerCase()} → ${x.trend.word.toLowerCase()}`, `Net trend vote ${x.trend.net?.toFixed(2) ?? 'N/A'}, ADX ${x.ind.adx?.toFixed(1) ?? 'N/A'}.`, x.lastT, `${pt}>${x.trend.word}@${x.lastT}`);
    for (const e of x.structure.events) {
      if (seenEv.has(e.id) || e.status !== 'CONFIRMED') continue;
      push(e.type === 'BOS' ? 'BOS' : 'CHOCH', tf, `${symbol} ${L}: ${e.dir.toLowerCase()} ${e.type} confirmed`, e.evidence, e.t, e.id);
    }
    for (const s of x.smc?.sweeps ?? []) if (!seenSw.has(s.id)) push('SWEEP', tf, `${symbol} ${L}: ${s.side === 'BUY_SIDE' ? 'buy-side' : 'sell-side'} liquidity sweep`, s.evidence, s.t, s.id);
    const br = x.smc?.range?.state === 'RANGE_BREAKOUT' ? `${x.smc.range.high}|${x.smc.range.low}` : '';
    if (br && br !== prev.breakout[tf]) push('BREAKOUT', tf, `${symbol} ${L}: range breakout`, x.smc?.range?.evidence ?? '', x.lastT, br);
    const pv = prev.vol[tf];
    const hot = (x.volatility.cls === 'HIGH' || x.volatility.cls === 'EXTREME') && (x.volatility.trend === 'EXPANDING' || x.volatility.trend === 'ABNORMAL');
    const wasHot = !!pv && /^(HIGH|EXTREME)\|(EXPANDING|ABNORMAL)$/.test(pv);
    if (pv && hot && !wasHot) push('VOLATILITY', tf, `${symbol} ${L}: volatility expansion (${x.volatility.cls}, ${x.volatility.trend.toLowerCase()})`, x.volatility.why, x.lastT, `${x.lastT}`);
    const close = x.ind.close;
    if (close !== null) for (const l of prev.sr[tf] ?? []) {
      if (l.kind === 'SUPPORT' && close < l.price) push('SR_BREAK', tf, `${symbol} ${L}: close below major support ${l.price.toPrecision(6)}`, `Closed candle at ${close.toPrecision(6)}.`, x.lastT, `S${l.price}@${x.lastT}`);
      if (l.kind === 'RESISTANCE' && close > l.price) push('SR_BREAK', tf, `${symbol} ${L}: close above major resistance ${l.price.toPrecision(6)}`, `Closed candle at ${close.toPrecision(6)}.`, x.lastT, `R${l.price}@${x.lastT}`);
    }
    const pr = prev.regime[tf];
    if (pr && pr !== x.regime.id) push('REGIME', tf, `${symbol} ${L}: regime ${REGIME_LABEL[pr]} → ${REGIME_LABEL[x.regime.id]}`, x.regime.supporting.slice(0, 2).join('; '), x.lastT, `${pr}>${x.regime.id}@${x.lastT}`);
  }
  if (prev.overall && prev.overall !== overall) push('ALIGNMENT', null, `${symbol}: market state ${prev.overall} → ${overall}`, 'The overall multi-timeframe state changed.', null, `${prev.overall}>${overall}@${Math.floor(nowMs / 60000)}`);
  return { alerts: out, memory };
}

export function loadAlertHistory(storage: Pick<Storage, 'getItem'> | null): MsAlert[] {
  try {
    const raw = JSON.parse(storage?.getItem(MS_ALERTS_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((x): x is MsAlert => !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.title === 'string' && typeof x.at === 'number').slice(0, ALERT_HISTORY_MAX) : [];
  } catch { return []; }
}
export function saveAlertHistory(storage: Pick<Storage, 'setItem'> | null, list: readonly MsAlert[]): void {
  try { storage?.setItem(MS_ALERTS_KEY, JSON.stringify(list.slice(0, ALERT_HISTORY_MAX))); } catch { /* storage full or blocked: the in-memory history stays */ }
}
/** Newest first, duplicates (same id) dropped. */
export function mergeAlerts(history: readonly MsAlert[], fresh: readonly MsAlert[]): MsAlert[] {
  const seen = new Set(history.map(h => h.id));
  return [...fresh.filter(f => !seen.has(f.id)).reverse(), ...history].slice(0, ALERT_HISTORY_MAX);
}
