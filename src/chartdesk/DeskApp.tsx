/*
 * SHELRICKTECK Chart Desk — the rebuilt TradingView Command Centre view.
 * Top bar · left drawing toolbar · chart grid · right analysis panel ·
 * bottom indicator / data panel · watchlist drawer · layout manager.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DeskStore } from './store.ts';
import type { ChartType, DrawKind, GridId, TfId } from './types.ts';
import { CHART_TYPES, CHART_TYPE_LABEL, GRIDS, GRID_LABEL, GRID_PANES, INFORMATIONAL, PRIORITY_TFS, TF_IDS } from './types.ts';
import { TF } from './timeframes.ts';
import { GROUP_ORDER, searchInstruments } from './instruments.ts';
import { DRAW_LABEL, LIQUIDITY_LABELS, STRUCTURE_LABELS } from './drawings.ts';
import { fmtPrice } from './render.ts';
import { ChartPane, paneActions } from './ChartPane.tsx';
import { BottomPanel, IndicatorDialog, LayoutDialog, Modal, RightPanel, SmcToggles } from './panels.tsx';

export interface DeskAppProps { readonly store: DeskStore; readonly referenceMount: (el: HTMLElement, symbol: string, tf: string) => void }

/* original line icons (SVG paths drawn for this app) */
const ICON: Record<string, string> = {
  cursor: 'M5 3l12 7-5 1.5L9.5 17z',
  trend: 'M4 17L16 5M4 17h0',
  hline: 'M3 10h14',
  vline: 'M10 3v14',
  ray: 'M4 15L15 6M15 6l2-1.6',
  extended: 'M2 17L18 3',
  rect: 'M4 6h12v9H4z',
  circle: 'M10 4a6 6 0 1 0 0.01 0z',
  arrow: 'M4 16L15 5M15 5h-5M15 5v5',
  text: 'M5 5h10M10 5v11',
  fibRetracement: 'M3 4h14M3 8h14M3 11h14M3 16h14',
  fibExtension: 'M3 16h14M3 12h10M3 7h14M3 3h8',
  fibFan: 'M3 17L17 3M3 17L17 8M3 17L17 13',
  fibChannel: 'M3 14L13 4M7 17L17 7M5 15.5L15 5.5',
  structure: 'M3 13h9l2-4h3',
  liquidity: 'M3 7h14M3 7l2 3M17 7l-2 3',
  magnet: 'M5 4v6a5 5 0 0 0 10 0V4',
  eye: 'M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z',
  trash: 'M5 6h10M8 6V4h4v2M6 6l1 11h6l1-11'
};
function Icon({ name }: { name: string }) { return <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d={ICON[name] ?? ''} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>; }

const TOOL_GROUPS: readonly { readonly label: string; readonly tools: readonly DrawKind[] }[] = [
  { label: 'Lines', tools: ['trend', 'ray', 'extended', 'hline', 'vline', 'arrow'] },
  { label: 'Shapes', tools: ['rect', 'circle', 'text'] },
  { label: 'Fibonacci', tools: ['fibRetracement', 'fibExtension', 'fibFan', 'fibChannel'] },
  { label: 'Markers', tools: ['structure', 'liquidity'] }
];
const SWATCHES = ['#E0B45C', '#2ECC8F', '#F0616D', '#5FC9E0', '#B58CFF', '#F4F6FA', '#8B95A7'];

