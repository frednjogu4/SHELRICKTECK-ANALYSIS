/* Strategy Builder | Gold / USD — the page. */
import { useCallback, useSyncExternalStore } from 'react';
import type { StrategyStore, Tab } from './store.ts';
import { INFORMATIONAL, TFS } from './types.ts';
import { SESSIONS } from './liquidity.ts';
import { weekend } from './candles.ts';
import { fmt } from './structure.ts';
import { Boundary, Sample, ago, useNow, utc } from './components/bits.tsx';
import { AlignmentMatrix, OutputPanel, OverallPanel, TfCard, TfDetail } from './components/Panels.tsx';
import { Chart } from './components/Chart.tsx';
import { HistoryTab } from './components/HistoryTab.tsx';
import { SettingsTab } from './components/SettingsTab.tsx';

export function sessionName(ms: number): string {
  const sec = Math.floor(ms / 1000);
  if (weekend(sec)) return 'Weekend — market closed';
  const h = new Date(ms).getUTCHours();
  const s = SESSIONS.filter(x => h >= x.from && h < x.to).map(x => x.id);
  return s.length ? s.join(' / ') : 'Between sessions';
}

const TABS: readonly { id: Tab; label: string }[] = [{ id: 'analysis', label: 'Analysis' }, { id: 'history', label: 'History & backtest' }, { id: 'settings', label: 'Settings' }];

