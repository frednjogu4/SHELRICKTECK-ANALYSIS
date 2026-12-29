/*
 * Browser client for the read-only market-data API (/api/market/*).
 * Same-origin relative URLs only; no provider key ever reaches the browser.
 * Every call resolves to a tagged result (never throws) with a timeout, so a
 * slow or missing provider can never freeze a dashboard panel.
 */
import { localFetch } from '../localfetch.js';

export type QualityStatus = 'VALID' | 'PENDING' | 'STALE' | 'INCOMPLETE' | 'INVALID' | 'PROVIDER_UNAVAILABLE' | 'MARKET_CLOSED' | 'UNSUPPORTED';
export type Timeframe = 'M1' | 'M5' | 'M15' | 'H1' | 'H4' | 'D1';
export const TIMEFRAMES: readonly Timeframe[] = ['M1', 'M5', 'M15', 'H1', 'H4', 'D1'];
export type ApiErrorKind = 'NETWORK' | 'TIMEOUT' | 'RATE_LIMITED' | 'UNAUTHORISED' | 'NOT_AVAILABLE_HERE' | 'BAD_REQUEST' | 'NOT_FOUND' | 'SERVER' | 'BAD_RESPONSE';
export type ApiResult<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly error: ApiErrorKind; readonly status: number | null; readonly detail: string };

