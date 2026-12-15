/*
 * Manual Trading Centre — the workstation layout.
 *   Account bar (mode, balance, equity, margin, P/L, connection)
 *   Watchlist | Quote strip + chart | Order ticket
 *   Positions · Pending · History · Risk · Execution log · Audit
 * Below 760 px the four areas become tabs (Markets / Chart / Order / Book).
 */
import { Component, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import type { ManualStore, ManualSnapshot } from './store.ts';
import type { MobileTab } from './types.ts';
import { Watchlist, spreadText } from './components/Watchlist.tsx';
import { Ticket } from './components/Ticket.tsx';
import { Book } from './components/Book.tsx';
import { Review } from './components/Review.tsx';
import { Chart, type ChartLevels } from '../command/components/Chart.tsx';
import { fmtPrice } from '../command/model.ts';
import { eatClock } from '../command/sessions.ts';
import { num, referencePrice } from './risk.ts';

class Boundary extends Component<{ name: string; children: ReactNode }, { error: string }> {
  override state = { error: '' };
  static getDerivedStateFromError(e: unknown) { return { error: String((e as Error)?.message || e).slice(0, 160) }; }
  override componentDidCatch(_e: unknown, _i: ErrorInfo) { /* the panel shows its own error */ }
  override render() {
    if (this.state.error) return <div className="mtc-card" role="alert"><b>{this.props.name} could not be displayed</b><p className="mtc-note">{this.state.error}</p><button type="button" className="mcc-link" onClick={() => this.setState({ error: '' })}>Try again</button></div>;
    return this.props.children;
  }
}

const money = (v: number | null | undefined, ccy?: string | null) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (ccy ? ' ' + ccy : ''));

