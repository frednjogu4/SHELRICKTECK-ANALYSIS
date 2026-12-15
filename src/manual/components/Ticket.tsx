/* Manual Trading Centre — order ticket with the risk calculator and live validation. */
import type { ReactNode } from 'react';
import type { ManualSnapshot, ManualStore } from '../store.ts';
import type { Ticket as TicketT, TpChoice } from '../types.ts';
import { RISK_PRESETS, distanceFacts, num, referencePrice } from '../risk.ts';
import { fmtPrice } from '../../command/model.ts';

function money(v: number | null | undefined, ccy: string | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (ccy ? ' ' + ccy : '');
}

function Field({ label, hint, children, wide }: { label: string; hint?: string | undefined; children: ReactNode; wide?: boolean }) {
  return <label className={'mtc-field' + (wide ? ' wide' : '')}><span>{label}{hint ? <em>{hint}</em> : null}</span>{children}</label>;
}

export function Ticket({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const t = snap.ticket, row = snap.selected, v = snap.validation, r = snap.risk, acc = snap.account, cap = snap.connection.capability;
  const set = (patch: Partial<TicketT>) => store.setTicket(patch);
  const pendingAllowed = !!cap && cap.actions.includes('pending');
  const entry = referencePrice(t, row.quote);
  const slD = distanceFacts(entry, num(t.sl), row.spec, row.category);
  const step = row.spec?.volumeStep ?? 0.01;
  const priceStep = row.spec?.tickSize ?? 10 ** -row.digits;
  const ccy = acc?.currency ?? null;
  const ready = snap.executionReady && v.errors.length === 0;
  const sideWord = t.side === 'BUY' ? 'Buy' : 'Sell';
  const typeWord = t.type === 'MARKET' ? 'market' : t.type === 'LIMIT' ? 'limit' : 'stop';
  const invalid = (needle: RegExp) => v.errors.some(e => needle.test(e));
  return (
    <section className="mtc-card mtc-ticket" aria-labelledby="mtcTicketTitle">
      <header><h2 id="mtcTicketTitle">Order ticket · {row.display}</h2>
        <span className="mute" style={{ fontSize: 11 }}>{row.spec ? 'min ' + row.spec.volumeMin + ' · step ' + row.spec.volumeStep : 'broker specs unavailable'}</span></header>
      <div className="mtc-side" role="group" aria-label="Direction">
        <button type="button" className={'sell' + (t.side === 'SELL' ? ' on' : '')} aria-pressed={t.side === 'SELL'} onClick={() => set({ side: 'SELL' })}>SELL<small className="num">{row.quote.bid ? fmtPrice(row.quote.bid, row.digits) : '—'}</small></button>
        <button type="button" className={'buy' + (t.side === 'BUY' ? ' on' : '')} aria-pressed={t.side === 'BUY'} onClick={() => set({ side: 'BUY' })}>BUY<small className="num">{row.quote.ask ? fmtPrice(row.quote.ask, row.digits) : '—'}</small></button>
      </div>
      <div className="mcc-seg" role="group" aria-label="Order type">
        {(['MARKET', 'LIMIT', 'STOP'] as const).map(k => (
          <button key={k} type="button" className={t.type === k ? 'on' : ''} aria-pressed={t.type === k} onClick={() => set({ type: k })}
            title={k !== 'MARKET' && !pendingAllowed ? 'Pending orders need the local-manual-v2 bridge' : undefined}>{k === 'MARKET' ? 'Market' : k === 'LIMIT' ? 'Limit' : 'Stop'}</button>
        ))}
      </div>
      <div className="mtc-fields">
        {t.type !== 'MARKET' ? (
          <Field label="Entry (trigger)" hint={t.side + '_' + t.type} wide>
            <div className="mtc-row" style={{ flexWrap: 'nowrap' }}>
              <input className="mcc-input num" inputMode="decimal" type="number" step={priceStep} value={t.entry} aria-invalid={invalid(/Entry|trigger|LIMIT|STOP/)} onChange={e => set({ entry: e.target.value })} />
              <button type="button" className="mcc-btn sm" onClick={() => store.entryFromMarket()}>Market</button>
            </div>
          </Field>
        ) : null}
        <Field label="Stop-loss" hint={slD.pips !== null ? (row.category === 'Forex' ? slD.pips.toFixed(1) + ' pips' : slD.points + ' pts') : undefined}>
          <input className="mcc-input num" inputMode="decimal" type="number" step={priceStep} value={t.sl} aria-invalid={invalid(/stop-loss/i)} onChange={e => set({ sl: e.target.value })} />
        </Field>
        <Field label="Lots" hint={r.recommendedLots !== null ? 'rec. ' + r.recommendedLots : undefined}>
          <div className="mtc-row" style={{ flexWrap: 'nowrap' }}>
            <input className="mcc-input num" inputMode="decimal" type="number" min={row.spec?.volumeMin ?? 0.01} step={step} value={t.lots} aria-invalid={invalid(/Lots/)} onChange={e => set({ lots: e.target.value })} />
            <button type="button" className="mcc-btn sm" onClick={() => store.applyRecommendedLots()} disabled={r.recommendedLots === null} title="Use the risk-based size">Use</button>
          </div>
        </Field>
        <Field label="Risk per trade" wide>
          <div className="mtc-chiprow" role="group" aria-label="Risk per trade">
            {RISK_PRESETS.map(p => <button key={p} type="button" className={t.riskPreset === p ? 'on' : ''} aria-pressed={t.riskPreset === p} onClick={() => set({ riskPreset: p })}>{p}%</button>)}
            <button type="button" className={t.riskPreset === 'custom' ? 'on' : ''} aria-pressed={t.riskPreset === 'custom'} onClick={() => set({ riskPreset: 'custom' })}>Custom</button>
            {t.riskPreset === 'custom' ? <input aria-label="Custom risk percent" className="mcc-input num" style={{ width: 70 }} type="number" min={0.05} max={cap?.maxRiskPct ?? 1} step={0.05} value={t.customRisk} onChange={e => set({ customRisk: e.target.value })} /> : null}
          </div>
        </Field>
        {(['tp1', 'tp2', 'tp3'] as const).map((k, i) => (
          <Field key={k} label={'TP' + (i + 1)} hint={i === 0 ? '2R' : i === 1 ? '3R' : '4R'}>
            <input className="mcc-input num" inputMode="decimal" type="number" step={priceStep} value={t[k]} aria-invalid={t.tpChoice === k.toUpperCase() && invalid(/take-profit/i)} onChange={e => set({ [k]: e.target.value } as Partial<TicketT>)} />
          </Field>
        ))}
        <Field label="Send target">
          <select className="mcc-input" value={t.tpChoice} onChange={e => set({ tpChoice: e.target.value as TpChoice })}>
            <option value="TP1">TP1</option><option value="TP2">TP2</option><option value="TP3">TP3</option>
          </select>
        </Field>
        {t.type !== 'MARKET' ? (
          <Field label="Expiry" wide>
            <div className="mtc-row" style={{ flexWrap: 'nowrap' }}>
              <select className="mcc-input" value={t.expiry} onChange={e => set({ expiry: e.target.value as TicketT['expiry'] })}>
                <option value="GTC">Good till cancelled</option><option value="TODAY">End of day (UTC)</option><option value="CUSTOM">Date &amp; time</option>
              </select>
              {t.expiry === 'CUSTOM' ? <input aria-label="Expiry date and time" className="mcc-input" type="datetime-local" value={t.expiryAt} onChange={e => set({ expiryAt: e.target.value })} /> : null}
            </div>
          </Field>
        ) : null}
      </div>
      <div className="mtc-row">
        <button type="button" className="mcc-btn sm" onClick={() => store.stopFromAtr()} title="Stop 1.5 × ATR(14) of the chart timeframe from the entry">SL 1.5×ATR</button>
        <button type="button" className="mcc-btn sm" onClick={() => store.applyTpLadder()} title="TP1/TP2/TP3 at 2R / 3R / 4R of the stop distance">TP ladder 2R·3R·4R</button>
      </div>
      <dl className="mtc-calc" aria-live="polite">
        <dt>Entry ({t.type === 'MARKET' ? (t.side === 'BUY' ? 'ask' : 'bid') : 'trigger'})</dt><dd className="num">{fmtPrice(entry, row.digits)}</dd>
        <dt>Risk at stop</dt><dd className="num">{money(r.riskMoney, ccy)}{r.riskPct !== null ? ' · ' + r.riskPct.toFixed(2) + '%' : ''}</dd>
        <dt>With bridge cost reserve</dt><dd className={'num' + (r.bufferedRiskPct !== null && cap && r.bufferedRiskPct > cap.maxRiskPct ? ' down' : '')}>{r.bufferedRiskPct !== null ? r.bufferedRiskPct.toFixed(2) + '% (cap ' + (cap?.maxRiskPct ?? '—') + '%)' : '—'}</dd>
        <dt>Reward at {t.tpChoice}</dt><dd className="num">{money(r.rewardMoney, ccy)}</dd>
        <dt>Reward : risk</dt><dd className={'num' + (r.rr !== null ? (r.rr >= 2 ? ' up' : ' down') : '')}>{r.rr !== null ? r.rr.toFixed(2) : '—'}</dd>
        <dt>Max size allowed</dt><dd className="num">{r.maxLots !== null ? r.maxLots + ' lots' : '—'}</dd>
        <dt>Margin (estimate)</dt><dd className="num">{money(r.marginEstimate, ccy)}</dd>
        <dt>Margin level after</dt><dd className="num">{r.marginLevelAfter !== null ? r.marginLevelAfter.toFixed(0) + '%' : '—'}</dd>
      </dl>
      {r.notes.length || v.errors.length || v.warnings.length ? (
        <ul className="mtc-msgs" aria-label="Ticket checks">
          {v.errors.slice(0, 5).map(e => <li key={'e' + e} className="err">{e}</li>)}
          {v.warnings.slice(0, 3).map(w => <li key={'w' + w} className="warn">{w}</li>)}
          {r.notes.map(n => <li key={'n' + n}>{n}</li>)}
        </ul>
      ) : <p className="mtc-note up">All local checks pass. The bridge re-checks everything at preview and again at send.</p>}
      <button type="button" data-mtc-exec={t.type === 'MARKET' ? 'order' : 'pending'} aria-describedby="mtcTicketFoot"
        className={'mtc-place ' + (ready ? (t.side === 'BUY' ? 'buy' : 'sell') : 'blocked')}
        onClick={() => { void store.reviewOrder(); }}>
        {ready ? 'Review ' + sideWord + ' ' + typeWord + (v.lots ? ' · ' + v.lots + ' lots' : '') : snap.executionReady ? 'Fix the ticket to continue' : 'Execution unavailable'}
      </button>
      <p className="mtc-note" id="mtcTicketFoot">{snap.executionReady
        ? 'Nothing is sent from this button. It asks the bridge for a no-send preview. You then confirm the exact order (lots, SL, TP and money at risk) before anything reaches MT5.'
        : snap.executionBlocker}</p>
    </section>
  );
}
