/* Market Execution: independent, public-safe evidence. This module never opens a feed, broker or order path. */
import { projectBuildIdentity } from '../../server/lib/buildidentitymodel.js';
import { PLATFORM_TTL_MS, validPlatformStatus } from '../../server/lib/platformcontract.js';
import { RELEASE_POLICY } from '../../server/lib/releasepolicy.js';
import type { ProbeRecord } from './health.ts';
import type { BrokerFacts, FeedStatus, LiveQuote, ScanFacts } from './types.ts';

export type IntegrityStatus = 'VERIFIED' | 'UNVERIFIED' | 'AVAILABLE' | 'UNAVAILABLE' | 'DISABLED' | 'DEGRADED' | 'ERROR';
export const STATUS_DEFINITIONS: Readonly<Record<IntegrityStatus, string>> = {
  VERIFIED: 'Independently observed and checked.', UNVERIFIED: 'No sufficient evidence yet.',
  AVAILABLE: 'Permitted or supported; not proof of delivery.', UNAVAILABLE: 'Not reachable or not supported here.',
  DISABLED: 'Explicitly off by policy.', DEGRADED: 'Partial, stale or incomplete evidence.', ERROR: 'A check failed or returned invalid evidence.'
};
export interface IntegrityValue { readonly state: IntegrityStatus; readonly detail: string }
export interface IntegrityPermissions {
  readonly mode: string; readonly modeValue: IntegrityValue; readonly inspection: IntegrityValue; readonly research: IntegrityValue;
  readonly execution: IntegrityValue; readonly transactions: IntegrityValue; readonly automated: IntegrityValue;
}
export interface ExecutionEvidence {
  readonly market: { readonly overall: IntegrityValue; readonly provider: IntegrityValue; readonly freshness: IntegrityValue; readonly activeProvider: string | null; readonly lastUpdate: number | null };
  readonly analysis: { readonly overall: IntegrityValue; readonly scan: IntegrityValue; readonly lastScan: number | null; readonly lastOk: number | null };
  readonly application: { readonly overall: IntegrityValue; readonly frontend: IntegrityValue; readonly api: IntegrityValue; readonly broker: IntegrityValue; readonly database: IntegrityValue; readonly lastHealth: number | null; readonly lastDatabase: number | null };
  readonly deployment: { readonly overall: IntegrityValue; readonly identity: IntegrityValue; readonly verification: IntegrityValue; readonly buildId: string | null; readonly buildSha: string | null; readonly buildShaSource: string | null; readonly deploymentSha: string | null; readonly lastVerification: number | null };
  readonly permissions: IntegrityPermissions;
}
export interface MarketAnalysisEvidence {
  lastOkAt: number | null; ok: number; failed: number; lastError: string; source: string;
  lastDataAt?: number | null; lastDataSource?: string; lastDataStale?: boolean;
  lastFreshAt?: number | null; lastFreshSource?: string; lastEngineError?: string; engineErrors?: number;
  lastFailureAt?: number | null; lastFailureKind?: 'ENGINE' | 'UPSTREAM' | '';
}
export interface ExecutionInput {
  readonly now: number; readonly hosted: boolean; readonly expectedRuntime?: string;
  readonly pageBuildId: string | null; readonly api: ProbeRecord; readonly platform: ProbeRecord; readonly manifest: ProbeRecord; readonly database?: ProbeRecord;
  readonly feed: FeedStatus; readonly quotes: readonly LiveQuote[]; readonly analyses: MarketAnalysisEvidence;
  readonly scan: ScanFacts; readonly broker: BrokerFacts; readonly frontendErrors: readonly string[];
  readonly lastDeploymentVerification: number | null;
}

const state = (value: IntegrityStatus, detail: string): IntegrityValue => ({ state: value, detail });
const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const text = (v: unknown, max = 120): string => typeof v === 'string' ? v.trim().slice(0, max) : '';
const positive = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
const stamp = (v: unknown): number | null => { const n = positive(v); return n !== null && n <= 8.64e15 ? n : null; };
const fullSha = (v: unknown): string | null => typeof v === 'string' && /^[a-f0-9]{40}$/i.test(v) ? v.toLowerCase() : null;
const shortSha = (v: unknown): string | null => typeof v === 'string' && /^[a-f0-9]{7,40}$/i.test(v) ? v.toLowerCase() : null;
const buildId = (v: unknown): string | null => typeof v === 'string' && /^(?:b[0-9a-f]{12}|v2-[0-9a-f]{16})$/.test(v) ? v : null;
const runtimes = new Set(['local', 'cloudflare-readonly', 'render-readonly', 'v2-research']);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function apiHealthy(body: unknown): boolean {
  const b = obj(body);
  return b.ok === true && typeof b.runtime === 'string' && runtimes.has(b.runtime);
}
export function platformHealthy(body: unknown, expectedRuntime?: string, now = Date.now()): boolean {
  if (!isRecord(body) || !validPlatformStatus(body, now)) return false;
  return !expectedRuntime || body.runtime === expectedRuntime;
}
export function manifestHealthy(body: unknown): boolean { return projectBuildIdentity(body).status === 'AVAILABLE'; }