function AccountBar({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const a = snap.account, c = snap.connection;
  const mode = a?.environment ?? null;
  const conn = c.hosted ? 'Hosted · analysis only' : c.bridge === 'connected' ? (a ? 'MT5 connected' : 'Bridge connected · verify account') : c.bridge === 'connecting' ? 'Connecting…' : 'MT5 bridge not connected';
  const connTone = c.bridge === 'connected' && a ? 't-good' : c.bridge === 'connecting' ? 't-warn' : 't-bad';
  return (
    <header className="mtc-bar">
      <div className="mtc-brand"><div className="eyebrow">MANUAL TRADING CENTRE</div><h1>{a ? a.broker : 'Exness MT5'}</h1>
        <div className="mute" style={{ fontSize: 11 }}>{a ? (a.accountMasked ?? '') + ' · ' + (a.server ?? '') : 'Account not connected'}</div></div>
      <div className="mtc-metrics" aria-label="Account metrics">
        <div className="mtc-metric"><span>Balance</span><b className="num">{money(a?.balance, a?.currency)}</b></div>
        <div className="mtc-metric"><span>Equity</span><b className="num">{money(a?.equity)}</b></div>
        <div className="mtc-metric"><span>Free margin</span><b className="num">{money(a?.freeMargin)}</b></div>
        <div className="mtc-metric"><span>Margin level</span><b className="num">{a?.marginLevel ? a.marginLevel.toFixed(0) + '%' : '—'}</b></div>
        <div className="mtc-metric"><span>Floating P/L</span><b className={'num ' + ((a?.floating ?? 0) > 0 ? 'up' : (a?.floating ?? 0) < 0 ? 'down' : '')}>{money(a?.floating)}</b></div>
        <div className="mtc-metric"><span>Today realized</span><b className={'num ' + ((a?.dailyRealized ?? 0) > 0 ? 'up' : (a?.dailyRealized ?? 0) < 0 ? 'down' : '')}>{money(a?.dailyRealized)}</b></div>
      </div>
      <div className="mtc-status">
        <span className={'mtc-mode ' + (mode ?? 'none')} aria-label={'Account mode ' + (mode ?? 'not verified')}>{mode === 'real' ? '● REAL' : mode === 'demo' ? '● DEMO' : 'NO ACCOUNT'}</span>
        <span className="mtc-row" style={{ fontSize: 11.5 }}><i className={'mcc-dot ' + connTone} aria-hidden="true" />{conn}</span>
        {!a && !c.hosted ? <button type="button" className="mcc-link" style={{ fontSize: 12 }} onClick={() => store.openConnections()}>Connect account →</button> : null}
      </div>
    </header>
  );
}

function QuoteStrip({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const r = snap.selected, q = r.quote;
  const age = q.at ? Math.max(0, Math.round((snap.now - q.at) / 1000)) : null;
  return (
    <section className="mtc-card mtc-quote" aria-label={r.display + ' quote'}>
      <div style={{ minWidth: 0 }}>
        <h2>{r.display} <span className="mute" style={{ fontSize: 12, fontWeight: 400 }}>{r.name}{r.spec?.brokerSymbol && r.spec.brokerSymbol !== r.display ? ' · MT5 ' + r.spec.brokerSymbol : ''}</span></h2>
        <div className="facts">
          <span>Spread <b>{spreadText(r)}</b></span>
          <span>Day <b>{fmtPrice(q.dayLow, r.digits)} – {fmtPrice(q.dayHigh, r.digits)}</b></span>
          {q.changePct !== null ? <span>Change <b className={q.changePct >= 0 ? 'up' : 'down'}>{(q.changePct >= 0 ? '+' : '') + q.changePct.toFixed(2)}%</b></span> : null}
          <span>Tick <b>{q.at ? eatClock(q.at, true) + ' EAT' : '—'}</b>{age !== null && age > 5 ? ' (' + age + ' s ago)' : ''}</span>
          <span className={r.status === 'LIVE' ? 'up' : r.status === 'STALE' || r.status === 'CLOSED' ? 'warn' : 'down'}>{r.status.replace('_', ' ')}</span>
        </div>
        <p className="mtc-note" style={{ marginTop: 2 }}>{r.detail}</p>
      </div>
      <div className="mtc-ba">
        {q.source === 'bridge' ? <>
          <div><span>Bid · MT5</span><b className="num down">{fmtPrice(q.bid, r.digits)}</b></div>
          <div><span>Ask · MT5</span><b className="num up">{fmtPrice(q.ask, r.digits)}</b></div>
        </> : <div data-feed-only="1"><span>Last · public feed</span><b className="num">{fmtPrice(q.bid ?? q.ask, r.digits)}</b></div>}
      </div>
      <div className="mtc-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        <button type="button" className="mcc-btn sm" onClick={() => { store.setTicket({ side: 'SELL' }); store.setMobileTab('order'); }}>Sell…</button>
        <button type="button" className="mcc-btn sm" onClick={() => { store.setTicket({ side: 'BUY' }); store.setMobileTab('order'); }}>Buy…</button>
      </div>
    </section>
  );
}

function chartLevels(snap: ManualSnapshot): ChartLevels | null {
  const t = snap.ticket;
  const entry = referencePrice(t, snap.selected.quote);
  const sl = num(t.sl), tp1 = num(t.tp1), tp2 = num(t.tp2), tp3 = num(t.tp3);
  if (!entry && !sl && !tp1) return null;
  return { side: t.side, entry, stopLoss: sl, tp1, tp2, tp3 };
}

export function ManualApp({ store }: { store: ManualStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const real = snap.account?.environment === 'real';
  const mid = snap.selected.quote.bid && snap.selected.quote.ask ? (snap.selected.quote.bid + snap.selected.quote.ask) / 2 : null;
  const tabs: { id: MobileTab; label: string }[] = [{ id: 'markets', label: 'Markets' }, { id: 'chart', label: 'Chart' }, { id: 'order', label: 'Order' }, { id: 'book', label: 'Positions' }];
  return (
    <div className="mtc" data-mtab={snap.mobileTab}>
      <Boundary name="Account bar"><AccountBar store={store} snap={snap} /></Boundary>
      {real ? <div className="mtc-realband" role="status">● REAL ACCOUNT. Orders from this page use real money. Each one needs a fresh preview and your tick-box confirmation.</div> : null}
      {!snap.executionReady ? <div className="mtc-blockband" role="status"><b>Execution unavailable.</b><span>{snap.executionBlocker}</span>
        {!snap.connection.hosted && snap.connection.bridge !== 'connected' ? <button type="button" className="mcc-btn sm" onClick={() => store.openConnections()}>Open connections</button> : null}</div> : null}
      <div className="mtc-grid">
        <div className="mtc-col mtc-pane" data-pane="markets"><Boundary name="Watchlist"><Watchlist store={store} snap={snap} /></Boundary></div>
        <div className="mtc-col mtc-pane" data-pane="chart">
          <Boundary name="Quote"><QuoteStrip store={store} snap={snap} /></Boundary>
          <Boundary name="Chart">
            <section className="mtc-card" aria-label={snap.selected.display + ' chart'}>
              <Chart chart={snap.chart} digits={snap.selected.digits} indicators={snap.indicators} levels={chartLevels(snap)}
                livePrice={mid} liveAt={snap.selected.quote.at} onTf={tf => store.setTf(tf)} onToggle={p => store.setIndicators(p)} />
              <div className="mtc-row" style={{ justifyContent: 'space-between' }}>
                <p className="mtc-note">{snap.chart.source ? 'Source: ' + snap.chart.source : ''}{snap.chart.detail ? ' · ' + snap.chart.detail : ''}. The ticket&apos;s entry, SL and TP levels are drawn on the chart.</p>
                <button type="button" className="mcc-link" style={{ fontSize: 12 }} onClick={() => store.reloadChart()}>Reload candles</button>
              </div>
            </section>
          </Boundary>
        </div>
        <div className="mtc-col right mtc-pane" data-pane="order"><Boundary name="Order ticket"><Ticket store={store} snap={snap} /></Boundary></div>
      </div>
      <div className="mtc-pane" data-pane="book"><Boundary name="Account book"><Book store={store} snap={snap} /></Boundary></div>
      <nav className="mtc-mtabs" aria-label="Manual Trading Centre sections">
        {tabs.map(t => <button key={t.id} type="button" className={snap.mobileTab === t.id ? 'on' : ''} aria-pressed={snap.mobileTab === t.id} onClick={() => store.setMobileTab(t.id)}>{t.label}</button>)}
      </nav>
      <Review store={store} snap={snap} />
    </div>
  );
}
