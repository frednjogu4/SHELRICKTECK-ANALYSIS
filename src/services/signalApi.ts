/*
 * Browser client for the canonical signal service (/api/signals*).
 * One result shape for every dashboard. Read-only: the service never places,
 * changes or closes an order. `confidence.score` is a rule-agreement share,
 * never a probability, and is labelled that way wherever it is shown.
 */
import { getJson, type ApiResult, type QualityStatus, type Timeframe } from './marketDataApi.ts';

export type SignalState = 'BUY' | 'SELL' | 'WAIT' | 'NO_SIGNAL' | 'DATA_UNAVAILABLE' | 'STALE_DATA' | 'PROVIDER_ERROR' | 'UNSUPPORTED' | 'ANALYSIS_ERROR';
export interface SignalEvidence { readonly rule: string; readonly vote: 'bullish' | 'bearish' | 'neutral'; readonly detail: string; readonly value?: number | string | null }
export interface CanonicalSignal {
  readonly market: string; readonly canonical_symbol: string; readonly asset_class: string; readonly timeframe: Timeframe;
  readonly state: SignalState; readonly direction: 'BUY' | 'SELL' | 'WAIT' | null;
  readonly strategy_id: string; readonly strategy_version: string;
  readonly provider: string | null; readonly quality: QualityStatus | null;
  readonly last_candle: { timestamp: number; close: number } | number | null; readonly analysis_time: number;
  readonly explanation: string; readonly evidence: readonly SignalEvidence[];
  readonly indicators: Readonly<Record<string, unknown>> | null;
  readonly confidence: { score: number | null; basis: string; is_probability: false } | null;
  readonly levels?: { support: readonly { price: number; distance_atr: number | null }[]; resistance: readonly { price: number; distance_atr: number | null }[] };
  readonly fallback?: { from: string; to: string } | null; readonly market_closed?: boolean;
}
export interface SignalStatus {
  readonly engine: string; readonly environment: string; readonly runtime?: string;
  readonly strategy: { id: string; name: string; version: string; rules: readonly string[]; decision: string };
  readonly last_run_at: number | null; readonly results_by_state: Readonly<Record<SignalState, number>>;
  readonly storage: { kind: string; persistent: boolean; note: string }; readonly confidence_note: string;
}

export const signalApi = {
  analyze: (symbol: string, timeframe: Timeframe, signal?: AbortSignal): Promise<ApiResult<{ signals: readonly CanonicalSignal[] }>> =>
    getJson('/api/signals?symbol=' + encodeURIComponent(symbol) + '&timeframe=' + timeframe, { timeoutMs: 40_000, ...(signal ? { signal } : {}) }),
  analyzeMany: (symbols: readonly string[], timeframe: Timeframe, signal?: AbortSignal): Promise<ApiResult<{ signals: readonly CanonicalSignal[] }>> =>
    getJson('/api/signals?symbols=' + symbols.slice(0, 10).map(encodeURIComponent).join(',') + '&timeframe=' + timeframe, { timeoutMs: 60_000, ...(signal ? { signal } : {}) }),
  latest: (signal?: AbortSignal): Promise<ApiResult<{ signals: readonly CanonicalSignal[] }>> => getJson('/api/signals', signal ? { signal } : {}),
  history: (limit = 50, signal?: AbortSignal): Promise<ApiResult<{ signals: readonly CanonicalSignal[]; storage: string }>> =>
    getJson('/api/signals/history?source=canonical&limit=' + Math.max(1, Math.min(500, limit)), signal ? { signal } : {}),
  status: (signal?: AbortSignal): Promise<ApiResult<SignalStatus>> => getJson('/api/signals/status', signal ? { signal } : {})
} as const;

/** Plain-language label; BUY/SELL are technical readings, not instructions. */
export function signalLabel(s: SignalState): string {
  switch (s) {
    case 'BUY': return 'Bullish reading';
    case 'SELL': return 'Bearish reading';
    case 'WAIT': return 'Wait';
    case 'NO_SIGNAL': return 'No signal';
    case 'DATA_UNAVAILABLE': return 'Data unavailable';
    case 'STALE_DATA': return 'Stale data';
    case 'PROVIDER_ERROR': return 'Provider error · data unavailable';
    case 'UNSUPPORTED': return 'Unsupported · data unavailable';
    case 'ANALYSIS_ERROR': return 'Analysis error';
  }
}
