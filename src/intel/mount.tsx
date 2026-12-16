/*
 * Mounts the AI Market Intelligence centre into #intelCentreRoot (view-intelligence).
 * Educational analysis only: the controller exposes no order, bridge or broker function.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Component, type ReactNode } from 'react';
import { IntelCentre, INTEL_CSS } from './IntelCentre.tsx';
import { IntelStore, type IntelDeps } from './store.ts';

export interface IntelController {
  start(): void;
  stop(): void;
  select(id: string): void;
  readonly store: IntelStore;
  dispose(): void;
}

class Boundary extends Component<{ children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };
  static getDerivedStateFromError(e: unknown): { error: string } { return { error: String((e as Error)?.message || e).slice(0, 200) }; }
  override render(): ReactNode {
    if (this.state.error) return <div className="ic-root"><div className="ic-run ic-err" role="alert"><b>The Intelligence Centre hit an error and stopped rendering.</b> {this.state.error} No analysis is shown rather than a partial one. Reload the page to retry.</div></div>;
    return this.props.children;
  }
}

export function mountIntelCentre(root: HTMLElement, deps: IntelDeps): IntelController {
  const doc = root.ownerDocument;
  if (!doc.getElementById('ic-style')) {
    const style = doc.createElement('style');
    style.id = 'ic-style'; style.textContent = INTEL_CSS;
    doc.head.appendChild(style);
  }
  const store = new IntelStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  flushSync(() => { r.render(<Boundary><IntelCentre store={store} /></Boundary>); });
  return {
    store,
    start() { if (!disposed) store.start(); },
    stop() { if (!disposed) store.stop(); },
    select(id: string) { if (!disposed) store.select(id); },
    dispose() {
      if (disposed) return;
      disposed = true;
      store.dispose();
      const rr = reactRoot; reactRoot = null;
      try { rr?.unmount(); } catch { /* already gone */ }
    }
  };
}
