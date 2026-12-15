/*
 * Mounts the Chart Desk (the rebuilt TradingView Command Centre) into
 * #chartDeskRoot. src/main.js mounts it once when the "tv" view is first
 * opened, calls start() whenever the view is shown and stop() when it is left
 * (no reads or timers while off screen), and forwards price ticks to onTick().
 * Read-only: it reads candles, quotes, the watchlist, the alert ledger and the
 * calendar and draws them. Nothing here can place, modify or close an order.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { DeskStore, type DeskDeps } from './store.ts';
import { DeskApp } from './DeskApp.tsx';
import { DESK_CSS } from './styles.ts';

export interface DeskMountDeps extends DeskDeps {
  /** Mounts the third-party reference widget (display-only) for panes in reference mode. */
  referenceMount(el: HTMLElement, symbol: string, tf: string): void;
}

export interface DeskController {
  start(): void;
  stop(): void;
  /** A price tick arrived on the page (throttled inside the store). */
  onTick(): void;
  /** Open an instrument on the active chart (deep links from other modules). */
  setSymbol(symbol: string): boolean;
  readonly store: DeskStore;
  dispose(): void;
}

function injectCss(doc: Document, id: string, css: string): void {
  if (doc.getElementById(id)) return;
  const style = doc.createElement('style');
  style.id = id;
  style.textContent = css;
  doc.head.appendChild(style);
}

export function mountChartDesk(root: HTMLElement, deps: DeskMountDeps): DeskController {
  injectCss(root.ownerDocument, 'cd-style', DESK_CSS);
  const store = new DeskStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  const controller: DeskController = {
    store,
    start() { if (!disposed) store.start(); },
    stop() { if (!disposed) store.stop(); },
    onTick() { if (!disposed) store.onTick(); },
    setSymbol(symbol: string) { return disposed ? false : store.setSymbol(symbol); },
    dispose() {
      if (disposed) return;
      disposed = true;
      store.dispose();
      const rr = reactRoot; reactRoot = null;
      try { rr?.unmount(); } catch { /* already gone */ }
    }
  };
  flushSync(() => { r.render(<DeskApp store={store} referenceMount={(el, s, tf) => deps.referenceMount(el, s, tf)} />); });
  return controller;
}
