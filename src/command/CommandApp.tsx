import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import type { CommandStore } from './store.ts';
import { sentiment, type WatchRow } from './model.ts';
import { SENTIMENT_GROUPS } from './universe.ts';
import { Header } from './components/Header.tsx';
import { Kpis } from './components/Kpis.tsx';
import { Watchlist } from './components/Watchlist.tsx';
import { Chart, levelsFrom } from './components/Chart.tsx';
import { HOUSE_ENGINE_ID } from './engines.ts';
import { BriefingPanel, Matrix, Opportunities, SentimentPanels } from './components/Intelligence.tsx';
import { CalendarNews, HealthSummary, QuickNav, Risk, Sessions } from './components/Monitors.tsx';
import { ExecutionStatus } from './components/ExecutionStatus.tsx';
import { OperatingMode } from './components/OperatingMode.tsx';
import { Panel, Stamp } from './components/ui.tsx';
import { fmtPct, fmtPrice } from './model.ts';
import { eatClock } from './sessions.ts';
import { Workspace } from '../marketintelligence/Workspace.tsx';
import { sharedWorkspaceStore } from '../marketintelligence/store.ts';

/* ------------------------------------------------------------ error boundary */

/** One panel failing never blanks the Command Centre: it shows its own error and the rest keeps working. */
export class PanelBoundary extends Component<{ name: string; onError: (m: string) => void; children: ReactNode }, { error: string }> {
  override state = { error: '' };
  static getDerivedStateFromError(e: unknown) { return { error: String((e as Error)?.message || e).slice(0, 160) }; }
  override componentDidCatch(e: unknown, _info: ErrorInfo) { this.props.onError(this.props.name + ': ' + String((e as Error)?.message || e)); }
  override render() {
    if (this.state.error) {
      return (
        <div className="mcc-empty" role="alert"><b>{this.props.name} could not be displayed</b><span>{this.state.error}</span>
          <button type="button" className="mcc-link" onClick={() => this.setState({ error: '' })}>Try again</button></div>
      );
    }
    return this.props.children;
  }
}

/** Moves an existing element of index.html (kept for the rest of the app, which writes to it by id) into a React panel. */
function Adopt({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const host = ref.current;
    const node = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (!host || !node) return undefined;
    const home = node.parentNode, next = node.nextSibling;
    host.appendChild(node);
    return () => { try { if (home) home.insertBefore(node, next && next.parentNode === home ? next : null); } catch { /* page unloading */ } };
  }, [id]);
  return <div ref={ref} className="mcc-adopt" />;
}

/* ------------------------------------------------------------ settings dialog */

