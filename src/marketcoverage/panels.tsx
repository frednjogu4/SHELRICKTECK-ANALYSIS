/*
 * Market data coverage panel and canonical signals panel.
 * Read-only views over /api/market/* and /api/signals*. Every panel has
 * explicit loading, empty, unavailable, unsupported, stale, error and retry
 * states; every request has a timeout and can be cancelled, so a panel can
 * never freeze the dashboard. Nothing here can place an order.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { marketDataApi, qualityLabel, TIMEFRAMES, type ApiResult, type InstrumentsResponse, type ProvidersResponse, type Timeframe } from '../services/marketDataApi.ts';
import { signalApi, signalLabel, type CanonicalSignal, type SignalStatus } from '../services/signalApi.ts';

type Load<T> = { readonly phase: 'loading' } | { readonly phase: 'ready'; readonly data: T } | { readonly phase: 'error'; readonly kind: string; readonly detail: string };

function useLoad<T>(fn: (signal: AbortSignal) => Promise<ApiResult<T>>, deps: readonly unknown[]): [Load<T>, () => void] {
  const [state, setState] = useState<Load<T>>({ phase: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ phase: 'loading' });
    fn(controller.signal).then((r) => {
      if (controller.signal.aborted) return;
      setState(r.ok ? { phase: 'ready', data: r.data } : { phase: 'error', kind: r.error, detail: r.detail });
    }, () => { if (!controller.signal.aborted) setState({ phase: 'error', kind: 'NETWORK', detail: 'The request failed.' }); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return [state, useCallback(() => setTick((n) => n + 1), [])];
}

const when = (ms: number | null | undefined): string => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '—');
const TONE: Readonly<Record<string, string>> = {
  LIVE: 'buy', LISTED: 'gray', LISTED_NOT_TESTED: 'gray', UNVERIFIED: 'gray', NOT_CONFIGURED: 'gray', NO_CONFIGURED_PROVIDER: 'gray', NOT_LISTED: 'sell', UNAVAILABLE: 'sell',
  CONNECTED: 'buy', NOT_CHECKED: 'gray', DEGRADED: 'gray', RATE_LIMITED: 'sell', AUTH_FAILED: 'sell',
  VALID: 'buy', MARKET_CLOSED: 'gray', STALE: 'sell', PENDING: 'gray', INCOMPLETE: 'sell', INVALID: 'sell', PROVIDER_UNAVAILABLE: 'sell', UNSUPPORTED: 'gray'
};
const STATUS_TEXT: Readonly<Record<string, string>> = {
  LIVE: 'Live data validated', LISTED_NOT_TESTED: 'Listed, not tested', UNVERIFIED: 'Not verified', NO_CONFIGURED_PROVIDER: 'No configured provider', UNAVAILABLE: 'Not available',
  LISTED: 'Listed', NOT_CONFIGURED: 'Not configured', NOT_LISTED: 'Not listed', PROVIDER_NOT_AVAILABLE_HERE: 'Not in this environment',
  CONNECTED: 'Connected', NOT_CHECKED: 'Not checked yet', DEGRADED: 'Degraded', RATE_LIMITED: 'Rate limited', AUTH_FAILED: 'Key refused'
};
const Badge = ({ value, text }: { value: string; text?: string }) => <span className={'badge ' + (TONE[value] ?? 'gray')}>{text ?? STATUS_TEXT[value] ?? qualityLabel(value)}</span>;

function Problem({ kind, detail, onRetry, what }: { kind: string; detail: string; onRetry: () => void; what: string }) {
  const message = kind === 'NOT_AVAILABLE_HERE' || kind === 'NOT_FOUND' ? what + ' is not available in this environment.'
    : kind === 'RATE_LIMITED' ? 'Too many requests; wait a minute, then retry.'
      : kind === 'TIMEOUT' ? 'The server did not answer in time.'
        : kind === 'UNAUTHORISED' ? 'This page is not authorised to read ' + what.toLowerCase() + '.'
          : detail || 'Something went wrong.';
  return <div className="card" role="alert"><p className="muted" style={{ margin: 0 }}>{message}</p><button type="button" className="btn ghost sm" style={{ marginTop: 8 }} onClick={onRetry}>Retry</button></div>;
}
const Loading = ({ what }: { what: string }) => <div className="card" aria-busy="true"><p className="muted" style={{ margin: 0 }}>Loading {what}…</p></div>;

/* ---------------- coverage ---------------- */
export function CoveragePanel() {
  const [providers, retryProviders] = useLoad<ProvidersResponse>((s) => marketDataApi.providers(s), []);
  const [verify, setVerify] = useState(false);
  const [instruments, retryInstruments] = useLoad<InstrumentsResponse>((s) => marketDataApi.instruments(undefined, verify, s), [verify]);
  const [checking, setChecking] = useState(false);
  const checkHealth = async () => { setChecking(true); try { await marketDataApi.health(true); } finally { setChecking(false); retryProviders(); } };
  return (
    <section className="card" style={{ marginTop: 16 }} aria-labelledby="mdCoverageTitle">
      <div className="row wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
        <div>
          <h2 id="mdCoverageTitle" style={{ margin: 0 }}>Market data coverage</h2>
          <p className="tiny muted" style={{ margin: '4px 0 0' }}>An instrument is shown as live only after a provider returned candles that passed validation. Listings and keys alone are not treated as support.</p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn ghost sm" disabled={checking} onClick={() => void checkHealth()}>{checking ? 'Checking…' : 'Check providers'}</button>
          <button type="button" className="btn ghost sm" onClick={() => { if (verify) retryInstruments(); else setVerify(true); }}>Verify listings</button>
        </div>
      </div>
      <h3 style={{ marginTop: 14 }}>Providers</h3>
      {providers.phase === 'loading' ? <Loading what="providers" /> : providers.phase === 'error' ? <Problem kind={providers.kind} detail={providers.detail} onRetry={retryProviders} what="Market data" /> : (
        <>
          {!providers.data.config.ok && <div className="card" role="status"><b>Configuration problems</b><ul className="tiny">{providers.data.config.problems.map((p) => <li key={p.variable}>{p.variable}: {p.problem}</li>)}</ul></div>}
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Provider</th><th>Role</th><th>Key</th><th>Health</th><th>Timeframes</th><th>Last success</th><th>Last error</th></tr></thead>
            <tbody>{providers.data.providers.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td><td className="tiny">{p.role}</td>
                <td>{p.requires_key ? (p.configured ? 'Configured' : 'Missing') : 'None needed'}</td>
                <td>{p.health ? <Badge value={p.health.state} /> : <span className="tiny muted">Charts only</span>}</td>
                <td className="tiny">{p.timeframes.length ? p.timeframes.join(' ') : '—'}</td>
                <td className="tiny">{when(p.health?.lastOkAt)}</td>
                <td className="tiny">{p.health?.lastError ? p.health.lastError + ' · ' + when(p.health.lastErrorAt) : '—'}</td>
              </tr>))}</tbody>
          </table></div>
          <p className="tiny muted">Environment: {providers.data.environment}. Primary: {providers.data.config.primary}{providers.data.config.fallback ? ', fallback: ' + providers.data.config.fallback : ''}.</p>
        </>
      )}
      <h3 style={{ marginTop: 14 }}>Instruments</h3>
      {instruments.phase === 'loading' ? <Loading what="instruments" /> : instruments.phase === 'error' ? <Problem kind={instruments.kind} detail={instruments.detail} onRetry={retryInstruments} what="Market data" /> : !instruments.data.instruments.length ? <p className="muted">No instruments are configured.</p> : (
        <>
          {instruments.data.verification && <p className="tiny muted" role="status">{instruments.data.verification.started ? 'Listings re-checked (' + (instruments.data.verification.checked ?? 0) + ' look-ups).' : instruments.data.verification.reason}</p>}
          {instruments.data.groups.map((g) => {
            const rows = instruments.data.instruments.filter((i) => i.asset_class === g.asset_class && (!g.symbols || g.symbols.includes(i.symbol)));
            return (
              <details key={g.id} open={g.id === 'forex'}>
                <summary><b>{g.label}</b> <span className="tiny muted">{rows.filter((r) => r.support_status === 'LIVE').length} of {rows.length} live</span></summary>
                <div className="table-wrap"><table className="table">
                  <thead><tr><th>Instrument</th><th>Status</th><th>Timeframes offered</th><th>Providers</th><th>Latest quality</th></tr></thead>
                  <tbody>{rows.map((i) => (
                    <tr key={i.symbol}>
                      <td><b>{i.symbol}</b><div className="tiny muted">{i.name}</div>{i.note && <div className="tiny faint">{i.note}</div>}</td>
                      <td><Badge value={i.support_status} /></td>
                      <td className="tiny">{i.timeframes.length ? i.timeframes.map((t) => t.timeframe + (t.live_confirmed ? '' : '*')).join(' ') : 'None yet'}</td>
                      <td className="tiny">{i.providers.map((p) => <div key={p.provider}>{p.provider}: <Badge value={p.status} /></div>)}</td>
                      <td className="tiny">{i.last_quality.length ? i.last_quality.map((q) => <div key={q.timeframe}>{q.timeframe}: <Badge value={q.quality_status} /></div>) : 'Not requested yet'}</td>
                    </tr>))}</tbody>
                </table></div>
              </details>
            );
          })}
          <p className="tiny muted">* listed by the provider but no validated candles received yet on that timeframe.</p>
        </>
      )}
    </section>
  );
}

