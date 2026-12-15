/*
 * Mounts the Settings & Automation Centre into #settingsCentreRoot (view-settings).
 * Paper only: the controller exposes no order, bridge or broker function.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { PAPER_CSS } from '../paper/ui.tsx';
import { SettingsCentre, SETTINGS_CENTRE_CSS, type ScNav } from './SettingsCentre.tsx';
import { ScStore, type ScDeps, type ScSection } from './store.ts';

export interface SettingsCentreController {
  start(): void;
  stop(): void;
  open(section: ScSection): void;
  readonly store: ScStore;
  dispose(): void;
}

function injectCss(doc: Document, id: string, css: string): void {
  if (doc.getElementById(id)) return;
  const style = doc.createElement('style');
  style.id = id; style.textContent = css;
  doc.head.appendChild(style);
}

export function mountSettingsCentre(root: HTMLElement, deps: ScDeps & { nav: ScNav }): SettingsCentreController {
  const doc = root.ownerDocument;
  injectCss(doc, 'pp-style', PAPER_CSS);
  injectCss(doc, 'sc-style', SETTINGS_CENTRE_CSS);
  const store = new ScStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  flushSync(() => { r.render(<SettingsCentre store={store} nav={deps.nav} />); });
  return {
    store,
    start() { if (!disposed) store.start(); },
    stop() { if (!disposed) store.stop(); },
    open(section: ScSection) { if (!disposed) store.setSection(section); },
    dispose() {
      if (disposed) return;
      disposed = true;
      store.dispose();
      const rr = reactRoot; reactRoot = null;
      try { rr?.unmount(); } catch { /* already gone */ }
    }
  };
}
