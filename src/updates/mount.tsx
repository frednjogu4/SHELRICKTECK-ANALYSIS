/*
 * Mounts Settings → System updates into #systemUpdatesRoot.
 * The controller can read the update records, change the automatic-update
 * settings and request a check; it cannot install, download or run anything.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { SystemUpdates, SYSTEM_UPDATES_CSS } from './SystemUpdates.tsx';
import { UpdStore, type UpdDeps } from './store.ts';

export interface SystemUpdatesController {
  readonly store: UpdStore;
  /** Load now (when the card is shown). */
  open(): void;
  /** Background look for new install / rollback events → app notification. */
  checkNews(): Promise<number>;
  dispose(): void;
}

export function mountSystemUpdates(root: HTMLElement, deps: UpdDeps): SystemUpdatesController {
  const doc = root.ownerDocument;
  if (!doc.getElementById('su-style')) {
    const style = doc.createElement('style');
    style.id = 'su-style'; style.textContent = SYSTEM_UPDATES_CSS;
    doc.head.appendChild(style);
  }
  const store = new UpdStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  let disposed = false;
  flushSync(() => { r.render(<SystemUpdates store={store} />); });
  return {
    store,
    open() { if (!disposed) void store.load(); },
    async checkNews() { if (disposed || deps.hosted()) return 0; return store.notifyNews(await store.load()); },
    dispose() {
      if (disposed) return;
      disposed = true;
      store.dispose();
      const rr = reactRoot; reactRoot = null;
      try { rr?.unmount(); } catch { /* already gone */ }
    }
  };
}