function SettingsDialog({ store, onClose }: { store: CommandStore; onClose: () => void }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button, input, select')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose]);
  const ind = snap.indicators;
  return (
    <div className="mcc-modal" role="presentation" onClick={onClose}>
      <div className="mcc-dialog" role="dialog" aria-modal="true" aria-labelledby="mccSettingsTitle" ref={ref} onClick={e => e.stopPropagation()}>
        <header><h2 id="mccSettingsTitle">Command Centre settings</h2><button type="button" className="mcc-link" onClick={onClose} aria-label="Close settings">✕</button></header>
        <h3 className="mcc-h3">Chart overlays</h3>
        <div className="mcc-chart-toggles">
          {(Object.keys(ind) as (keyof typeof ind)[]).map(k => <label key={k} className={ind[k] ? 'on' : ''}><input type="checkbox" checked={ind[k]} onChange={e => store.setIndicators({ [k]: e.target.checked })} />{k.toUpperCase()}</label>)}
        </div>
        <h3 className="mcc-h3">Watchlist</h3>
        <p className="mcc-note">Favourites are shared with the Watchlist and Market Scanner pages. Filters and the chart selection are remembered in this browser.</p>
        <button type="button" className="mcc-btn" onClick={() => store.resetFilters()}>Reset watchlist filters</button>
        <h3 className="mcc-h3">Data and connections</h3>
        <p className="mcc-note">Price feeds, the MT5 bridge and broker accounts are managed in Settings. The Command Centre is analysis-only and has no order path.</p>
        <div className="mcc-row">
          <button type="button" className="mcc-btn" data-goto="settings" data-goto-section="settingsConnectionsTools" onClick={onClose}>Connections &amp; tools</button>
          <button type="button" className="mcc-btn" data-goto="settings" data-goto-section="buildDiagnostics" onClick={onClose}>Diagnostics</button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ app */

export function CommandApp({ store, now, headlineMarkets }: { store: CommandStore; now: () => number; headlineMarkets: (t: string) => readonly string[] }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [settings, setSettings] = useState(false);
  const onError = useCallback((m: string) => store.reportError(m), [store]);
  const wantNews = useCallback(() => store.wantNews(), [store]);
  const sentiments = useMemo(() => SENTIMENT_GROUPS.map(g => sentiment(g, snap.rows)), [snap.rows]);
  const chartRow: WatchRow | undefined = snap.rows.find(r => r.inst.symbol === snap.chart.symbol);
  const open = useCallback((s: string) => store.openSignalAnalyzer(s), [store]);
  const toChart = useCallback((s: string) => {
    store.selectChart(s);
    if (typeof document !== 'undefined') document.getElementById('mccChart')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [store]);
  const scrollTo = (id: string) => { if (typeof document !== 'undefined') { const target = document.getElementById(id); const disclosure = target?.closest('details'); if (disclosure) disclosure.open = true; target?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); } };
  const onKpi = (id: string) => {
    if (id === 'bull') { store.setFilters({ trend: 'BULLISH', vol: 'ALL', category: 'ALL' }); scrollTo('mccWatch'); }
    else if (id === 'bear') { store.setFilters({ trend: 'BEARISH', vol: 'ALL', category: 'ALL' }); scrollTo('mccWatch'); }
    else if (id === 'vol') { store.setFilters({ vol: 'HIGH', trend: 'ALL', category: 'ALL' }); scrollTo('mccWatch'); }
    else if (id === 'opps') scrollTo('mccOpps');
    else if (id === 'data') scrollTo('mccHealth');
    else { store.resetFilters(); scrollTo('mccWatch'); }
  };
  const anyAnalysis = snap.rows.some(r => r.tfs.H1 || r.tfs.H4 || r.tfs.D1);
  const scanned = snap.scan.lastAt > 0 || snap.scan.failed;
  const spread = chartRow?.spread ?? null;
  const lastBar = snap.chart.bars.length ? snap.chart.bars[snap.chart.bars.length - 1] : null;
  const d = chartRow?.inst.digits ?? 2;
  return (
    <div className="mcc" data-command-ready="1">
      <PanelBoundary name="Header" onError={onError}><Header snap={snap} now={now} onRefresh={() => { void store.refreshNow(); }} onSettings={() => setSettings(true)} /></PanelBoundary>
      <PanelBoundary name="Overview" onError={onError}><Kpis ov={snap.overview} prev={snap.prevOverview} at={snap.now} loading={!anyAnalysis && snap.visible} onOpen={onKpi} /></PanelBoundary>

      <div className="mcc-grid-main">
        <Panel id="mccWatch" title="Watchlist" sub={<>{snap.overview.total} instruments · {snap.overview.liveQuotes} live quotes</>} className="area-watch">
          <PanelBoundary name="Watchlist" onError={onError}>
            <Watchlist rows={snap.rows} filters={snap.filters} selected={snap.chart.symbol} onFilters={p => store.setFilters(p)} onReset={() => store.resetFilters()}
              onSelect={s => store.selectChart(s)} onPin={s => store.togglePin(s)} onAnalyse={open} />
          </PanelBoundary>
        </Panel>
        <Panel id="mccChart" className="area-chart" title={(chartRow?.inst.display ?? snap.chart.symbol) + ' · ' + snap.chart.tf}
          sub={chartRow ? <span className="mcc-chart-stats">
            <span>Price <b>{fmtPrice(chartRow.quote.price, d)}</b></span>
            <span>Day H <b>{fmtPrice(chartRow.daily.high, d)}</b></span>
            <span>Day L <b>{fmtPrice(chartRow.daily.low, d)}</b></span>
            <span>Change <b className={chartRow.daily.change === null ? '' : chartRow.daily.change >= 0 ? 'up' : 'down'}>{fmtPct(chartRow.daily.change)}</b></span>
            <span>Spread <b title={spread === null ? 'This feed supplies a single price' : ''}>{spread === null ? '—' : fmtPrice(spread, d)}</b></span>
            <span>Last candle <b>{lastBar ? eatClock(lastBar.t) + ' EAT' : '—'}</b></span>
          </span> : null}
          right={<button type="button" className="mcc-btn sm" onClick={() => open(snap.chart.symbol)}>Open in Signal Analyzer</button>}>
          <PanelBoundary name="Chart" onError={onError}>
            <Chart chart={snap.chart} digits={d} indicators={snap.indicators} levels={levelsFrom(chartRow?.reading ?? null, chartRow?.signal ?? '')}
              livePrice={chartRow?.quoteFresh ? chartRow.quote.price : null} liveAt={chartRow?.quote.at ?? 0} onTf={tf => store.setChartTf(tf)} onToggle={p => store.setIndicators(p)} />
          </PanelBoundary>
        </Panel>
      </div>

      <div className="mcc-grid-2">
        <Panel id="mccBrief" title="AI Market Intelligence" sub={<Stamp at={scanned && anyAnalysis ? snap.brief.at : null} prefix="Generated" />} className="area-brief">
          <PanelBoundary name="Briefing" onError={onError}><BriefingPanel b={snap.brief} ready={anyAnalysis} onOpen={toChart} /></PanelBoundary>
        </Panel>
        <Panel id="mccOpps" title="Top Opportunities" sub={<span data-house-engine={HOUSE_ENGINE_ID}>House decision (S1 · {HOUSE_ENGINE_ID}) · validated setups only</span>} className="area-opps">
          <PanelBoundary name="Opportunities" onError={onError}><Opportunities res={snap.opps} now={snap.now} ready={scanned} onView={open} onChart={toChart} /></PanelBoundary>
          <details className="mcc-legacy-block">
            <summary>Engine best-pick summary</summary>
            <Adopt id="ccBestBlock" />
          </details>
        </Panel>
      </div>

      <details className="mcc-accordion">
        <summary><span><b>Market breadth &amp; multi-timeframe analysis</b><small>Sentiment distribution and timeframe alignment</small></span><span className="mcc-accordion-hint">Research</span></summary>
        <div className="mcc-accordion-content">
          <div className="mcc-grid-2">
            <Panel id="mccSentiment" title="Market Sentiment" sub="Technical breadth across the monitored universe">
              <PanelBoundary name="Sentiment" onError={onError}><SentimentPanels list={sentiments} /></PanelBoundary>
            </Panel>
            <Panel id="mccMatrix" title="Multi-Timeframe Matrix" sub="Trend and engine alignment by timeframe">
              <PanelBoundary name="Matrix" onError={onError}><Matrix symbols={snap.matrixSymbols} rows={snap.rows} analysis={(s, tf) => store.analysis(s, tf)} state={(s, tf) => store.analysisState(s, tf)} focus={snap.matrixFocus} onFocus={s => store.focusMatrix(s)} onChart={toChart} /></PanelBoundary>
            </Panel>
          </div>
        </div>
      </details>
      <details className="mcc-accordion">
        <summary><span><b>Risk, calendar &amp; trading sessions</b><small>Market conditions, scheduled events and session context</small></span><span className="mcc-accordion-hint">Context</span></summary>
        <div className="mcc-accordion-content">
          <div className="mcc-grid-2">
            <Panel id="mccRisk" title="Risk Monitor" sub="Rule-based market-condition classification">
              <PanelBoundary name="Risk" onError={onError}><Risk r={snap.risk} /></PanelBoundary>
            </Panel>
            <Panel id="mccCalendar" title="Economic Calendar &amp; News" sub="Times in East Africa Time">
              <PanelBoundary name="Calendar" onError={onError}><CalendarNews cal={snap.calendar} news={snap.news} newsWanted={snap.newsWanted} onWantNews={wantNews} watch={snap.watch} now={snap.now} headlineMarkets={headlineMarkets} onLoad={() => { void store.refreshNow(); }} /></PanelBoundary>
            </Panel>
          </div>
          <Panel id="mccSessions" title="Session Monitor" sub="Sydney · Tokyo · London · New York">
            <PanelBoundary name="Sessions" onError={onError}><Sessions states={snap.sessions} rows={snap.rows} now={snap.now} /></PanelBoundary>
          </Panel>
        </div>
      </details>
      {/* Account figures exist in the PC app only; the website keeps the block mounted but does not show it. */}

      <div hidden={snap.hosted}>
        <Panel id="mccPortfolio" title="Portfolio" sub="Broker figures only — not connected means not shown">
          <Adopt id="ccPortfolioBlock" />
        </Panel>
      </div>

      <details className="mcc-accordion mcc-system-accordion">
        <summary><span><b>System health, runtime &amp; specialist workspaces</b><small>Connection evidence, release policy, local controls and advanced tools</small></span><span className="mcc-accordion-hint">Advanced</span></summary>
        <div className="mcc-accordion-content mcc-system-content">
          <PanelBoundary name="Main operating mode" onError={onError}><OperatingMode request={store.operatingStatus} configure={store.configureOperating} stop={store.stopOperating} active={snap.visible && snap.lastCycleAt !== null && !snap.hosted} hosted={snap.hosted} /></PanelBoundary>
          <PanelBoundary name="System integrity & access controls" onError={onError}>
            <ExecutionStatus evidence={snap.execution}>
              <details className="mcc-integrity-details"><summary>Component details &amp; provider provenance</summary><HealthSummary items={snap.health} /><details className="mcc-legacy-block"><summary>Provider status and data provenance</summary><Adopt id="ccProviderBlock" /></details></details>
            </ExecutionStatus>
          </PanelBoundary>
          <PanelBoundary name="Market Intelligence workspace" onError={onError}><Workspace store={sharedWorkspaceStore()} prefix="mi-command" active={snap.visible} /></PanelBoundary>
          <Panel id="mccNav" title="Specialist Workspaces" sub="Focused tools and supporting workspaces">
            <QuickNav hosted={snap.hosted} />
          </Panel>
        </div>
      </details>
      {settings ? <SettingsDialog store={store} onClose={() => setSettings(false)} /> : null}
    </div>
  );
}