function failed(r: ProbeRecord, missing: string): IntegrityValue | null {
  if (!r.last) return state('UNVERIFIED', missing);
  if (r.last.ok) return null;
  return r.last.status > 0 ? state('ERROR', 'Request failed (HTTP ' + r.last.status + ').' + (r.last.error ? ' ' + text(r.last.error) : ''))
    : state('UNAVAILABLE', 'The request could not reach this application endpoint.');
}
function lastSuccess(r: ProbeRecord): number | null { return stamp(r.lastOkAt); }
function apiLastSuccess(r: ProbeRecord): number | null {
  const last = r.last;
  if (!last) return null;
  if (last.ok && apiHealthy(last.body)) return lastSuccess(r);
  if (r.lastErrorAt !== null && r.lastOkAt !== null && r.lastOkAt < r.lastErrorAt) return lastSuccess(r);
  return null;
}

function apiStatus(i: ExecutionInput): IntegrityValue {
  const f = failed(i.api, 'No API health response yet.'); if (f) return f;
  if (!apiHealthy(i.api.last?.body)) return state('ERROR', 'The endpoint did not return valid application health evidence. HTTP success alone is not a health or provider check.');
  const runtime = text(obj(i.api.last?.body).runtime);
  const last = apiLastSuccess(i.api);
  if (last !== null && i.now - last > 120_000) return state('DEGRADED', 'The last valid API health check is older than 2 minutes.');
  return state('VERIFIED', '/api/health returned ok: true · ' + runtime + '. This is not market-data or broker evidence.');
}

function providerName(value: unknown): string | null {
  const s = text(value, 160).toLowerCase();
  if (!s || s === 'unavailable' || /fixture|synthetic|simulat|sample|demo candles/.test(s)) return null;
  if (s.includes('deriv')) return 'Deriv public';
  if (s.includes('exness') || s.includes('mt5')) return 'Exness MT5';
  if (s.includes('yahoo')) return 'Yahoo Finance';
  return null;
}
function providerFromQuote(q: LiveQuote): string | null {
  if (q.source === 'deriv') return 'Deriv public';
  if (q.source === 'mt5') return 'Exness MT5';
  return providerName(q.sourceLabel ?? q.source);
}
function latestEngineFailure(a: MarketAnalysisEvidence): boolean {
  if (a.lastFailureKind) return a.lastFailureKind === 'ENGINE';
  return !!(a.lastEngineError ? !a.lastError || a.lastError === a.lastEngineError : a.engineErrors && !a.lastError);
}
function latestUpstreamFailure(a: MarketAnalysisEvidence): boolean {
  return a.lastFailureKind === 'UPSTREAM' || (a.failed > 0 && !latestEngineFailure(a) && a.lastFailureAt !== null && a.lastFailureAt !== undefined);
}

