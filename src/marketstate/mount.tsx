/*
 * Mounts the Market State Intelligence Centre into #msCentreRoot (view-state).
 * The controller exposes no order, bridge or broker function.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MarketStateCentre } from './MarketStateCentre.tsx';
import { MsStore } from './store.ts';
import { MARKET_STATE_CSS } from './styles.ts';
import type { MsDeps } from './types.ts';
import type { MsPrefs } from './config.ts';

export interface MarketStateController {
  start(): void;
  stop(): void;
  /** Select an instrument (false when it has no intraday candles here). */
  setSymbol(symbol: string): boolean;
  mode(): MsPrefs['mode'];
  setMode(mode: MsPrefs['mode']): void;
  readonly store: MsStore;
  dispose(): void;
}

export function injectMarketStateCss(doc: Document): void {
  if (doc.getElementById('ms2-style')) return;
  const style = doc.createElement('style');
  style.id = 'ms2-style'; style.textContent = MARKET_STATE_CSS;
  doc.head.appendChild(style);
}

export function mountMarketStateCentre(root: HTMLElement, deps: MsDeps): MarketStateController {
  injectMarketStateCss(root.ownerDocument);
  const store = new MsStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  flushSync(() => { r.render(<MarketStateCentre store={store} />); });
  return {
    store,
    start() { if (!disposed) store.start(); },
    stop() { if (!disposed && store.running()) store.stop(); },
    setSymbol(symbol: string) { return !disposed && store.setSymbol(symbol); },
    mode() { return store.prefsNow().mode; },
    setMode(mode) { if (!disposed) store.setMode(mode); },
    dispose() {
      if (disposed) return;
      disposed = true;
      store.dispose();
      const rr = reactRoot; reactRoot = null;
      try { rr?.unmount(); } catch { /* already gone */ }
    }
  };
}
