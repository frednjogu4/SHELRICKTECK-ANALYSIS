/* Manual Trading Centre — bottom panel: positions, pending orders, history, risk, execution log, audit. */
import { useMemo, useState } from 'react';
import type { ManualSnapshot, ManualStore } from '../store.ts';
import { MARKETS, norm } from '../store.ts';
import type { BottomTab, Deal, PendingOrder, Position, SymbolSpec } from '../types.ts';
import { num, riskMonitor, validateModify, validatePartial } from '../risk.ts';
import { eatClock, eatDate } from '../../command/sessions.ts';

const money = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const when = (ms: number | null | undefined) => (ms ? eatDate(ms, false) + ' ' + eatClock(ms) : '—');
const tone = (v: number | null | undefined) => (v === null || v === undefined ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '');

/** The watchlist row whose broker symbol matches an MT5 symbol (XAUUSDm → XAUUSD). */
function rowForSymbol(snap: ManualSnapshot, symbol: string) {
  const n = norm(symbol);
  return snap.rows.find(r => norm(r.bridgeSymbol) === n) ?? snap.rows.find(r => n.startsWith(norm(r.display))) ?? null;
}
function specFor(snap: ManualSnapshot, symbol: string): SymbolSpec | null { return rowForSymbol(snap, symbol)?.spec ?? null; }
function digitsFor(snap: ManualSnapshot, symbol: string): number { return rowForSymbol(snap, symbol)?.digits ?? 5; }
const px = (v: number | null | undefined, d: number) => (v === null || v === undefined || !Number.isFinite(v) || v <= 0 ? '—' : v.toFixed(d));

