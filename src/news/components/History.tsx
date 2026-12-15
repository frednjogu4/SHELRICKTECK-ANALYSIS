/* I. Historical data: releases recorded from live reads (and provider history when available), with export. */
import { useMemo, useState } from 'react';
import type { NewsStore, NewsSnapshot } from '../store.ts';
import type { NewsEvent } from '../types.ts';
import { MIN_CHART_POINTS, chartPoints, series, seriesKey, surprise, toCsv } from '../model.ts';
import { dateText } from '../time.ts';
import { Empty } from '../../command/components/ui.tsx';
import { ActualVal, DemoTag, ImpactLabel, SearchBox, Val } from './bits.tsx';

/** Actual (gold) against forecast (grey) of one indicator. Only with at least three numeric results. */
export function HistoryChart({ list }: { list: readonly NewsEvent[] }) {
  const pts = chartPoints(list.filter(e => e.actual !== null));
  if (pts.length < MIN_CHART_POINTS) return <p className="t2" style={{ fontSize: 12 }}>A chart needs at least {MIN_CHART_POINTS} published results; {pts.length} recorded so far.</p>;
  const W = 520, H = 150, P = 26;
  const vals = pts.flatMap(p => (p.forecast !== null ? [p.actual, p.forecast] : [p.actual]));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi === lo) { hi += 1; lo -= 1; }
  const t0 = pts[0]!.at, t1 = pts[pts.length - 1]!.at;
  const x = (t: number) => P + (t1 === t0 ? (W - 2 * P) / 2 : ((t - t0) / (t1 - t0)) * (W - 2 * P));
  const y = (v: number) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const line = (k: 'actual' | 'forecast') => pts.filter(p => p[k] !== null).map((p, i) => (i ? 'L' : 'M') + x(p.at).toFixed(1) + ' ' + y(p[k] as number).toFixed(1)).join(' ');
  return (
    <figure style={{ margin: 0 }}>
      <svg className="nix-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={'Actual against forecast, ' + pts.length + ' releases'}>
        <line x1={P} x2={W - P} y1={y(lo)} y2={y(lo)} stroke="#1A2130" />
        <line x1={P} x2={W - P} y1={y(hi)} y2={y(hi)} stroke="#1A2130" />
        <text x={2} y={y(hi) + 4} fill="#9AA4B5" fontSize="10">{+hi.toPrecision(4)}</text>
        <text x={2} y={y(lo) + 4} fill="#9AA4B5" fontSize="10">{+lo.toPrecision(4)}</text>
        <path d={line('forecast')} fill="none" stroke="#8B95A7" strokeWidth="1.5" strokeDasharray="4 3" />
        <path d={line('actual')} fill="none" stroke="#E0B45C" strokeWidth="2" />
        {pts.map(p => <circle key={p.at} cx={x(p.at)} cy={y(p.actual)} r="2.6" fill="#E0B45C"><title>{new Date(p.at).toISOString().slice(0, 10)}: {p.actual}{p.forecast !== null ? ' (forecast ' + p.forecast + ')' : ''}</title></circle>)}
      </svg>
      <figcaption className="nix-legend"><span><i style={{ background: '#E0B45C' }} />Actual</span><span><i style={{ background: '#8B95A7' }} />Forecast</span></figcaption>
    </figure>
  );
}

