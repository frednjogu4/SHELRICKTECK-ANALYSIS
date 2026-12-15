/*
 * Mounts the Sniper Alert Centre into #sniperAlertsRoot of index.html.
 * src/main.js calls mountSniperAlerts once and drives it through the returned
 * controller. The monitored-markets controls of the Sniper view stay below it:
 * they configure the browser Sniper monitor, which is one of the alert sources.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { AlertsApp } from './AlertsApp.tsx';
import { AlertStore, type AlertDeps } from './store.ts';
import type { BrowserReading } from './sources.ts';
import type { NotifyCategory } from './types.ts';
import { ALERTS_CSS } from './styles.ts';
import { NEWS_CSS } from '../news/styles.ts';
import { COMMAND_CSS } from '../command/styles.ts';

export interface AlertsController {
  start(): void;
  stop(): void;
  /** One scan of the browser Sniper monitor. */
  observe(results: readonly BrowserReading[], qualified: readonly string[], minConfidence: number, watched: readonly string[]): void;
  /** The Sniper monitor notifier asks which channels to use (and whether at all). */
  monitorDelivery(cat: NotifyCategory, symbol: string, title: string): { allowed: boolean; inApp: boolean; browser: boolean; sound: boolean };
  store(): AlertStore;
  dispose(): void;
}

function injectCss(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = css;
  document.head.appendChild(style);
}

export function mountSniperAlerts(root: HTMLElement, deps: AlertDeps): AlertsController {
  injectCss('mcc-style', COMMAND_CSS);
  injectCss('nix-style', NEWS_CSS);
  injectCss('sac-style', ALERTS_CSS);
  const host = document.getElementById('view-sniper');
  host?.classList.add('sac-host');
  const store = new AlertStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  flushSync(() => { r.render(<AlertsApp store={store} />); });
  const sync = (fn: () => void) => {
    if (!reactRoot) { fn(); return; }
    try { flushSync(fn); } catch { fn(); }
  };
  return {
    start: () => sync(() => store.start(true)),
    stop: () => sync(() => store.stop()),
    observe: (results, qualified, minConfidence, watched) => sync(() => store.observeMonitor(results, qualified, minConfidence, watched)),
    monitorDelivery: (cat, symbol, title) => store.monitorDelivery(cat, symbol, title),
    store: () => store,
    dispose: () => {
      store.dispose();
      const current = reactRoot; reactRoot = null;
      if (current) current.unmount();
      host?.classList.remove('sac-host');
    }
  };
}
