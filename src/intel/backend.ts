/*
 * Market Intelligence backend contract (Increment 2).
 *
 * The Intelligence Centre renders ONLY verified responses from /api/intel/* and
 * /api/platform/status. This module validates those responses, converts their
 * ISO data-source timestamps to epoch ms, and classifies every loading,
 * unavailable, stale, provider-error and unsupported-service state explicitly.
 * Nothing here estimates, fills in or invents a value; no control can place,
 * modify or close an order.
 */
export type IntelState =
  | 'IDLE' | 'LOADING' | 'AVAILABLE' | 'UNAVAILABLE'
  | 'STALE' | 'INVALID_DATA' | 'PROVIDER_ERROR' | 'UNSUPPORTED_MARKET'
  | 'UNSUPPORTED_SERVICE' | 'API_ERROR';
export type Freshness = 'FRESH' | 'STALE' | 'UNKNOWN';

export interface Loadable<T> {
  readonly state: IntelState;
  readonly body: T | null;
  readonly error: string | null;
  /** Epoch ms of the underlying data source (candle close, analysedAt, generatedAt). */
  readonly sourceAt: number | null;
  /** Epoch ms when this browser received the verified response. */
  readonly fetchedAt: number | null;
  readonly stale: boolean;
}

export type JsonObj = Readonly<Record<string, unknown>>;
export type BackendAnalysis = JsonObj;
export type BackendRegistry = JsonObj;
export type BackendOverview = JsonObj;
export type BackendHistory = JsonObj;
export type BackendResearch = JsonObj;
export type BackendScanner = JsonObj;

export interface BuildIdentity {
  readonly deployedSha: string | null;
  readonly buildId: string | null;
  readonly version: string | null;
  readonly builtAt: string | null;
  readonly runtime: string | null;
  readonly releaseStatus: 'AVAILABLE' | 'UNAVAILABLE';
  readonly source: string;
  readonly observedAt: number;
}

export interface BackendSnap {
  readonly mode: 'checking' | 'server' | 'worker-static' | 'unavailable';
  readonly runtime: string | null;
  readonly unsupportedRoutes: readonly string[];
  readonly timeframe: string;
  readonly researchHorizon: number;
  readonly registryCategory: string | null;
  readonly registryAvailable: 'true' | 'false' | null;
  readonly registry: Loadable<BackendRegistry>;
  readonly overview: Loadable<BackendOverview>;
  readonly analysis: Loadable<BackendAnalysis>;
  readonly history: Loadable<BackendHistory>;
  readonly research: Loadable<BackendResearch>;
  readonly scanner: Loadable<BackendScanner>;
  readonly build: BuildIdentity | null;
  readonly lastSourceAt: number | null;
}

export const EMPTY_BACKEND: BackendSnap = {
  mode: 'checking', runtime: null, unsupportedRoutes: [], timeframe: '1H', researchHorizon: 12,
  registryCategory: null, registryAvailable: null,
  registry: idle(), overview: idle(), analysis: idle(), history: idle(), research: idle(), scanner: idle(),
  build: null, lastSourceAt: null
};
export function idle<T>(): Loadable<T> {
  return { state: 'IDLE', body: null, error: null, sourceAt: null, fetchedAt: null, stale: false };
}
export const loading = <T>(prev: Loadable<T>): Loadable<T> =>
  ({ state: 'LOADING', body: prev.body, error: null, sourceAt: prev.sourceAt, fetchedAt: prev.fetchedAt, stale: prev.stale });

export const obj = (v: unknown): JsonObj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as JsonObj : null);
export const arr = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const bool = (v: unknown): boolean => v === true;

const SHA_RE = /^[a-f0-9]{7,40}$/i;

/** Parse an ISO timestamp from a verified response; never guess a date from a missing or bad value. */
export function isoMs(v: unknown): number | null {
  if (typeof v !== 'string' || v.length < 10 || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) && t > 0 ? t : null;
}

/** Every verified backend body carries ANALYSIS_ONLY with all execution flags false. */
export function readOnlyOk(v: unknown): boolean {
  const o = obj(v);
  return !!o && o.mode === 'ANALYSIS_ONLY' && o.executionAvailable === false
    && o.automaticEntries === false && o.automaticClosures === false && o.realExecution === false;
}

export function freshnessOf(sourceAt: number | null, now: number, maxAgeMs: number): Freshness {
  if (!sourceAt || sourceAt <= 0) return 'UNKNOWN';
  return now - sourceAt > maxAgeMs ? 'STALE' : 'FRESH';
}

/** Source timestamp of a verified response: prefer the underlying data time over the request time. */
export function sourceTimeOf(body: JsonObj): number | null {
  for (const key of ['analysedAt', 'generatedAt', 'lastSuccessfulUpdate', 'fetchedAt', 'observedAt', 'asOf']) {
    const t = isoMs(body[key]);
    if (t) return t;
  }
  return null;
}

export interface InterpretOpts {
  readonly now: number;
  readonly maxAgeMs: number;
  readonly sourceAt?: number | null;
  readonly supported?: boolean;
}
export interface Interpreted<T> { readonly loadable: Loadable<T>; readonly unsupported?: boolean }

