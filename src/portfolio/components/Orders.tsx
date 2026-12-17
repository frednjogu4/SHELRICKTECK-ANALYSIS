/* 3 · Orders — pending BUY/SELL LIMIT and STOP orders only, with their broker lifecycle. */
import { useState } from 'react';
import type { PendingOrder } from '../../manual/types.ts';
import { num } from '../../manual/risk.ts';
import type { PortfolioSnapshot } from '../store.ts';
import { ORDER_STATUS_TEXT, orderStatus, type OrderStatus } from '../engine.ts';
import { Card, ListState, lots, price, when, NA } from './common.tsx';
import type { Exec } from './exec.ts';

const STATUS_CLASS: Readonly<Record<OrderStatus, string>> = {
  PENDING: 'warn', ACCEPTED: 'good', PARTIALLY_FILLED: 'warn', IN_BOOK: 'good', FILLED: 'info', CANCELLED: 'mute', EXPIRED: 'mute', REJECTED: 'bad', UNKNOWN: 'mute'
};
const LABEL: Readonly<Record<OrderStatus, string>> = {
  PENDING: 'PENDING', ACCEPTED: 'ACCEPTED', PARTIALLY_FILLED: 'PARTIALLY FILLED', IN_BOOK: 'IN BROKER BOOK', FILLED: 'FILLED', CANCELLED: 'CANCELLED', EXPIRED: 'EXPIRED', REJECTED: 'REJECTED', UNKNOWN: 'NOT REPORTED'
};
export function StatusBadge({ s }: { s: OrderStatus }) { return <span className={'pf-status ' + STATUS_CLASS[s]} title={ORDER_STATUS_TEXT[s]}>{LABEL[s]}</span>; }

type Edit = { ticket: number; price: string; sl: string; tp: string } | null;
const ENDED_FILTERS: readonly ('ALL' | OrderStatus)[] = ['ALL', 'CANCELLED', 'EXPIRED', 'REJECTED', 'FILLED', 'PARTIALLY_FILLED'];

