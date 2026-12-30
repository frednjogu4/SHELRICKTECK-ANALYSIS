/*
 * System health: one row per component, each from a fact the page can see.
 * Nothing is simulated: a component that cannot be observed from this
 * surface is NOT AVAILABLE, a broker that is not connected is OFFLINE, and
 * order execution follows the release policy (disabled in this build).
 */
import type { BrokerFacts, FeedStatus, HealthItem, HealthState, ProbeResult, ScanFacts } from './types.ts';

export interface ProbeRecord { readonly last: ProbeResult | null; readonly lastOkAt: number | null; readonly lastError: string; readonly lastErrorAt: number | null }
export const EMPTY_PROBE: ProbeRecord = { last: null, lastOkAt: null, lastError: '', lastErrorAt: null };

export function recordProbe(prev: ProbeRecord, r: ProbeResult, now: number, valid = (value: ProbeResult) => value.ok): ProbeRecord {
  return valid(r) ? { last: r, lastOkAt: now, lastError: prev.lastError, lastErrorAt: prev.lastErrorAt }
    : { last: r, lastOkAt: prev.lastOkAt, lastError: r.error || (r.ok ? 'Invalid response payload' : 'HTTP ' + r.status), lastErrorAt: now };
}

export interface AnalysisFacts { readonly lastOkAt: number | null; readonly ok: number; readonly failed: number; readonly lastError: string; readonly source: string; readonly lastDataAt?: number | null; readonly lastDataSource?: string; readonly lastDataStale?: boolean; readonly lastFreshAt?: number | null; readonly lastFreshSource?: string; readonly lastEngineError?: string; readonly engineErrors?: number }
export interface BriefFacts { readonly at: number | null; readonly h1: number }

export interface HealthInput {
  readonly now: number;
  readonly hosted: boolean;
  readonly buildId: string | null;
  readonly frontendErrors: readonly string[];
  readonly api: ProbeRecord;
  readonly sniper: ProbeRecord;
  readonly feed: FeedStatus;
  readonly analyses: AnalysisFacts;
  readonly scan: ScanFacts;
  readonly broker: BrokerFacts;
  readonly brief: BriefFacts;
  readonly operating?: ProbeRecord;
  /** Bodies of GET /api/market/providers and /api/market/instruments (unknown until probed). */
  readonly marketProviders?: unknown;
  readonly marketInstruments?: unknown;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {});
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const componentState = (value: unknown): HealthState => value === 'HEALTHY' ? 'OPERATIONAL' : value === 'DISABLED' ? 'DISABLED' : value === 'DISCONNECTED' ? 'OFFLINE' : value === 'UNAVAILABLE' || value === 'INVALID_DATA' ? 'DOWN' : 'DEGRADED';

export function llmEngines(body: unknown): string {
  const e = obj(obj(body).engines);
  const on = Object.entries(e).filter(([, v]) => v === true).map(([k]) => k);
  return on.length ? on.join(', ') + ' key configured' : 'no language-model key configured';
}

