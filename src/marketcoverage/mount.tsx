/*
 * Mounts the market data coverage panel (#marketDataCoverageRoot, System Health)
 * and the canonical signals panel (#canonicalSignalsRoot, Signal Analyzer).
 * Read-only; mounted lazily the first time the page is opened.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import { CoveragePanel, SignalsPanel } from './panels.tsx';

export interface PanelController { dispose(): void }

function mount(root: HTMLElement, node: ReactNode): PanelController {
  let react: Root | null = createRoot(root);
  const r = react;
  flushSync(() => { r.render(node); });
  return { dispose() { const x = react; react = null; x?.unmount(); } };
}

export const mountCoveragePanel = (root: HTMLElement): PanelController => mount(root, <CoveragePanel />);
export const mountSignalsPanel = (root: HTMLElement): PanelController => mount(root, <SignalsPanel />);