function marketStatus(i: ExecutionInput): ExecutionEvidence['market'] {
  const quotes = i.quotes.filter(q => positive(q.price) !== null && stamp(q.at) !== null && q.at <= i.now);
  const quote = quotes.sort((a, b) => b.at - a.at)[0] ?? null;
  const tickValue = stamp(i.feed.lastTickAt), tick = tickValue !== null && tickValue <= i.now ? tickValue : null;
  const dataValue = stamp(i.analyses.lastDataAt), data = dataValue !== null && dataValue <= i.now ? dataValue : null;
  const freshValue = stamp(i.analyses.lastFreshAt), freshData = freshValue !== null && freshValue <= i.now ? freshValue : (i.analyses.lastDataStale === true ? null : data);
  const dataSource = providerName(i.analyses.lastDataSource || i.analyses.source);
  const freshSource = providerName(i.analyses.lastFreshSource || i.analyses.lastDataSource || i.analyses.source);
  const events = [{ at: quote?.at ?? null, provider: quote ? providerFromQuote(quote) : null }, { at: tick, provider: tick !== null ? 'Deriv public' : null }, { at: data, provider: dataSource }]
    .filter((e): e is { at: number; provider: string | null } => e.at !== null && e.at <= i.now).sort((a, b) => b.at - a.at);
  const latest = events[0] ?? null;
  const latestProvider = events.find(e => e.provider !== null)?.provider ?? null;
  const status = i.feed.status.toLowerCase();
  const currentCandle = freshData !== null && i.now - freshData <= 10 * 60_000 && freshSource !== null;
  const staleCandle = data !== null && !currentCandle && (i.analyses.lastDataStale === true || i.now - data > 10 * 60_000);
  const liveQuote = quote !== null && i.now - quote.at <= 60_000;
  const tickFresh = tick !== null && i.now - tick <= 30_000;
  let provider: IntegrityValue, freshness: IntegrityValue;
  if (liveQuote || tickFresh) {
    provider = (quote && liveQuote && !providerFromQuote(quote) && !tickFresh) ? state('UNVERIFIED', 'A quote was observed without verified provider provenance.') : state('AVAILABLE', 'A public or broker quote was observed; this does not verify broker integration.');
  } else if (latestUpstreamFailure(i.analyses)) provider = state('UNAVAILABLE', 'The latest market-data request failed; previous data does not prove current availability.');
  else if (currentCandle) provider = state('AVAILABLE', 'A candle request delivered validated market history.');
  else if (status === 'disabled') provider = state('DISABLED', 'Public market data is disabled by policy.');
  else if (status === 'error') provider = state('ERROR', 'The price feed reported an error.');
  else if (status === 'unavailable' || status === 'stopped') provider = state('UNAVAILABLE', 'The price feed is not reachable or is stopped.');
  else if (i.analyses.failed > 0 && data === null && latestEngineFailure(i.analyses)) provider = state('UNVERIFIED', 'An engine failure does not prove provider unavailability; no independent market payload was observed.');
  else if (i.analyses.failed > 0 && data === null) provider = state('UNAVAILABLE', 'No market-data request has delivered usable evidence.');
  else if (data !== null || tick !== null || quote) provider = state('DEGRADED', 'Previous market data exists, but current provider availability is unverified.');
  else if (status === 'reconnecting' || status === 'stale') provider = state('DEGRADED', 'The feed is reconnecting or has stopped delivering current data.');
  else provider = state('UNVERIFIED', 'No validated market payload observed; an API response is not provider evidence.');

  if (liveQuote) freshness = state('VERIFIED', 'A market quote was observed within the last 60 seconds.');
  else if (tickFresh) freshness = state('VERIFIED', 'A valid public tick was received within the last 30 seconds.');
  else if (staleCandle || (quote && !currentCandle) || (tick !== null && !currentCandle)) freshness = state('DEGRADED', 'Stale market data: no fresh quote was observed' + (staleCandle ? ' and candle evidence is stale or old.' : '.'));
  else if (currentCandle) freshness = state('AVAILABLE', 'Current candle history was observed; a live quote is still unverified' + (quote || tick !== null ? ' and previous live data is stale.' : '.'));
  else if (status === 'stale' || status === 'reconnecting') freshness = state('DEGRADED', 'Stale market data: the feed is reconnecting or has stopped updating.');
  else if (status === 'error') freshness = state('ERROR', 'The feed failed; no current market data was observed.');
  else if (status === 'unavailable' || status === 'stopped' || (i.analyses.failed > 0 && !latestEngineFailure(i.analyses) && data === null)) freshness = state('UNAVAILABLE', 'No current market data has been delivered.');
  else freshness = state('UNVERIFIED', 'No market-data timestamp has been independently observed.');

  let overall: IntegrityValue;
  if (provider.state === 'DISABLED' || provider.state === 'ERROR' || provider.state === 'UNAVAILABLE') overall = provider;
  else if (freshness.state === 'DEGRADED') overall = freshness;
  else if (freshness.state === 'VERIFIED' && provider.state === 'UNVERIFIED') overall = state('DEGRADED', 'Fresh data was observed, but its provider provenance is unverified.');
  else if (freshness.state === 'VERIFIED') overall = state('VERIFIED', 'Market data was delivered and its timestamp was checked.');
  else if (freshness.state === 'AVAILABLE') overall = state('AVAILABLE', 'Candle history was delivered; no live quote has been verified.');
  else overall = state('UNVERIFIED', 'No market-data delivery has been independently verified.');
  return { overall, provider, freshness, activeProvider: latestProvider, lastUpdate: latest?.at ?? null };
}

