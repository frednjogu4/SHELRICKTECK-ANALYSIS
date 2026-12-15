/*
 * Mounts the paper Manual Trading Centre into #paperCentreRoot (view-trade).
 * src/main.js mounts it once, calls start() while the view is shown and stop()
 * when it is left, and forwards price ticks to onTick(). Simulation only: the
 * controller exposes no order, bridge or broker function.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { DESK_CSS } from '../chartdesk/styles.ts';
import { PAPER_CSS } from '../paper/ui.tsx';
import { ManualCentre, MANUAL_CENTRE_CSS, type McNav } from './ManualCentre.tsx';
import { McStore, type McDeps } from './store.ts';

export interface PaperCentreController {
  start(): void;
  stop(): void;
  onTick(): void;
  /** Open an instrument (deep links from the watchlist and other modules). */
  select(symbol: string): boolean;
  refresh(): void;
  readonly store: McStore;
  dispose(): void;
}

function injectCss(doc: Document, id: string, css: string): void {
  if (doc.getElementById(id)) return;
  const style = doc.createElement('style');
  style.id = id; style.textContent = css;
  doc.head.appendChild(style);
}

export function mountPaperCentre(root: HTMLElement, deps: McDeps & { nav: McNav }): PaperCentreController {
  const doc = root.ownerDocument;
  injectCss(doc, 'cd-style', DESK_CSS);
  injectCss(doc, 'pp-style', PAPER_CSS);
  injectCss(doc, 'mp-style', MANUAL_CENTRE_CSS);
  const store = new McStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  const legacy = doc.getElementById('tradeLegacy');
  if (legacy) legacy.hidden = true;
  const host = root.closest('#view-trade');
  if (host) host.classList.add('mp-host');
  doc.body.classList.add('mp-mounted');
  flushSync(() => { r.render(<ManualCentre store={store} nav={deps.nav} />); });
  return {
    store,
    start() { if (!disposed) store.start(); },
    stop() { if (!disposed) store.stop(); },
    onTick() { if (!disposed) store.onTick(); },
    select(symbol: string) { return disposed ? false : store.select(symbol); },
    refresh() { if (!disposed) store.refresh(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      store.dispose();
      const rr = reactRoot; reactRoot = null;
      try { rr?.unmount(); } catch { /* already gone */ }
      if (legacy) legacy.hidden = false;
      if (host) host.classList.remove('mp-host');
      doc.body.classList.remove('mp-mounted');
    }
  };
}