export interface ProviderHealth {
  readonly id: string; readonly name: string; readonly configured: boolean; readonly state: string;
  readonly lastOkAt: number | null; readonly lastDataOkAt: number | null; readonly lastErrorAt: number | null; readonly lastError: string | null;
  readonly latencyMs: number | null; readonly failures: number; readonly retryAfterMs: number | null;
}
export interface ProviderInfo {
  readonly id: string; readonly name: string; readonly kind: string; readonly role: string; readonly requires_key: boolean; readonly configured: boolean;
  readonly timeframes: readonly Timeframe[]; readonly candles: boolean; readonly quote: boolean; readonly news: boolean;
  readonly notes?: string | null; readonly health: ProviderHealth | null;
}
export interface ProvidersResponse {
  readonly environment: string;
  readonly config: { readonly ok: boolean; readonly problems: readonly { variable: string; problem: string }[]; readonly keys: Readonly<Record<string, string>>; readonly primary: string; readonly fallback: string | null };
  readonly providers: readonly ProviderInfo[];
}
export interface TimeframeState { readonly timeframe: Timeframe; readonly offered: boolean; readonly state: string; readonly at: number | null; readonly detail: string | null }
export interface CandidateView {
  readonly provider: string; readonly provider_symbol: string; readonly exchange: string | null; readonly identity: string; readonly status: string;
  readonly verification: { status: string; checked_at: number; error: string | null } | null; readonly timeframes: readonly TimeframeState[];
}
export interface InstrumentView {
  readonly symbol: string; readonly canonical_symbol: string; readonly name: string; readonly asset_class: string; readonly note: string | null;
  readonly support_status: string; readonly timeframes: readonly { timeframe: Timeframe; providers: readonly string[]; live_confirmed: boolean }[];
  readonly providers: readonly CandidateView[];
  readonly last_quality: readonly { timeframe: Timeframe; provider: string | null; quality_status: QualityStatus; checked_at: number | null }[];
}
export interface InstrumentsResponse {
  readonly environment: string; readonly generated_at: number;
  readonly groups: readonly { id: string; label: string; asset_class: string; symbols?: readonly string[] }[];
  readonly instruments: readonly InstrumentView[];
  readonly verification: { started: boolean; reason?: string; checked?: number } | null;
}
export interface Candle {
  readonly symbol: string; readonly timeframe: Timeframe; readonly provider: string; readonly timestamp: number;
  readonly open: number; readonly high: number; readonly low: number; readonly close: number; readonly volume: number | null;
  readonly is_complete: boolean; readonly quality_status: QualityStatus;
}
export interface CandlesResponse {
  readonly symbol: string; readonly timeframe: Timeframe; readonly provider: string | null; readonly quality_status: QualityStatus;
  readonly reasons: readonly { code: string; detail: string }[]; readonly candles: readonly Candle[]; readonly last_complete_timestamp: number | null;
  readonly fallback: { from: string; to: string; reason: string } | null; readonly retrieved_at: number;
}
export interface QuoteResponse { readonly symbol: string; readonly provider: string | null; readonly price: number | null; readonly timestamp?: number; readonly quality_status: QualityStatus; readonly reason: string | null }
export interface DataQualityResponse {
  readonly records: readonly { symbol: string; timeframe: Timeframe; provider: string | null; quality_status: QualityStatus; reasons: readonly string[]; checked_at: number | null; fallback_used: boolean }[];
  readonly fallbacks: readonly { at: number; symbol: string; timeframe: Timeframe; from: string; to: string; accepted: boolean }[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** GET a same-origin JSON resource with a hard timeout; never throws. */
export async function getJson<T>(path: string, { timeoutMs = 15_000, signal }: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<ApiResult<T>> {
  if (!path.startsWith('/api/')) return { ok: false, error: 'BAD_REQUEST', status: null, detail: 'Only same-origin API paths are allowed.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await localFetch(path, { method: 'GET', signal: controller.signal, headers: { accept: 'application/json' } });
    let body: unknown = null;
    try { body = await res.json(); } catch { body = null; }
    if (res.ok) return isObject(body) ? { ok: true, data: body as T } : { ok: false, error: 'BAD_RESPONSE', status: res.status, detail: 'The server answer could not be read.' };
    const detail = isObject(body) && typeof body.detail === 'string' ? body.detail.slice(0, 200) : isObject(body) && typeof body.error === 'string' ? body.error : 'HTTP ' + res.status;
    const error: ApiErrorKind = res.status === 429 ? 'RATE_LIMITED' : res.status === 401 || res.status === 403 ? 'UNAUTHORISED' : res.status === 404 ? 'NOT_FOUND' : res.status === 501 ? 'NOT_AVAILABLE_HERE' : res.status >= 400 && res.status < 500 ? 'BAD_REQUEST' : 'SERVER';
    return { ok: false, error, status: res.status, detail };
  } catch {
    return controller.signal.aborted && !signal?.aborted ? { ok: false, error: 'TIMEOUT', status: null, detail: 'The server did not answer in time.' } : { ok: false, error: 'NETWORK', status: null, detail: 'The server could not be reached.' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

const qs = (params: Record<string, string | number | null | undefined>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? '?' + s : '';
};

export const marketDataApi = {
  providers: (signal?: AbortSignal) => getJson<ProvidersResponse>('/api/market/providers', signal ? { signal } : {}),
  health: (check = false, signal?: AbortSignal) => getJson<{ providers: readonly ProviderHealth[]; note: string }>('/api/market/providers/health' + (check ? '?check=1' : ''), { timeoutMs: 30_000, ...(signal ? { signal } : {}) }),
  instruments: (assetClass?: string, verify = false, signal?: AbortSignal) => getJson<InstrumentsResponse>('/api/market/instruments' + qs({ asset_class: assetClass ?? null, verify: verify ? 1 : null }), { timeoutMs: verify ? 90_000 : 15_000, ...(signal ? { signal } : {}) }),
  instrument: (symbol: string, signal?: AbortSignal) => getJson<InstrumentView>('/api/market/instruments/' + encodeURIComponent(symbol), signal ? { signal } : {}),
  candles: (o: { symbol: string; timeframe: Timeframe; limit?: number; provider?: string }, signal?: AbortSignal) => getJson<CandlesResponse>('/api/market/candles' + qs({ symbol: o.symbol, timeframe: o.timeframe, limit: o.limit ?? null, provider: o.provider ?? null }), { timeoutMs: 30_000, ...(signal ? { signal } : {}) }),
  quote: (symbol: string, signal?: AbortSignal) => getJson<QuoteResponse>('/api/market/quote' + qs({ symbol }), signal ? { signal } : {}),
  timeframes: (signal?: AbortSignal) => getJson<{ timeframes: readonly { timeframe: Timeframe; seconds: number; aliases: readonly string[] }[] }>('/api/market/timeframes', signal ? { signal } : {}),
  dataQuality: (signal?: AbortSignal) => getJson<DataQualityResponse>('/api/market/data-quality', signal ? { signal } : {})
} as const;

/** Plain-language label for a data-quality state. */
export function qualityLabel(q: QualityStatus | string | null | undefined): string {
  switch (q) {
    case 'VALID': return 'Valid';
    case 'PENDING': return 'Waiting for a closed candle';
    case 'STALE': return 'Stale';
    case 'INCOMPLETE': return 'Incomplete';
    case 'INVALID': return 'Invalid data';
    case 'PROVIDER_UNAVAILABLE': return 'Provider unavailable';
    case 'MARKET_CLOSED': return 'Market closed';
    case 'UNSUPPORTED': return 'Not supported';
    default: return 'Unknown';
  }
}