/* ---------------- signals ---------------- */
const DEFAULT_SYMBOLS = ['EURUSD', 'XAUUSD', 'BTCUSD'];

function SignalRow({ s }: { s: CanonicalSignal }) {
  const last = typeof s.last_candle === 'object' && s.last_candle ? s.last_candle.timestamp : typeof s.last_candle === 'number' ? s.last_candle : null;
  const tone = s.state === 'BUY' ? 'buy' : s.state === 'SELL' ? 'sell' : 'gray';
  return (
    <tr>
      <td><b>{s.market}</b><div className="tiny muted">{s.timeframe}</div></td>
      <td><span className={'badge ' + tone}>{signalLabel(s.state)}</span>{s.market_closed && <div className="tiny faint">market closed</div>}</td>
      <td className="tiny">{s.explanation}{s.evidence.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>{s.evidence.map((e) => <li key={e.rule}>{e.rule}: {e.vote} — {e.detail}</li>)}</ul>}</td>
      <td className="tiny">{s.confidence && s.confidence.score !== null ? s.confidence.score + '/100' : '—'}{s.confidence && <div className="faint">rule agreement, not a probability</div>}</td>
      <td className="tiny">{s.provider ?? '—'}<div><Badge value={s.quality ?? 'UNKNOWN'} /></div>{s.fallback && <div className="faint">fallback from {s.fallback.from}</div>}</td>
      <td className="tiny">{when(last)}<div className="faint">analysed {when(s.analysis_time)}</div></td>
    </tr>
  );
}

