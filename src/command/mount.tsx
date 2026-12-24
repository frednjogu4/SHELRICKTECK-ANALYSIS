/*
 * Mounts the React Market Command Centre into #commandCentreRoot of
 * index.html. src/main.js calls mountCommandCentre once and drives it
 * through the returned controller (start / stop on view change, refresh on
 * new prices, readings or connection state).
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CommandApp } from './CommandApp.tsx';
import { HealthPage } from './HealthPage.tsx';
import { CommandStore, type CommandDeps } from './store.ts';
import { COMMAND_CSS } from './styles.ts';

export interface CommandController {
  start(): void;
  stop(): void;
  refresh(): void;
  dispose(): void;
  selectChart(symbol: string): void;
  store(): CommandStore;
  /** Draws the System Health page from this store into its own host (once). */
  mountHealth(host: HTMLElement): void;
}

export function mountCommandCentre(root: HTMLElement, deps: CommandDeps): CommandController {
  if (!document.getElementById('mcc-style')) {
    const style = document.createElement('style');
    style.id = 'mcc-style';
    style.textContent = COMMAND_CSS;
    document.head.appendChild(style);
  }
  const store = new CommandStore(deps);
  let healthRoot: Root | null = null;
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  flushSync(() => { r.render(<CommandApp store={store} now={deps.now} headlineMarkets={deps.headlineMarkets} />); });
  /* The static fallback blocks were adopted by the React panels; hide their empty holder. */
  const legacy = document.getElementById('commandLegacy');
  if (legacy) legacy.hidden = true;
  const sync = (fn: () => void) => {
    if (!reactRoot) return;
    try { flushSync(fn); } catch { fn(); }
  };
  return {
    start: () => sync(() => store.start()),
    stop: () => sync(() => store.stop()),
    refresh: () => sync(() => store.refresh()),
    selectChart: (symbol) => sync(() => store.selectChart(symbol)),
    store: () => store,
    mountHealth: (host) => {
      if (healthRoot || !reactRoot) return;
      const h = healthRoot = createRoot(host);
      sync(() => h.render(<HealthPage store={store} />));
    },
    dispose: () => {
      store.dispose();
      const current = reactRoot; reactRoot = null;
      if (current) current.unmount();
      const h = healthRoot; healthRoot = null;
      if (h) h.unmount();
      if (legacy) legacy.hidden = false;
    }
  };
}
