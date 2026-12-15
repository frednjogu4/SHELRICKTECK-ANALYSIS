/*
 * E. Alert detail: identity, confidence with its source, analysis factors (actual
 * recorded values, graded by the engine's own rules), the lifecycle timeline of
 * transitions that occurred, J. market context, K. Sniper Entry integration and
 * notification delivery records.
 */
import { useEffect, useRef } from 'react';
import type { Alert, AlertEvent } from '../types.ts';
import { INFORMATIONAL, KIND_LABEL, STATUS_LABEL } from '../types.ts';
import type { AlertStore, AlertSnapshot } from '../store.ts';
import { classification, factorsOf } from '../model.ts';
import { effectiveStatus, lifecyclePath } from '../lifecycle.ts';
import { Conf, DemoTag, DirBadge, StatusBadge, ago, expiryText, px, timeText, utcText } from './bits.tsx';

const EVENT_TONE: Partial<Record<AlertEvent['type'], string>> = { CONFIRMED: 'good', COMPLETED: 'good', TARGET_REACHED: 'good', INVALIDATED: 'bad', STOP_REACHED: 'bad', SUPERSEDED: 'bad', DEVELOPING: 'gold', EXPIRED: 'muted', RAISED: 'warn', UNVERIFIABLE: 'warn', CREATED: 'info' };
const EVENT_LABEL: Record<AlertEvent['type'], string> = {
  CREATED: 'Created', DEVELOPING: 'Developing', CONFIRMED: 'Confirmed', WAITING: 'Back to WAIT', ENTRY_ZONE: 'Entry zone reached', TARGET_REACHED: 'Target reference reached (simulated)',
  STOP_REACHED: 'Stop reference reached (simulated)', INVALIDATED: 'Invalidated', EXPIRED: 'Expired', COMPLETED: 'Final target reached (simulated)', UNVERIFIABLE: 'Outcome unverifiable',
  SUPERSEDED: 'Superseded', RAISED: 'Warning raised', RESOLVED: 'Condition cleared', ARCHIVED: 'Archived'
};

export function Timeline({ a }: { a: Alert }) {
  const path = lifecyclePath(a);
  return (
    <ol className="sac-tl" aria-label="Lifecycle timeline">
      {path.map(e => (
        <li key={e.seq} className={'t-' + (EVENT_TONE[e.type] ?? 'muted')}>
          <b>{EVENT_LABEL[e.type]}{e.level ? ' · ' + e.level.name + ' ' + px(e.level.value) : ''}</b>
          <div className="m">{timeText(e.at, true)} · {e.from ? STATUS_LABEL[e.from] + ' → ' : ''}{STATUS_LABEL[e.to]} · by {e.by === 'engine' ? 'the engine' : e.by === 'centre' ? 'the alert centre (policy / health check)' : 'you'}{e.revision ? ' · engine revision ' + e.revision : ''}{e.effectiveAt && e.effectiveAt !== e.at ? ' · effective ' + timeText(e.effectiveAt, true) : ''}</div>
          {e.explanation ? <p>{e.explanation}</p> : null}
        </li>
      ))}
    </ol>
  );
}

function Factors({ store, a }: { store: AlertStore; a: Alert }) {
  if (a.origin === 'system') return null;
  if (a.demo) return <section className="nix-sec"><h3>Analysis factors</h3><p className="t2">SAMPLE record — the demonstration engine has no indicator readings. Nothing is shown rather than invented.</p></section>;
  const n = store.news(a.instrument);
  const rows = factorsOf(a, n.phase === 'unknown' ? null : { text: n.detail, phase: n.phase, at: store.now() });
  return (
    <section className="nix-sec">
      <h3>Analysis factors</h3>
      <p className="t2" style={{ fontSize: 11.5 }}>Values as the engine recorded them{a.evidence.readings?.observedAt ? ' at the ' + utcText(a.evidence.readings.observedAt) + ' candle close' : ''}. Pass / fail uses the engine's own scoring rule against this alert's direction; “unavailable” means the engine did not record that value — none is assumed.</p>
      <div style={{ overflowX: 'auto' }}>
        <table className="nix-mini sac-factors">
          <thead><tr><th scope="col">Factor</th><th scope="col">Value</th><th scope="col">Interpretation</th><th scope="col">Result</th></tr></thead>
          <tbody>{rows.map(f => <tr key={f.key} data-sac-factor={f.key}><td>{f.label}</td><td>{f.value}</td><td>{f.interpretation}{f.at ? <small className="t2"> · {timeText(f.at, true)}</small> : null}</td><td><span className={'sac-res ' + f.result}>{f.result === 'info' ? 'CONTEXT' : f.result.toUpperCase()}</span></td></tr>)}</tbody>
        </table>
      </div>
      {a.evidence.biasScore !== null && a.evidence.biasScore !== undefined ? <p className="t2" style={{ fontSize: 11.5 }}>Engine bias score at the signal: {a.evidence.biasScore > 0 ? '+' : ''}{a.evidence.biasScore} (BUY at ≥ +3, SELL at ≤ −3).</p> : null}
      {a.evidence.engine === 'browser' && a.evidence.votes ? <p className="t2" style={{ fontSize: 11.5 }}>Timeframe votes as returned by the scan: {a.evidence.votes}</p> : null}
    </section>
  );
}