function download(name: string, rows: (string | number)[][]): void {
  const csv = rows.map(r => r.map(c => { const s = String(c ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n');
  try {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch { /* download blocked */ }
}

type Edit = { kind: 'modify' | 'partial' | 'modify_pending'; ticket: number; sl: string; tp: string; lots: string; price: string } | null;

function Positions({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const [edit, setEdit] = useState<Edit>(null);
  const L = snap.positions;
  if (L.state === 'unavailable' || (!snap.connection.localApp && !L.items.length)) return <div className="mtc-empty">Open positions are read from your MT5 terminal by the PC bridge. They are not available on this surface.</div>;
  if (L.state === 'idle') return <div className="mtc-empty">Connect the local MT5 bridge to see your open positions.</div>;
  if (L.state === 'loading' && !L.items.length) return <div className="mtc-empty">Reading positions from MT5…</div>;
  return (
    <>
      {L.state === 'failed' ? <p className="mtc-note down">Last refresh failed: {L.error}. The rows below may be out of date.</p> : null}
      {!L.items.length ? <div className="mtc-empty">No open positions on this account.</div> : (
        <div className="mtc-table-wrap"><table className="mtc-table">
          <thead><tr><th>Symbol</th><th>Side</th><th className="r">Lots</th><th className="r">Entry</th><th className="r">Current</th><th className="r">SL</th><th className="r">TP</th><th className="r">Net P/L</th><th className="r">Swap</th><th className="r">Comm.</th><th>Opened</th><th>Actions</th></tr></thead>
          <tbody>
            {L.items.map(p => {
              const d = digitsFor(snap, p.symbol);
              const open = edit && edit.ticket === p.ticket;
              return [
                <tr key={p.ticket} className={open ? 'sel' : ''}>
                  <td><b>{p.symbol}</b> <span className="mute">#{p.ticket}</span></td>
                  <td className={p.side === 'BUY' ? 'up' : 'down'}>{p.side}</td>
                  <td className="r num">{p.volume}</td><td className="r num">{px(p.entry, d)}</td><td className="r num">{px(p.current, d)}</td>
                  <td className="r num">{px(p.sl, d)}</td><td className="r num">{px(p.tp, d)}</td>
                  <td className={'r num ' + tone(p.netProfit ?? p.profit)}>{money(p.netProfit ?? p.profit)}</td>
                  <td className="r num">{money(p.swap)}</td><td className="r num">{money(p.commission)}</td>
                  <td>{when(p.openedAt)}</td>
                  <td><div className="mtc-row" style={{ flexWrap: 'nowrap' }}>
                    <button type="button" className="mtc-act" data-mtc-exec="modify" onClick={() => setEdit({ kind: 'modify', ticket: p.ticket, sl: p.sl ? String(p.sl) : '', tp: p.tp ? String(p.tp) : '', lots: '', price: '' })}>SL/TP</button>
                    <button type="button" className="mtc-act" data-mtc-exec="partial_close" onClick={() => setEdit({ kind: 'partial', ticket: p.ticket, sl: '', tp: '', lots: '', price: '' })}>Partial</button>
                    <button type="button" className="mtc-act danger" data-mtc-exec="close" onClick={() => { void store.reviewClose(p); }}>Close</button>
                  </div></td>
                </tr>,
                open ? <tr key={p.ticket + '-edit'}><td colSpan={12}><PositionEditor store={store} snap={snap} p={p} edit={edit as NonNullable<Edit>} setEdit={setEdit} /></td></tr> : null
              ];
            })}
          </tbody>
        </table></div>
      )}
      <p className="mtc-note">SL/TP changes, partial closes and closes use the bridge&apos;s guarded preview → confirm path. Only tickets this app placed (its magic number) can be amended here. A stop can be tightened, never widened. Manage other tickets in MT5.</p>
    </>
  );
}

function PositionEditor({ store, snap, p, edit, setEdit }: { store: ManualStore; snap: ManualSnapshot; p: Position; edit: NonNullable<Edit>; setEdit: (e: Edit) => void }) {
  const row = rowForSymbol(snap, p.symbol);
  const quote = row?.quote ?? { bid: null, ask: null, at: 0, dayHigh: null, dayLow: null, changePct: null, source: 'none' as const };
  const spec = row?.spec ?? null;
  const errs = edit.kind === 'modify' ? validateModify(p, num(edit.sl), num(edit.tp), quote, spec) : validatePartial(p, num(edit.lots), spec);
  const step = spec?.volumeStep ?? 0.01;
  return (
    <div className="mtc-inline">
      {edit.kind === 'modify' ? (<>
        <label className="mtc-field"><span>New SL</span><input className="mcc-input num" type="number" value={edit.sl} onChange={e => setEdit({ ...edit, sl: e.target.value })} /></label>
        <label className="mtc-field"><span>New TP</span><input className="mcc-input num" type="number" value={edit.tp} onChange={e => setEdit({ ...edit, tp: e.target.value })} /></label>
        <button type="button" className="mcc-btn sm" onClick={() => setEdit({ ...edit, sl: String(p.entry) })} title="Move the stop to the entry price (only allowed once price has moved far enough)">SL → break-even</button>
      </>) : (<>
        <label className="mtc-field"><span>Lots to close (of {p.volume})</span><input className="mcc-input num" type="number" step={step} value={edit.lots} onChange={e => setEdit({ ...edit, lots: e.target.value })} /></label>
        <button type="button" className="mcc-btn sm" onClick={() => setEdit({ ...edit, lots: String(Math.floor((p.volume / 2) / step + 1e-9) * step > 0 ? Number((Math.floor((p.volume / 2) / step + 1e-9) * step).toFixed(8)) : '') })}>50%</button>
      </>)}
      <button type="button" className="mcc-btn sm primary" data-mtc-exec={edit.kind === 'modify' ? 'modify' : 'partial_close'}
        onClick={() => { if (errs.length) return; void store.reviewManagement(edit.kind === 'modify' ? 'modify' : 'partial_close', p, { sl: num(edit.sl), tp: num(edit.tp), lots: num(edit.lots) }); setEdit(null); }}>Review change</button>
      <button type="button" className="mcc-btn sm" onClick={() => setEdit(null)}>Cancel</button>
      {errs.length ? <ul className="mtc-msgs" style={{ flexBasis: '100%' }}>{errs.map(e => <li key={e} className="err">{e}</li>)}</ul> : null}
    </div>
  );
}

function Pending({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const [edit, setEdit] = useState<Edit>(null);
  const L = snap.pending;
  if (L.state === 'unavailable' || (!snap.connection.localApp && !L.items.length)) return <div className="mtc-empty">Pending orders are read from your MT5 terminal by the PC bridge.</div>;
  if (L.state === 'idle') return <div className="mtc-empty">Connect the local MT5 bridge to see pending orders.</div>;
  if (!L.items.length) return <div className="mtc-empty">{L.state === 'failed' ? 'Pending orders could not be read: ' + L.error : 'No pending orders.'}</div>;
  return (
    <div className="mtc-table-wrap"><table className="mtc-table">
      <thead><tr><th>Symbol</th><th>Type</th><th className="r">Lots</th><th className="r">Trigger</th><th className="r">Distance</th><th className="r">SL</th><th className="r">TP</th><th>Expiry</th><th>Placed</th><th>Actions</th></tr></thead>
      <tbody>
        {L.items.map((o: PendingOrder) => {
          const d = digitsFor(snap, o.symbol);
          const row = rowForSymbol(snap, o.symbol);
          const ref = o.side === 'BUY' ? row?.quote.ask : row?.quote.bid;
          const pt = row?.spec?.point;
          const dist = ref && pt ? Math.round(Math.abs(o.price - ref) / pt) + ' pts' : '—';
          const open = edit && edit.ticket === o.ticket;
          const errs = open ? [
            ...(num(edit.price) ? [] : ['Enter a trigger price.']),
            ...(num(edit.sl) && num(edit.tp) ? [] : ['Stop-loss and take-profit are required.'])
          ] : [];
          return [
            <tr key={o.ticket} className={open ? 'sel' : ''}>
              <td><b>{o.symbol}</b> <span className="mute">#{o.ticket}</span></td>
              <td className={o.side === 'BUY' ? 'up' : 'down'}>{String(o.type).replace('_', ' ')}</td>
              <td className="r num">{o.volume}</td><td className="r num">{px(o.price, d)}</td><td className="r num">{dist}</td>
              <td className="r num">{px(o.sl, d)}</td><td className="r num">{px(o.tp, d)}</td>
              <td>{o.expiresAt ? when(o.expiresAt) : 'GTC'}</td><td>{when(o.setupAt)}</td>
              <td><div className="mtc-row" style={{ flexWrap: 'nowrap' }}>
                <button type="button" className="mtc-act" data-mtc-exec="modify" onClick={() => setEdit({ kind: 'modify_pending', ticket: o.ticket, sl: o.sl ? String(o.sl) : '', tp: o.tp ? String(o.tp) : '', lots: '', price: String(o.price) })}>Modify</button>
                <button type="button" className="mtc-act danger" data-mtc-exec="cancel_pending" onClick={() => { void store.reviewManagement('cancel_pending', o, {}); }}>Cancel</button>
              </div></td>
            </tr>,
            open ? <tr key={o.ticket + '-e'}><td colSpan={10}><div className="mtc-inline">
              <label className="mtc-field"><span>Trigger</span><input className="mcc-input num" type="number" value={edit.price} onChange={e => setEdit({ ...edit, price: e.target.value })} /></label>
              <label className="mtc-field"><span>SL</span><input className="mcc-input num" type="number" value={edit.sl} onChange={e => setEdit({ ...edit, sl: e.target.value })} /></label>
              <label className="mtc-field"><span>TP</span><input className="mcc-input num" type="number" value={edit.tp} onChange={e => setEdit({ ...edit, tp: e.target.value })} /></label>
              <button type="button" className="mcc-btn sm primary" data-mtc-exec="modify" onClick={() => { if (errs.length) return; void store.reviewManagement('modify_pending', o, { sl: num(edit.sl), tp: num(edit.tp), price: num(edit.price) }); setEdit(null); }}>Review change</button>
              <button type="button" className="mcc-btn sm" onClick={() => setEdit(null)}>Cancel</button>
              {errs.length ? <ul className="mtc-msgs" style={{ flexBasis: '100%' }}>{errs.map(e => <li key={e} className="err">{e}</li>)}</ul> : null}
              <p className="mtc-note" style={{ flexBasis: '100%' }}>The bridge refuses any change that increases the money at risk at the stop or extends the expiry.</p>
            </div></td></tr> : null
          ];
        })}
      </tbody>
    </table></div>
  );
}

function History({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const L = snap.deals;
  const [sym, setSym] = useState('');
  const deals = useMemo(() => L.items.filter(d => !sym || norm(d.symbol).startsWith(norm(sym))), [L.items, sym]);
  const exits = deals.filter(d => d.entry === 'OUT' || d.entry === 'INOUT');
  const net = deals.reduce((a, d) => a + d.net, 0);
  const wins = exits.filter(d => d.net > 0).length;
  const fees = deals.reduce((a, d) => a + d.commission + d.fee, 0);
  return (
    <>
      <div className="mtc-row" style={{ marginBottom: 6 }}>
        <div className="mcc-seg" role="group" aria-label="History window">
          {[1, 7, 30, 90].map(n => <button key={n} type="button" className={snap.historyDays === n ? 'on' : ''} aria-pressed={snap.historyDays === n} onClick={() => { void store.loadDeals(n); }}>{n === 1 ? 'Today' : n + ' d'}</button>)}
        </div>
        <select className="mcc-input" aria-label="Filter by symbol" value={sym} onChange={e => setSym(e.target.value)}>
          <option value="">All symbols</option>{MARKETS.map(m => <option key={m.display} value={m.display}>{m.display}</option>)}
        </select>
        <button type="button" className="mcc-btn sm" disabled={!deals.length} onClick={() => download('mt5-deals-' + snap.historyDays + 'd.csv', [
          ['time_utc', 'deal', 'position', 'symbol', 'side', 'entry', 'volume', 'price', 'profit', 'commission', 'swap', 'fee', 'net', 'comment'],
          ...deals.map((d: Deal) => [new Date(d.at).toISOString(), d.deal, d.positionId, d.symbol, d.side, d.entry, d.volume, d.price, d.profit, d.commission, d.swap, d.fee, d.net, d.comment])])}>Export CSV</button>
      </div>
      {L.state === 'idle' || L.state === 'unavailable' ? <div className="mtc-empty">Trade history comes from your MT5 deal history through the PC bridge.</div>
        : L.state === 'loading' && !L.items.length ? <div className="mtc-empty">Reading MT5 deal history…</div>
          : L.state === 'failed' ? <div className="mtc-empty">History could not be read: {L.error}</div>
            : (<>
              <div className="mtc-kv" style={{ marginBottom: 6 }}>
                <div><span>Net result</span><b className={tone(net)}>{money(net)}</b></div>
                <div><span>Closing deals</span><b>{exits.length}</b></div>
                <div><span>Win rate</span><b>{exits.length ? Math.round((wins / exits.length) * 100) + '%' : '—'}</b></div>
                <div><span>Commission + fees</span><b>{money(fees)}</b></div>
              </div>
              {!deals.length ? <div className="mtc-empty">No deals in this window.</div> : (
                <div className="mtc-table-wrap"><table className="mtc-table">
                  <thead><tr><th>Time</th><th>Symbol</th><th>Side</th><th>Entry</th><th className="r">Lots</th><th className="r">Price</th><th className="r">Profit</th><th className="r">Comm.</th><th className="r">Swap</th><th className="r">Net</th></tr></thead>
                  <tbody>{[...deals].reverse().map(d => (
                    <tr key={d.deal}><td>{when(d.at)}</td><td>{d.symbol}</td><td className={d.side === 'BUY' ? 'up' : 'down'}>{d.side}</td><td>{d.entry}</td>
                      <td className="r num">{d.volume}</td><td className="r num">{d.price}</td><td className={'r num ' + tone(d.profit)}>{money(d.profit)}</td>
                      <td className="r num">{money(d.commission)}</td><td className="r num">{money(d.swap)}</td><td className={'r num ' + tone(d.net)}>{money(d.net)}</td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </>)}
      <p className="mtc-note">Figures are MT5&apos;s own deal records (profit, commission, swap, fee). Win rate counts closing deals only. Past results do not predict future results.</p>
    </>
  );
}

function Risk({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const outcomes = snap.deals.state === 'ready' ? snap.deals.items.filter(d => d.entry === 'OUT' || d.entry === 'INOUT').map(d => d.net) : null;
  const m = riskMonitor(snap.account, snap.positions.items, s => specFor(snap, s), outcomes, snap.connection.capability, snap.settings);
  const ccy = snap.account?.currency ?? '';
  const capPct = m.bridgeDailyCapPct;
  const used = m.dailyLossPct ?? 0;
  const meter = (pct: number, cap: number | null) => {
    const w = cap ? Math.min(100, (pct / cap) * 100) : 0;
    return <div className="mtc-meter" aria-hidden="true"><i className={w >= 100 ? 'bad' : w >= 66 ? 'warn' : ''} style={{ width: w + '%' }} /></div>;
  };
  const S = snap.settings;
  return (
    <>
      <div className="mtc-kv">
        <div><span>Realized today (UTC)</span><b className={tone(m.dailyRealized)}>{money(m.dailyRealized)} {ccy}</b>{m.dailyLossPct !== null ? <small className="mute"> loss {used.toFixed(2)}% · your limit {m.userDailyPct}% · bridge stop {capPct ?? '—'}%</small> : null}{meter(used, capPct)}</div>
        <div><span>Floating P/L</span><b className={tone(m.floating)}>{money(m.floating)} {ccy}</b></div>
        <div><span>Open risk to stops</span><b>{m.openRisk === null ? 'unknown' : money(m.openRisk) + ' ' + ccy}</b>{m.openRiskPct !== null ? <small className="mute"> {m.openRiskPct.toFixed(2)}% of equity</small> : null}</div>
        <div><span>Margin in use</span><b>{m.marginUsePct === null ? '—' : m.marginUsePct.toFixed(1) + '%'}</b>{snap.account?.marginLevel ? <small className="mute"> level {snap.account.marginLevel.toFixed(0)}%</small> : null}</div>
        <div><span>Consecutive losses</span><b className={m.consecutiveLosses && m.consecutiveLosses >= 3 ? 'down' : ''}>{m.consecutiveLosses === null ? '—' : m.consecutiveLosses}</b></div>
        <div><span>Bridge hard caps</span><b style={{ fontSize: 12 }}>{snap.connection.capability ? snap.connection.capability.maxLotsPerOrder + ' lots · ' + snap.connection.capability.maxRiskPct + '% risk · ' + snap.connection.capability.maxDailyLossPct + '% daily · ' + snap.connection.capability.maxOpenPositions + ' open' : 'not connected'}</b></div>
      </div>
      {m.exposure.length ? (
        <div className="mtc-table-wrap" style={{ marginTop: 8 }}><table className="mtc-table">
          <thead><tr><th>Exposure</th><th>Side</th><th className="r">Lots</th><th className="r">Notional ({ccy || 'acct'})</th></tr></thead>
          <tbody>{m.exposure.map((e, i) => <tr key={i}><td>{e.symbol}</td><td className={e.side === 'BUY' ? 'up' : 'down'}>{e.side}</td><td className="r num">{e.lots}</td><td className="r num">{money(e.notional, 0)}</td></tr>)}</tbody>
        </table></div>
      ) : null}
      <h3 className="mcc-h3">Your own limits (warnings)</h3>
      <div className="mtc-inline">
        <label className="mtc-field"><span>Daily loss warning %</span><input className="mcc-input num" type="number" min={0.1} max={capPct ?? 3} step={0.1} value={S.dailyLossPct} onChange={e => store.setSettings({ dailyLossPct: Math.max(0.1, Number(e.target.value) || 0.1) })} /></label>
        <label className="mtc-field"><span>Lot warning</span><input className="mcc-input num" type="number" min={0.01} step={0.01} value={S.maxLots} onChange={e => store.setSettings({ maxLots: Math.max(0.01, Number(e.target.value) || 0.01) })} /></label>
        <label className="mtc-field"><span>Default risk %</span><input className="mcc-input num" type="number" min={0.05} max={1} step={0.05} value={S.defaultRiskPct} onChange={e => store.setSettings({ defaultRiskPct: Math.max(0.05, Number(e.target.value) || 0.5) })} /></label>
        <label className="mtc-row" style={{ alignSelf: 'center' }}><input type="checkbox" checked={S.confirmDemo} onChange={e => store.setSettings({ confirmDemo: e.target.checked })} /> Tick-box confirmation on DEMO too</label>
      </div>
      <p className="mtc-note">Your limits only warn you. The bridge hard caps are enforced in the bridge itself, cannot be raised from this page, and REAL always needs the tick-box confirmation.</p>
    </>
  );
}

function Execution({ snap }: { snap: ManualSnapshot }) {
  if (!snap.execLog.length) return <div className="mtc-empty">No manual actions yet in this browser.</div>;
  return (
    <div className="mtc-table-wrap"><table className="mtc-table">
      <thead><tr><th>Time</th><th>Action</th><th>Mode</th><th>Symbol</th><th>Status</th><th className="r">Latency</th><th className="r">Slippage</th><th>Ticket</th><th>Broker response</th></tr></thead>
      <tbody>{snap.execLog.map(r => (
        <tr key={r.id}><td>{when(r.at)}</td><td>{r.kind.replace('_', ' ')}</td><td className={r.environment === 'real' ? 'down' : 'warn'}>{r.environment.toUpperCase()}</td><td>{r.symbol}</td>
          <td className={r.status === 'BROKER_CONFIRMED' ? 'up' : r.status === 'REJECTED' || r.status === 'UNKNOWN' || r.status === 'UNVERIFIED' ? 'down' : ''}>{r.status.replace('_', ' ')}</td>
          <td className="r num">{r.latencyMs === null ? '—' : r.latencyMs + ' ms'}</td><td className="r num">{r.slippage === null ? '—' : r.slippage}</td>
          <td>{r.ticket ? '#' + r.ticket : '—'}</td><td style={{ whiteSpace: 'normal', minWidth: 240 }}>{r.message}</td></tr>
      ))}</tbody>
    </table></div>
  );
}

function Audit({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  return (
    <>
      <div className="mtc-row" style={{ marginBottom: 6 }}>
        <button type="button" className="mcc-btn sm" disabled={!snap.audit.length} onClick={() => download('manual-trading-audit.csv', [
          ['time_utc', 'user', 'mode', 'account', 'symbol', 'action', 'request_id', 'broker_response', 'status'],
          ...snap.audit.map(a => [new Date(a.at).toISOString(), a.user, a.mode, a.account, a.symbol, a.action, a.requestId, a.brokerResponse, a.status])])}>Export CSV</button>
        <button type="button" className="mcc-btn sm" disabled={!snap.audit.length} onClick={() => { if (window.confirm('Clear the manual execution log and audit trail stored in this browser? The bridge journal is not affected.')) store.clearLogs(); }}>Clear local log</button>
      </div>
      {!snap.audit.length ? <div className="mtc-empty">The audit trail is empty.</div> : (
        <div className="mtc-table-wrap"><table className="mtc-table">
          <thead><tr><th>Time</th><th>User</th><th>Mode</th><th>Account</th><th>Symbol</th><th>Action</th><th>Request ID</th><th>Status</th><th>Broker response</th></tr></thead>
          <tbody>{snap.audit.map((a, i) => <tr key={i}><td>{when(a.at)}</td><td>{a.user}</td><td>{a.mode}</td><td>{a.account}</td><td>{a.symbol}</td><td>{a.action}</td><td className="mute">{a.requestId.slice(0, 14)}</td><td>{a.status}</td><td style={{ whiteSpace: 'normal', minWidth: 220 }}>{a.brokerResponse}</td></tr>)}</tbody>
        </table></div>
      )}
      <p className="mtc-note">Stored only in this browser (last 200 entries, account number masked). The local bridge keeps its own journal of every broker request.</p>
    </>
  );
}

export function Book({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const tabs: { id: BottomTab; label: string; n?: number }[] = [
    { id: 'positions', label: 'Positions', n: snap.positions.items.length }, { id: 'pending', label: 'Pending', n: snap.pending.items.length },
    { id: 'history', label: 'History' }, { id: 'risk', label: 'Risk' }, { id: 'execution', label: 'Execution log', n: snap.execLog.length }, { id: 'audit', label: 'Audit' }
  ];
  const t = snap.bottomTab;
  return (
    <section className="mtc-card" aria-label="Account book">
      <div className="mtc-tabs" role="tablist" aria-label="Account book">
        {tabs.map(x => <button key={x.id} type="button" role="tab" id={'mtc-tab-' + x.id} aria-selected={t === x.id} aria-controls="mtcBookPanel" className={t === x.id ? 'on' : ''} onClick={() => store.setBottomTab(x.id)}>
          {x.label}{x.n ? <span className="n">{x.n}</span> : null}</button>)}
        <span style={{ flex: 1 }} />
        <button type="button" onClick={() => store.refreshBook()} title="Refresh from MT5">↻ Refresh</button>
      </div>
      <div id="mtcBookPanel" role="tabpanel" aria-labelledby={'mtc-tab-' + t}>
        {t === 'positions' ? <Positions store={store} snap={snap} /> : t === 'pending' ? <Pending store={store} snap={snap} /> : t === 'history' ? <History store={store} snap={snap} />
          : t === 'risk' ? <Risk store={store} snap={snap} /> : t === 'execution' ? <Execution snap={snap} /> : <Audit store={store} snap={snap} />}
      </div>
    </section>
  );
}
