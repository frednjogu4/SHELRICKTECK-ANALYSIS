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
  return items;
}

export const HEALTH_LABEL: Readonly<Record<HealthState, string>> = {
  OPERATIONAL: 'Operational', DEGRADED: 'Degraded', DOWN: 'Down', OFFLINE: 'Not connected', CHECKING: 'Checking…', NOT_AVAILABLE: 'Not available here', DISABLED: 'Disabled'
};
export const HEALTH_TONE: Readonly<Record<HealthState, 'good' | 'warn' | 'bad' | 'muted'>> = {
  OPERATIONAL: 'good', DEGRADED: 'warn', DOWN: 'bad', OFFLINE: 'muted', CHECKING: 'muted', NOT_AVAILABLE: 'muted', DISABLED: 'muted'
};
