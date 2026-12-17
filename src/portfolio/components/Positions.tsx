/* 2 · Open Positions — actual open broker positions only, with guarded management. */
import { useState } from 'react';
import type { Position } from '../../manual/types.ts';
import { num, validateModify, validatePartial } from '../../manual/risk.ts';
import type { PortfolioSnapshot } from '../store.ts';
import { durationText, positionNet } from '../engine.ts';
import { Card, ListState, lots, money, price, tone, when, type Hooks } from './common.tsx';
import type { Exec } from './exec.ts';

type Edit = { kind: 'modify' | 'partial'; ticket: number; sl: string; tp: string; lots: string } | null;

export function Positions({ snap, exec, hooks }: { snap: PortfolioSnapshot; exec: Exec; hooks: Hooks }) {
  const [edit, setEdit] = useState<Edit>(null);
  const ccy = snap.account?.currency ?? null;
  const items = snap.positions.items;
  const can = (action: string) => exec.ready && !!snap.connection.capability?.actions.includes(action);
  const anyAction = can('modify') || can('partial_close') || can('close');
  const targets = hooks.netTarget && hooks.netTarget.enabled() ? hooks.netTarget : null;
  const f = snap.floating;
  return (
    <Card title="Open positions" sub="Read from the connected MT5 account. Only broker-open positions are listed; orders are on the Orders page."
      actions={<span className="pf-mute">{items.length} open · floating {money(f.gross, ccy, true)}{f.net !== null ? ' · net ' + money(f.net, ccy, true) : ''}</span>}>
      <ListState list={snap.positions} what="open positions" snap={snap}>
        {!items.length ? <div className="pf-empty">MT5 reports no open positions on this account.</div> : (
          <div className="pf-table-wrap"><table className="pf-table">
            <thead><tr>
              <th>Side</th><th>Ticket</th><th>Symbol</th><th className="r">Volume</th><th className="r">Entry</th><th className="r">Current</th><th className="r">SL</th><th className="r">TP</th>
              <th className="r">Floating</th><th className="r">Swap</th><th className="r">Commission</th><th className="r">Net P/L</th><th>Duration</th>
              {targets ? <th>Net target</th> : null}{anyAction ? <th>Manage</th> : null}
            </tr></thead>
            <tbody>
              {items.map(p => {
                const d = snap.specFor(p.symbol)?.digits ?? null;
                const net = positionNet(p);
                const open = edit?.ticket === p.ticket;
                const key = 'mt5:' + p.ticket;
                return [
                  <tr key={p.ticket} className={open ? 'sel' : ''}>
                    <td><span className={'pf-side ' + (p.side === 'BUY' ? 'buy' : 'sell')}>{p.side}</span></td>
                    <td className="mono">#{p.ticket}</td><td><b>{p.symbol}</b></td>
                    <td className="r num">{lots(p.volume)}</td><td className="r num">{price(p.entry, d)}</td><td className="r num">{price(p.current, d)}</td>
                    <td className={'r num' + (p.sl ? '' : ' down')}>{p.sl ? price(p.sl, d) : 'NONE'}</td><td className="r num">{p.tp ? price(p.tp, d) : 'None'}</td>
                    <td className={'r num ' + tone(p.profit)}>{money(p.profit, null, true)}</td>
                    <td className="r num">{money(p.swap, null, true)}</td>
                    <td className="r num">{p.costsVerified === false ? 'Unverified' : money(p.commission, null, true)}</td>
                    <td className={'r num ' + tone(net)}><b>{net === null ? 'Unverified' : money(net, null, true)}</b></td>
                    <td title={p.openedAt ? 'Opened ' + when(p.openedAt) + ' EAT' : ''}>{durationText(p.openedAt ? snap.now - p.openedAt : null)}</td>
                    {targets ? <td><input className="pf-input sm" type="number" step="0.25" min="0.25" aria-label={'Net profit target for #' + p.ticket} data-pos-target={key}
                      defaultValue={(targets.get(key) ?? 0) > 0 ? String(targets.get(key)) : ''} onBlur={e => { const v = Number(e.target.value); if (v > 0 && v !== targets.get(key)) targets.set(key, v); }} /></td> : null}
                    {anyAction ? <td><div className="pf-row nowrap">
                      {can('modify') ? <button type="button" className="pf-btn sm" data-mtc-exec="modify" onClick={() => setEdit({ kind: 'modify', ticket: p.ticket, sl: p.sl ? String(p.sl) : '', tp: p.tp ? String(p.tp) : '', lots: '' })}>SL/TP</button> : null}
                      {can('partial_close') ? <button type="button" className="pf-btn sm" data-mtc-exec="partial_close" onClick={() => setEdit({ kind: 'partial', ticket: p.ticket, sl: '', tp: '', lots: '' })}>Partial</button> : null}
                      {can('close') ? <button type="button" className="pf-btn sm danger" data-mtc-exec="close" onClick={() => exec.closePosition(p)}>Close</button> : null}
                    </div></td> : null}
                  </tr>,
                  open && edit ? <tr key={p.ticket + '-e'}><td colSpan={13 + (targets ? 1 : 0) + (anyAction ? 1 : 0)}><Editor snap={snap} exec={exec} p={p} edit={edit} setEdit={setEdit} /></td></tr> : null
                ];
              })}
            </tbody>
          </table></div>
        )}
      </ListState>
      <p className="pf-note">{anyAction
        ? 'Changes use the bridge’s guarded path: a no-send MT5 preview, your explicit confirmation within 30 s, then verification in the refreshed MT5 book. Nothing is retried automatically. A stop can be tightened, never widened.'
        : 'Read-only here. ' + (exec.blocker || 'Position management runs only in the PC-local app with local manual execution enabled.')}</p>
    </Card>
  );
}

