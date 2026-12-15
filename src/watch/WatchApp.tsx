import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { AlertView, WatchStore } from './store.ts';
import { PanelBoundary } from '../command/CommandApp.tsx';
import { Panel } from '../command/components/ui.tsx';
import { WatchTable, type QuickAction } from './components/Table.tsx';
import { Detail, Header, Monitor, Movers, Summary, Toolbar } from './components/Panels.tsx';
import { AddInstrument, AlertEditor, AlertsPanel, ListsManager, Settings, draftFrom, type AlertDraft } from './components/Dialogs.tsx';

type Modal = { kind: 'add' } | { kind: 'settings' } | { kind: 'lists' } | { kind: 'alert'; draft: AlertDraft } | null;

export function WatchApp({ store }: { store: WatchStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [modal, setModal] = useState<Modal>(null);
  const [error, setError] = useState('');
  const onError = useCallback((m: string) => setError(m.slice(0, 200)), []);
  const close = useCallback(() => setModal(null), []);

  /* Colour and density preferences live on the host so the shared chart picks them up too. */
  useEffect(() => {
    const host = document.getElementById('view-watch');
    host?.classList.toggle('wlx-cb', snap.doc.settings.colours === 'colourblind');
  }, [snap.doc.settings.colours]);

  /* Flash messages clear themselves. */
  useEffect(() => {
    if (!snap.flash) return undefined;
    const t = setTimeout(() => store.clearFlash(), 6000);
    return () => clearTimeout(t);
  }, [snap.flash, store]);

  const onAction = useCallback((a: QuickAction, display: string) => {
    if (a === 'alert') {
      const tf = (['M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as const).find(t => t === snap.chartTf) ?? snap.doc.settings.defaultTf;
      setModal({ kind: 'alert', draft: draftFrom(null, display, tf) });
      return;
    }
    const t = store.target(display);
    if (!t) return;
    store.nav(a, t);
  }, [store, snap.chartTf, snap.doc.settings.defaultTf]);

  const editAlert = useCallback((a: AlertView) => setModal({ kind: 'alert', draft: draftFrom(a, a.rule.display, snap.doc.settings.defaultTf) }), [snap.doc.settings.defaultTf]);
  const newAlert = useCallback(() => setModal({ kind: 'alert', draft: draftFrom(null, snap.selected?.display ?? snap.list.symbols[0] ?? 'EURUSD', snap.doc.settings.defaultTf) }), [snap.selected, snap.list.symbols, snap.doc.settings.defaultTf]);
  const toAlerts = useCallback(() => document.getElementById('wlxAlerts')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), []);

  return (
    <div className={'mcc wlx wlx-density-' + snap.doc.settings.density} data-watchlist-terminal="">
      <Header snap={snap} onRefresh={() => store.refreshNow()} onAdd={() => setModal({ kind: 'add' })} onSettings={() => setModal({ kind: 'settings' })} onLists={() => setModal({ kind: 'lists' })} />
      {error ? <div className="wlx-flash t-bad" role="alert"><span>{error}</span><button type="button" className="mcc-link" onClick={() => setError('')}>Dismiss</button></div> : null}
      {snap.flash ? <div className={'wlx-flash t-' + snap.flash.tone} role="status" aria-live="polite"><span>{snap.flash.text}</span><button type="button" className="mcc-link" onClick={() => store.clearFlash()}>Dismiss</button></div> : null}
      {snap.legacyOnly.length ? <div className="wlx-flash t-warn" role="note"><span>Kept from your old Watchlist as TradingView-only (no live provider; may be delayed): {snap.legacyOnly.join(', ')}. They stay in the TradingView panel below.</span></div> : null}
      <PanelBoundary name="Summary" onError={onError}><Summary snap={snap} store={store} onAlerts={toAlerts} /></PanelBoundary>
      <Toolbar snap={snap} store={store} />
      <div className={'wlx-main' + (snap.selected ? '' : ' no-detail')}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
          <Panel id="wlxTable" title={snap.list.name} sub={snap.view.length + ' of ' + snap.rows.length + ' shown' + (snap.loadingAnalyses ? ' · reading ' + snap.loadingAnalyses + ' analyses' : '')}>
            <PanelBoundary name="Watchlist table" onError={onError}><WatchTable snap={snap} store={store} onAction={onAction} onAdd={() => setModal({ kind: 'add' })} /></PanelBoundary>
          </Panel>
          <PanelBoundary name="Multi-timeframe monitor" onError={onError}><Monitor snap={snap} store={store} /></PanelBoundary>
        </div>
        {snap.selected ? <PanelBoundary name="Instrument detail" onError={onError}><Detail snap={snap} store={store} onAction={onAction} onClose={() => store.select(null)} /></PanelBoundary> : null}
      </div>
      <div className="wlx-grid2">
        <PanelBoundary name="Market movers" onError={onError}><Movers snap={snap} store={store} /></PanelBoundary>
        <PanelBoundary name="Price alerts" onError={onError}><AlertsPanel snap={snap} store={store} onEdit={editAlert} onNew={newAlert} /></PanelBoundary>
      </div>
      <p className="mcc-note">Monitoring and discovery only — the Watchlist never places, modifies or closes orders. “Manual Trading · prepare” opens the ticket with the instrument selected; nothing is sent. Hosted pages are analysis-only.</p>
      {modal?.kind === 'add' ? <AddInstrument snap={snap} store={store} onClose={close} /> : null}
      {modal?.kind === 'settings' ? <Settings snap={snap} store={store} onClose={close} /> : null}
      {modal?.kind === 'lists' ? <ListsManager snap={snap} store={store} onClose={close} /> : null}
      {modal?.kind === 'alert' ? <AlertEditor snap={snap} store={store} initial={modal.draft} onClose={close} /> : null}
    </div>
  );
}