export function SignalsPanel() {
  const [status, retryStatus] = useLoad<SignalStatus>((s) => signalApi.status(s), []);
  const [tf, setTf] = useState<Timeframe>('H1');
  const [symbols, setSymbols] = useState(DEFAULT_SYMBOLS.join(','));
  const [run, setRun] = useState<Load<readonly CanonicalSignal[]> | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const analyse = async () => {
    controller.current?.abort();
    const c = new AbortController(); controller.current = c;
    const list = symbols.split(',').map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z0-9/]{2,12}$/.test(x)).slice(0, 10);
    if (!list.length) { setRun({ phase: 'error', kind: 'BAD_REQUEST', detail: 'Enter one to ten market symbols, separated by commas.' }); return; }
    setRun({ phase: 'loading' });
    const r = await signalApi.analyzeMany(list, tf, c.signal);
    if (c.signal.aborted) return;
    setRun(r.ok ? { phase: 'ready', data: r.data.signals } : { phase: 'error', kind: r.error, detail: r.detail });
    retryStatus();
  };
  return (
    <section className="card" style={{ marginTop: 16 }} aria-labelledby="mdSignalsTitle">
      <h2 id="mdSignalsTitle" style={{ margin: 0 }}>Canonical signals</h2>
      {status.phase === 'loading' ? <p className="tiny muted">Loading the signal service…</p> : status.phase === 'error' ? <Problem kind={status.kind} detail={status.detail} onRetry={retryStatus} what="The canonical signal service" /> : (
        <p className="tiny muted" style={{ margin: '4px 0 0' }}>{status.data.strategy.name} ({status.data.strategy.id}). {status.data.strategy.decision} {status.data.storage.note} Readings are analysis only, never orders.</p>
      )}
      <div className="row wrap" style={{ gap: 8, marginTop: 10 }} role="group" aria-label="Analyse markets">
        <input className="input" style={{ width: 260 }} aria-label="Markets" value={symbols} onChange={(e) => setSymbols(e.target.value)} />
        <select className="input" style={{ width: 'auto' }} aria-label="Timeframe" value={tf} onChange={(e) => setTf(e.target.value as Timeframe)}>{TIMEFRAMES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
        <button type="button" className="btn sm" disabled={run?.phase === 'loading'} onClick={() => void analyse()}>{run?.phase === 'loading' ? 'Analysing…' : 'Analyse'}</button>
        {run?.phase === 'loading' && <button type="button" className="btn ghost sm" onClick={() => { controller.current?.abort(); setRun(null); }}>Cancel</button>}
      </div>
      {run === null ? <p className="tiny muted" style={{ marginTop: 10 }}>Choose markets and a timeframe, then press Analyse.</p>
        : run.phase === 'loading' ? <Loading what="signals" />
          : run.phase === 'error' ? <Problem kind={run.kind} detail={run.detail} onRetry={() => void analyse()} what="The canonical signal service" />
            : !run.data.length ? <p className="muted">No recognised markets in the list.</p>
              : <div className="table-wrap" style={{ marginTop: 10 }}><table className="table">
                <thead><tr><th>Market</th><th>Reading</th><th>Evidence</th><th>Agreement</th><th>Data</th><th>Last candle</th></tr></thead>
                <tbody>{run.data.map((s) => <SignalRow key={s.market + s.timeframe} s={s} />)}</tbody>
              </table></div>}
    </section>
  );
}