export function buildHealth(i: HealthInput): HealthItem[] {
  const items: HealthItem[] = [];
  const add = (id: string, label: string, group: HealthItem['group'], state: HealthState, detail: string, heartbeatAt: number | null, lastError = '', latencyMs: number | null = null) =>
    items.push({ id, label, group, state, detail, heartbeatAt, lastError, latencyMs });

  /* Frontend: this page rendered; errors caught by the Command Centre's error boundary are listed. */
  add('frontend', 'Frontend', 'analysis', i.frontendErrors.length ? 'DEGRADED' : 'OPERATIONAL',
    'Command Centre rendered' + (i.buildId ? ' · build ' + i.buildId.slice(0, 12) : ''), i.now, i.frontendErrors[i.frontendErrors.length - 1] ?? '');

  /* Backend API: GET /api/health, timed. */
  const api = i.api.last;
  const body = obj(api?.body);
  const runtime = typeof body.runtime === 'string' ? body.runtime : '';
  add('api', 'Backend API', 'analysis', !api ? 'CHECKING' : api.ok && body.ok !== false ? 'OPERATIONAL' : 'DOWN',
    !api ? 'First check pending' : api.ok ? '/api/health answered' + (runtime ? ' · ' + runtime : '') : '/api/health failed (' + (api.error || 'HTTP ' + api.status) + ')',
    i.api.lastOkAt, i.api.lastError, api ? Math.round(api.ms) : null);

  /* Candle history (market data engine): the timeframe analyses this page has read. */
  const a = i.analyses;
  const total = a.ok + a.failed;
  const recent = a.lastOkAt !== null && i.now - a.lastOkAt <= 10 * 60_000;
  add('candles', 'Market data feed (candles)', 'analysis',
    !total ? 'CHECKING' : !a.ok ? 'DOWN' : a.failed > a.ok || !recent ? 'DEGRADED' : 'OPERATIONAL',
    !total ? 'No candle history read yet' : a.ok + ' of ' + total + ' timeframe reads succeeded' + (a.source ? ' · ' + a.source : ''), a.lastOkAt, a.lastError);

  /* Price WebSocket: the public Deriv tick stream (src/marketdata.js). */
  const f = i.feed;
  const tickFresh = f.lastTickAt > 0 && i.now - f.lastTickAt <= 30_000;
  const ws: HealthState = f.status === 'live' ? (tickFresh ? 'OPERATIONAL' : 'DEGRADED')
    : f.status === 'connecting' || f.status === 'reconnecting' || f.status === 'stale' ? 'DEGRADED'
    : f.status === 'disabled' ? 'DISABLED' : f.status === 'idle' ? 'CHECKING' : 'DOWN';
  add('websocket', 'WebSocket (live prices)', 'analysis', ws,
    ({ live: tickFresh ? 'Deriv public tick stream · ticks arriving' : 'Connected · no tick in the last 30 s', connecting: 'Connecting…', reconnecting: 'Reconnecting with back-off', stale: 'Open but no valid tick in 30 s', unavailable: 'Could not open the public price socket', stopped: 'Stopped', disabled: 'Public data disabled by policy', idle: 'Not started yet' } as Record<string, string>)[f.status] ?? f.status,
    f.lastTickAt || null, ws === 'DOWN' || ws === 'DEGRADED' ? f.detail : '');

  /* Signal engine: the existing multi-timeframe scan (scanSignalsPreferred). A completed scan whose
     markets were closed/stale is DEGRADED, not DOWN; DOWN needs a hard failure with no verified scan ever. */
  const s = i.scan;
  const stampOk = (v?: number): number | null => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= i.now ? v : null;
  const scanLive = stampOk(s.lastAt);
  const scanOkAt = stampOk(s.lastOkAt) ?? (!s.failed && scanLive !== null ? scanLive : null);
  const scanFailAt = stampOk(s.lastFailAt);
  const scanFreshOk = scanOkAt !== null && i.now - scanOkAt <= 5 * 60_000;
  const scanHardLatest = scanFailAt !== null && (scanOkAt === null || scanFailAt > scanOkAt);
  const sigState: HealthState = scanHardLatest && scanOkAt === null && !s.busy ? 'DOWN'
    : scanFreshOk ? (scanHardLatest ? 'DEGRADED' : 'OPERATIONAL')
    : scanOkAt !== null || s.failed || s.lastAt ? 'DEGRADED' : 'CHECKING';
  add('signals', 'Signal engine', 'analysis', sigState,
    sigState === 'DOWN' ? 'No scan has returned a verified reading; latest attempt failed (service unavailable or busy)'
    : sigState === 'OPERATIONAL' ? 'Multi-timeframe scan (M1/M5/H1)' + (s.busy ? ' · scanning now' : '')
    : sigState === 'CHECKING' ? (s.busy ? 'First scan in progress' : 'Waiting for the first scan')
    : scanHardLatest ? 'Latest scan attempt failed; previous verified scan ' + (scanOkAt !== null ? 'is still recent' : 'has no fresh reading')
    : !scanOkAt ? 'Scan service answered; no verified reading yet (markets may be closed or stale)'
    : 'Last verified scan is older than 5 minutes',
    scanOkAt ?? scanLive, sigState === 'DOWN' || scanHardLatest ? 'Latest scan attempt failed (service unavailable or busy)' : '');

  /* AI analysis engine: the Command Centre's rule-based synthesis; language-model keys reported by /api/health. */
  add('ai', 'AI analysis engine', 'analysis',
    i.brief.at === null ? 'CHECKING' : i.brief.h1 >= 3 ? 'OPERATIONAL' : 'DEGRADED',
    'Rule-based synthesis in this browser (' + i.brief.h1 + ' H1 analyses)' + (api?.ok ? ' · ' + llmEngines(api.body) : ''), i.brief.at,
    i.brief.at !== null && i.brief.h1 < 3 ? 'Fewer than 3 markets analysed — conclusions withheld' : '');

  /* Database: the durable signal store of the PC app (GET /api/sniper/signals/status). */
  const sn = i.sniper.last;
  const snBody = obj(sn?.body);
  if (i.hosted) add('database', 'Database', 'analysis', 'NOT_AVAILABLE', 'The signal database runs only in the PC app', null);
  else add('database', 'Database', 'analysis', !sn ? 'CHECKING' : sn.ok ? 'OPERATIONAL' : 'DOWN',
    !sn ? 'First check pending' : sn.ok ? 'Durable signal store reachable' : 'Signal store unavailable (' + (typeof snBody.error === 'string' ? snBody.error : sn.error || 'HTTP ' + sn.status) + ')',
    i.sniper.lastOkAt, i.sniper.lastError, sn ? Math.round(sn.ms) : null);

  /* Sniper module: the continuous signal service behind Sniper Entry (its own validation; signals only). */
  if (i.hosted) add('sniper', 'Sniper module', 'analysis', 'NOT_AVAILABLE', 'The continuous Sniper signal service runs in the PC app; Sniper Entry here is a read-only dashboard', null);
  else {
    const cycleAt = fin(snBody.lastCycleCompletedAt) ? (snBody.lastCycleCompletedAt < 1e11 ? snBody.lastCycleCompletedAt * 1000 : snBody.lastCycleCompletedAt) : null;
    const phase = typeof snBody.phase === 'string' ? snBody.phase : '';
    add('sniper', 'Sniper module', 'analysis', !sn ? 'CHECKING' : !sn.ok ? 'DOWN' : cycleAt !== null && i.now - cycleAt > 15 * 60_000 ? 'DEGRADED' : 'OPERATIONAL',
      !sn ? 'First check pending' : sn.ok ? 'Signal service ' + (phase || 'reachable') + (fin(snBody.cycle) ? ' · cycle ' + snBody.cycle : '') + ' · signals only, execution off' : 'Signal service unavailable',
      cycleAt ?? i.sniper.lastOkAt, i.sniper.lastError, sn ? Math.round(sn.ms) : null);
  }

  const op = i.operating?.last, opBody = obj(op?.body), ai = obj(obj(opBody.components).ai);
  if (i.hosted) add('ai-brain', 'AI Brain', 'analysis', 'NOT_AVAILABLE', 'Hosted copies do not run the local AI Brain; no model is inferred.', null);
  else if (!op) add('ai-brain', 'AI Brain', 'analysis', 'CHECKING', 'No operating AI evidence yet.', null);
  else if (!op.ok || opBody.schema !== 'aurum-operating-mode-v1') add('ai-brain', 'AI Brain', 'analysis', 'DOWN', 'Operating AI evidence unavailable.', i.operating?.lastOkAt ?? null, i.operating?.lastError || '');
  else { const status = typeof ai.status === 'string' ? ai.status : ''; const state = componentState(status); add('ai-brain', 'AI Brain', 'analysis', state, typeof ai.explanation === 'string' ? ai.explanation : typeof ai.code === 'string' ? ai.code : 'Operating AI dependency evidence is incomplete.', fin(ai.lastSuccessAt) ? ai.lastSuccessAt : i.operating?.lastOkAt ?? null, typeof ai.code === 'string' ? ai.code : '', op.ms); }

  if (!i.hosted && op?.ok && opBody.schema === 'aurum-operating-mode-v1') {
    const component = (id: string, label: string, group: HealthItem['group'], raw: unknown) => { const v = obj(raw), state = componentState(v.status); const detail = typeof v.explanation === 'string' ? v.explanation : typeof v.code === 'string' ? v.code : 'No verified component evidence.'; add(id, label, group, state, detail, fin(v.lastSuccessAt) ? v.lastSuccessAt : null, typeof v.code === 'string' ? v.code : '', op.ms); };
    const components = obj(opBody.components), mt5 = obj(opBody.mt5Diagnostics);
    for (const [key, label] of [['market', 'AI market data'], ['structure', 'AI market structure'], ['modelA', 'AI Model A'], ['modelB', 'AI Model B'], ['orderBook', 'AI order book'], ['funding', 'AI funding'], ['derivatives', 'AI derivatives']] as const) component('ai-' + key, label, 'analysis', components[key]);
    for (const [key, label] of [['scanner', 'AI market scanner'], ['database', 'AI intelligence database'], ['api', 'AI intelligence API'], ['indicators', 'AI indicators'], ['worker', 'AI signal worker']] as const) if (components[key]) component('ai-' + key, label, 'analysis', components[key]);
    for (const [key, label] of [['gateway', 'MT5 gateway'], ['process', 'MT5 process'], ['heartbeat', 'MT5 heartbeat'], ['account', 'MT5 account'], ['server', 'MT5 server'], ['terminal', 'MT5 terminal'], ['identity', 'MT5 identity'], ['binding', 'MT5 account binding']] as const) component('mt5-' + key, label, 'execution', mt5[key]);
  }

  /* ----- broker execution connectivity (separate from analysis) ----- */
  const b = i.broker;
  if (b.hosted) {
    add('exness', 'Exness connection', 'execution', 'NOT_AVAILABLE', 'Exness / MT5 is PC-local only; nothing is sent to the cloud', null);
    add('mt5', 'MT5 bridge', 'execution', 'NOT_AVAILABLE', 'The MT5 bridge runs only on the PC', null);
  } else {
    const ex: HealthState = b.broker === 'CONNECTED' ? 'OPERATIONAL' : b.broker === 'STALE' ? 'DEGRADED' : b.broker === 'ERROR' ? 'DOWN' : b.broker === 'CONNECTING' ? 'DEGRADED' : 'OFFLINE';
    add('exness', 'Exness connection', 'execution', ex,
      b.broker === 'CONNECTED' ? 'Verified account snapshot · ' + (b.mode ? b.mode.toUpperCase() : 'mode unknown') : b.broker === 'STALE' ? 'Account snapshot is stale' : b.broker === 'ERROR' ? 'Account snapshot failed' : 'Not connected',
      b.snapshotAt !== null ? (b.snapshotAt < 1e11 ? b.snapshotAt * 1000 : b.snapshotAt) : null, b.broker === 'ERROR' ? 'Snapshot request failed' : '');
    const t: HealthState = b.transport === 'CONNECTED' ? 'OPERATIONAL' : b.transport === 'CONNECTING' ? 'DEGRADED' : b.transport === 'ERROR' ? 'DOWN' : 'OFFLINE';
    add('mt5', 'MT5 bridge', 'execution', t, b.transport === 'CONNECTED' ? 'Local bridge socket open' : b.transport === 'CONNECTING' ? 'Connecting…' : b.transport === 'ERROR' ? 'Bridge socket error' : 'Not connected', null, b.transport === 'ERROR' ? 'Bridge socket error' : '');
  }
  add('execution', 'Order execution', 'execution', b.execution === 'UNAVAILABLE' ? 'DISABLED' : 'CHECKING',
    b.execution === 'UNAVAILABLE' ? 'Disabled by the release policy' + (b.releaseCode ? ' (' + b.releaseCode + ')' : '') + '. This page has no order path.' : 'Governed by the release policy', null);

  /* Market-data providers and catalogue coverage: the server's own evidence
     (GET /api/market/providers + /instruments). A provider is CONNECTED only
     after a real request succeeded there; a configured key alone is not. */
  items.push(...marketProviderItems(i.marketProviders, i.now));
  items.push(...marketCoverageItems(i.marketInstruments, i.now));
  return items;
}