function Context({ store, snap, a, now }: { store: AlertStore; snap: AlertSnapshot; a: Alert; now: number }) {
  if (a.origin === 'system' || a.demo) return null;
  const m = store.market(a.instrument);
  const n = store.news(a.instrument);
  const fresh = !!m && m.at > 0 && now - m.at < 30_000 && !snap.staleMarket;
  const spread = m && m.bid !== null && m.ask !== null ? m.ask - m.bid : null;
  return (
    <section className="nix-sec" aria-label="Market context">
      <h3>Market context</h3>
      {!fresh ? <p style={{ color: 'var(--mcc-amber)', fontSize: 12 }}>Price is not live{m && m.at ? ' — last update ' + ago(m.at, now) : ''}. Shown for reference only.</p> : null}
      <dl className="nix-dl">
        <dt>Price</dt><dd>{m && m.price ? px(m.price) + ' · ' + (m.at ? timeText(m.at, true) : 'time unknown') : 'Unavailable'}{m?.source ? <small className="t2"> · {m.source}</small> : null}</dd>
        <dt>Spread</dt><dd>{spread !== null ? px(spread) + ' (broker bid/ask)' : 'Unavailable — needs a two-sided broker quote (MT5 bridge)'}</dd>
        <dt>Session</dt><dd>{store.session(now)}</dd>
        <dt>Economic calendar</dt><dd>{n.detail}</dd>
        <dt>Higher-timeframe trend</dt><dd>{a.evidence.trend ? a.evidence.trend + ' (engine timeframe ' + a.timeframe + ')' : a.evidence.votes ? 'See the timeframe votes above' : 'Not recorded'}</dd>
        <dt>Volatility</dt><dd>{a.evidence.readings?.atr ? 'ATR(14) ' + px(a.evidence.readings.atr) + ' at the signal' : 'Not recorded'}{n.phase === 'aside' ? ' · inside a high-impact release window' : ''}</dd>
      </dl>
      <p className="t2" style={{ fontSize: 11.5 }}>Headlines: <button type="button" className="mcc-link" onClick={() => store.nav('news', a.instrument)}>open News for {a.instrument}</button></p>
    </section>
  );
}

function SniperEntry({ store, a, now }: { store: AlertStore; a: Alert; now: number }) {
  if (a.origin === 'system') return null;
  const st = effectiveStatus(a, now);
  const eligible = !a.demo && st === 'CONFIRMED' && a.direction !== null && (a.direction === 'BUY' || a.direction === 'SELL');
  const why = a.demo ? 'SAMPLE record — never sent to Sniper Entry.' : st === 'EXPIRED' ? 'Expired — not eligible.' : st === 'INVALIDATED' ? 'Invalidated — not eligible.' : st === 'DEVELOPING' || st === 'NEW' ? 'Not confirmed — not eligible.' : st === 'CONFIRMED' ? 'Confirmed and within its lifetime.' : STATUS_LABEL[st] + ' — not eligible.';
  return (
    <section className="nix-sec" aria-label="Sniper Entry integration">
      <h3>Sniper Entry</h3>
      <dl className="nix-dl">
        <dt>Validated event</dt><dd>{eligible ? 'Available for review' : 'No'}</dd>
        <dt>Eligibility</dt><dd>{why}</dd>
        <dt>Expiry / invalidation</dt><dd>{expiryText(a, now)}{st === 'INVALIDATED' ? ' · invalidated' : ''}</dd>
        <dt>Analysis record</dt><dd>{a.signalId ?? a.id}{a.origin === 'durable' ? ' (durable engine record)' : ''}</dd>
      </dl>
      <p className="t2" style={{ fontSize: 11.5 }}>Alerts are delivered separately from analysis and from execution. Sniper Entry applies its own safeguards, account restrictions and confirmation; an alert is never an instruction and cannot place, modify or close an order.</p>
      {!a.demo ? <button type="button" className="mcc-btn" onClick={() => store.nav('sniper-entry', a.instrument)}>Open Sniper Entry (review only)</button> : null}
    </section>
  );
}

