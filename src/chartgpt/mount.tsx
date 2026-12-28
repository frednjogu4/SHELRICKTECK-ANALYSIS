import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ChartGPT, ChartGPTBoundary } from './ChartGPT.tsx';
import { ChartGPTStore } from './store.ts';
import type { ChartGPTDeps } from './types.ts';


export interface ChartGPTController { start(): void; stop(): void; dispose(): void; readonly store: ChartGPTStore }
export function mountChartGPT(root: HTMLElement, deps: ChartGPTDeps): ChartGPTController {
  const store = new ChartGPTStore(deps); let reactRoot: Root | null = createRoot(root); const r = reactRoot; let disposed = false;
  flushSync(() => { r.render(<ChartGPTBoundary><ChartGPT store={store} /></ChartGPTBoundary>); });
  return { store, start() { if (!disposed) store.start(); }, stop() { if (!disposed) store.stop(); }, dispose() { if (disposed) return; disposed = true; store.dispose(); const rr = reactRoot; reactRoot = null; try { rr?.unmount(); } catch { /* already gone */ } } };
}