function download(name: string, text: string): void {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function History({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const [q, setQ] = useState('');
  const [key, setKey] = useState<string | null>(null);
  const z = snap.settings.timezone;
  const records = useMemo(() => {
    const live = snap.events.filter(e => e.at <= snap.now && (snap.demo ? e.demo : !e.demo));
    return snap.demo ? live : [...snap.archive, ...live];
  }, [snap.archive, snap.events, snap.now, snap.demo]);
  const groups = useMemo(() => {
    const m = new Map<string, NewsEvent[]>();
    for (const r of records) { const k = seriesKey(r); const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }
    const needle = q.trim().toLowerCase();
    return [...m.entries()].map(([k, l]) => ({ key: k, list: series(l, k) }))
      .filter(g => !needle || g.list[0]!.title.toLowerCase().includes(needle) || (g.list[0]!.currency ?? '').toLowerCase() === needle || g.list[0]!.country.toLowerCase().includes(needle))
      .sort((a, b) => b.list[0]!.at - a.list[0]!.at);
  }, [records, q]);
  const sel = key ? groups.find(g => g.key === key) ?? null : null;
  const exportList = sel ? sel.list : groups.flatMap(g => g.list);
  return (
    <>
      <div className="nix-filters">
        <div className="nix-frow">
          <SearchBox id="nixHistSearch" label="Search history" placeholder="Search indicator, country or currency…" value={q} onChange={setQ} />
          <button type="button" className="mcc-btn sm" disabled={!exportList.length || snap.demo} title={snap.demo ? 'Demo data is not exported' : undefined} onClick={() => download('economic-releases-' + new Date(snap.now).toISOString().slice(0, 10) + '.csv', toCsv(exportList))}>Export CSV{sel ? ' (this indicator)' : ''}</button>
          {snap.archive.length && !snap.demo ? <button type="button" className="mcc-link" onClick={() => { if (window.confirm('Clear the release history stored in this browser?')) store.clearArchive(); }}>Clear stored history</button> : null}
        </div>
      </div>
      <div className="nix-notes">
        <p>{snap.demo ? 'DEMO records only.' : 'Releases recorded in this browser from each live calendar read (up to 180 days, ' + snap.archive.length + ' stored).'} Results appear only where the source publishes them{(snap.base.data?.provider.capabilities.actual ?? false) ? '' : ' — the current source publishes no results, so history shows schedules, forecasts and previous figures'}.</p>
      </div>
      {!groups.length ? <Empty title="No history yet">Past releases are added as the calendar is read. Nothing is filled in.</Empty> : (
        <div className="nix-hist">
          <div className="nix-box" style={{ maxHeight: 520, overflowY: 'auto' }}>
            {groups.slice(0, 200).map(g => {
              const l = g.list[0]!;
              return <button key={g.key} type="button" className="nix-tl-item" aria-pressed={key === g.key} style={key === g.key ? { borderLeftColor: '#E0B45C' } : undefined} onClick={() => setKey(g.key)}>
                <b><DemoTag on={l.demo} />{l.currency} {l.title.replace(/\s*\([^)]*\)\s*$/, '')}</b><span>{g.list.length} release{g.list.length === 1 ? '' : 's'} · latest {dateText(l.at, z, true)}</span>
              </button>;
            })}
          </div>
          <div className="nix-box">
            {sel ? (
              <>
                <h3>{sel.list[0]!.currency} {sel.list[0]!.title} <ImpactLabel impact={sel.list[0]!.impact} /></h3>
                <HistoryChart list={sel.list} />
                <div className="nix-tablewrap" style={{ display: 'block' }}>
                  <table className="nix-mini"><thead><tr><th>Date</th><th>Actual</th><th>Forecast</th><th>Previous</th><th>Revised</th><th>vs forecast</th></tr></thead>
                    <tbody>{sel.list.map(e => { const s = surprise(e.actual, e.forecast); return <tr key={e.id} onClick={() => store.select(e.id)} style={{ cursor: 'pointer' }}><td>{dateText(e.at, z, true)}</td><td><ActualVal e={e} /></td><td><Val v={e.forecast} /></td><td><Val v={e.previous} /></td><td><Val v={e.revised} /></td><td className="t2">{s ? s.text : '—'}</td></tr>; })}</tbody></table>
                </div>
              </>
            ) : <p className="t2">Choose an indicator to see its releases, actual against forecast and revisions.</p>}
          </div>
        </div>
      )}
    </>
  );
}