/** One row per market-data provider, from the health evidence in GET
 * /api/market/providers. Unknown/absent bodies yield no rows (the page
 * simply has not probed the market-data service yet). */
export function marketProviderItems(body: unknown, _now: number): HealthItem[] {
  const list = Array.isArray(obj(body).providers) ? (obj(body).providers as unknown[]) : [];
  const items: HealthItem[] = [];
  for (const raw of list) {
    const p = obj(raw);
    const id = typeof p.id === 'string' ? p.id : '';
    if (!id) continue;
    const name = typeof p.name === 'string' && p.name ? p.name : id;
    const h = obj(p.health);
    const state = typeof h.state === 'string' ? h.state : '';
    const lastOk = fin(h.lastOkAt) ? h.lastOkAt : fin(h.lastDataOkAt) ? h.lastDataOkAt : null;
    const latency = fin(h.latencyMs) ? Math.round(h.latencyMs) : null;
    const failures = fin(h.failures) && h.failures > 0 ? ` · ${h.failures} consecutive failures` : '';
    const tfs = Array.isArray(p.timeframes) && p.timeframes.length ? ` · ${p.timeframes.join(', ')}` : '';
    let mapped: HealthState;
    let detail: string;
    let lastError = typeof h.lastError === 'string' ? h.lastError : '';
    switch (state) {
      case 'CONNECTED': mapped = 'OPERATIONAL'; detail = `Answered real requests${tfs}`; break;
      case 'DEGRADED': mapped = 'DEGRADED'; detail = `Worked before; latest request failed${failures}`; break;
      case 'RATE_LIMITED': mapped = 'DEGRADED'; detail = `Rate-limited${fin(h.retryAfterMs) ? ` · retry in ${Math.ceil(h.retryAfterMs / 1000)} s` : ''}${failures}`; break;
      case 'AUTH_FAILED': mapped = 'DOWN'; detail = 'Refused the configured credentials'; break;
      case 'UNAVAILABLE': mapped = 'DOWN'; detail = `Unreachable on recent requests${failures}`; break;
      case 'NOT_CHECKED': mapped = 'CHECKING'; detail = `Configured · no request yet${tfs}`; break;
      case 'NOT_CONFIGURED': mapped = 'DISABLED'; detail = 'Not configured on this server' + (p.requires_key === false ? '' : ' · needs a server-side key'); break;
      default: mapped = 'DISABLED'; detail = typeof p.notes === 'string' ? p.notes.slice(0, 140) : 'Not a data provider on this surface'; lastError = ''; break;
    }
    items.push({ id: 'md:' + id, label: name, group: 'analysis', state: mapped, detail, heartbeatAt: lastOk, lastError, latencyMs: latency });
  }
  return items;
}

