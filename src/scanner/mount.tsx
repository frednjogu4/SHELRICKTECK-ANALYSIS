/*
 * Mounts the React Market Scanner into an existing element of index.html.
 * src/main.js calls mountMarketScanner once and drives it through the
 * returned controller (start / stop on view change, refresh on data).
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ScannerApp } from './ScannerApp.tsx';
import { ScannerStore, type ScannerDeps, type PublishedScore } from './store.ts';
import { SCANNER_CSS } from './styles.ts';

export interface ScannerController {
  start(): void;
  stop(): void;
  /** New prices, readings or connection state: rebuild rows. Synchronous, so the table is current when it returns. */
  refresh(): void;
  dispose(): void;
  select(symbol: string | null): void;
  autoScanEnabled(): boolean;
  scoreFor(symbol: string): PublishedScore | null;
}

export function mountMarketScanner(root: HTMLElement, deps: ScannerDeps): ScannerController {
  if (!document.getElementById('msx-style')) {
    const style = document.createElement('style');
    style.id = 'msx-style';
    style.textContent = SCANNER_CSS;
    document.head.appendChild(style);
  }
  const store = new ScannerStore(deps);
  const leaseFor = (symbol: string): number | null => {
    const raw = deps.reading(symbol);
    return raw ? deps.lease(raw).expiresAt : null;
  };
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  flushSync(() => { r.render(<ScannerApp store={store} now={deps.now} leaseFor={leaseFor} />); });
  const sync = (fn: () => void) => {
    if (!reactRoot) return;
    try { flushSync(fn); } catch { fn(); /* inside a React render already: let React batch it */ }
  };
  return {
    start: () => sync(() => store.start()),
    stop: () => sync(() => store.stop()),
    refresh: () => sync(() => store.refresh()),
    select: (symbol) => sync(() => store.select(symbol)),
    autoScanEnabled: () => store.autoScanEnabled(),
    scoreFor: (symbol) => store.scoreFor(symbol),
    dispose: () => {
      store.dispose();
      const current = reactRoot; reactRoot = null;
      if (current) current.unmount();
    }
  };
}