/** Map an HTTP result to an explicit UI state, never a guessed value. */
export function interpret<T>(status: number, payload: unknown, opts: InterpretOpts): Interpreted<T> {
  const o = obj(payload);
  const at = opts.sourceAt ?? (o ? sourceTimeOf(o) : null);
  const fetchedAt = opts.now;
  const code = str(o?.error);
  const detail = str(o?.detail) || str(o?.reason);
  const base = { body: o as T | null, sourceAt: at, fetchedAt };
  if (status === 501 || code === 'unsupported_service' || code === 'cloudflare_route_not_migrated' || opts.supported === false) {
    return { loadable: { ...base, state: 'UNSUPPORTED_SERVICE', body: null, error: detail || 'This service is not available in this runtime.', stale: false }, unsupported: true };
  }
  if (!o || !readOnlyOk(o)) {
    return { loadable: { ...base, state: 'API_ERROR', body: null, error: 'Response failed the read-only contract check (HTTP ' + status + ').', stale: false } };
  }
  if (status >= 400) {
    const state: IntelState = status === 404 || code === 'instrument_unknown' || code === 'instrument_unavailable' ? 'UNSUPPORTED_MARKET'
      : status === 429 || status >= 500 ? 'API_ERROR' : 'UNAVAILABLE';
    return { loadable: { ...base, state, body: null, error: detail || code || 'HTTP ' + status, stale: false } };
  }
  const reasons = arr(o.reasons).map(str);
  const frames = arr(o.timeframes).map(obj).filter((x): x is JsonObj => !!x);
  const primaryTf = str(o.analysisTimeframe) || str(o.timeframe);
  const hasProviderError = reasons.includes('PROVIDER_ERROR') || reasons.includes('PROVIDER_TIMEOUT') || frames.some((f) => (!primaryTf || str(f.timeframe) === primaryTf || str(f.canonicalTimeframe) === primaryTf) && ['PROVIDER_ERROR', 'PROVIDER_TIMEOUT'].includes(str(f.reason)));
  const staleFlag = bool(o.stale) || str(o.signalClassification) === 'STALE' || reasons.includes('DATA_STALE')
    || (opts.maxAgeMs > 0 && freshnessOf(at, opts.now, opts.maxAgeMs) === 'STALE');
  const invalid = str(o.signalClassification) === 'INVALID_DATA' || str(o.classification) === 'INVALID_DATA';
  const unavailable = str(o.classification) === 'UNAVAILABLE' || reasons.includes('LOW_COVERAGE');
  const state: IntelState = invalid ? 'INVALID_DATA' : hasProviderError ? 'PROVIDER_ERROR' : unavailable ? 'UNAVAILABLE' : staleFlag ? 'STALE' : 'AVAILABLE';
  const msg = invalid ? (arr(o.reasons).map(str)[0] || 'The provider returned invalid candle data; nothing was inferred.')
    : unavailable ? (arr(o.reasons).map(str)[0] || arr(o.explanation).map(str)[0] || 'No verified data for this market.')
    : hasProviderError ? 'The provider did not return usable data; sensitive details suppressed.'
      : staleFlag ? 'The newest verified data source is older than the freshness limit.' : '';
  return { loadable: { ...base, state, error: msg, stale: staleFlag } };
}

/** Newest closed-candle time across the eight timeframes of a verified analysis, in epoch ms. */
export function analysisSourceAt(body: JsonObj | null): number | null {
  if (!body) return null;
  const own = isoMs(body.analysedAt);
  const closes = arr(body.timeframes).map(obj).map((r) => num(r?.lastClosedTime)).filter((v): v is number => v !== null && v > 0);
  const newestClose = closes.length ? Math.max(...closes) * 1000 : null;
  return own !== null && newestClose !== null ? Math.max(own, newestClose) : own ?? newestClose;
}

/** Build identity from /api/platform/status (and /build.json fallback). Never infers a SHA from a local build. */
export function parseBuildIdentity(statusPayload: unknown, buildJson: unknown, observedAt: number): BuildIdentity | null {
  const st = obj(statusPayload), bj = obj(buildJson);
  if (!st && !bj) return null;
  const release = obj(st?.release) ?? obj(bj);
  const git = str(release?.git);
  const sha = str(st?.deploymentSha);
  const deployedSha = SHA_RE.test(sha) ? sha.toLowerCase() : SHA_RE.test(git) ? git.toLowerCase() : null;
  const id = str(release?.id) || null;
  const version = str(release?.version) || null;
  const builtAt = str(release?.builtAt) || null;
  const runtime = str(st?.runtime) || 'unknown';
  const releaseStatus = deployedSha && release?.status === 'AVAILABLE' ? 'AVAILABLE' : 'UNAVAILABLE';
  return {
    deployedSha, buildId: id, version, builtAt, runtime, releaseStatus,
    source: st ? '/api/platform/status' : '/build.json', observedAt
  };
}

export const STATE_LABEL: Readonly<Record<IntelState, string>> = {
  IDLE: 'Not loaded', LOADING: 'Loading', AVAILABLE: 'Verified', UNAVAILABLE: 'Unavailable',
  STALE: 'Stale data', INVALID_DATA: 'Invalid data', PROVIDER_ERROR: 'Provider error', UNSUPPORTED_MARKET: 'Unsupported market',
  UNSUPPORTED_SERVICE: 'Unsupported service', API_ERROR: 'API error'
};