/** Canonical refresh cadence + candle periods mirrored from
 * server/lib/marketdata/timeframes.js (MD_REFRESH_MS / MD_TIMEFRAMES). */
const MD_REFRESH_MS: Readonly<Record<string, number>> = { M1: 10_000, M5: 15_000, M15: 30_000, M30: 45_000, H1: 90_000, H4: 240_000, D1: 600_000 };
const MD_TF_SEC: Readonly<Record<string, number>> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };

/** Catalogue coverage + stale-series warnings from GET /api/market/instruments.
 * A series is stale when the validator marked it STALE, or its last complete
 * candle is older than two full candle periods plus the refresh cadence
 * (plus a minute's grace) — i.e. at least one whole candle close was missed. */
export function marketCoverageItems(body: unknown, now: number): HealthItem[] {
  const list = Array.isArray(obj(body).instruments) ? (obj(body).instruments as unknown[]) : null;
  if (!list) return [{ id: 'md-coverage', label: 'Market data coverage', group: 'analysis', state: 'CHECKING', detail: 'No catalogue read yet', heartbeatAt: null, lastError: '', latencyMs: null }];
  let live = 0, listed = 0, unverified = 0, unavailable = 0, unconfigured = 0;
  const stale: string[] = [];
  for (const raw of list) {
    const inst = obj(raw);
    const sym = typeof inst.symbol === 'string' && inst.symbol ? inst.symbol : '?';
    const sup = typeof inst.support_status === 'string' ? inst.support_status : '';
    if (sup === 'LIVE') live++;
    else if (sup === 'LISTED_NOT_TESTED' || sup === 'LISTED') listed++;
    else if (sup === 'UNVERIFIED') unverified++;
    else if (sup === 'NO_CONFIGURED_PROVIDER') unconfigured++;
    else unavailable++;
    const stamps = Array.isArray(inst.last_quality) ? inst.last_quality : [];
    for (const qraw of stamps) {
      const q = obj(qraw);
      const tf = typeof q.timeframe === 'string' ? q.timeframe : '';
      const lastComplete = fin(q.last_complete_timestamp) ? q.last_complete_timestamp : null;
      const overdue = lastComplete !== null && now - lastComplete > (MD_TF_SEC[tf] ?? 3600) * 2000 + (MD_REFRESH_MS[tf] ?? 600_000) + 60_000;
      if (q.quality_status === 'STALE' || overdue) stale.push(sym + ' ' + tf);
    }
  }
  const state: HealthState = live > 0 ? (unavailable > 0 || stale.length ? 'DEGRADED' : 'OPERATIONAL') : listed > 0 ? 'DEGRADED' : 'DOWN';
  const coverage: HealthItem = {
    id: 'md-coverage', label: 'Market data coverage', group: 'analysis', state,
    detail: `${live} of ${list.length} instruments LIVE · ${listed} listed, not yet tested · ${unverified} unverified · ${unavailable} unavailable · ${unconfigured} with no configured provider`,
    heartbeatAt: null, lastError: '', latencyMs: null
  };
  const staleItem: HealthItem = {
    id: 'md-stale', label: 'Stale series', group: 'analysis', state: stale.length ? 'DEGRADED' : 'OPERATIONAL',
    detail: stale.length ? `${stale.length} series stale (validator flag or missed candle closes): ${stale.slice(0, 4).join(', ')}${stale.length > 4 ? '…' : ''}` : 'No stale series reported',
    heartbeatAt: null, lastError: '', latencyMs: null
  };
  return [coverage, staleItem];
}

export const HEALTH_LABEL: Readonly<Record<HealthState, string>> = {
  OPERATIONAL: 'Operational', DEGRADED: 'Degraded', DOWN: 'Down', OFFLINE: 'Not connected', CHECKING: 'Checking…', NOT_AVAILABLE: 'Not available here', DISABLED: 'Disabled'
};
export const HEALTH_TONE: Readonly<Record<HealthState, 'good' | 'warn' | 'bad' | 'muted'>> = {
  OPERATIONAL: 'good', DEGRADED: 'warn', DOWN: 'bad', OFFLINE: 'muted', CHECKING: 'muted', NOT_AVAILABLE: 'muted', DISABLED: 'muted'
};