function engineStatus(i: ExecutionInput): ExecutionEvidence['analysis'] {
  let overall: IntegrityValue;
  if (latestEngineFailure(i.analyses)) overall = state('ERROR', 'The analytical engine explicitly failed on supplied data.' + (i.analyses.lastEngineError ? ' ' + text(i.analyses.lastEngineError) : ''));
  else if (i.analyses.ok > 0 && i.analyses.lastOkAt !== null && i.analyses.lastOkAt <= i.now) {
    overall = i.now - i.analyses.lastOkAt > 10 * 60_000 ? state('DEGRADED', 'The engine has not returned a recent analytical result.')
      : state('VERIFIED', 'The timeframe engine returned a computed result. This does not imply live data or execution.');
  } else overall = state('UNVERIFIED', i.analyses.failed > 0 ? 'No analytical result: market inputs could not be read; engine failure is not inferred.' : 'No analytical result observed yet.');
  /* Scan outcome, kept honest in both directions:
     - a completed scan whose markets were closed/stale (service answered, no verified reading) is DEGRADED, never ERROR;
     - a hard failure (service unreachable/busy) is ERROR only when no scan has ever returned a verified reading;
     - a recent verified scan keeps the card VERIFIED/DEGRADED through a transient failure instead of flickering to ERROR. */
  const now = i.now;
  const scanAt = stamp(i.scan.lastAt);
  const last = scanAt !== null && scanAt <= now ? scanAt : null;
  let okAt = stamp(i.scan.lastOkAt);
  if (okAt === null && !i.scan.failed && last !== null) okAt = last; /* legacy producer: a completed non-failed scan had readings */
  if (okAt !== null && okAt > now) okAt = null;
  let failAt = stamp(i.scan.lastFailAt);
  if (failAt !== null && failAt > now) failAt = null;
  const freshOk = okAt !== null && now - okAt <= 5 * 60_000;
  let scan: IntegrityValue;
  if (i.scan.busy) {
    scan = freshOk && (failAt === null || okAt === null || failAt <= okAt)
      ? state('VERIFIED', 'A scan is in progress; the last completed scan returned verified readings.')
      : freshOk ? state('DEGRADED', 'A scan is in progress; the previous attempt failed and the last verified scan is still recent.')
      : state('UNVERIFIED', 'A scan is in progress; no new result yet.');
  } else if (failAt !== null && (okAt === null || failAt > okAt)) {
    scan = freshOk ? state('DEGRADED', 'The latest scan attempt failed (service unavailable or busy); the previous verified scan is still recent.')
      : okAt !== null ? state('DEGRADED', 'No verified scan reading recently; the latest attempt failed. Market-data freshness is shown separately.')
      : state('ERROR', 'No scan has returned a verified reading and the latest attempt failed (service unavailable or busy).');
  } else if (okAt !== null) {
    scan = now - okAt > 5 * 60_000
      ? state('DEGRADED', 'The last scan with verified readings is older than 5 minutes.' + (i.scan.failed ? ' The latest completed scan returned no verified reading.' : ''))
      : state('VERIFIED', 'A market scan completed with verified readings; this is not broker execution.');
  } else if (i.scan.failed || last !== null) {
    scan = state('DEGRADED', 'The scan service answered, but no market has returned a verified reading yet; markets may be closed or stale. This is not an engine failure.');
  } else scan = state('UNVERIFIED', 'No scan has completed with a valid timestamp yet.');
  return { overall, scan, lastScan: last, lastOk: okAt };
}

function brokerStatus(i: ExecutionInput): IntegrityValue {
  const b = i.broker;
  if (i.hosted || b.hosted) return state('UNAVAILABLE', 'Broker integration is PC-local; no private broker session is available on the public cloud.');
  if (b.broker === 'DISABLED' || b.transport === 'DISABLED') return state('DISABLED', 'Broker integration is disabled on this surface.');
  if (b.broker === 'ERROR' || b.transport === 'ERROR') return state('ERROR', 'Broker diagnostics reported an error.');
  if (b.broker === 'STALE') return state('DEGRADED', 'The broker account snapshot is stale; connection is not verified.');
  if (b.broker === 'CONNECTED') return state('VERIFIED', 'A fresh, identity-verified broker account snapshot was observed; it does not authorize execution.');
  if (b.broker === 'UNAVAILABLE' || b.transport === 'UNAVAILABLE' || b.broker === 'DISCONNECTED') return state('UNAVAILABLE', 'No broker integration has been observed.');
  if (b.transport === 'CONNECTED') return state('UNVERIFIED', 'A bridge socket is open; broker identity and account availability are unverified.');
  return state('UNVERIFIED', 'No broker account or integration evidence observed.');
}

