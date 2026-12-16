/*
 * Mounts the Pro Scalper centre into #psCentreRoot (view-proscalper). The
 * controller exposes no order, bridge or broker function.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ProScalper } from './ProScalper.tsx';
import { PS_STORAGE_KEY, type PsSettings } from './config.ts';
import { PsStore, readDoc, type PsDeps } from './store.ts';
import { PROSCALPER_CSS } from './styles.ts';

export interface ProScalperController {
  start(): void;
  stop(): void;
  /** Select an instrument (false when it has no intraday candles here). */
  setSymbol(symbol: string): boolean;
  mode(): PsSettings['mode'];
  setMode(mode: PsSettings['mode']): void;
  readonly store: PsStore;
  dispose(): void;
}

export function injectProScalperCss(doc: Document): void {
  if (doc.getElementById('ps2-style')) return;
  const style = doc.createElement('style');
  style.id = 'ps2-style'; style.textContent = PROSCALPER_CSS;
  doc.head.appendChild(style);
}

/** The stored view mode without mounting anything (the classic view is the fallback). */
export function storedProScalperMode(storage: Pick<Storage, 'getItem'> | null): PsSettings['mode'] {
  try { return readDoc(storage?.getItem(PS_STORAGE_KEY) ?? null).doc.settings.mode; } catch { return 'centre'; }
}

export function mountProScalper(root: HTMLElement, deps: PsDeps): ProScalperController {
  injectProScalperCss(root.ownerDocument);
  const store = new PsStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  flushSync(() => { r.render(<ProScalper store={store} />); });
  return {
    store,
    start() { if (!disposed) store.start(); },
    stop() { if (!disposed && store.isRunning()) store.stop(); },
    setSymbol(symbol) { return disposed ? false : store.setSymbol(symbol); },
    mode() { return store.settings().mode; },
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

export type { PsDeps };
