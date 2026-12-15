/* D. Chronological alert feed with H. quick filters. */
import { useEffect, useMemo, useState } from 'react';
import type { Alert, AssetClass } from '../types.ts';
import { ASSET_LABEL, DIRECTIONS, KINDS, KIND_LABEL, QUICK_MARKETS, TIMEFRAMES } from '../types.ts';
import type { AlertStore, AlertSnapshot } from '../store.ts';
import { CONF_BANDS, DEFAULT_FILTERS, SORT_LABEL, STATUS_FILTERS, STATUS_FILTER_LABEL, applyFilters, isArchived, isNew, toCsv, type Filters, type SortKey, type ViewCtx } from '../model.ts';
import { effectiveStatus, isOpen } from '../lifecycle.ts';
import { Conf, DemoTag, DirBadge, Pills, StatusBadge, timeText, useDebounced } from './bits.tsx';
import { Empty } from '../../command/components/ui.tsx';

export function download(name: string, text: string, type: string): boolean {
  try {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch { return false; }
}

const sourceShort = (a: Alert) => (a.demo ? 'DEMONSTRATION ENGINE' : a.origin === 'durable' ? 'Durable engine' : a.origin === 'browser' ? 'Sniper monitor' : 'Health check');

export function AlertFeed({ store, snap, ctx, filters, setFilters, onOpen, selected }: { store: AlertStore; snap: AlertSnapshot; ctx: ViewCtx; filters: Filters; setFilters: (f: Filters) => void; onOpen: (id: string) => void; selected: string | null }) {
  const [query, setQuery] = useState(filters.query);
  const q = useDebounced(query, 250);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  useEffect(() => { if (q !== filters.query) setFilters({ ...filters, query: q }); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQuery(filters.query); }, [filters.query]);
  useEffect(() => { setPage(0); }, [filters]);
  const set = (p: Partial<Filters>) => setFilters({ ...filters, ...p });
  const rows = useMemo(() => applyFilters(snap.alerts, filters, ctx), [snap.alerts, filters, ctx]);
  const size = snap.prefs.pageSize;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const pg = Math.min(page, pages - 1);
  const shown = rows.slice(pg * size, pg * size + size);
  const instruments = useMemo(() => [...new Set(snap.alerts.filter(a => a.origin !== 'system').map(a => a.instrument))].sort(), [snap.alerts]);
  const band = filters.confMin === -1 ? 'unscored' : CONF_BANDS.find(b => b.id !== 'unscored' && b.min === filters.confMin && b.max === filters.confMax)?.id ?? 'any';
  const setBand = (id: string) => {
    if (id === 'any') return set({ confMin: null, confMax: null, includeUnscored: true });
    if (id === 'unscored') return set({ confMin: -1, confMax: -1, includeUnscored: true });
    const b = CONF_BANDS.find(x => x.id === id);
    if (b) set({ confMin: b.min, confMax: b.max, includeUnscored: false });
  };
  const counts = useMemo(() => Object.fromEntries(STATUS_FILTERS.map(s => [s, applyFilters(snap.alerts, { ...DEFAULT_FILTERS, status: s }, ctx).length])), [snap.alerts, ctx]);
  const exportCsv = () => download('sniper-alerts-' + new Date(ctx.now).toISOString().slice(0, 10) + (snap.demo ? '-SAMPLE' : '') + '.csv', toCsv(rows, ctx.now), 'text/csv;charset=utf-8');
  const active = JSON.stringify({ ...filters, query: '' }) !== JSON.stringify({ ...DEFAULT_FILTERS, query: '' }) || !!filters.query;

  return (
    <div>
      <div className="nix-tabs" role="group" aria-label="Status filter" style={{ marginBottom: 8 }}>
        {STATUS_FILTERS.map(s => <button key={s} type="button" aria-selected={filters.status === s} aria-pressed={filters.status === s} data-sac-status={s} onClick={() => set({ status: s })}>{STATUS_FILTER_LABEL[s]}<span className="cnt">{counts[s]}</span></button>)}
      </div>
      <div className={'nix-filters' + (more ? '' : ' collapsed')}>
        <div className="nix-frow">
          <input className="mcc-input nix-search" type="search" placeholder="Search instrument, source, signal ID, explanation…" aria-label="Search alerts" value={query} onChange={e => setQuery(e.target.value)} />
          <label className="nix-field" style={{ flexDirection: 'row', alignItems: 'center' }}><span>Sort</span>
            <select className="mcc-input" aria-label="Sort alerts" value={filters.sort} onChange={e => set({ sort: e.target.value as SortKey })}>{(Object.keys(SORT_LABEL) as SortKey[]).map(k => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}</select>
          </label>
          <button type="button" className="mcc-btn nix-ftoggle" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Fewer filters' : 'More filters'}</button>
          {active ? <button type="button" className="mcc-link" onClick={() => { setQuery(''); setFilters(DEFAULT_FILTERS); }}>Clear filters</button> : null}
        </div>
        <Pills<AssetClass> label="Market" all={QUICK_MARKETS} value={filters.market === 'all' ? [] : [filters.market]} single onChange={v => set({ market: v[0] ?? 'all' })} text={v => ASSET_LABEL[v]} />
        <div className="nix-frow opt"><Pills label="Timeframe" all={TIMEFRAMES} value={filters.timeframes} onChange={v => set({ timeframes: v })} text={v => v} /></div>
        <div className="nix-frow opt"><Pills label="Direction" all={DIRECTIONS} value={filters.directions} onChange={v => set({ directions: v })} text={v => v} /></div>
        <div className="nix-frow opt">
          <label className="nix-field"><span>Confidence</span>
            <select className="mcc-input" aria-label="Confidence band" value={band} onChange={e => setBand(e.target.value)}>
              <option value="any">Any (including not scored)</option>
              {CONF_BANDS.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
            </select>
          </label>
          <label className="nix-field"><span>Alert type</span>
            <select className="mcc-input" aria-label="Alert type" value={filters.kinds[0] ?? ''} onChange={e => set({ kinds: e.target.value ? [e.target.value as Alert['kind']] : [] })}>
              <option value="">All types</option>
              {KINDS.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </label>
          <label className="nix-field"><span>Instrument</span>
            <select className="mcc-input" aria-label="Instrument" value={filters.instrument} onChange={e => set({ instrument: e.target.value })}>
              <option value="">All instruments</option>
              {instruments.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="nix-field"><span>Source</span>
            <select className="mcc-input" aria-label="Alert source" value={filters.origin} onChange={e => set({ origin: e.target.value as Filters['origin'] })}>
              <option value="all">All sources</option><option value="durable">Durable engine</option><option value="browser">Sniper monitor</option><option value="system">Health checks</option>
            </select>
          </label>
          <label className="nix-field"><span>From</span><input className="mcc-input" type="date" aria-label="From date" value={filters.from} onChange={e => set({ from: e.target.value })} /></label>
          <label className="nix-field"><span>To</span><input className="mcc-input" type="date" aria-label="To date" value={filters.to} onChange={e => set({ to: e.target.value })} /></label>
        </div>
      </div>
      <div className="nix-frow" style={{ justifyContent: 'space-between', margin: '4px 0 8px' }}>
        <span className="t2" style={{ fontSize: 12 }} aria-live="polite">{rows.length} alert{rows.length === 1 ? '' : 's'}{snap.demo ? ' (SAMPLE)' : ''}</span>
        <span className="nix-frow">
          <button type="button" className="mcc-btn" disabled={snap.demo || !rows.some(a => isNew(a, ctx))} onClick={() => store.markSeen(rows.map(a => a.id))}>Mark shown as read</button>
          <button type="button" className="mcc-btn" disabled={!rows.length} onClick={exportCsv}>Export CSV</button>
        </span>
      </div>
      {!snap.alerts.length ? (
        <Empty title={snap.demo ? 'No sample alerts' : 'No alerts yet'}>
          {snap.demo ? '' : 'Alerts appear here when the durable engine records a signal, when the Sniper monitor reads one of your selected markets, or when a health check finds a problem. Nothing is generated by this page.'}
        </Empty>
      ) : !rows.length ? (
        <Empty title="No alerts match these filters"><button type="button" className="mcc-link" onClick={() => { setQuery(''); setFilters(DEFAULT_FILTERS); }}>Clear filters</button></Empty>
      ) : (
        <>
          <div className="nix-tablewrap">
            <table className="nix-table sac-feed">
              <caption className="sr-only">Sniper alerts, {SORT_LABEL[filters.sort].toLowerCase()} first</caption>
              <thead><tr><th scope="col">Time</th><th scope="col">Instrument</th><th scope="col">Direction</th><th scope="col">Timeframe</th><th scope="col">Alert type</th><th scope="col">Confidence</th><th scope="col">Status</th><th scope="col">Source</th></tr></thead>
              <tbody>
                {shown.map(a => {
                  const st = effectiveStatus(a, ctx.now);
                  const ended = !isOpen({ status: st }) || isArchived(a, ctx);
                  return (
                    <tr key={a.id} tabIndex={0} data-sac-alert={a.id} className={(isNew(a, ctx) ? 'unseen ' : '') + (ended ? 'ended ' : '') + (selected === a.id ? 'sel' : '')} onClick={() => onOpen(a.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(a.id); } }} aria-label={a.instrument + ' ' + (a.direction ?? '') + ' ' + KIND_LABEL[a.kind] + ', ' + st.toLowerCase() + '. Open details.'}>
                      <td className="nix-time"><b>{timeText(a.updatedAt)}</b><span>created {timeText(a.createdAt, true).slice(5, 16)}</span></td>
                      <td><DemoTag on={a.demo} /><b>{a.instrument}</b>{a.version > 1 ? <small className="t2"> v{a.version}</small> : null}</td>
                      <td><DirBadge d={a.direction} muted={ended} /></td>
                      <td>{a.timeframe}</td>
                      <td className="sac-msg">{KIND_LABEL[a.kind]}<small>{a.events.at(-1)?.explanation}</small></td>
                      <td><Conf a={a} /></td>
                      <td><StatusBadge a={a} now={ctx.now} /></td>
                      <td className="t2">{sourceShort(a)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="nix-cards">
            {shown.map(a => {
              const st = effectiveStatus(a, ctx.now);
              const ended = !isOpen({ status: st });
              return (
                <button key={a.id} type="button" className={'nix-ecard sac-ecard' + (isNew(a, ctx) ? ' unseen' : '') + (ended ? ' ended' : '')} onClick={() => onOpen(a.id)}>
                  <span className="top"><span>{timeText(a.updatedAt)} · {a.timeframe}</span><StatusBadge a={a} now={ctx.now} /></span>
                  <span><DemoTag on={a.demo} /><b>{a.instrument}</b> <DirBadge d={a.direction} muted={ended} /> <span className="t2">{KIND_LABEL[a.kind]}</span></span>
                  <span className="t2" style={{ fontSize: 12 }}>{a.events.at(-1)?.explanation}</span>
                  <span className="top"><span>Confidence <Conf a={a} /></span><span>{sourceShort(a)}</span></span>
                </button>
              );
            })}
          </div>
          {pages > 1 ? (
            <nav className="nix-pager" aria-label="Alert pages">
              <button type="button" className="mcc-btn" disabled={pg === 0} onClick={() => setPage(pg - 1)}>Previous</button>
              <span>Page {pg + 1} of {pages}</span>
              <button type="button" className="mcc-btn" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>Next</button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