export function AlertDetail({ store, snap, id, now, onClose, onOpen }: { store: AlertStore; snap: AlertSnapshot; id: string; now: number; onClose: () => void; onOpen: (id: string) => void }) {
  const a = snap.alerts.find(x => x.id === id);
  const ref = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<Element | null>(null);
  useEffect(() => {
    prevFocus.current = document.activeElement;
    ref.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); (prevFocus.current as HTMLElement | null)?.focus?.(); };
  }, [id, onClose]);
  if (!a) return null;
  const st = effectiveStatus(a, now);
  const rev = snap.revisions[a.id];
  const deliveries = snap.deliveries.filter(d => d.alertId === a.id);
  const versions = snap.alerts.filter(x => x.lineage === a.lineage && x.id !== a.id).sort((x, y) => y.version - x.version);
  const canArchive = !a.demo && !['NEW', 'DEVELOPING', 'CONFIRMED', 'ACTIVE'].includes(a.status) && !snap.archived.has(a.id);
  return (
    <div className="nix-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="nix-drawer" role="dialog" aria-modal="true" aria-labelledby="sacDetailTitle" tabIndex={-1} ref={ref}>
        <div className="nix-frow" style={{ justifyContent: 'space-between' }}>
          <h2 id="sacDetailTitle"><DemoTag on={a.demo} />{a.instrument} <DirBadge d={a.direction} muted={!['CONFIRMED', 'DEVELOPING', 'NEW'].includes(st)} /> <span className="t2" style={{ fontSize: 13 }}>{classification(a, now)}</span></h2>
          <button type="button" className="mcc-btn" onClick={onClose} aria-label="Close details">Close</button>
        </div>
        <div className="nix-frow"><StatusBadge a={a} now={now} /><span className="t2" style={{ fontSize: 12 }}>{KIND_LABEL[a.kind]}</span></div>
        <section className="nix-sec">
          <h3>Alert</h3>
          <dl className="nix-dl">
            <dt>Alert ID</dt><dd className="mono">{a.id}</dd>
            <dt>Signal ID</dt><dd className="mono">{a.signalId ?? '—'}{a.version > 1 ? ' · version ' + a.version : ''}</dd>
            <dt>Source engine</dt><dd>{a.sourceEngine}</dd>
            <dt>Engine version</dt><dd>{a.engineVersion || '—'}</dd>
            <dt>Data source</dt><dd>{a.dataSource}</dd>
            <dt>Status</dt><dd>{STATUS_LABEL[st]}{a.engineStatus && a.origin === 'durable' ? ' (engine: ' + a.engineStatus + ')' : ''}</dd>
            <dt>Created</dt><dd>{timeText(a.createdAt, true)} · {utcText(a.createdAt)}</dd>
            <dt>Expiry</dt><dd>{expiryText(a, now)}<small className="t2"> · policy: {a.expiryPolicy}</small></dd>
            <dt>Timeframe</dt><dd>{a.timeframe}</dd>
            <dt>Confidence</dt><dd><Conf a={a} long /></dd>
            {a.levels ? <><dt>References</dt><dd>Entry {px(a.levels.entry)} · Stop {px(a.levels.stop)} · TP1 {px(a.levels.tp1)} · TP2 {px(a.levels.tp2)}{a.rr ? ' · R:R ' + a.rr.toFixed(2) : ''}</dd></> : null}
          </dl>
          <p>{a.explanation}</p>
          {a.evidence.notice ? <p className="t2" style={{ fontSize: 11.5 }}>{a.evidence.notice}</p> : null}
        </section>
        <Factors store={store} a={a} />
        <section className="nix-sec">
          <h3>Lifecycle</h3>
          {rev?.loading ? <p className="t2">Loading the full revision history…</p> : rev?.error ? <p style={{ color: 'var(--mcc-amber)' }}>Full history unavailable: {rev.error}. Showing what this device recorded.</p> : rev?.count ? <p className="t2" style={{ fontSize: 11.5 }}>{rev.count} engine revision(s) loaded from the durable store.</p> : null}
          <Timeline a={a} />
          {versions.length ? <p className="t2" style={{ fontSize: 12 }}>Other versions of this setup: {versions.map(v => <button key={v.id} type="button" className="mcc-link" onClick={() => onOpen(v.id)} style={{ marginRight: 8 }}>v{v.version} ({STATUS_LABEL[effectiveStatus(v, now)].toLowerCase()})</button>)}</p> : null}
        </section>
        <Context store={store} snap={snap} a={a} now={now} />
        <SniperEntry store={store} a={a} now={now} />
        {deliveries.length ? (
          <section className="nix-sec">
            <h3>Notifications sent</h3>
            <table className="nix-mini"><thead><tr><th>Time</th><th>Channel</th><th>Status</th></tr></thead><tbody>{deliveries.map(d => <tr key={d.id}><td>{timeText(d.at)}</td><td>{d.channel}</td><td>{d.status}{d.failureReason ? ' — ' + d.failureReason : ''}</td></tr>)}</tbody></table>
          </section>
        ) : null}
        <div className="nix-frow">
          {canArchive ? <button type="button" className="mcc-btn" onClick={() => { store.archive(a.id); onClose(); }}>Archive (kept for audit)</button> : null}
          {a.origin !== 'system' && !a.demo ? <button type="button" className="mcc-btn" onClick={() => store.nav('signals', a.instrument)}>Open in Signal Analyzer</button> : null}
          {a.origin !== 'system' && !a.demo ? <button type="button" className="mcc-btn" onClick={() => store.nav('scanner', a.instrument)}>Open in Scanner</button> : null}
          {a.origin !== 'system' && !a.demo ? <button type="button" className="mcc-btn" onClick={() => store.nav('watchlist', a.instrument)}>Watchlist</button> : null}
        </div>
        <p className="sac-notice">{INFORMATIONAL}</p>
      </div>
    </div>
  );
}
