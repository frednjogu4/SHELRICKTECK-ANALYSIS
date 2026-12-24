/*
 * Mounts Analysis History into #analysisHistoryRoot (#/records). Read-only:
 * it has no order, bridge or storage-write path. It uses the shared card,
 * table and form styles of index.html.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useState } from 'react';
import { collectHistory, filterHistory, historyCsv, NO_FILTER, SOURCES, symbolsOf, type HistoryFilter, type HistoryInput, type HistoryResult, type Lean, type SourceId } from './model.ts';

export interface AnalysisHistoryDeps {
  readonly storage: Storage | null;
  readonly now: () => number;
  readonly signalRows: HistoryInput['signalRows'];
  /** Reads the PC app's signal service; null when this page has no such service (the website). */
  readonly service: () => Promise<readonly unknown[] | null>;
  readonly download: (name: string, text: string) => void;
}
export interface AnalysisHistoryController { refresh(): Promise<void>; dispose(): void }

const PAGE = 50;
const LEAN_LABEL: Readonly<Record<Lean, string>> = { up: 'Bullish / buy', down: 'Bearish / sell', none: 'No direction' };
const LEAN_BADGE: Readonly<Record<Lean, string>> = { up: 'buy', down: 'sell', none: 'gray' };
type ServiceState = 'loading' | 'ready' | 'absent' | 'failed';

function HistoryPage({ data, service, onRefresh, onExport }: { data: HistoryResult; service: ServiceState; onRefresh: () => void; onExport: (rows: ReturnType<typeof filterHistory>) => void }) {
  const [filter, setFilter] = useState<HistoryFilter>(NO_FILTER);
  const [limit, setLimit] = useState(PAGE);
  const rows = filterHistory(data.rows, filter);
  const shown = rows.slice(0, limit);
  const set = (p: Partial<HistoryFilter>) => { setFilter({ ...filter, ...p }); setLimit(PAGE); };
  const present = new Set(data.rows.map(r => r.source));
  return (
    <>
      <div className="view-head">
        <div>
          <h1>Analysis History</h1>
          <p className="sub">Analyses recorded on this device. They are readings, not trades, and nothing here predicts a result.</p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn ghost sm" onClick={onRefresh}>Refresh</button>
          <button type="button" className="btn sm" disabled={!rows.length} onClick={() => onExport(rows)}>Export CSV</button>
        </div>
      </div>
      <div className="row wrap" style={{ gap: 10, marginBottom: 12 }} role="group" aria-label="Filter the history">
        <select className="input" style={{ width: 'auto' }} aria-label="Source" value={filter.source} onChange={e => set({ source: e.target.value as SourceId | '' })}>
          <option value="">All sources</option>
          {(Object.keys(SOURCES) as SourceId[]).filter(s => present.has(s)).map(s => <option key={s} value={s}>{SOURCES[s].label}</option>)}
        </select>
        <select className="input" style={{ width: 'auto' }} aria-label="Market" value={filter.symbol} onChange={e => set({ symbol: e.target.value })}>
          <option value="">All markets</option>
          {symbolsOf(data.rows).map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <select className="input" style={{ width: 'auto' }} aria-label="Direction" value={filter.lean} onChange={e => set({ lean: e.target.value as Lean | '' })}>
          <option value="">Any direction</option>
          {(Object.keys(LEAN_LABEL) as Lean[]).map(l => <option key={l} value={l}>{LEAN_LABEL[l]}</option>)}
        </select>
        <span className="tiny muted" role="status" data-history-count={rows.length}>{rows.length} of {data.rows.length} records{data.rejected ? ` · ${data.rejected} unreadable, not shown` : ''}</span>
      </div>
      {service === 'failed' ? <p className="hint" role="alert">The signal service on this PC did not answer, so its records are missing from this list.</p> : null}
      <div className="card flush">
        {shown.length ? (
          <div className="tbl-wrap">
            <table className="tbl" aria-label="Analysis records">
              <thead><tr><th scope="col">Time (UTC)</th><th scope="col">Market</th><th scope="col">Timeframe</th><th scope="col">Reading</th><th scope="col">Recorded result</th><th scope="col">Source</th></tr></thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.key} data-source={r.source}>
                    <td className="mono">{new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')}</td>
                    <td><b>{r.symbol}</b></td>
                    <td>{r.timeframe || '—'}</td>
                    <td><span className={'badge ' + LEAN_BADGE[r.lean]}>{r.reading}</span></td>
                    <td style={{ whiteSpace: 'normal' }}>{r.result}</td>
                    <td><button type="button" className="btn ghost sm" data-goto={SOURCES[r.source].view} aria-label={'Open ' + SOURCES[r.source].label}>{SOURCES[r.source].label}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty"><b>{data.rows.length ? 'No record matches these filters' : 'No analyses recorded yet'}</b>{data.rows.length ? 'Clear a filter to see more.' : 'Records appear after you use the Signal Analyzer, Market Scanner, Sniper or Pro Scalper pages.'}</div>
        )}
      </div>
      {rows.length > limit ? <div className="center" style={{ marginTop: 12 }}><button type="button" className="btn ghost sm" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</button></div> : null}
    </>
  );
}

export function mountAnalysisHistory(root: HTMLElement, deps: AnalysisHistoryDeps): AnalysisHistoryController {
  const reactRoot: Root = createRoot(root);
  let disposed = false, serviceRows: readonly unknown[] = [], service: ServiceState = 'loading', run = 0;
  const paint = () => {
    if (disposed) return;
    const data = collectHistory({ storage: deps.storage, now: deps.now(), serviceRows, signalRows: deps.signalRows });
    flushSync(() => reactRoot.render(<HistoryPage data={data} service={service} onRefresh={() => { void refresh(); }}
      onExport={rows => deps.download('analysis-history-' + new Date(deps.now()).toISOString().slice(0, 10) + '.csv', historyCsv(rows))} />));
  };
  async function refresh(): Promise<void> {
    const id = ++run;
    paint(); /* the device records need no network */
    let next: readonly unknown[] | null = null, state: ServiceState;
    try { next = await deps.service(); state = next ? 'ready' : 'absent'; } catch { state = 'failed'; }
    if (disposed || id !== run) return;
    if (next) serviceRows = next;
    service = state;
    paint();
  }
  return { refresh, dispose() { if (disposed) return; disposed = true; reactRoot.unmount(); } };
}
