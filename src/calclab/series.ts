/*
 * Candle input for the candle-based calculators. Only CLOSED candles of the
 * app's own history path are ever used; the forming candle never enters a
 * calculation. A series that is loading, unavailable or too short stops the
 * calculation — nothing is generated, padded or substituted.
 */
import type { Candle } from '../strategy/types.ts';
import { MS_TF, type MsSeries, type MsTf } from '../marketstate/types.ts';
import type { Reader } from './core.ts';
import type { CalcCtx, DataSource, FieldDef, Values } from './types.ts';

export const TF_OPTIONS: readonly { value: MsTf; label: string }[] = (['D1', 'H4', 'H2', 'H1', 'M15', 'M5', 'M1'] as const).map(t => ({ value: t, label: `${MS_TF[t].label} · ${MS_TF[t].name}` }));
export const TF_FIELD = (def: MsTf = 'H1'): FieldDef => ({ key: 'tf', label: 'Timeframe', kind: 'tf', def, options: TF_OPTIONS });
export const isTf = (x: string): x is MsTf => Object.prototype.hasOwnProperty.call(MS_TF, x);

export function seriesSource(sym: string, s: MsSeries, now: number): DataSource {
  const fresh = s.fetchedAt !== null && now - s.fetchedAt < 60_000;
  const status = s.status === 'STALE' ? 'STALE' : s.refreshFailed ? 'CACHED (refresh failed)' : fresh ? 'CLOSED CANDLES' : 'CACHED';
  return { provider: s.source ?? 'App candle history', at: s.fetchedAt, status, detail: `${sym} ${MS_TF[s.tf].label} · ${s.closed.length} closed candles${s.lastCloseEnd ? ` · last close ${new Date(s.lastCloseEnd * 1000).toISOString().replace('T', ' ').slice(0, 16)} UTC` : ''}` };
}

export type SeriesGet =
  | { readonly kind: 'ok'; readonly candles: readonly Candle[]; readonly series: MsSeries; readonly source: DataSource; readonly warnings: readonly string[] }
  | { readonly kind: 'pending'; readonly why: string; readonly source: DataSource }
  | { readonly kind: 'error' };

/**
 * Closed candles for (symbol, tf) with at least `min` candles. Records the
 * instrument / TF input rows; adds a validation error when the data cannot be used.
 */
export function getSeries(r: Reader, ctx: CalcCtx, sym: string, tf: MsTf, min: number): SeriesGet {
  const inst = ctx.instrument(sym);
  if (!inst) { r.error(sym ? `Unknown instrument “${sym.slice(0, 20)}”.` : 'Choose an instrument.'); return { kind: 'error' }; }
  if (!inst.candles) { r.error(`${sym} has no candle history in this app (quotes only) — candle-based calculations are unavailable for it.`); return { kind: 'error' }; }
  const s = ctx.series(sym, tf);
  const source = seriesSource(sym, s, ctx.now);
  r.row({ label: 'Candles', value: `${sym} · ${MS_TF[tf].label}`, unit: s.status === 'LOADING' ? 'loading' : `${s.closed.length} closed` });
  if (s.status === 'LOADING') return { kind: 'pending', why: `Loading closed ${MS_TF[tf].label} candles for ${sym}…`, source };
  if (s.status === 'UNAVAILABLE' || s.status === 'INVALID') { r.error(`${sym} ${MS_TF[tf].label} candles are ${s.status}: ${(s.reason ?? 'no reason given').replace(/\.+$/, '')}. Nothing is computed from substitute data.`); return { kind: 'error' }; }
  if (s.closed.length < min) { r.error(`Insufficient history: ${s.closed.length} closed ${MS_TF[tf].label} candles, ${min} required for these settings. The value is not computed.`); return { kind: 'error' }; }
  const warnings: string[] = [];
  if (s.status === 'STALE') warnings.push(`STALE: ${s.reason ?? 'the newest closed candle is old'} — the result describes old data.`);
  if (s.refreshFailed) warnings.push(`The latest refresh failed (${s.refreshFailed}); candles received earlier are used.`);
  if (s.gaps) warnings.push(`${s.gaps} gap(s) between consecutive candles (market closures included).`);
  if (s.rejected) warnings.push(`${s.rejected} provider row(s) failed validation and were dropped (never repaired).`);
  if (s.derived) warnings.push(`2H is built from closed 1H candles (${s.derived.rule}).`);
  return { kind: 'ok', candles: s.closed, series: s, source, warnings };
}

/** Series the calculation needs for the current values (drives loading). */
export const needsSymTf = (v: Values, when: (v: Values) => boolean = () => true) => (v.sym && isTf(v.tf ?? '') && when(v) ? [{ symbol: v.sym, tf: v.tf as MsTf }] : []);