export function StrategyApp({ store, clock }: { store: StrategyStore; clock: () => number }) {
  const s = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const now = useNow(1000, clock);
  const a = s.analysis;
  const okCount = a ? TFS.filter(tf => a.tfs[tf].status === 'OK').length : 0;
  const staleCount = a ? TFS.filter(tf => a.tfs[tf].status === 'STALE').length : 0;
  const dataStatus = s.sample ? 'SAMPLE DATA' : !a ? (s.running ? 'LOADING' : s.phase === 'error' ? 'UNAVAILABLE' : 'NOT LOADED') : okCount === 7 ? 'LIVE · 7 / 7 timeframes' : okCount + staleCount === 0 ? 'UNAVAILABLE' : `${okCount} / 7 current${staleCount ? ' · ' + staleCount + ' stale' : ''}`;
  const dataTone = s.sample ? 'sb-gold' : okCount === 7 ? 'sb-bull' : okCount + staleCount === 0 ? 'sb-bear' : 'sb-warnc';
  const q = s.quote;
  const quoteFresh = q && now - q.at < 120_000;
  const exportInputs = useCallback(() => {
    const json = store.exportInputs(); if (!json) return;
    try {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const el = document.createElement('a'); el.href = url; el.download = 'strategy-inputs-' + (s.analysis?.id ?? 'x') + '.json'; el.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { /* download unsupported */ }
  }, [store, s.analysis]);
  return (
    <div className="sb-app" data-sample={String(s.sample)}>
      <header className="sb-head">
        <h2 className="sb-title">STRATEGY BUILDER <span>|</span> GOLD / USD</h2>
        <div className="sb-meta">
          <label className="sb-kv"><small>Symbol</small><select className="sb-select" value="XAUUSD" aria-label="Symbol" onChange={() => undefined} data-sb-symbol><option value="XAUUSD">XAUUSD · Gold / US Dollar</option></select></label>
          <div className="sb-kv"><small>Price</small><b className="sb-price" data-sb-price={quoteFresh ? String(q.value) : ''}>{s.sample ? '— (sample)' : quoteFresh ? fmt(q.value) : '—'}</b></div>
          <div className="sb-kv"><small>Price source</small><b title={q?.source ?? ''}>{s.sample ? 'not shown in demonstration' : quoteFresh ? `${q.source} · ${ago(q.at, now)}` : q ? 'stale quote — hidden' : 'no verified quote'}</b></div>
          <div className="sb-kv"><small>Session (UTC)</small><b data-sb-session>{sessionName(now)}</b></div>
          <div className="sb-kv"><small>Data</small><b className={dataTone} data-sb-data>{dataStatus}</b></div>
          <div className="sb-kv"><small>Last analysis</small><b data-sb-last>{s.lastRunAt ? utc(s.lastRunAt).slice(11) + ' · ' + ago(s.lastRunAt, now) : '—'}</b></div>
          <div className="sb-kv"><small>Auto-refresh</small><b data-sb-auto>{s.auto ? (s.nextAutoAt ? 'ON · next ' + Math.max(0, Math.ceil((s.nextAutoAt - now) / 1000)) + ' s' : 'ON · every 60 s') : 'OFF'}</b></div>
        </div>
        <div className="sb-actions">
          <button type="button" className="sb-btn primary" onClick={() => void store.refresh()} disabled={s.running} data-sb-refresh>{s.running ? 'Analysing…' : 'Refresh analysis'}</button>
          <button type="button" className="sb-btn" aria-pressed={s.auto} onClick={() => store.setAuto(!s.auto)} data-sb-auto-toggle>Auto {s.auto ? 'on' : 'off'}</button>
          <button type="button" className="sb-btn" aria-pressed={s.sample} onClick={() => store.setSample(!s.sample)} data-sb-sample-toggle title="Synthetic candles to demonstrate the engine; never mixed with live data">{s.sample ? 'Exit demonstration' : 'Demonstration'}</button>
          <button type="button" className="sb-btn" aria-pressed={s.tab === 'settings'} onClick={() => store.setTab(s.tab === 'settings' ? 'analysis' : 'settings')} data-sb-settings>Settings</button>
        </div>
      </header>
      <p className="sb-note">{INFORMATIONAL}</p>
      {s.sample && <p className="sb-note warn" data-sample-banner><Sample /> Demonstration mode: every figure below comes from synthetic candles, not from a market feed. Nothing is stored in the ledger.</p>}
      {s.note && <p className="sb-note warn" data-sb-feed-note>{s.note}</p>}
      {s.error && <p className="sb-note bad" role="alert" data-sb-error>{s.error}</p>}
      {a && !s.sample && <p className="sb-note" data-sb-feed>Feed: {s.feed} · analysis {a.id} · {a.configVersion} · {a.engineVersion}</p>}
      <div className="sb-tabs" role="tablist" aria-label="Strategy Builder sections">
        {TABS.map(t => <button key={t.id} type="button" role="tab" className="sb-tab" aria-selected={s.tab === t.id} onClick={() => store.setTab(t.id)} data-sb-tab={t.id}>{t.label}</button>)}
      </div>
      {s.tab === 'analysis' && (!a ? <p className="sb-empty" data-sb-empty>{s.running ? 'Loading D1, H4, H1, M15, M5 and M1 candles (H3 is built from H1)…' : s.error ?? 'No analysis yet. Use “Refresh analysis”.'}</p> : <>
        <div className="sb-grid2">
          <Boundary name="Overall panel"><OverallPanel a={a} /></Boundary>
          <Boundary name="Strategy output"><OutputPanel o={a.output} sample={a.sample} /></Boundary>
        </div>
        <Boundary name="Alignment matrix"><AlignmentMatrix a={a} selected={s.selectedTf} onSelect={tf => store.selectTf(tf)} /></Boundary>
        <div className="sb-tfgrid" data-testid="sb-tfgrid">
          {TFS.map(tf => <Boundary key={tf} name={tf + ' panel'}><TfCard t={a.tfs[tf]} selected={s.selectedTf === tf} onSelect={() => store.selectTf(tf)} quote={s.quote} /></Boundary>)}
        </div>
        {s.inputs && <Boundary name="Chart"><Chart a={a} series={s.inputs.series} tf={s.chartTf} overlays={s.overlays} emaFast={s.inputs.config.emaFast} emaSlow={s.inputs.config.emaSlow} onTf={tf => store.setChartTf(tf)} onToggle={o => store.toggleOverlay(o)} /></Boundary>}
        <Boundary name="Timeframe detail"><TfDetail a={a} tf={s.selectedTf} /></Boundary>
      </>)}
      {s.tab === 'history' && <Boundary name="History"><HistoryTab s={s} report={s.history} onVerify={() => store.verifyCurrent()} onExport={exportInputs} onClear={() => store.clearLedger()} /></Boundary>}
      {s.tab === 'settings' && <Boundary name="Settings"><SettingsTab config={s.config} audit={s.audit} note={s.configNote} onApply={c => store.applyConfig(c)} onReset={() => store.resetConfig()} /></Boundary>}
    </div>
  );
}
