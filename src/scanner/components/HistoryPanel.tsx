import { useMemo, useState } from 'react';
import type { HistoryRecord, HistoryStatus } from '../history.ts';
import { HISTORY_STATUSES, STATUS_LABEL, eatDay, filterHistory, historyStats } from '../history.ts';
import { eatTime, fmt } from '../model.ts';
import type { ScannerInstrument, Tone } from '../types.ts';
import { maStrategyText } from '../../../server/lib/mastrategy.js';
import { Card, Pill } from './ui.tsx';

const tone: Record<HistoryStatus, Tone> = { ACTIVE: 'gold', TRACKING: 'muted', SIM_TP: 'good', SIM_SL: 'bad', INVALIDATED: 'muted', EXPIRED: 'muted' };
const short: Record<HistoryStatus, string> = { ACTIVE: 'Active', TRACKING: 'Tracking', SIM_TP: 'Sim. TP1', SIM_SL: 'Sim. SL', INVALIDATED: 'Invalidated', EXPIRED: 'Expired' };
const PAGE = 10;

export function HistoryPanel({ records, universe, persisted, enabled }: { records: readonly HistoryRecord[]; universe: readonly ScannerInstrument[]; persisted: boolean; enabled: boolean }) {
  const [symbol, setSymbol] = useState('');
  const [timeframe, setTimeframe] = useState('');
  const [date, setDate] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const rows = useMemo(() => filterHistory(records, { symbol, timeframe, date, status }), [records, symbol, timeframe, date, status]);
  const stats = historyStats(records);
  const tfs = [...new Set(records.map(r => r.timeframe))].sort();
  const days = [...new Set(records.map(r => eatDay(r.generatedAt)))].sort().reverse();
  const display = (s: string) => universe.find(u => u.symbol === s)?.display ?? s;
  const digits = (s: string) => universe.find(u => u.symbol === s)?.digits ?? 5;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(Math.min(page, pages - 1) * PAGE, Math.min(page, pages - 1) * PAGE + PAGE);
  const reset = (fn: (v: string) => void) => (v: string) => { fn(v); setPage(0); };
  return (
    <Card title="Signal history" className="msx-history" id="msxHistory"
      aside={<span className="msx-hist-stats">{stats.total} recorded · {stats.open} open · <span className="t-good">{stats.tp} sim. TP</span> · <span className="t-bad">{stats.sl} sim. SL</span> · {stats.invalidated} invalidated · {stats.expired} expired</span>}>
      <div className="msx-hist-filters">
        <select className="msx-input" aria-label="History instrument" value={symbol} onChange={(e) => reset(setSymbol)(e.currentTarget.value)}>
          <option value="">All instruments</option>{universe.map(u => <option key={u.symbol} value={u.symbol}>{u.display}</option>)}
        </select>
        <select className="msx-input" aria-label="History timeframe" value={timeframe} onChange={(e) => reset(setTimeframe)(e.currentTarget.value)}>
          <option value="">All timeframes</option>{tfs.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="msx-input" aria-label="History date" value={date} onChange={(e) => reset(setDate)(e.currentTarget.value)}>
          <option value="">All dates</option>{days.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
        <select className="msx-input" aria-label="History status" value={status} onChange={(e) => reset(setStatus)(e.currentTarget.value)}>
          <option value="">All outcomes</option>{HISTORY_STATUSES.map(s => <option key={s} value={s}>{short[s]}</option>)}
        </select>
      </div>
      {!enabled && <p className="msx-note">History recording is off (Automation → History). Existing records are kept.</p>}
      {!persisted && <p className="msx-note t-bad">This browser blocked local storage: history is kept for this session only.</p>}
      {rows.length === 0 ? (
        <div className="msx-empty"><b>{records.length ? 'No records match' : 'No signals recorded yet'}</b>{records.length ? 'Change the history filters.' : 'BUY and SELL setups from the engine are recorded here as the scanner sees them.'}</div>
      ) : (
        <div className="msx-table-wrap">
          <table className="msx-table msx-hist-table">
            <thead><tr><th scope="col">Time (EAT)</th><th scope="col">Instrument</th><th scope="col">TF</th><th scope="col">Side</th><th scope="col" className="r">Entry</th><th scope="col" className="r">SL</th><th scope="col" className="r">TP1</th><th scope="col">Score</th><th scope="col">EMA 20/50 strategy</th><th scope="col">Outcome</th></tr></thead>
            <tbody id="msxHistoryBody">
              {shown.map(r => (
                <tr key={r.id} data-history={r.status}>
                  <td data-label="Time" className="mono">{eatTime(r.generatedAt, true)}</td>
                  <td data-label="Instrument"><b>{display(r.symbol)}</b></td>
                  <td data-label="TF" className="mono">{r.timeframe}</td>
                  <td data-label="Side"><span className={`t-${r.side === 'BUY' ? 'good' : 'bad'}`}>{r.side}</span></td>
                  <td data-label="Entry" className="r mono">{fmt(r.entry, digits(r.symbol))}</td>
                  <td data-label="SL" className="r mono">{fmt(r.stopLoss, digits(r.symbol))}</td>
                  <td data-label="TP1" className="r mono">{fmt(r.tp1, digits(r.symbol))}</td>
                  <td data-label="Score" className="mono">{r.score ?? '—'} <span className="t-muted">{r.cls}</span></td>
                  <td data-label="EMA 20/50 strategy" title={r.maStrategy?.detail}>{r.maStrategy ? maStrategyText(r.maStrategy) : 'Not recorded'}</td>
                  <td data-label="Outcome"><Pill tone={tone[r.status]} title={`${STATUS_LABEL[r.status]}${r.note ? ` — ${r.note}` : ''}`}>{short[r.status]}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="msx-pager">
          <button type="button" className="msx-btn msx-btn-sm" disabled={page <= 0} onClick={() => setPage(p => Math.max(0, p - 1))}>‹ Newer</button>
          <span>Page {Math.min(page, pages - 1) + 1} of {pages}</span>
          <button type="button" className="msx-btn msx-btn-sm" disabled={page >= pages - 1} onClick={() => setPage(p => Math.min(pages - 1, p + 1))}>Older ›</button>
        </div>
      )}
      <p className="msx-note">Simulated outcomes compare later live prices with the reference levels. They are not fills and not trading results. Stored on this device only.</p>
    </Card>
  );
}
