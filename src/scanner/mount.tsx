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

const SETTINGS_EVENT = 'shelricktech:scanner-settings-change';
const SCAN_INTERVALS = [90, 120, 300, 600] as const;

export function mountMarketScanner(root: HTMLElement, deps: ScannerDeps): ScannerController {
  if (!document.getElementById('msx-style')) {
    const style = document.createElement('style');
    style.id = 'msx-style';
    style.textContent = SCANNER_CSS;
    document.head.appendChild(style);
  }
  const store = new ScannerStore(deps);
  const onSettingsChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (!detail || typeof detail !== 'object') return;
    const input = detail as { automation?: Record<string, unknown>; intervalSec?: unknown };
    const patch: Record<string, boolean> = {};
    for (const key of ['autoScan', 'autoDetect', 'notifications', 'history', 'marketAlerts'] as const) {
      if (typeof input.automation?.[key] === 'boolean') patch[key] = input.automation[key] as boolean;
    }
    if (Object.keys(patch).length) store.setAutomation(patch);
    if (typeof input.intervalSec === 'number' && SCAN_INTERVALS.includes(input.intervalSec as typeof SCAN_INTERVALS[number])) {
      store.setIntervalSec(input.intervalSec);
    }
  };
  window.addEventListener(SETTINGS_EVENT, onSettingsChange);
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
      window.removeEventListener(SETTINGS_EVENT, onSettingsChange);
      store.dispose();
      const current = reactRoot; reactRoot = null;
      if (current) current.unmount();
    }
  };
}