function shaAgrees(a: string | null, b: string | null): boolean { return !!a && !!b && (a.startsWith(b) || b.startsWith(a)); }
function deploymentStatus(i: ExecutionInput): ExecutionEvidence['deployment'] {
  const mf = failed(i.manifest, 'No build manifest has been checked yet.');
  const pf = failed(i.platform, 'No platform deployment diagnostic has been checked yet.');
  const manifest = projectBuildIdentity(i.manifest.last?.ok ? i.manifest.last.body : null), platformRelease = projectBuildIdentity(i.platform.last?.ok ? obj(i.platform.last.body).release : null), apiRelease = projectBuildIdentity(i.api.last?.ok && apiHealthy(i.api.last.body) ? obj(i.api.last.body).release : null);
  const page = buildId(i.pageBuildId);
  const id = manifest.status === 'AVAILABLE' ? manifest.id : platformRelease.status === 'AVAILABLE' ? platformRelease.id : apiRelease.status === 'AVAILABLE' ? apiRelease.id : page;
  const release = manifest.status === 'AVAILABLE' ? manifest : platformRelease.status === 'AVAILABLE' ? platformRelease : apiRelease;
  const sha = release.status === 'AVAILABLE' ? shortSha(release.git) : null;
  const shaSource = sha ? (release === manifest ? 'Build manifest' : release === platformRelease ? 'Platform diagnostics' : 'API health') : null;
  const deploymentSha = fullSha(i.platform.last?.ok ? obj(i.platform.last.body).deploymentSha : null) ?? fullSha(i.manifest.last?.ok ? obj(i.manifest.last.body).deploymentSha : null) ?? fullSha(i.api.last?.ok && apiHealthy(i.api.last.body) ? obj(i.api.last.body).deploymentSha : null);
  let identity: IntegrityValue;
  if (mf && mf.state !== 'UNVERIFIED') identity = mf;
  else if (i.manifest.last?.ok && manifest.status !== 'AVAILABLE') identity = state('ERROR', 'The build manifest returned invalid or incomplete release identity.');
  else if (manifest.status !== 'AVAILABLE') identity = state('UNVERIFIED', 'No valid build manifest has supplied a source SHA.');
  else if (!page) identity = state('UNVERIFIED', 'The manifest supplies a SHA; this development page has no stamped build to compare.');
  else if (manifest.id !== page) identity = state('ERROR', 'The running page build ID does not match the build manifest. Refresh or investigate the deployment.');
  else identity = state('VERIFIED', 'The page build ID and same-origin manifest agree. This is not by itself proof of a remote deployment.');

  let verification: IntegrityValue;
  const p = obj(i.platform.last?.body), observed = stamp(p.observedAt);
  if (pf && pf.state !== 'UNVERIFIED') verification = pf;
  else if (i.platform.last?.ok && !isRecord(i.platform.last.body)) verification = state('ERROR', 'The platform response did not contain valid diagnostics.');
  else if (i.platform.last?.ok && (!observed || !validPlatformStatus(p, observed))) verification = state('ERROR', 'The platform response failed the read-only diagnostics contract.');
  else if (i.platform.last?.ok && i.expectedRuntime && p.runtime !== i.expectedRuntime) verification = state('ERROR', 'The platform runtime does not match this surface.');
  else if (i.platform.last?.ok && observed !== null && (observed > i.now || i.now - observed > PLATFORM_TTL_MS)) verification = state('DEGRADED', 'The platform diagnostic is stale; a current deployment verification is unavailable.');
  else if (identity.state === 'ERROR') verification = state('ERROR', 'Build identity failed; deployment verification cannot be inferred.');
  else if (!deploymentSha) verification = state('UNVERIFIED', 'No full deployment SHA was reported. A local build match is not remote deployment verification.');
  else if (manifest.status === 'AVAILABLE' && (!sha || !shaAgrees(deploymentSha, sha) || (platformRelease.status === 'AVAILABLE' && (platformRelease.id !== manifest.id || !shaAgrees(platformRelease.git, deploymentSha) || !shaAgrees(platformRelease.git, manifest.git))))) verification = state('ERROR', 'Deployment SHA or release identity disagrees with the observed build.');
  else if (identity.state !== 'VERIFIED' || platformRelease.status !== 'AVAILABLE') verification = state('UNVERIFIED', 'A matching page, manifest and platform release are required for deployment verification.');
  else verification = state('VERIFIED', 'Page, same-origin manifest, platform release and full deployment SHA agree.');
  const overall = verification.state === 'VERIFIED' ? verification : identity.state === 'ERROR' || verification.state === 'ERROR' ? state('ERROR', identity.state === 'ERROR' ? identity.detail : verification.detail)
    : verification.state === 'UNAVAILABLE' || verification.state === 'DEGRADED' ? verification : identity.state === 'UNAVAILABLE' ? identity : state('UNVERIFIED', verification.state === 'UNVERIFIED' ? verification.detail : identity.detail);
  return { overall, identity, verification, buildId: id, buildSha: sha, buildShaSource: shaSource, deploymentSha, lastVerification: stamp(i.lastDeploymentVerification) };
}

