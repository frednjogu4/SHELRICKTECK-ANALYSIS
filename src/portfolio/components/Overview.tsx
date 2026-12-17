/* 1 · Portfolio Overview — summary cards only (no position/order tables, no technical analysis). */
import type { PortfolioSnapshot } from '../store.ts';
import { Card, Kpi, money, pct, tone, when, NA, type Hooks } from './common.tsx';

export function Overview({ snap, hooks }: { snap: PortfolioSnapshot; hooks: Hooks }) {
  const a = snap.account, ccy = a?.currency ?? snap.scope?.currency ?? null;
  const f = snap.floating;
  const ready = snap.positions.state === 'ready' || snap.positions.state === 'failed';
  const histReady = snap.deals.state === 'ready';
  const usedMargin = a?.margin ?? null;
  const ml = a && a.margin !== null && a.margin > 0 ? a.marginLevel : null;
  const count = (n: number, state: string) => (state === 'ready' || state === 'failed' ? String(n) : NA);
  return (
    <div className="pf-stack">
      <div className="pf-grid k4" aria-label="Account">
        <Kpi label="Balance" value={money(a?.balance, ccy)} sub="Broker account balance" />
        <Kpi label="Equity" value={money(a?.equity, ccy)} sub="Balance + floating P/L (broker)" />
        <Kpi label="Floating P/L" cls={tone(ready ? f.gross : null)} value={ready ? money(f.gross, ccy, true) : NA}
          sub={ready ? (f.net !== null ? 'Net after swap & commission: ' + money(f.net, ccy, true) : 'Net: costs not verified by the bridge') : 'Open positions only'} />
        <Kpi label="Realized P/L · today (UTC)" cls={tone(histReady ? snap.realizedToday.net : null)} value={histReady ? money(snap.realizedToday.net, ccy, true) : NA}
          sub={(histReady ? snap.realizedToday.trades + ' closing deal group(s)' : 'Deal history not loaded') + (a?.dailyRealized !== null && a?.dailyRealized !== undefined ? ' · bridge daily figure ' + money(a.dailyRealized, ccy, true) : '')} />
      </div>
      <div className="pf-grid k4" aria-label="Margin">
        <Kpi label="Used margin" value={money(usedMargin, ccy)} sub="Broker margin in use" />
        <Kpi label="Free margin" value={money(a?.freeMargin, ccy)} sub="Available for new positions" />
        <Kpi label="Margin level" value={ml !== null ? pct(ml, 0) : a && a.margin === 0 ? 'No margin in use' : NA} sub={snap.stopOut !== null ? 'Broker stop-out ' + snap.stopOut + '%' : 'Equity ÷ used margin'} />
        <Kpi label="Performance · month to date" cls={tone(histReady ? snap.realizedMonth.net : null)} value={histReady ? money(snap.realizedMonth.net, ccy, true) : NA}
          sub={histReady ? snap.realizedMonth.trades + ' realized · ' + (snap.realizedMonth.complete ? 'complete window' : 'history window incomplete') : 'Deal history not loaded'} />
      </div>
      <div className="pf-grid k3" aria-label="Activity">
        <Kpi label="Active positions" value={count(snap.positions.items.length, snap.positions.state)} sub="Open broker positions → Open Positions" onClick={() => hooks.goto('positions')} />
        <Kpi label="Pending orders" value={count(snap.orders.items.length, snap.orders.state)} sub="Limit & stop orders → Orders" onClick={() => hooks.goto('pending')} />
        <Kpi label="Open risk at stops" value={snap.positions.state !== 'ready' ? NA : snap.risk.openRisk !== null ? money(snap.risk.openRisk, ccy) : NA}
          sub={snap.risk.missingStops.length ? snap.risk.missingStops.length + ' position(s) without a stop-loss' : 'Risk & Exposure →'} onClick={() => hooks.goto('risk')} />
      </div>
      <Card title="Connection" sub="Where these figures come from and how fresh they are.">
        <dl className="pf-facts">
          <dt>Status</dt><dd><span className={'pf-pill ' + snap.connection.status}>{snap.connection.status.toUpperCase()}</span> {snap.connection.text}</dd>
          <dt>Account</dt><dd>{snap.scope ? snap.scope.brokerLabel + ' · ' + (snap.scope.environment ?? '').toUpperCase() + ' · ' + snap.scope.accountMasked : 'Not connected'}</dd>
          <dt>Last broker sync</dt><dd>{snap.bookAt ? when(snap.bookAt) + ' EAT' : NA}</dd>
          <dt>Reconciliation</dt><dd className={snap.reconcile.status === 'mismatch' ? 'down' : snap.reconcile.status === 'ok' ? 'up' : ''}>{snap.reconcile.status === 'ok' ? 'Positions, orders and floating P/L match the account snapshot' : snap.reconcile.status === 'mismatch' ? 'Mismatch: ' + snap.reconcile.checks.filter(c => !c.ok).map(c => c.label + ' (' + c.detail + ')').join('; ') : 'Not available yet'}</dd>
        </dl>
        <div className="pf-row">
          {[['positions', 'Open Positions'], ['pending', 'Orders'], ['history', 'Trade History'], ['risk', 'Risk & Exposure'], ['analytics', 'Performance Analytics'], ['accounts', 'Account Management']].map(([v, l]) => (
            <button key={v} type="button" className="pf-btn sm" onClick={() => hooks.goto(v as string)}>{l}</button>
          ))}
        </div>
      </Card>
    </div>
  );
}
