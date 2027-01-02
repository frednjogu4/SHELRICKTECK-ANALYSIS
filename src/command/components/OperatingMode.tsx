import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProbeResult } from '../types.ts';

interface Evidence { status: string; detail?: string | null; at?: number | null; code?: string | null; explanation?: string | null; lastSuccessAt?: number | null; lastCheckedAt?: number | null; remediation?: string | null; provider?: string | null; instrument?: string | null; dataTimestamp?: number | null; coverage?: boolean | string[] | null; connection?: string | null; freshness?: string | null }
interface Model { role: string; configured?: boolean; available?: boolean; verified?: boolean; reason?: string | null; model?: string | null; provider?: string | null }
interface OperatingStatus {
  schema: string; runtime: string; main: string; runtimeState: string; systemHealth: string; account: string; revision?: number;
  aiIntelligence?: Evidence; monitoring?: Evidence; mt5?: Evidence; demoExecution?: string; demoExecutionReason?: string | null;
  liveExecution?: string; killSwitch?: boolean | null; operatingState?: string;
  authorization?: { stage?: string; ready?: boolean; reason?: string | null; armed?: boolean; armedAt?: number | null } | null;
  configuration?: Record<string, boolean | number>;
  features?: Record<string, Evidence>; services?: Record<string, Evidence>; models?: Model[]; agents?: Record<string, Evidence>;
  components?: Record<string, Evidence | null>; mt5Diagnostics?: Record<string, Evidence | string | number | null> | null; mode?: string;
  failures?: { service: string; code: string }[]; storage?: { kind?: string; durable?: boolean; error?: string | null };
  accountBinding?: { accountKey?: string; environment?: string; server?: string; currency?: string } | null;
  latestAnalysis?: { symbol?: string; timeframe?: string; at?: number; status?: string; reason?: string | null; dataVerified?: boolean } | null;
  at?: number;
}
const labels: Record<string, string> = { main: 'Main operating mode', marketAnalysis: 'Market analysis', monitoring: 'Monitoring', tradeAdvisor: 'Trade advisor', scout: 'Equity / ETF scout', trend: 'Trend', brain: 'AI brain', risk: 'Risk', size: 'Position size', exit: 'Exit / SL & TP', hunt: 'Opportunity hunt', mt5Connection: 'MT5 connection', demoExecution: 'Demo execution', liveExecution: 'Live / real execution' };
const good = new Set(['ENABLED', 'ACTIVE', 'CONNECTED', 'HEALTHY', 'RUNNING', 'AVAILABLE', 'APPROVED', 'VERIFIED', 'DEMO_READY', 'READY', 'ARMED']);
const bad = new Set(['ERROR', 'HALTED', 'DISCONNECTED', 'BLOCKED', 'UNAVAILABLE', 'FAILED', 'REJECTED']);
const locked = new Set(['LOCKED', 'DISABLED']);
const tone = (s?: string) => !s ? 'muted' : good.has(s) ? 'good' : bad.has(s) ? 'bad' : locked.has(s) ? 'muted' : 'warn';
const title = (s?: string | null) => s ? s.replace(/_/g, ' ') : 'UNVERIFIED';
const code = (s?: string | null) => s ? s.replace(/_/g, ' ') : '';
const evidence = (v: unknown): v is OperatingStatus => !!v && typeof v === 'object' && (v as OperatingStatus).schema === 'aurum-operating-mode-v1';
const stamp = (v?: number | null) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 'UNVERIFIED';
  const ms = v < 1e11 ? v * 1000 : v;
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(ms)) + ' EAT'; }
  catch { return 'UNVERIFIED'; }
};
function Badge({ value }: { value?: string | undefined }) { const s = value || 'UNVERIFIED'; return <span className={'mcc-op-badge tone-' + tone(s)} data-state={s}>{title(s)}</span>; }
function State({ label, value, field }: { label: string; value?: Evidence | undefined; field: string }) {
  return <div className="mcc-op-state" data-operating-field={field}><div><span>{label}</span><Badge value={value?.status} /></div>{value?.detail ? <small>{code(value.detail)}</small> : null}{value?.at ? <small>Observed {stamp(value.at)}</small> : null}</div>;
}

