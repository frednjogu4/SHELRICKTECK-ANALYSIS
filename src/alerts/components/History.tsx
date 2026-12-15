/* I. Alert history and analytics — counts from recorded transitions; no profitability. */
import { useMemo, useState } from 'react';
import type { Timeframe } from '../types.ts';
import { TIMEFRAMES } from '../types.ts';
import type { AlertStore, AlertSnapshot } from '../store.ts';
import { analytics, toCsv } from '../model.ts';
import { download } from './Feed.tsx';

type Period = '24h' | '7d' | '30d' | 'all';
const PERIOD_MS: Record<Period, number | null> = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000, all: null };
const pct = (v: number | null) => (v === null ? '—' : (v * 100).toFixed(1) + '%');

export function HistoryAnalytics({ snap, now }: { store: AlertStore; snap: AlertSnapshot; now: number }) {
  const [period, setPeriod] = useState<Period>('7d');
  const [instrument, setInstrument] = useState('');
  const [tf, setTf] = useState<Timeframe | ''>('');
  const [engine, setEngine] = useState('');
  const signals = snap.alerts.filter(a => a.origin !== 'system');
  const engines = useMemo(() => [...new Set(signals.map(a => a.engineVersion).filter(Boolean))].sort(), [signals]);
  const instruments = useMemo(() => [...new Set(signals.map(a => a.instrument))].sort(), [signals]);
  const span = PERIOD_MS[period];
  const list = signals.filter(a => (span === null || now - a.createdAt <= span) && (!instrument || a.instrument === instrument) && (!tf || a.frames.includes(tf)) && (!engine || a.engineVersion === engine));
  const warnings = snap.alerts.filter(a => a.origin === 'system' && (span === null || now - a.createdAt <= span));
  const s = analytics(list, now);
  const max = Math.max(1, ...s.perDay.map(([, n]) => n));
  const d = snap.durable;
  return (
    <div>
      <div className="nix-frow" style={{ marginBottom: 10 }}>
        <label className="nix-field"><span>Period</span><select className="mcc-input" aria-label="Period" value={period} onChange={e => setPeriod(e.target.value as Period)}><option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="all">All recorded</option></select></label>
        <label className="nix-field"><span>Instrument</span><select className="mcc-input" aria-label="History instrument" value={instrument} onChange={e => setInstrument(e.target.value)}><option value="">All</option>{instruments.map(x => <option key={x} value={x}>{x}</option>)}</select></label>
        <label className="nix-field"><span>Timeframe</span><select className="mcc-input" aria-label="History timeframe" value={tf} onChange={e => setTf(e.target.value as Timeframe | '')}><option value="">All</option>{TIMEFRAMES.map(x => <option key={x} value={x}>{x}</option>)}</select></label>
        <label className="nix-field"><span>Engine version</span><select className="mcc-input" aria-label="Engine version" value={engine} onChange={e => setEngine(e.target.value)}><option value="">All</option>{engines.map(x => <option key={x} value={x}>{x}</option>)}</select></label>
        <button type="button" className="mcc-btn" disabled={!list.length} onClick={() => download('sniper-alert-history-' + period + (snap.demo ? '-SAMPLE' : '') + '.csv', toCsv(list, now), 'text/csv;charset=utf-8')}>Export</button>
      </div>
      <div className="sac-metrics">
        <div className="sac-metric"><span>Alerts generated</span><b>{s.generated}</b><small>signal alerts in the period</small></div>
        <div className="sac-metric"><span>Confirmed</span><b>{s.confirmed}</b><small>reached CONFIRMED by engine rule</small></div>
        <div className="sac-metric"><span>Invalidated</span><b>{s.invalidated}</b><small>invalidation condition occurred</small></div>
        <div className="sac-metric"><span>Expired</span><b>{s.expired}</b><small>lifetime ended</small></div>
        <div className="sac-metric"><span>Still open</span><b>{s.open}</b><small>new / developing / confirmed</small></div>
        <div className="sac-metric"><span>Duplicates prevented</span><b>{snap.counters.duplicatesPrevented}</b><small>this device{d.counters ? ' · durable engine ' + d.counters.duplicatesPrevented : ''}</small></div>
        <div className="sac-metric"><span>Data-unavailable reads</span><b>{snap.counters.unavailableReads}</b><small>this device{d.counters ? ' · durable engine ' + d.counters.unavailableReads : ''}</small></div>
        <div className="sac-metric"><span>Warnings raised</span><b>{warnings.length}</b><small>health conditions in the period</small></div>
        <div className="sac-metric"><span>Confirmation rate</span><b>{pct(s.confirmationRate)}</b><small>confirmed ÷ generated — not a win rate</small></div>
      </div>
      <section className="nix-sec" style={{ marginTop: 10 }}>
        <h3>Alert frequency (per UTC day)</h3>
        {s.perDay.length ? (
          <>
            <div className="sac-bars" role="img" aria-label={'Alerts per day: ' + s.perDay.map(([day, n]) => day + ' ' + n).join(', ')}>{s.perDay.slice(-30).map(([day, n]) => <i key={day} style={{ height: Math.max(2, (n / max) * 64) + 'px' }} title={day + ': ' + n} />)}</div>
            <p className="t2" style={{ fontSize: 11 }}>{s.perDay[0]?.[0]} → {s.perDay.at(-1)?.[0]} · peak {max} per day</p>
          </>
        ) : <p className="t2">No alerts in this period.</p>}
      </section>
      <section className="nix-sec" style={{ marginTop: 10 }}>
        <h3>Simulated outcomes (closed-candle references)</h3>
        {s.simulated.decided + s.simulated.expired + s.simulated.unverifiable === 0 ? <p className="t2">No confirmed signal has ended in this period, so there is nothing to report.</p> : (
          <p>Of the confirmed signals that ended: final target reference reached {s.simulated.target} · stop reference reached {s.simulated.stop} · expired without an outcome {s.simulated.expired} · unverifiable {s.simulated.unverifiable}.</p>
        )}
        <p className="t2" style={{ fontSize: 11.5 }}>These are reference touches observed by the engines in simulated monitoring — not fills, not trades and not profit. No win rate or profitability is calculated: there are no fills, spreads or costs, and outcomes with gaps or same-candle ambiguity are left unverifiable instead of being guessed.</p>
      </section>
      {!snap.demo && d.stats ? (
        <section className="nix-sec" style={{ marginTop: 10 }}>
          <h3>Durable engine store (server)</h3>
          <p>{d.stats.total} signals · {d.stats.revisions} recorded revisions{d.stats.first ? ' · since ' + new Date(d.stats.first).toISOString().slice(0, 10) : ''}.</p>
          <p className="t2" style={{ fontSize: 12 }}>By status: {Object.entries(d.stats.byStatus).map(([k, v]) => k.replace(/_/g, ' ').toLowerCase() + ' ' + v).join(' · ') || '—'}</p>
        </section>
      ) : null}
    </div>
  );
}