export function DeskApp({ store, referenceMount }: DeskAppProps) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const ws = snap.ws, ui = ws.ui, p = snap.active;
  const [dialog, setDialog] = useState<null | 'indicators' | 'layouts' | 'settings' | 'sync' | 'compare'>(null);
  const [search, setSearch] = useState<string | null>(null);
  const [compareQ, setCompareQ] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const hits = useMemo(() => (search === null ? [] : searchInstruments(snap.instruments, search)), [search, snap.instruments]);
  const count = GRID_PANES[ws.grid];
  const q = p.quote, d = p.inst?.digits ?? 2;
  const lastClose = p.series.closed.length ? (p.series.closed[p.series.closed.length - 1] as { c: number }).c : null;
  const sel = snap.selected ? snap.panes[snap.selected.pane]?.drawings.find(x => x.id === snap.selected?.id) ?? null : null;

  /* keyboard: Escape closes tools; Alt+number switches pane */
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!rootRef.current?.offsetParent) return;
      const t = e.target as HTMLElement | null;
      if (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if (e.altKey && /^[1-8]$/.test(e.key)) { store.setActive(Number(e.key) - 1); e.preventDefault(); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [store]);

  /* resizers */
  const startResize = (which: 'right' | 'bottom') => (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, w0 = ui.rightW, h0 = ui.bottomH;
    const move = (ev: PointerEvent) => {
      if (which === 'right') store.setUi({ rightW: Math.max(260, Math.min(560, w0 - (ev.clientX - x0))) });
      else store.setUi({ bottomH: Math.max(140, Math.min(480, h0 - (ev.clientY - y0))) });
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  const exportDrawings = () => {
    const text = store.exportDrawings(ws.active);
    const blob = new Blob([text], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `drawings-${p.drawingKey.replace('|', '-')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const importFile = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 200_000) { store.flash('Import refused: the file is larger than 200 KB.', 'bad'); return; }
    f.text().then(t => store.importDrawings(ws.active, t)).catch(() => store.flash('The file could not be read.', 'bad'));
  };
  const actions = paneActions.get(ws.active);
  const chooseSymbol = (id: string) => { store.setSymbol(id); setSearch(null); };

  return (
    <div className={`cd-root${ui.left ? '' : ' no-left'}`} ref={rootRef}>
      {/* ================= top bar ================= */}
      <header className="cd-top" role="toolbar" aria-label="Chart controls">
        <div className="cd-search">
          <button type="button" className="cd-symbtn" onClick={() => setSearch(search === null ? '' : null)} aria-haspopup="listbox" aria-expanded={search !== null} title="Search instruments">
            <b>{p.cfg.symbol}</b><span>{p.inst?.name ?? ''}</span><i>▾</i>
          </button>
          {search !== null ? (
            <div className="cd-pop cd-search-pop">
              <input autoFocus className="cd-input" placeholder="Search: EURUSD, gold, US500, BTC…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search instruments"
                onKeyDown={e => { if (e.key === 'Enter' && hits[0]) chooseSymbol(hits[0].id); if (e.key === 'Escape') setSearch(null); }} />
              <div className="cd-search-list" role="listbox">
                {GROUP_ORDER.map(g => {
                  const list = hits.filter(i => i.group === g);
                  if (!list.length) return null;
                  return <div key={g}><div className="cd-group">{g}</div>{list.map(i => (
                    <button key={i.id} type="button" role="option" aria-selected={i.id === p.cfg.symbol} className="cd-search-item" onClick={() => chooseSymbol(i.id)}>
                      <b>{i.id}</b><span>{i.name}</span>
                      <em className={i.appCandles ? 'ok' : snap.mt5 ? 'ok' : 'no'}>{i.appCandles ? 'candles' : snap.mt5 ? 'MT5' : 'no feed'}</em>
                    </button>
                  ))}</div>;
                })}
                {!hits.length ? <div className="cd-empty">No instrument matches.</div> : null}
              </div>
            </div>
          ) : null}
        </div>
        <div className="cd-quote" aria-live="polite">
          {q.price !== null ? <b className="cd-px">{fmtPrice(q.price, d)}</b> : lastClose !== null ? <><b className="cd-px muted" title="No live quote: this is the close of the last closed candle on the chart">{fmtPrice(lastClose, d)}</b><span className="cd-tag">last close</span></> : <b className="cd-px">N/A</b>}
          <span data-tone={q.change === null ? 'neutral' : q.change >= 0 ? 'bull' : 'bear'} title={q.changeBasis}>{q.change !== null ? `${q.change >= 0 ? '+' : ''}${fmtPrice(q.change, d)} (${q.changePct !== null ? `${q.changePct >= 0 ? '+' : ''}${q.changePct.toFixed(2)}%` : 'N/A'})` : 'N/A'}</span>
          <span className={`cd-badge ${q.state === 'LIVE' ? 'good' : q.state === 'DELAYED' ? 'warn' : 'muted'}`} title={q.provider}>{q.state}</span>
          <span className={`cd-badge ${p.marketOpen ? 'good' : 'muted'}`}>{p.marketOpen ? 'MARKET OPEN' : 'MARKET CLOSED'}</span>
        </div>
        <div className="cd-tfs" role="group" aria-label="Timeframe">
          {PRIORITY_TFS.slice().reverse().map(tf => <button key={tf} type="button" className={p.cfg.tf === tf ? 'on' : ''} onClick={() => store.setTf(tf)} title={TF[tf].label + (TF[tf].app === null ? ' (built from closed ' + (TF[tf].appFrom?.base ?? '') + ' candles)' : '')}>{TF[tf].short}</button>)}
          <select className="cd-select" value={PRIORITY_TFS.includes(p.cfg.tf) ? '' : p.cfg.tf} onChange={e => { if (e.target.value) store.setTf(e.target.value as TfId); }} aria-label="More timeframes">
            <option value="">More…</option>
            {TF_IDS.filter(t => !PRIORITY_TFS.includes(t)).map(t => <option key={t} value={t}>{TF[t].short} · {TF[t].label}</option>)}
          </select>
        </div>
        <select className="cd-select" value={p.cfg.chartType} onChange={e => store.setChartType(e.target.value as ChartType)} aria-label="Chart type">
          {CHART_TYPES.map(t => <option key={t} value={t}>{CHART_TYPE_LABEL[t]}</option>)}
        </select>
        <button type="button" className="cd-btn" onClick={() => setDialog('indicators')}>Indicators{p.cfg.indicators.length ? ` (${p.cfg.indicators.length})` : ''}</button>
        <button type="button" className={`cd-btn${p.cfg.compare ? ' on' : ''}`} onClick={() => setDialog(dialog === 'compare' ? null : 'compare')}>{p.cfg.compare ? `vs ${p.cfg.compare}` : 'Compare'}</button>
        <select className="cd-select" value={ws.grid} onChange={e => store.setGrid(e.target.value as GridId)} aria-label="Chart layout">
          {GRIDS.map(g => <option key={g} value={g}>{GRID_LABEL[g]}</option>)}
        </select>
        <button type="button" className="cd-btn" onClick={() => setDialog(dialog === 'sync' ? null : 'sync')} title="Synchronise charts">Sync</button>
        <button type="button" className="cd-btn" onClick={() => store.saveNow()} title="Save the layout in this browser">Save</button>
        <button type="button" className="cd-btn" onClick={() => setDialog('layouts')}>Layouts</button>
        <button type="button" className="cd-btn" onClick={() => setDialog(dialog === 'settings' ? null : 'settings')} aria-label="Chart settings">⚙</button>
        <div className="cd-top-right">
          <button type="button" className={`cd-btn ghost${ui.watch ? ' on' : ''}`} onClick={() => store.setUi({ watch: !ui.watch })}>Watchlist</button>
          {!ui.right ? <button type="button" className="cd-btn ghost" onClick={() => store.setUi({ right: true })}>Analysis ‹</button> : null}
          {!ui.bottom ? <button type="button" className="cd-btn ghost" onClick={() => store.setUi({ bottom: true })}>Panels ⌃</button> : null}
        </div>
        {dialog === 'compare' ? (
          <div className="cd-pop cd-pop-right">
            <b>Compare with</b>
            <p className="cd-note">Another instrument's closes on the same timeframe, rescaled to start with this chart at the first visible shared candle. Only candles with the same open time are compared.</p>
            <input className="cd-input" placeholder="Instrument" value={compareQ} onChange={e => setCompareQ(e.target.value)} aria-label="Compare instrument" />
            <div className="cd-search-list small">{searchInstruments(snap.instruments, compareQ).filter(i => i.id !== p.cfg.symbol).slice(0, 12).map(i => <button key={i.id} type="button" className="cd-search-item" onClick={() => { store.setCompare(i.id); setDialog(null); }}><b>{i.id}</b><span>{i.name}</span></button>)}</div>
            {p.cfg.compare ? <button type="button" className="cd-btn sm ghost" onClick={() => { store.setCompare(null); setDialog(null); }}>Remove comparison</button> : null}
            {p.compare && !p.compare.closes.length ? <p className="cd-note warn">{p.compare.label}: {p.compare.status} {p.compare.note}</p> : null}
          </div>
        ) : null}
        {dialog === 'sync' ? (
          <div className="cd-pop cd-pop-right">
            <b>Synchronise charts</b>
            {(['symbol', 'tf', 'crosshair', 'time', 'drawings'] as const).map(k => <label key={k} className="cd-check"><input type="checkbox" checked={ws.sync[k]} onChange={e => store.setSync(k, e.target.checked)} /> {k === 'symbol' ? 'Instrument' : k === 'tf' ? 'Timeframe' : k === 'crosshair' ? 'Crosshair' : k === 'time' ? 'Time (scroll / zoom)' : 'Drawings (per instrument, all timeframes)'}</label>)}
          </div>
        ) : null}
        {dialog === 'settings' ? (
          <div className="cd-pop cd-pop-right wide">
            <b>Chart settings · pane {ws.active + 1}</b>
            <label className="cd-field">Candle source
              <select className="cd-select" value={p.cfg.source} onChange={e => store.setSource(e.target.value as 'auto' | 'app' | 'mt5')}>
                <option value="auto">Automatic (app history, else MT5 bridge)</option>
                <option value="app">App history path (Deriv public candles)</option>
                <option value="mt5">MT5 bridge (broker candles){snap.mt5 ? '' : ' — not connected'}</option>
              </select>
            </label>
            <label className="cd-check"><input type="checkbox" checked={p.cfg.showVolume} onChange={() => store.toggleVolume()} /> Volume on chart (when the provider sends volume)</label>
            <label className="cd-check"><input type="checkbox" checked={p.cfg.mode === 'reference'} onChange={e => store.setMode(e.target.checked ? 'reference' : 'desk')} /> External reference chart (third-party display widget, no overlays, display-only)</label>
            <b>Smart-money overlays</b>
            <SmcToggles snap={snap} store={store} />
            <p className="cd-note">Times are shown in this device's time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'}); rule texts and tables use UTC.</p>
          </div>
        ) : null}
      </header>

      {/* ================= body ================= */}
      <div className="cd-body" style={{ ['--cd-right-w' as string]: ui.right ? ui.rightW + 'px' : '0px' }}>
        {ui.left ? (
          <nav className="cd-left" aria-label="Drawing tools">
            <button type="button" className={snap.tool === null ? 'on' : ''} onClick={() => store.setTool(null)} title="Cursor (select, move, resize)" aria-label="Cursor"><Icon name="cursor" /></button>
            {TOOL_GROUPS.map(g => (
              <div key={g.label} className="cd-tool-group" role="group" aria-label={g.label}>
                {g.tools.map(t => <button key={t} type="button" className={snap.tool === t ? 'on' : ''} onClick={() => store.setTool(snap.tool === t ? null : t)} title={DRAW_LABEL[t]} aria-label={DRAW_LABEL[t]} aria-pressed={snap.tool === t}><Icon name={t} /></button>)}
              </div>
            ))}
            <div className="cd-tool-group">
              <button type="button" onClick={() => fileRef.current?.click()} title="Import drawings (JSON)" aria-label="Import drawings">⤓</button>
              <button type="button" onClick={exportDrawings} title="Export drawings (JSON)" aria-label="Export drawings" disabled={!p.drawings.length}>⤒</button>
              <button type="button" onClick={() => store.clearDrawings(ws.active)} title="Clear drawings (locked ones are kept)" aria-label="Clear drawings" disabled={!p.drawings.length}><Icon name="trash" /></button>
              <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={e => { importFile(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
          </nav>
        ) : null}

        <main className="cd-center">
          <div className="cd-viewbar" role="toolbar" aria-label="View">
            <button type="button" onClick={() => actions?.zoom(1.25)} title="Zoom in" aria-label="Zoom in">+</button>
            <button type="button" onClick={() => actions?.zoom(0.8)} title="Zoom out" aria-label="Zoom out">−</button>
            <button type="button" onClick={() => actions?.fit()} title="Reset view (fit)">Fit</button>
            <button type="button" onClick={() => actions?.autoScale()} title="Auto price scale">Auto</button>
            <button type="button" onClick={() => actions?.latest()} title="Jump to latest">Latest</button>
            <button type="button" onClick={() => store.toggleVolume()} className={p.cfg.showVolume ? 'on' : ''} title="Volume on chart">Vol</button>
            <button type="button" onClick={() => store.more(ws.active)} disabled={!p.canLoadMore} title="Load older history">History +</button>
            <button type="button" onClick={() => store.refresh()} title="Re-read candles now (within the request budget)">Refresh</button>
            <button type="button" onClick={() => actions?.full()} title="Fullscreen">Full screen</button>
            <button type="button" onClick={() => store.setUi({ left: !ui.left })} title="Show / hide drawing tools">{ui.left ? '‹ Tools' : 'Tools ›'}</button>
            {snap.tool ? <span className="cd-hint">{DRAW_LABEL[snap.tool]}: click to place points (Esc cancels)</span> : null}
          </div>
          {sel && snap.selected ? (
            <div className="cd-drawbar" role="toolbar" aria-label="Selected drawing">
              <b>{DRAW_LABEL[sel.kind]}</b>
              {SWATCHES.map(c => <button key={c} type="button" className={`cd-sw${sel.color === c ? ' on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => store.patchDrawing(snap.selected!.pane, sel.id, { color: c })} />)}
              <select className="cd-select sm" value={sel.width} onChange={e => store.patchDrawing(snap.selected!.pane, sel.id, { width: Number(e.target.value) })} aria-label="Line width">{[1, 2, 3, 4].map(w => <option key={w} value={w}>{w}px</option>)}</select>
              {sel.kind === 'text' || sel.kind === 'hline' ? <input className="cd-input sm" value={sel.text} maxLength={80} placeholder="Label" onChange={e => store.patchDrawing(snap.selected!.pane, sel.id, { text: e.target.value })} aria-label="Label text" /> : null}
              {sel.kind === 'structure' ? <select className="cd-select sm" value={sel.text} onChange={e => store.patchDrawing(snap.selected!.pane, sel.id, { text: e.target.value })} aria-label="Structure label">{STRUCTURE_LABELS.map(l => <option key={l}>{l}</option>)}</select> : null}
              {sel.kind === 'liquidity' ? <select className="cd-select sm" value={sel.text} onChange={e => store.patchDrawing(snap.selected!.pane, sel.id, { text: e.target.value })} aria-label="Liquidity label">{LIQUIDITY_LABELS.map(l => <option key={l}>{l}</option>)}</select> : null}
              <button type="button" className="cd-btn sm ghost" onClick={() => store.patchDrawing(snap.selected!.pane, sel.id, { hidden: !sel.hidden })}>{sel.hidden ? 'Show' : 'Hide'}</button>
              <button type="button" className="cd-btn sm ghost" onClick={() => store.patchDrawing(snap.selected!.pane, sel.id, { locked: !sel.locked })}>{sel.locked ? 'Unlock' : 'Lock'}</button>
              <button type="button" className="cd-btn sm ghost danger" onClick={() => store.deleteDrawing(snap.selected!.pane, sel.id)} disabled={sel.locked}>Delete</button>
            </div>
          ) : null}
          {p.drawings.some(x => x.hidden) ? <div className="cd-hidden-list">Hidden: {p.drawings.filter(x => x.hidden).map(x => <button key={x.id} type="button" className="cd-chip btn" onClick={() => store.patchDrawing(ws.active, x.id, { hidden: false })}>{DRAW_LABEL[x.kind]} ↺</button>)}</div> : null}
          <div className={`cd-grid g-${ws.grid}`}>
            {snap.panes.slice(0, count).map(pv => <ChartPane key={`${pv.index}-${pv.cfg.mode}`} store={store} pane={pv} active={pv.index === ws.active} tool={pv.index === ws.active ? snap.tool : null} selectedId={snap.selected?.pane === pv.index ? snap.selected.id : null} single={count === 1} referenceMount={referenceMount} levels={pv.trendLevels} />)}
          </div>
          {ui.bottom ? <><div className="cd-resize-h" onPointerDown={startResize('bottom')} role="separator" aria-orientation="horizontal" aria-label="Resize bottom panel" /><div style={{ height: ui.bottomH }} className="cd-bottom-wrap"><BottomPanel snap={snap} store={store} /></div></> : null}
        </main>

        {ui.right ? <><div className="cd-resize-v" onPointerDown={startResize('right')} role="separator" aria-orientation="vertical" aria-label="Resize analysis panel" /><div className="cd-right-wrap" style={{ width: ui.rightW }}><RightPanel snap={snap} store={store} /></div></> : null}

        {ui.watch ? (
          <aside className="cd-watch" aria-label="Watchlist">
            <div className="cd-row-between"><b>Watchlist{snap.watch ? ` · ${snap.watch.name}` : ''}</b><button type="button" className="cd-x" aria-label="Close watchlist" onClick={() => store.setUi({ watch: false })}>✕</button></div>
            {snap.watch ? (snap.watch.rows.length ? snap.watch.rows.map(r => {
              const known = snap.instruments.some(i => i.id === r.id);
              return (
                <button key={r.id} type="button" className={`cd-watch-row${r.id === p.cfg.symbol ? ' on' : ''}`} disabled={!known} onClick={() => store.setSymbol(r.id)} title={known ? `Chart ${r.id}` : 'Not in the chart catalogue'}>
                  <b>{r.id}</b>
                  <span>{r.price !== null ? r.price.toFixed(snap.instruments.find(i => i.id === r.id)?.digits ?? 2) : 'N/A'}</span>
                  <span data-tone={r.change === null ? 'neutral' : r.change >= 0 ? 'bull' : 'bear'}>{r.change !== null ? `${r.change >= 0 ? '+' : ''}${r.change.toFixed(2)}%` : 'N/A'}</span>
                  <em>{r.market}</em>
                </button>
              );
            }) : <div className="cd-empty">This list is empty.</div>) : <div className="cd-empty">The Watchlist service is not available.</div>}
            <button type="button" className="cd-btn sm ghost" onClick={() => store.nav('watch')}>Open Watchlist ↗</button>
          </aside>
        ) : null}
      </div>

      <footer className="cd-foot-bar">
        <span>{INFORMATIONAL}</span>
        <span className="cd-row">
          <button type="button" className="cd-link" onClick={() => store.nav('signals')}>Signal Analyzer ↗</button>
          <button type="button" className="cd-link" onClick={() => store.nav('trade')} title="Opens the Manual Trading Centre with this market selected. Nothing is sent from here.">Open in Manual Trading ↗</button>
        </span>
      </footer>

      {dialog === 'indicators' ? <IndicatorDialog snap={snap} store={store} onClose={() => setDialog(null)} /> : null}
      {dialog === 'layouts' ? <LayoutDialog snap={snap} store={store} onClose={() => setDialog(null)} /> : null}
      {snap.detail ? (
        <Modal title={snap.detail.title} onClose={() => store.closeDetail()}>
          <div className="cd-detail">{snap.detail.rows.map(([k, v]) => <div key={k} className="cd-kv"><span>{k}</span><b>{v}</b></div>)}</div>
          <p className="cd-note">{snap.detail.kind === 'alert' ? 'From the Sniper Alert Centre ledger. Informational only — the marker cannot place or change anything.' : snap.detail.kind === 'news' ? 'From the app economic calendar.' : 'From the MEGA PRO MA-crossover trend engine on closed candles. Informational only — the marker cannot place or change anything.'}</p>
          <button type="button" className="cd-btn sm" onClick={() => { const l = snap.detail?.link; store.closeDetail(); if (l) store.nav(l); }}>{snap.detail.kind === 'alert' ? 'Open Sniper Alert Centre ↗' : snap.detail.kind === 'news' ? 'Open News Calendar ↗' : 'Open Sniper Desk ↗'}</button>
        </Modal>
      ) : null}
      {snap.flash ? <div className={`cd-flash ${snap.flash.tone}`} role="status">{snap.flash.text}</div> : null}
      {snap.note ? <div className="cd-flash warn" role="status">{snap.note}</div> : null}
    </div>
  );
}
