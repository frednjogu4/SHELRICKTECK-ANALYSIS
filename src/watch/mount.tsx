/*
 * Mounts the React Watchlist terminal into #watchlistRoot of index.html.
 * src/main.js calls mountWatchlist once and drives it through the returned
 * controller (start / stop on view change, onTick on new prices).
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { WatchApp } from './WatchApp.tsx';
import { WatchStore, type WatchDeps } from './store.ts';
import { WATCH_CSS } from './styles.ts';
import { COMMAND_CSS } from '../command/styles.ts';

export interface WatchController {
  start(): void;
  stop(): void;
  refresh(): void;
  onTick(): void;
  open(symbol: string): boolean;
  dispose(): void;
  store(): WatchStore;
}

function injectCss(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = css;
  document.head.appendChild(style);
}

export function mountWatchlist(root: HTMLElement, deps: WatchDeps): WatchController {
  /* The shared Command Centre sheet (panels, badges, chart) plus the Watchlist's own layout. */
  injectCss('mcc-style', COMMAND_CSS);
  injectCss('wlx-style', WATCH_CSS);
  const host = document.getElementById('view-watch');
  host?.classList.add('wlx-host');
  const store = new WatchStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  flushSync(() => { r.render(<WatchApp store={store} />); });
  /* The previous Watchlist blocks stay in the page (other modules write to them by id) but are hidden. */
  const legacy = document.getElementById('watchLegacy');
  if (legacy) legacy.hidden = true;
  const sync = (fn: () => void) => {
    if (!reactRoot) return;
    try { flushSync(fn); } catch { fn(); }
  };
  return {
    start: () => sync(() => store.start()),
    stop: () => sync(() => store.stop()),
    refresh: () => sync(() => store.refresh()),
    onTick: () => store.onTick(),
    open: (symbol) => { let ok = false; sync(() => { ok = store.open(symbol); }); return ok; },
    store: () => store,
    dispose: () => {
      store.dispose();
      const current = reactRoot; reactRoot = null;
      if (current) current.unmount();
      if (legacy) legacy.hidden = false;
      host?.classList.remove('wlx-host', 'wlx-cb');
    }
  };
}
