/* 5 · Risk & Exposure — one risk engine (src/portfolio/engine.ts riskReport). */
import type { PortfolioSnapshot } from '../store.ts';
import { Card, Kpi, lots, money, pct, tone, NA } from './common.tsx';

export function Risk({ snap }: { snap: PortfolioSnapshot }) {
  const r = snap.risk, ccy = snap.account?.currency ?? null;
  const has = snap.positions.state === 'ready' || snap.positions.state === 'failed';
  return (
    <div className="pf-stack">
      <div className="pf-grid k4">
        <Kpi label="Open risk at stops" value={!has ? NA : r.openRisk !== null ? money(r.openRisk, ccy) : money(r.openRiskKnown, ccy) + ' +'}
          sub={r.openRiskPct !== null ? pct(r.openRiskPct) + ' of equity' : r.unknownRisk ? r.unknownRisk + ' position(s) not measurable (no stop or tick value)' : has ? 'Money lost if every stop is hit' : 'Waiting for the broker book'} />
        <Kpi label="Margin utilization" value={pct(r.marginUtilizationPct)} sub={'Used ' + money(r.marginUsed, ccy) + ' of equity'} />
        <Kpi label="Free margin" value={money(r.freeMargin, ccy)} sub={r.marginLevel !== null ? 'Margin level ' + pct(r.marginLevel, 0) : r.marginUsed === 0 ? 'No margin in use' : 'Margin level N/A'} />
        <Kpi label="Drawdown" cls={tone(r.floatingDrawdown ? -r.floatingDrawdown : null)} value={money(r.floatingDrawdown, ccy)}
          sub={(r.floatingDrawdownPct !== null ? pct(r.floatingDrawdownPct) + ' of balance (floating)' : 'Floating: N/A') + ' · realized max ' + money(r.realizedMaxDrawdown, ccy)} />
      </div>
      <div className="pf-grid k3">
        <Kpi label="Direction" value={has ? r.longPositions + ' long · ' + r.shortPositions + ' short' : NA} sub={r.largestRiskShare ? 'Largest share of open risk: ' + r.largestRiskShare.symbol + ' ' + pct(r.largestRiskShare.pct, 0) : 'Concentration by money at risk'} />
        <Kpi label="Stops missing" cls={!has ? '' : r.missingStops.length ? 'down' : 'up'} value={has ? String(r.missingStops.length) : NA} sub={r.missingStops.length ? 'Tickets ' + r.missingStops.map(t => '#' + t).join(', ') : has ? 'Every open position has a broker stop-loss' : 'Waiting for the broker book'} />
        <Kpi label="Today realized vs limit" cls={tone(r.dailyRealized)} value={money(r.dailyRealized, ccy, true)}
          sub={(r.dailyLossPct !== null ? pct(r.dailyLossPct) + ' loss of equity' : 'Bridge daily figure') + (r.dailyCapPct !== null ? ' · bridge limit ' + r.dailyCapPct + '%' : '')} />
      </div>
      <Card title="Alerts" sub="Raised from the broker book; nothing here sends or changes an order.">
        {!r.alerts.length ? <div className="pf-empty">{has ? 'No risk alerts for the current book.' : 'Waiting for the broker book.'}</div> : (
          <ul className="pf-alerts">{r.alerts.map((a, i) => <li key={a.code + i} className={a.level}><b>{a.level === 'critical' ? 'CRITICAL' : a.level === 'warn' ? 'WARNING' : 'NOTE'}</b> {a.text}</li>)}</ul>
        )}
      </Card>
      <Card title="Exposure by symbol" sub="Lots per direction, floating P/L and money at the stop per instrument. Lots of different instruments are not comparable; the risk share uses money.">
        {!r.exposure.length ? <div className="pf-empty">{has ? 'No open exposure.' : 'Waiting for the broker book.'}</div> : (
          <div className="pf-table-wrap"><table className="pf-table">
            <thead><tr><th>Symbol</th><th className="r">Positions</th><th className="r">Buy lots</th><th className="r">Sell lots</th><th className="r">Net lots</th><th className="r">Floating</th><th className="r">Risk at stops</th><th>Share of open risk</th><th className="r">No SL</th></tr></thead>
            <tbody>{r.exposure.map(e => (
              <tr key={e.symbol}><td><b>{e.symbol}</b></td><td className="r num">{e.positions}</td><td className="r num">{lots(e.buyLots)}</td><td className="r num">{lots(e.sellLots)}</td>
                <td className={'r num ' + tone(e.netLots)}>{lots(e.netLots)}</td><td className={'r num ' + tone(e.floating)}>{money(e.floating, null, true)}</td>
                <td className="r num">{e.risk === null ? NA : money(e.risk)}</td>
                <td>{e.riskShare === null ? NA : <span className="pf-bar" aria-label={pct(e.riskShare, 0)}><i style={{ width: Math.min(100, Math.max(0, e.riskShare)) + '%' }} /><em>{pct(e.riskShare, 0)}</em></span>}</td>
                <td className={'r num' + (e.missingStops ? ' down' : '')}>{e.missingStops}</td></tr>
            ))}</tbody>
          </table></div>
        )}
        <p className="pf-note">Money at the stop uses the broker’s tick size and tick value (loss side) for each symbol, measured from the current price; a stop at or beyond break-even counts as zero. Costs and gaps past the stop are not included.</p>
      </Card>
    </div>
  );
}
