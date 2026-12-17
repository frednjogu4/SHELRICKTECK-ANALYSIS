/*
 * Mounts the React Manual Trading Centre into #manualCentreRoot of index.html.
 * src/main.js calls mountManualCentre once and drives it through the returned
 * controller (start / stop on view change, refresh on new prices or account state).
 * The classic ticket (#tradeLegacy) stays in the page for the rest of the app,
 * hidden while the workstation is mounted.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ManualApp } from './ManualApp.tsx';
import { ManualStore, type ManualDeps } from './store.ts';
import { MANUAL_CSS } from './styles.ts';
import { COMMAND_CSS } from '../command/styles.ts';

export interface ManualController {
  start(): void;
  stop(): void;
  refresh(): void;
  dispose(): void;
  select(display: string): void;
  store(): ManualStore;
}

function inject(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id; style.textContent = css;
  document.head.appendChild(style);
}

/** The app's single execution store, created without mounting the workstation (shared with Trading & Portfolio). */
export function createManualStore(deps: ManualDeps): ManualStore { return new ManualStore(deps); }

/**
 * `shared` reuses the app's single execution store (the same preview → confirm flows, execution
 * log and audit trail the Trading & Portfolio pages use). A shared store is stopped, never disposed,
 * when this screen is hidden.
 */
export function mountManualCentre(root: HTMLElement, deps: ManualDeps, shared: ManualStore | null = null): ManualController {
  inject('mcc-style', COMMAND_CSS); // the shared chart uses the Command Centre classes
  inject('mtc-style', MANUAL_CSS);
  const host = root.closest('#view-trade');
  if (host) host.classList.add('mtc-host');
  document.body.classList.add('mtc-mounted');
  const store = shared ?? new ManualStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  flushSync(() => { r.render(<ManualApp store={store} />); });
  const legacy = document.getElementById('tradeLegacy');
  if (legacy) legacy.hidden = true;
  const sync = (fn: () => void) => { if (!reactRoot) return; try { flushSync(fn); } catch { fn(); } };
  return {
    start: () => sync(() => store.start()),
    stop: () => sync(() => store.stop()),
    refresh: () => sync(() => store.refresh()),
    select: (display) => sync(() => store.select(display)),
    store: () => store,
    dispose: () => {
      if (shared) store.stop(); else store.dispose();
      const current = reactRoot; reactRoot = null;
      if (current) current.unmount();
      if (legacy) legacy.hidden = false;
      if (host) host.classList.remove('mtc-host');
      document.body.classList.remove('mtc-mounted');
    }
  };
}
