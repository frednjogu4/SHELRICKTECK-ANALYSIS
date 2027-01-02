import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import type { ScannerStore } from './store.ts';
import { applyFilters, diagnostics, overview, sessionsAt, SESSIONS } from './model.ts';
import { evaluateSetup, rankSetups } from '../../server/lib/setupengine.js';
import type { Timeframe } from './types.ts';
import { Header } from './components/Header.tsx';
import { Metrics } from './components/Metrics.tsx';
import { FiltersBar } from './components/FiltersBar.tsx';
import { ScannerTable } from './components/ScannerTable.tsx';
import { IntelligencePanel } from './components/IntelligencePanel.tsx';
import { HistoryPanel } from './components/HistoryPanel.tsx';
import { AutomationPanel, SettingsDrawer } from './components/AutomationPanel.tsx';
import { OpportunitiesPanel } from './components/OpportunitiesPanel.tsx';
import { DiagnosticsPanel } from './components/DiagnosticsPanel.tsx';

export function ScannerApp({ store, now, leaseFor }: { store: ScannerStore; now: () => number; leaseFor: (symbol: string) => number | null }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const f = snap.filters;
  const rows = useMemo(() => applyFilters(snap.rows, f), [snap.rows, f]);
  const o = useMemo(() => overview(snap.rows), [snap.rows]);
  const diag = useMemo(() => diagnostics({ rows: snap.rows, timeframe: f.timeframe, state: (s) => store.analysisState(s, f.timeframe), missing: snap.missing, failures: snap.failures, scan: snap.scan }),
    [snap.rows, snap.missing, snap.failures, snap.scan, f.timeframe, store]);
  const selectedRow = snap.selected ? snap.rows.find(r => r.inst.symbol === snap.selected) ?? null : null;
  const close = useCallback(() => store.select(null), [store]);
  const t = now();
  const open = sessionsAt(t);
  const sessionText = open.length ? SESSIONS.filter(s => open.includes(s.id) && s.id !== 'OVERLAP').map(s => s.label).join(' + ') : 'No major FX session (weekend or between sessions)';
  const firstLoad = snap.scan.lastAt === 0 && snap.rows.every(r => !r.reading);
  /* Central-engine setup ranking over whatever per-timeframe analyses the scanner
     cache already holds (no new requests): stale/unavailable markets are never
     ranked above verified ones (server/lib/setupengine.js). */
  const ranking = useMemo(() => {
    const verdicts = snap.rows.map(r => {
      const analyses: Record<string, unknown> = {};
      for (const tf of ['D1', 'H4', 'H2', 'H1', 'M15', 'M5', 'M1'] as const) { const a = store.analysis(r.inst.symbol, tf); if (a) analyses[tf] = a; }
      return evaluateSetup({ symbol: r.inst.symbol, assetClass: r.inst.assetClass, analyses, quote: r.quote?.price ? { price: r.quote.price, at: r.quote.at } : null, now: t });
    });
    return rankSetups(verdicts);
  }, [snap.rows, snap.scan.lastAt, store, t]);
  return (
    <div className="msx" data-scanner-ready="1">
      <Header snap={snap} now={now} onScanNow={() => { void store.scanNow(); }} onAutoScan={(v) => store.setAutomation({ autoScan: v })} onSettings={() => setSettingsOpen(true)} />
      <Metrics o={o} loading={firstLoad} tf={f.timeframe} />
      <OpportunitiesPanel rows={snap.rows} o={o} tf={f.timeframe} now={t} onSelect={(s) => store.select(s)} />
      <FiltersBar f={f} universe={snap.universe} shown={rows.length} onChange={(p) => store.setFilters(p)} onReset={() => store.resetFilters()} />
      <div className="msx-context">
        <span>Sessions now: <b>{sessionText}</b></span>
        <span>Indicators on <b>{f.timeframe}</b> closed candles · engine signal from M1 / M5 / H1</span>
        {snap.scan.failed && <span className="t-bad">Last scan failed — readings below may be old. Press SCAN NOW or <button type="button" className="msig-retry" onClick={() => { void store.scanNow(); }}>Retry failed</button> to retry.</span>}
      </div>
      <ScannerTable rows={rows} tf={f.timeframe} selected={snap.selected}
        analysisState={(s) => store.analysisState(s, f.timeframe)}
        onSelect={(s) => store.select(s)} onRetry={() => { void store.scanNow(); }} onPin={store.canPin() ? (s) => store.togglePin(s) : null}
        emptyText="Change or reset the filters to see more markets." />
      <div className="msx-setup-rank" aria-label="Best setup ranking">
        <b>Best setups — central scoring engine</b>{' '}
        {ranking.best
          ? <span>Best: <b>{ranking.best.symbol}</b> {ranking.best.verdict} · confidence {ranking.best.confidenceScore ?? '—'}/100 · {ranking.best.bestTimeframe} · HTF {ranking.best.htfTrend}</span>
          : <span>WAIT — no setup currently meets the confirmation threshold.</span>}{' '}
        <span>Strongest BUY: {ranking.strongestBuy ? `${ranking.strongestBuy.symbol} (${ranking.strongestBuy.confidenceScore ?? '—'})` : 'none qualifying'} · Strongest SELL: {ranking.strongestSell ? `${ranking.strongestSell.symbol} (${ranking.strongestSell.confidenceScore ?? '—'})` : 'none qualifying'}</span>
        {ranking.ranked.length > 0 && (
          <ol>{ranking.ranked.slice(0, 8).map(v => (
            <li key={v.symbol}>{v.symbol} — {v.verdict} · confidence {v.confidenceScore ?? '—'} · {v.confirmation} · HTF {v.htfTrend} · {v.bestTimeframe}</li>
          ))}</ol>
        )}
        <small>Confidence is a weighted technical quality score, not a probability of profit. Stale/unavailable markets are never ranked above verified setups.</small>
      </div>
      <DiagnosticsPanel d={diag} tf={f.timeframe} />
      <div className="msx-lower">
        <HistoryPanel records={snap.history} universe={snap.universe} persisted={snap.historyPersisted} enabled={snap.automation.history && snap.automation.autoDetect} />
        <AutomationPanel a={snap.automation} onChange={(p) => store.setAutomation(p)} />
      </div>
      {selectedRow && (
        <IntelligencePanel row={selectedRow} tf={f.timeframe} now={t}
          analysis={(tf: Timeframe) => store.analysis(selectedRow.inst.symbol, tf)}
          analysisState={(tf: Timeframe) => store.analysisState(selectedRow.inst.symbol, tf)}
          expiresAt={leaseFor(selectedRow.inst.symbol)} onClose={close}
          onOpenAnalyzer={() => store.openSignalAnalyzer(selectedRow.inst.symbol)}
          onOpenProScalper={store.canOpenProScalper(selectedRow.inst.symbol) ? () => { store.openProScalper(selectedRow.inst.symbol); } : null} />
      )}
      <SettingsDrawer open={settingsOpen} intervalSec={snap.intervalSec} a={snap.automation} historyCount={snap.history.length}
        onInterval={(s) => store.setIntervalSec(s)} onAutomation={(p) => store.setAutomation(p)} onClearHistory={() => store.clearHistory()} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