export function OperatingMode({ request, configure, stop, rebind, active, hosted = false }: { request: () => Promise<ProbeResult>; configure?: (main: boolean, revision: number) => Promise<ProbeResult>; stop?: () => Promise<{ ok: boolean; code?: string; detail?: string }>; rebind?: (confirmed: boolean, accountKey?: string) => Promise<ProbeResult>; active: boolean; hosted?: boolean }) {
  const [status, setStatus] = useState<OperatingStatus | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [stopMessage, setStopMessage] = useState('');
  const [stopping, setStopping] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const [configMessage, setConfigMessage] = useState('');
  const [binding, setBinding] = useState(false);
  const [bindConfirmed, setBindConfirmed] = useState<string | null>(null);
  const [bindMessage, setBindMessage] = useState('');
  const pending = useRef(false);
  const load = useCallback(async () => {
    if (pending.current) return;
    pending.current = true; setLoading(true);
    try {
      const res = await request();
      if (res.ok && evidence(res.body)) { setStatus(res.body); setError(''); }
      else { setStatus(null); setError(res.error || 'Operating status unavailable'); }
    } catch { setStatus(null); setError('Operating status unavailable'); }
    finally { pending.current = false; setLoading(false); }
  }, [request]);
  useEffect(() => {
    if (!active) return undefined;
    void load();
    const timer = globalThis.setInterval(() => { void load(); }, 10_000);
    return () => globalThis.clearInterval(timer);
  }, [active, load, retry]);
  const cfg = status?.configuration || {};
  const revision = status?.revision ?? cfg.revision;
  const diagnostics = status?.components || {};
  const mt5 = status?.mt5Diagnostics || {};
  const observedKey = typeof mt5.accountKey === 'string' && /^[a-f0-9]{32}$/.test(mt5.accountKey) ? mt5.accountKey : null;
  const observedServer = typeof mt5.serverName === 'string' && mt5.serverName.trim() && mt5.serverName !== '[REDACTED]' ? mt5.serverName : null;
  const observedAccount = typeof mt5.accountMasked === 'string' && mt5.accountMasked.trim() ? mt5.accountMasked : null;
  const failures = status?.failures || [];
  const isHosted = hosted || status?.runtime === 'hosted-readonly';
  const canBind = status?.killSwitch === false && !!observedKey && !!observedServer && !isHosted;
  useEffect(() => { setBindConfirmed(null); }, [observedKey, observedServer, isHosted, status?.killSwitch]);
  const requestStop = async () => {
    if (!stop || stopping) return;
    setStopping(true);
    try { const result = await stop(); setStopMessage(result.ok ? 'Durable STOP confirmed.' : result.detail || code(result.code) || 'STOP persistence unverified.'); }
    catch { setStopMessage('STOP persistence unverified.'); }
    finally { setStopping(false); void load(); }
  };
  const changeMain = async (enabled: boolean) => {
    if (!configure || !status || configuring || isHosted || status.killSwitch === true || typeof revision !== 'number' || !Number.isInteger(revision)) return;
    setConfiguring(true); setConfigMessage('');
    try {
      const response = await configure(enabled, revision);
      const next = response.body && typeof response.body === 'object' ? (response.body as { status?: unknown }).status : null;
      if (response.ok && evidence(next)) { setStatus(next); setConfigMessage(enabled ? 'Main operating mode enabled on this PC.' : 'Main operating mode disabled on this PC.'); }
      else { setConfigMessage(response.error || 'Operating configuration could not be saved.'); void load(); }
    } catch { setConfigMessage('Operating configuration could not be saved.'); void load(); }
    finally { setConfiguring(false); }
  };
  const requestRebind = async () => {
    if (!rebind || !canBind || !observedKey || bindConfirmed !== observedKey || binding) return;
    setBinding(true); setBindMessage('');
    try { const result = await rebind(true, observedKey); if (result.ok) { const next = result.body && typeof result.body === 'object' ? (result.body as { status?: unknown }).status : null; if (evidence(next)) setStatus(next); setBindMessage('Account binding confirmed on this PC.'); setBindConfirmed(null); void load(); } else setBindMessage(result.error || 'Account binding refused; no automatic rebind occurred.'); }
    catch { setBindMessage('Account binding refused; no automatic rebind occurred.'); }
    finally { setBinding(false); }
  };
  const account = status?.account || 'UNVERIFIED';
  const main = status?.main || 'UNVERIFIED';
  const runtime = status?.operatingState || status?.runtimeState || (isHosted ? 'READ_ONLY' : 'UNVERIFIED');
  const demoDetail = status?.authorization ? (status.authorization.reason ? `${status.authorization.reason} · ${status.authorization.stage}` : 'All authorization steps complete') : status?.demoExecutionReason || (isHosted ? 'HOSTED_READ_ONLY' : null);
  return <section id="mccOperating" className="mcc-operating" aria-labelledby="mccOperatingTitle" data-operating-panel="1" data-runtime={status?.runtime || (isHosted ? 'hosted-readonly' : 'UNVERIFIED') }>
    <header className="mcc-op-head"><div><div className="mcc-op-kicker"><i />OPERATING CONTROL · LOCAL DEMO</div><h2 id="mccOperatingTitle">Main operating mode</h2><p>Live operating evidence is separate from the generic <strong>ANALYSIS_ONLY</strong> release policy. Hosted copies remain read-only.</p></div><div className="mcc-op-head-actions"><Badge value={main} /><button type="button" className="mcc-btn sm mcc-op-main" onClick={() => { void changeMain(status?.configuration?.main !== true); }} disabled={!configure || !status || configuring || isHosted || status?.killSwitch === true || !Number.isInteger(revision)} aria-label={status?.configuration?.main === true ? 'Disable main operating mode' : 'Enable main operating mode'}>{configuring ? 'Saving…' : status?.configuration?.main === true ? 'Disable main' : 'Enable main'}</button><button type="button" className="mcc-btn sm" onClick={() => setRetry(n => n + 1)} disabled={loading} aria-label="Refresh operating status">{loading ? 'Checking…' : 'Refresh status'}</button><button type="button" className="mcc-btn sm mcc-op-stop" onClick={() => { void requestStop(); }} disabled={!stop || stopping || isHosted || status?.killSwitch === true} aria-label="Emergency STOP">{stopping ? 'Stopping…' : status?.killSwitch === true ? 'STOP active' : 'Emergency STOP'}</button></div></header>
    {error ? <p className="mcc-op-error" role="alert" data-operating-error="1"><strong>Operating evidence unavailable.</strong> {error}. No connection or execution is inferred.</p> : null}
    {configMessage ? <p className="mcc-op-note" role="status">{configMessage}</p> : null}
    {stopMessage ? <p className="mcc-op-note" role="status">{stopMessage}</p> : null}
    {bindMessage ? <p className="mcc-op-note" role="status">{bindMessage}</p> : null}
    {status?.killSwitch === true ? <p className="mcc-op-error" role="alert" data-operating-stop="1"><strong>EMERGENCY STOP active.</strong> Runtime is halted; restart does not clear STOP. Explicit owner recovery is required.</p> : null}
    <div className="mcc-op-grid" aria-label="Operating evidence" aria-live="polite">
      <State label="Runtime" field="runtime" value={{ status: runtime, detail: isHosted ? 'HOSTED_READ_ONLY' : status?.runtime === 'local' ? 'LOCAL_SERVICE' : null }} />
      <State label="Execution mode" field="mode" value={{ status: status?.mode || 'SIGNALS_ONLY' }} />
      <State label="AI intelligence" field="ai" value={status?.aiIntelligence} />
      <State label="Monitoring" field="monitoring" value={status?.monitoring} />
      <State label="MT5 / Exness" field="mt5" value={status?.mt5} />
      <State label="Account" field="account" value={{ status: account, detail: status?.accountBinding?.server || (account === 'UNVERIFIED' ? 'FRESH_ACCOUNT_VERIFICATION_REQUIRED' : null) }} />
      <State label="Demo execution" field="demo" value={{ status: status?.demoExecution || (isHosted ? 'BLOCKED' : 'UNVERIFIED'), detail: demoDetail }} />
      <State label="Live / real execution" field="live" value={{ status: status?.liveExecution || 'LOCKED', detail: 'GENERIC_LIVE_EXECUTION_DISABLED' }} />
      <State label="System health" field="health" value={{ status: status?.systemHealth || 'UNVERIFIED', detail: status?.killSwitch === null ? 'KILL_SWITCH_UNVERIFIED' : null }} />
    </div>
    <div className="mcc-op-details" aria-label="AI Brain dependencies and MT5 diagnostics">
      <div><h3>AI Brain dependencies</h3>{([['ai', 'AI Brain health'], ['market', 'Market data'], ['structure', 'Market structure'], ['modelA', 'Model A'], ['modelB', 'Model B'], ['orderBook', 'Order book'], ['funding', 'Funding'], ['derivatives', 'Derivatives'], ['scanner', 'Market scanner'], ['database', 'Intelligence database'], ['api', 'Intelligence API'], ['indicators', 'Indicators'], ['worker', 'Signal worker']] as const).map(([key, label]) => { const item = diagnostics[key]; return <div key={key} className="mcc-op-diagnostic"><State label={label} field={'dependency-'+key} value={item || undefined} />{item?.code ? <small>{item.code}</small> : null}{item?.explanation ? <small>{item.explanation}</small> : null}{item?.provider ? <small>Provider: {item.provider}</small> : null}{item?.instrument ? <small>Instrument: {item.instrument}</small> : null}{item?.freshness ? <small>Freshness: {item.freshness}</small> : null}{item?.lastSuccessAt ? <small>Last success: {stamp(item.lastSuccessAt)}</small> : null}{item?.lastCheckedAt ? <small>Checked: {stamp(item.lastCheckedAt)}</small> : null}{item?.remediation ? <small>{item.remediation}</small> : null}</div>; })}</div>
      <div><h3>MT5 diagnostics</h3>{([['gateway', 'MT5 gateway'], ['process', 'MT5 process'], ['heartbeat', 'MT5 heartbeat'], ['account', 'MT5 account'], ['server', 'MT5 server'], ['terminal', 'MT5 terminal'], ['identity', 'MT5 identity'], ['binding', 'MT5 account binding']] as const).map(([key, label]) => { const item = mt5[key]; const value = typeof item === 'object' && item !== null ? item as Evidence : null; return <div key={'mt5-'+key} className="mcc-op-diagnostic"><State label={label} field={'mt5-'+key} value={value || undefined} />{value?.code ? <small>{value.code}</small> : null}{value?.explanation ? <small>{value.explanation}</small> : null}{value?.lastCheckedAt ? <small>Checked: {stamp(value.lastCheckedAt)}</small> : null}</div>; })}</div>
      <div><h3>Feature configuration</h3><div className="mcc-op-features">{Object.entries(labels).map(([key, label]) => { const feature = status?.features?.[key]; const enabled = typeof cfg[key] === 'boolean' ? cfg[key] : null; return <div key={key} data-operating-feature={key}><span>{label}</span><Badge value={key === 'liveExecution' ? 'LOCKED' : enabled === false ? 'DISABLED' : feature?.status || (enabled === true ? 'ENABLED' : 'UNVERIFIED')} />{feature?.detail ? <small title={feature.detail}>{code(feature.detail)}</small> : null}</div>; })}</div></div>
      <div><h3>AI models &amp; failures</h3><div className="mcc-op-models">{(status?.models || []).length ? status?.models?.map(m => <div key={m.role}><span>Model {m.role}</span><Badge value={m.available === true && m.verified === true ? 'VERIFIED' : m.configured === true ? 'STARTING' : 'UNAVAILABLE'} /><small>{m.model || m.provider || code(m.reason) || 'Not configured'}</small></div>) : <p className="mcc-op-note">No AI model evidence yet.</p>}</div>
        {failures.length ? <ul className="mcc-op-failures" aria-label="Operating failures">{failures.map((f, i) => <li key={f.service + i}><strong>{code(f.service)}</strong> · {code(f.code)}</li>)}</ul> : <p className="mcc-op-note">{status ? 'No reported service failures.' : 'No failure evidence until the operating API responds.'}</p>}
      </div>
    </div>
    {rebind && !isHosted ? <div className="mcc-op-binding"><div data-operating-observed="1"><strong>Observed MT5 identity:</strong> {observedAccount || 'Account unverified'} · {observedServer || 'Server unverified'}</div><label><input type="checkbox" checked={!!observedKey && bindConfirmed === observedKey} onChange={e => setBindConfirmed(e.target.checked ? observedKey : null)} disabled={binding || !canBind} /> I confirm the observed MT5 account and server are the intended account.</label><button type="button" className="mcc-btn sm" aria-label="Confirm MT5 account binding" disabled={!canBind || !observedKey || bindConfirmed !== observedKey || binding} onClick={() => { void requestRebind(); }}>{binding ? 'Binding…' : 'Confirm account binding'}</button></div> : null}
    <footer className="mcc-op-footer"><span>Configuration: {status?.storage?.durable ? 'durable on this PC' : isHosted ? 'hosted read-only; not durable' : status?.storage?.error ? code(status.storage.error) : 'unverified'}</span><span>Last operating update: {stamp(status?.at)}</span>{status?.latestAnalysis?.symbol ? <span>Latest analysis: {status.latestAnalysis.symbol} · {status.latestAnalysis.timeframe || 'M15'} · {status.latestAnalysis.status || 'WAIT'} · {stamp(status.latestAnalysis.at)}</span> : null}</footer>
  </section>;
}
