/* 6 · Performance Analytics — one analytics engine over realized results only (no floating P/L). */
import { useState } from 'react';
import type { PortfolioSnapshot } from '../store.ts';
import type { Bucket } from '../engine.ts';
import { Card, Kpi, ListState, money, pct, pf, tone, NA } from './common.tsx';

function Curve({ points, ccy }: { points: readonly { at: number; cum: number }[]; ccy: string | null }) {
  if (points.length < 2) return <div className="pf-empty">At least two realized results are needed for a curve.</div>;
  const W = 720, H = 180, P = 8;
  const vals = [0, ...points.map(p => p.cum)];
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const t0 = points[0]!.at, t1 = points[points.length - 1]!.at, tspan = t1 - t0 || 1;
  const x = (t: number) => P + ((t - t0) / tspan) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - lo) / span) * (H - 2 * P);
  const d = points.map((p, i) => (i ? 'L' : 'M') + x(p.at).toFixed(1) + ' ' + y(p.cum).toFixed(1)).join(' ');
  const last = points[points.length - 1]!.cum;
  return (
    <figure className="pf-curve">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={'Cumulative realized P/L, ' + points.length + ' results, ending at ' + money(last, ccy, true)} preserveAspectRatio="none">
        <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} className="zero" />
        <path d={d} className={last >= 0 ? 'up' : 'down'} />
      </svg>
      <figcaption className="pf-mute">Cumulative realized P/L by closing time · from 0 · ends at <b className={tone(last)}>{money(last, ccy, true)}</b>. Excludes floating P/L, deposits and withdrawals.</figcaption>
    </figure>
  );
}

function Periods({ rows, ccy }: { rows: readonly Bucket[]; ccy: string | null }) {
  if (!rows.length) return <div className="pf-empty">No realized results in this window.</div>;
  return (
    <div className="pf-table-wrap"><table className="pf-table">
      <thead><tr><th>Period (UTC)</th><th className="r">Results</th><th className="r">Profitable</th><th className="r">Net realized</th></tr></thead>
      <tbody>{[...rows].reverse().map(b => <tr key={b.start}><td>{b.key}</td><td className="r num">{b.trades}</td><td className="r num">{b.wins}</td><td className={'r num ' + tone(b.net)}>{money(b.net, ccy, true)}</td></tr>)}</tbody>
    </table></div>
  );
}

export function Analytics({ snap }: { snap: PortfolioSnapshot }) {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const a = snap.analytics, ccy = snap.account?.currency ?? null;
  return (
    <div className="pf-stack">
      <ListState list={snap.deals} what="deal history" snap={snap}>
        <div className="pf-grid k4">
          <Kpi label="Net realized P/L" cls={tone(a.netRealized)} value={money(a.netRealized, ccy, true)} sub={a.partialRealized ? 'incl. ' + money(a.partialRealized, ccy, true) + ' from partial closes' : 'After commission, swap and fees'} />
          <Kpi label="Win rate" value={pct(a.winRate, 1)} sub={a.trades + ' closed · ' + a.wins + ' won · ' + a.losses + ' lost' + (a.breakeven ? ' · ' + a.breakeven + ' even' : '')} />
          <Kpi label="Profit factor" value={pf(a.profitFactor)} sub={'Gross profit ' + money(a.grossProfit, ccy) + ' ÷ gross loss ' + money(a.grossLoss, ccy)} />
          <Kpi label="Max drawdown (realized)" cls={a.maxDrawdown > 0 ? 'down' : ''} value={money(a.maxDrawdown, ccy)} sub="Peak-to-trough of the realized curve" />
        </div>
        <div className="pf-grid k4">
          <Kpi label="Average win" cls="up" value={money(a.avgWin, ccy)} sub={a.largestWin !== null ? 'Largest ' + money(a.largestWin, ccy) : 'No winning trades'} />
          <Kpi label="Average loss" cls="down" value={money(a.avgLoss, ccy)} sub={a.largestLoss !== null ? 'Largest ' + money(a.largestLoss, ccy) : 'No losing trades'} />
          <Kpi label="Expectancy" cls={tone(a.expectancy)} value={money(a.expectancy, ccy, true)} sub="Net per closed trade (observed, not a forecast)" />
          <Kpi label="Window" value={snap.dealWindow.days + ' days'} sub={(snap.dealWindow.truncated ? 'Newest 300 deals only · ' : '') + (a.costsIncomplete ? a.costsIncomplete + ' trade(s) without entry costs' : 'All costs included')} />
        </div>
        <Card title="Realized P/L curve"><Curve points={a.curve} ccy={ccy} /></Card>
        <Card title="By period" actions={<div className="pf-row" role="group" aria-label="Period">{(['daily', 'weekly', 'monthly'] as const).map(p => (
          <button key={p} type="button" className={'pf-chip' + (period === p ? ' on' : '')} aria-pressed={period === p} onClick={() => setPeriod(p)}>{p[0]!.toUpperCase() + p.slice(1)}</button>
        ))}</div>}>
          <Periods rows={a[period]} ccy={ccy} />
        </Card>
        <Card title="By instrument" sub="Fully closed trades only.">
          {!a.bySymbol.length ? <div className="pf-empty">No closed trades in this window.</div> : (
            <div className="pf-table-wrap"><table className="pf-table">
              <thead><tr><th>Instrument</th><th className="r">Trades</th><th className="r">Won</th><th className="r">Lost</th><th className="r">Win rate</th><th className="r">Profit factor</th><th className="r">Net realized</th></tr></thead>
              <tbody>{a.bySymbol.map(s => <tr key={s.symbol}><td><b>{s.symbol}</b></td><td className="r num">{s.trades}</td><td className="r num">{s.wins}</td><td className="r num">{s.losses}</td>
                <td className="r num">{pct(s.winRate, 1)}</td><td className="r num">{s.profitFactor === Infinity ? '∞' : s.profitFactor === null ? NA : s.profitFactor.toFixed(2)}</td><td className={'r num ' + tone(s.net)}>{money(s.net, ccy, true)}</td></tr>)}</tbody>
            </table></div>
          )}
        </Card>
      </ListState>
      <p className="pf-note">Observed broker results for this account only. Win rate and profit factor count fully closed trades; a partially closed position adds its realized part to the net and the curve. Not a forecast or a probability of profit.</p>
    </div>
  );
}
