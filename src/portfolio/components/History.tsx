/* 4 · Trade History — closed (and partially closed) positions reconstructed from MT5 deals. */
import { useState } from 'react';
import type { PortfolioSnapshot, PortfolioStore } from '../store.ts';
import { durationText, tradesCsv, type TradeFilter } from '../engine.ts';
import { Card, ListState, download, lots, money, price, tone, when, NA } from './common.tsx';

const dayMs = (v: string, end: boolean): number | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(v + (end ? 'T23:59:59.999Z' : 'T00:00:00.000Z'));
  return Number.isFinite(t) ? t : null;
};
const dayStr = (ms: number | null) => (ms === null ? '' : new Date(ms).toISOString().slice(0, 10));

export function History({ snap, store }: { snap: PortfolioSnapshot; store: PortfolioStore }) {
  const [limit, setLimit] = useState(100);
  const [note, setNote] = useState('');
  const f = snap.filter, rows = snap.filtered, ccy = snap.account?.currency ?? null;
  const set = (patch: Partial<TradeFilter>) => { store.setFilter(patch); setLimit(100); };
  const net = rows.reduce((a, t) => a + t.net, 0);
  const exportCsv = () => {
    const csv = tradesCsv(rows, { currency: ccy, account: snap.scope?.accountMasked ?? null, environment: snap.scope?.environment ?? null });
    const ok = download('shelricktech-' + (snap.scope?.environment ?? 'account') + '-trade-history-' + new Date(snap.now).toISOString().slice(0, 10) + '.csv', csv);
    setNote(ok ? `Exported ${rows.length} row(s) with the current filters.` : 'The browser blocked the download.');
  };
  return (
    <Card title="Closed trades" sub={'One row per MT5 position, from broker deals (last ' + snap.dealWindow.days + ' days). Realized P/L is the broker net after commission, swap and fees; floating P/L is not included.'}
      actions={<><button type="button" className="pf-btn sm" disabled={snap.deals.state === 'loading'} onClick={() => { void store.loadHistory(); }}>Reload history</button>
        <button type="button" className="pf-btn sm" disabled={!rows.length} onClick={exportCsv}>Export CSV</button></>}>
      <div className="pf-filters" role="group" aria-label="History filters">
        <label className="pf-field"><span>Instrument</span><select className="pf-input" value={f.symbol} onChange={e => set({ symbol: e.target.value })}>
          <option value="ALL">All</option>{snap.symbols.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="pf-field"><span>Direction</span><select className="pf-input" value={f.side} onChange={e => set({ side: e.target.value as TradeFilter['side'] })}>
          <option value="ALL">All</option><option value="BUY">BUY</option><option value="SELL">SELL</option></select></label>
        <label className="pf-field"><span>Result</span><select className="pf-input" value={f.result} onChange={e => set({ result: e.target.value as TradeFilter['result'] })}>
          <option value="ALL">All</option><option value="WIN">Profit</option><option value="LOSS">Loss</option><option value="BREAKEVEN">Break-even</option></select></label>
        <label className="pf-field"><span>Status</span><select className="pf-input" value={f.status} onChange={e => set({ status: e.target.value as TradeFilter['status'] })}>
          <option value="ALL">All</option><option value="closed">Fully closed</option><option value="partial">Partially closed (still open)</option></select></label>
        <label className="pf-field"><span>Closing reason</span><select className="pf-input" value={f.reason} onChange={e => set({ reason: e.target.value })}>
          <option value="ALL">All</option>{snap.reasons.map(r => <option key={r} value={r}>{r}</option>)}</select></label>
        <label className="pf-field"><span>From (UTC)</span><input className="pf-input" type="date" value={dayStr(f.from)} onChange={e => set({ from: dayMs(e.target.value, false) })} /></label>
        <label className="pf-field"><span>To (UTC)</span><input className="pf-input" type="date" value={dayStr(f.to)} onChange={e => set({ to: dayMs(e.target.value, true) })} /></label>
        <button type="button" className="pf-btn sm" onClick={() => { store.resetFilter(); setLimit(100); }}>Reset filters</button>
      </div>
      <p className="pf-mute" role="status">{rows.length} of {snap.trades.length} trade(s) · realized <b className={tone(net)}>{money(net, ccy, true)}</b>{note ? ' · ' + note : ''}</p>
      {snap.dealWindow.truncated ? <p className="pf-note warn">The bridge returned only the newest 300 deals; older trades in the window are not shown and period totals may be incomplete.</p> : null}
      <ListState list={snap.deals} what="deal history" snap={snap}>
        {!rows.length ? <div className="pf-empty">{snap.trades.length ? 'No trades match these filters.' : 'No closed trades in the history window.'}</div> : (
          <div className="pf-table-wrap"><table className="pf-table">
            <thead><tr><th>Ticket</th><th>Instrument</th><th>Direction</th><th className="r">Entry</th><th className="r">Exit</th><th className="r">Volume</th><th className="r">Realized P/L</th>
              <th className="r">Commission</th><th className="r">Swap</th><th>Closing reason</th><th>Duration</th><th>Closed (EAT)</th></tr></thead>
            <tbody>{rows.slice(0, limit).map(t => (
              <tr key={t.ticket}>
                <td className="mono">#{t.ticket}{t.status === 'partial' ? <span className="pf-status warn" title="The position is still open; this is its realized part"> PARTIAL</span> : null}</td>
                <td><b>{t.symbol}</b></td><td>{t.side ? <span className={'pf-side ' + (t.side === 'BUY' ? 'buy' : 'sell')}>{t.side}</span> : NA}</td>
                <td className="r num">{price(t.entry)}</td><td className="r num">{price(t.exit)}</td><td className="r num">{lots(t.volume)}</td>
                <td className={'r num ' + tone(t.net)}><b>{money(t.net, null, true)}</b>{t.costsComplete ? null : <span className="pf-mute" title="The entry deal is outside the loaded window, so its commission is not included"> *</span>}</td>
                <td className="r num">{money(t.commission, null, true)}</td><td className="r num">{money(t.swap, null, true)}</td>
                <td>{t.reason}{t.reversal ? ' (reversal)' : ''}</td><td>{durationText(t.durationMs)}</td><td>{when(t.closedAt)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {rows.length > limit ? <button type="button" className="pf-btn sm" onClick={() => setLimit(limit + 200)}>Show more ({rows.length - limit} more)</button> : null}
      </ListState>
      <p className="pf-note">{rows.some(t => !t.costsComplete) ? '* Entry deal outside the loaded window: that trade’s entry commission is not included. ' : ''}Amounts are in the account currency{ccy ? ' (' + ccy + ')' : ''}. Times are East Africa Time; the CSV uses UTC.</p>
    </Card>
  );
}