function Editor({ snap, exec, p, edit, setEdit }: { snap: PortfolioSnapshot; exec: Exec; p: Position; edit: NonNullable<Edit>; setEdit: (e: Edit) => void }) {
  const spec = snap.specFor(p.symbol), quote = snap.quoteFor(p.symbol);
  const errs = edit.kind === 'modify' ? validateModify(p, num(edit.sl), num(edit.tp), quote, spec) : validatePartial(p, num(edit.lots), spec);
  if (!quote.bid && edit.kind === 'modify') errs.push('No fresh broker quote for this symbol yet; wait for the next sync.');
  const step = spec?.volumeStep ?? null;
  return (
    <div className="pf-inline">
      {edit.kind === 'modify' ? (<>
        <label className="pf-field"><span>New SL</span><input className="pf-input" type="number" value={edit.sl} onChange={e => setEdit({ ...edit, sl: e.target.value })} /></label>
        <label className="pf-field"><span>New TP</span><input className="pf-input" type="number" value={edit.tp} onChange={e => setEdit({ ...edit, tp: e.target.value })} /></label>
      </>) : (
        <label className="pf-field"><span>Lots to close (of {lots(p.volume)}{step ? ', step ' + step : ''})</span><input className="pf-input" type="number" step={step ?? undefined} value={edit.lots} onChange={e => setEdit({ ...edit, lots: e.target.value })} /></label>
      )}
      <button type="button" className="pf-btn sm primary" data-mtc-exec={edit.kind === 'modify' ? 'modify' : 'partial_close'} disabled={errs.length > 0}
        onClick={() => { if (errs.length) return; exec.manage(edit.kind === 'modify' ? 'modify' : 'partial_close', p, { sl: num(edit.sl), tp: num(edit.tp), lots: num(edit.lots) }); setEdit(null); }}>Review change</button>
      <button type="button" className="pf-btn sm" onClick={() => setEdit(null)}>Cancel</button>
      {errs.length ? <ul className="pf-errs">{errs.map(e => <li key={e}>{e}</li>)}</ul> : null}
    </div>
  );
}