function databaseStatus(i: ExecutionInput): IntegrityValue {
  const d = i.database;
  if (i.hosted) return state('UNAVAILABLE', 'The durable signal database runs only in the PC app; it is not probed from the cloud.');
  if (!d || !d.last) return state('UNVERIFIED', 'The signal database has not been checked yet on this surface.');
  return d.last.ok
    ? state('VERIFIED', 'The durable signal store answered a timed probe (/api/sniper/signals/status).')
    : state('ERROR', 'The durable signal store probe failed (' + (d.lastError || d.last.error || 'HTTP ' + d.last.status) + ').');
}

export function executionStatus(i: ExecutionInput): ExecutionEvidence {
  const market = marketStatus(i), analysis = engineStatus(i), api = apiStatus(i), broker = brokerStatus(i);
  const frontend = i.frontendErrors.length ? state('ERROR', 'A Command Centre panel reported a rendering error.') : state('VERIFIED', 'The Command Centre rendered without a reported application error.');
  const application = frontend.state === 'ERROR' ? frontend : api.state === 'ERROR' || api.state === 'UNAVAILABLE' || api.state === 'DEGRADED' ? api
    : api.state === 'UNVERIFIED' ? state('UNVERIFIED', 'The page rendered, but backend application health has not been independently checked.') : state('VERIFIED', 'The page rendered and the backend health check returned valid evidence.');
  const policyReadOnly = RELEASE_POLICY.mode === 'ANALYSIS_ONLY' && RELEASE_POLICY.executionAvailable === false
    && RELEASE_POLICY.automaticEntries === false && RELEASE_POLICY.automaticClosures === false && RELEASE_POLICY.realExecution === false;
  const permissions: IntegrityPermissions = {
    mode: policyReadOnly ? 'READ-ONLY' : 'UNVERIFIED',
    modeValue: state(policyReadOnly ? 'VERIFIED' : 'UNVERIFIED', policyReadOnly
      ? 'READ-ONLY is active: the code-owned release policy (ANALYSIS_ONLY) disables broker execution, financial transactions and automated order placement on this surface.'
      : 'The release policy could not be verified as ANALYSIS_ONLY here; no execution authority is inferred.'),
    inspection: state(RELEASE_POLICY.mode === 'ANALYSIS_ONLY' ? 'AVAILABLE' : 'UNVERIFIED', 'Analytical market inspection is permitted by the read-only release policy; it is not live-data evidence.'),
    research: state(RELEASE_POLICY.mode === 'ANALYSIS_ONLY' ? 'AVAILABLE' : 'UNVERIFIED', 'Historical research is permitted by the read-only release policy; it is not a broker capability.'),
    execution: state(RELEASE_POLICY.executionAvailable === false && RELEASE_POLICY.realExecution === false ? 'DISABLED' : 'UNVERIFIED', 'Broker execution is disabled by the code-owned release policy.'),
    transactions: state(RELEASE_POLICY.executionAvailable === false && RELEASE_POLICY.realExecution === false ? 'DISABLED' : 'UNVERIFIED', 'Financial transactions are disabled; no transaction controls are exposed here.'),
    automated: state(RELEASE_POLICY.automaticEntries === false && RELEASE_POLICY.automaticClosures === false ? 'DISABLED' : 'UNVERIFIED', 'Automated order placement, entries and closures are disabled by policy.')
  };
  return { market, analysis, application: { overall: application, frontend, api, broker, database: databaseStatus(i), lastHealth: apiLastSuccess(i.api), lastDatabase: i.database ? lastSuccess(i.database) : null }, deployment: deploymentStatus(i), permissions };
}
