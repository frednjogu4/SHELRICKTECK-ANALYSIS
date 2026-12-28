import { safeText } from '../../server/lib/bridgediagnostics.js';
import type { BrowserContext } from './types.ts';

interface DeskObservation {
  readonly inst?: { readonly appSymbol?: string | null } | null;
  readonly cfg?: { readonly symbol?: string | null; readonly tf?: string | null } | null;
  readonly series?: {
    readonly status?: string | null; readonly bars?: readonly { readonly t?: number | null }[] | null;
    readonly fetchedAt?: number | null; readonly rejected?: number | null; readonly lastCloseEnd?: number | null;
    readonly error?: unknown; readonly note?: unknown;
  } | null;
}
interface CommandObservation {
  readonly symbol?: string | null; readonly tf?: string | null; readonly state?: string | null;
  readonly bars?: readonly { readonly t?: number | null }[] | null; readonly detail?: unknown;
  readonly analysis?: { readonly status?: string | null; readonly fetchedAtMs?: number | null; readonly analysedAt?: number | null; readonly timeframe?: string | null; readonly detail?: unknown; readonly snapshot?: { readonly fetchedAtMs?: number | null } | null } | null;
}
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
const seconds = (value: unknown): number | null => { const n = number(value); return n === null ? null : Math.floor(n / 1000); };
const error = (value: unknown): string => safeText(value ?? '', []).slice(0, 160);

/** Browser facts only. Desk candle opens and closes are seconds; Command chart points and fetches are milliseconds. */
export function chartContext(desk?: DeskObservation | null, command?: CommandObservation | null): Pick<BrowserContext, 'chart' | 'timestamps'> {
  const s = desk?.series;
  if (s && s.status !== 'IDLE' && s.status !== 'LOADING' && s.status !== 'QUEUED') {
    const close = number(s.lastCloseEnd);
    return {
      chart: { symbol: desk?.inst?.appSymbol || desk?.cfg?.symbol || null, timeframe: desk?.cfg?.tf || null, status: s.status || null, candleCount: s.bars?.length ?? null, lastCandleAt: number(s.bars?.at(-1)?.t), fetchedAt: number(s.fetchedAt), rejected: typeof s.rejected === 'number' && Number.isFinite(s.rejected) && s.rejected >= 0 ? s.rejected : null, error: error(s.error || s.note) },
      timestamps: close === null ? [] : [{ id: 'chart-last-close', value: close, unit: 'seconds' }]
    };
  }
  if (command && command.state !== 'idle' && command.state !== 'loading') {
    const c = command, a = c.analysis;
    const state = c.state === 'unsupported' || a?.status === 'UNAVAILABLE' ? 'UNAVAILABLE' : a?.status === 'STALE' ? 'STALE' : c.state === 'ready' ? 'OK' : 'ERROR';
    /* W1 uses D1 analysis for the Command Centre's panel, not as the W1 chart's fetch or close time. */
    const sameTimeframe = c.tf !== 'W1';
    const fetched = sameTimeframe ? number(a?.fetchedAtMs ?? a?.snapshot?.fetchedAtMs) : null;
    const close = sameTimeframe ? seconds(a?.analysedAt) : null;
    return {
      chart: { symbol: c.symbol || null, timeframe: c.tf || null, status: state, candleCount: c.bars?.length ?? null, lastCandleAt: seconds(c.bars?.at(-1)?.t), fetchedAt: fetched, rejected: null, error: error(c.detail || a?.detail) },
      timestamps: close === null ? [] : [{ id: 'chart-last-close', value: close, unit: 'seconds' }]
    };
  }
  return { chart: null, timestamps: [] };
}
