/*
 * Mounts the Calculator Lab into #clCentreRoot (view-learn). The controller
 * exposes no order, bridge or broker function.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CalcLab } from './CalcLab.tsx';
import { CalcLabStore, CALCLAB_KEY, readDoc, type CalcLabDeps, type LabMode } from './store.ts';
import { CALCLAB_CSS } from './styles.ts';

export interface CalcLabController {
  start(): void;
  stop(): void;
  mode(): LabMode;
  setMode(mode: LabMode): void;
  readonly store: CalcLabStore;
  dispose(): void;
}

export function injectCalcLabCss(doc: Document): void {
  if (doc.getElementById('cl2-style')) return;
  const style = doc.createElement('style');
  style.id = 'cl2-style'; style.textContent = CALCLAB_CSS;
  doc.head.appendChild(style);
}

/** The stored view mode without mounting anything (the classic lab is the fallback). */
export function storedCalcLabMode(storage: Pick<Storage, 'getItem'> | null): LabMode {
  try { return readDoc(storage?.getItem(CALCLAB_KEY) ?? null).doc.prefs.mode; } catch { return 'lab'; }
}

export function mountCalcLab(root: HTMLElement, deps: CalcLabDeps, initial?: string): CalcLabController {
  injectCalcLabCss(root.ownerDocument);
  const store = new CalcLabStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  flushSync(() => { r.render(<CalcLab store={store} initial={initial} />); });
  return {
    store,
    start() { if (!disposed) store.start(); },
    stop() { if (!disposed && store.isRunning()) store.stop(); },
    mode() { return store.prefs().mode; },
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
