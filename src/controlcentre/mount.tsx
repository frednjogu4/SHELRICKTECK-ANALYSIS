/*
 * Mounts the Settings & Control Centre into #controlCentreRoot (view-settings).
 * The controller exposes no order, bridge or broker function.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { PAPER_CSS } from '../paper/ui.tsx';
import { SETTINGS_CENTRE_CSS } from '../settingscentre/SettingsCentre.tsx';
import type { ScNav } from '../settingscentre/SettingsCentre.tsx';
import { ControlCentre } from './ControlCentre.tsx';
import { CC_SECTION_IDS, LEGACY_HOSTS, LEGACY_JUMPS, type CcSection } from './sections.ts';
import { CcStore, type CcDeps } from './store.ts';
import { CONTROL_CENTRE_CSS } from './styles.ts';

export interface ControlCentreController {
  start(): void;
  stop(): void;
  open(section: CcSection): void;
  /** Open the section that now hosts an old Settings card / sub-navigation target. */
  openLegacy(target: string): boolean;
  dirty(): boolean;
  readonly store: CcStore;
  dispose(): void;
}

function injectCss(doc: Document, id: string, css: string): void {
  if (doc.getElementById(id)) return;
  const style = doc.createElement('style');
  style.id = id; style.textContent = css;
  doc.head.appendChild(style);
}

export function mountControlCentre(root: HTMLElement, deps: CcDeps & { nav: ScNav }): ControlCentreController {
  const doc = root.ownerDocument;
  injectCss(doc, 'pp-style', PAPER_CSS);
  injectCss(doc, 'sc-style', SETTINGS_CENTRE_CSS);
  injectCss(doc, 'cc-style', CONTROL_CENTRE_CSS);
  const store = new CcStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  flushSync(() => { r.render(<ControlCentre store={store} nav={deps.nav} />); });
  const unhide = (section: CcSection) => {
    for (const [id, s] of LEGACY_HOSTS) if (s === section) { const el = deps.host(id); if (el && el.closest('.cc-legacy-slot')) el.hidden = false; }
  };
  return {
    store,
    start() { if (!disposed) store.start(); },
    stop() { if (!disposed) store.stop(); },
    open(section: CcSection) { if (!disposed && CC_SECTION_IDS.includes(section)) { flushSync(() => store.setSection(section)); unhide(section); } },
    openLegacy(target: string) {
      const s = LEGACY_JUMPS[target] ?? LEGACY_HOSTS.find(h => h[0] === target)?.[1];
      if (!s || disposed) return false;
      flushSync(() => { store.setQuery(''); store.setSection(s); });
      unhide(s);
      return true;
    },
    dirty() { return !disposed && store.dirty(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      store.dispose();
      const rr = reactRoot; reactRoot = null;
      try { rr?.unmount(); } catch { /* already gone */ }
    }
  };
}