export function Orders({ snap, exec }: { snap: PortfolioSnapshot; exec: Exec }) {
  const [edit, setEdit] = useState<Edit>(null);
  const [endedFilter, setEndedFilter] = useState<'ALL' | OrderStatus>('ALL');
  const can = (a: string) => exec.ready && !!snap.connection.capability?.actions.includes(a);
  const anyAction = can('modify') || can('cancel_pending');
  const items = snap.orders.items;
  const ended = snap.endedOrders.items.filter(o => endedFilter === 'ALL' || o.status === endedFilter);
  const log = (exec.snap?.execLog ?? []).filter(r => r.kind === 'pending' || r.kind === 'modify_pending' || r.kind === 'cancel_pending').slice(0, 12);
  return (
    <div className="pf-stack">
      <Card title="Active pending orders" sub="BUY/SELL LIMIT and STOP orders waiting at the broker. A filled order becomes a position and leaves this list."
        actions={<span className="pf-mute">{items.length} active{snap.merged.excludedOrders ? ' · ' + snap.merged.excludedOrders + ' non-pending row(s) excluded' : ''}</span>}>
        <ListState list={snap.orders} what="pending orders" snap={snap}>
          {!items.length ? <div className="pf-empty">No active pending orders on this account.</div> : (
            <div className="pf-table-wrap"><table className="pf-table">
              <thead><tr><th>Ticket</th><th>Symbol</th><th>Type</th><th className="r">Entry</th><th className="r">Volume</th><th className="r">SL</th><th className="r">TP</th><th>Expiration</th><th>Broker status</th><th>Placed</th>{anyAction ? <th>Manage</th> : null}</tr></thead>
              <tbody>
                {items.map((o: PendingOrder) => {
                  const d = snap.specFor(o.symbol)?.digits ?? null;
                  const st = orderStatus(o.state, true, o.volume, o.volumeInitial);
                  const open = edit?.ticket === o.ticket;
                  const errs = open && edit ? [...(num(edit.price) ? [] : ['Enter an entry (trigger) price.']), ...(num(edit.sl) && num(edit.tp) ? [] : ['Stop-loss and take-profit are required.'])] : [];
                  return [
                    <tr key={o.ticket} className={open ? 'sel' : ''}>
                      <td className="mono">#{o.ticket}</td><td><b>{o.symbol}</b></td>
                      <td><span className={'pf-side ' + (o.side === 'BUY' ? 'buy' : 'sell')}>{String(o.type).replace('_', ' ')}</span></td>
                      <td className="r num">{price(o.price, d)}</td>
                      <td className="r num">{lots(o.volume)}{o.volumeInitial && o.volumeInitial > o.volume + 1e-9 ? ' of ' + lots(o.volumeInitial) : ''}</td>
                      <td className="r num">{price(o.sl, d)}</td><td className="r num">{price(o.tp, d)}</td>
                      <td>{o.expiresAt ? when(o.expiresAt) : 'Good till cancelled'}</td>
                      <td><StatusBadge s={st} /></td><td>{when(o.setupAt)}</td>
                      {anyAction ? <td><div className="pf-row nowrap">
                        {can('modify') ? <button type="button" className="pf-btn sm" data-mtc-exec="modify" onClick={() => setEdit({ ticket: o.ticket, price: String(o.price), sl: o.sl ? String(o.sl) : '', tp: o.tp ? String(o.tp) : '' })}>Modify</button> : null}
                        {can('cancel_pending') ? <button type="button" className="pf-btn sm danger" data-mtc-exec="cancel_pending" onClick={() => exec.manage('cancel_pending', o, {})}>Cancel</button> : null}
                      </div></td> : null}
                    </tr>,
                    open && edit ? <tr key={o.ticket + '-e'}><td colSpan={anyAction ? 11 : 10}><div className="pf-inline">
                      <label className="pf-field"><span>Entry</span><input className="pf-input" type="number" value={edit.price} onChange={e => setEdit({ ...edit, price: e.target.value })} /></label>
                      <label className="pf-field"><span>SL</span><input className="pf-input" type="number" value={edit.sl} onChange={e => setEdit({ ...edit, sl: e.target.value })} /></label>
                      <label className="pf-field"><span>TP</span><input className="pf-input" type="number" value={edit.tp} onChange={e => setEdit({ ...edit, tp: e.target.value })} /></label>
                      <button type="button" className="pf-btn sm primary" data-mtc-exec="modify" disabled={errs.length > 0}
                        onClick={() => { if (errs.length) return; exec.manage('modify_pending', o, { price: num(edit.price), sl: num(edit.sl), tp: num(edit.tp) }); setEdit(null); }}>Review change</button>
                      <button type="button" className="pf-btn sm" onClick={() => setEdit(null)}>Cancel</button>
                      {errs.length ? <ul className="pf-errs">{errs.map(e => <li key={e}>{e}</li>)}</ul> : null}
                      <p className="pf-note" style={{ flexBasis: '100%' }}>The bridge refuses a change that increases the money at risk at the stop or extends the expiry.</p>
                    </div></td></tr> : null
                  ];
                })}
              </tbody>
            </table></div>
          )}
        </ListState>
        {!anyAction ? <p className="pf-note">Read-only here. {exec.blocker}</p> : null}
      </Card>

      <Card title="Order history" sub={'Ended pending orders from MT5 (last ' + snap.dealWindow.days + ' days): cancelled, expired, rejected, filled or partially filled.'}
        actions={<div className="pf-row" role="group" aria-label="Filter by status">{ENDED_FILTERS.map(s => (
          <button key={s} type="button" className={'pf-chip' + (endedFilter === s ? ' on' : '')} aria-pressed={endedFilter === s} onClick={() => setEndedFilter(s)}>{s === 'ALL' ? 'All' : LABEL[s as OrderStatus]}</button>
        ))}</div>}>
        <ListState list={snap.endedOrders} what="order history" snap={snap}>
          {!ended.length ? <div className="pf-empty">{snap.endedOrders.items.length ? 'No ended orders with this status.' : 'No ended pending orders in the history window.'}</div> : (
            <div className="pf-table-wrap"><table className="pf-table">
              <thead><tr><th>Ticket</th><th>Symbol</th><th>Type</th><th className="r">Entry</th><th className="r">Volume</th><th>Broker status</th><th>Placed</th><th>Ended</th><th>Result</th></tr></thead>
              <tbody>{ended.slice(0, 200).map(o => (
                <tr key={o.ticket}>
                  <td className="mono">#{o.ticket}</td><td><b>{o.symbol}</b></td><td><span className={'pf-side ' + (o.side === 'BUY' ? 'buy' : 'sell')}>{o.type.replace('_', ' ')}</span></td>
                  <td className="r num">{price(o.price)}</td>
                  <td className="r num">{o.volumeInitial !== null ? lots(o.volumeInitial) : NA}{o.status === 'PARTIALLY_FILLED' && o.volumeCurrent !== null ? ' (' + lots(o.volumeCurrent) + ' unfilled)' : ''}</td>
                  <td><StatusBadge s={o.status} /></td><td>{when(o.setupAt)}</td><td>{when(o.doneAt)}</td>
                  <td>{o.status === 'FILLED' || o.status === 'PARTIALLY_FILLED' ? (o.positionId ? 'Position #' + o.positionId : 'Position (id not reported)') : '—'}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </ListState>
      </Card>

      <Card title="Order requests from this app" sub="Preview → confirmation → broker outcome, from the execution log. Bridge refusals are listed here; they never reach MT5.">
        {!log.length ? <div className="pf-empty">No pending-order requests were made from this app on this device.</div> : (
          <div className="pf-table-wrap"><table className="pf-table">
            <thead><tr><th>Time</th><th>Request</th><th>Symbol</th><th>Mode</th><th>Status</th><th>Detail</th></tr></thead>
            <tbody>{log.map(r => (
              <tr key={r.id}><td>{when(r.at)}</td><td>{r.kind.replace('_', ' ')}</td><td>{r.symbol}</td><td>{r.environment.toUpperCase()}</td>
                <td><span className={'pf-status ' + (r.status === 'BROKER_CONFIRMED' ? 'good' : r.status === 'REJECTED' || r.status === 'UNVERIFIED' ? 'bad' : r.status === 'CANCELLED' ? 'mute' : 'warn')}>{r.status.replace('_', ' ')}</span></td>
                <td className="pf-mute">{r.message}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}
