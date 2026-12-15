/*
 * Mounts the React News & Economic Intelligence module into #newsIntelRoot of
 * index.html. src/main.js calls mountNewsIntel once and drives it through the
 * returned controller (start / stop on view change).
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NewsApp } from './NewsApp.tsx';
import { NewsStore, type NewsDeps } from './store.ts';
import { NEWS_CSS } from './styles.ts';
import { COMMAND_CSS } from '../command/styles.ts';
import type { NewsEvent } from './types.ts';

export interface NewsController {
  start(): void;
  stop(): void;
  refresh(): void;
  /** Live provider events of the last good read (never demo), or null. */
  liveEvents(): readonly NewsEvent[] | null;
  dispose(): void;
  store(): NewsStore;
}

export interface NewsMountDeps extends NewsDeps {
  /** The app's measured note on gold around releases (src/newsimpact.js), shown as historical behaviour. */
  readonly measured: () => string;
}

function injectCss(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = css;
  document.head.appendChild(style);
}

export function mountNewsIntel(root: HTMLElement, deps: NewsMountDeps): NewsController {
  injectCss('mcc-style', COMMAND_CSS);
  injectCss('nix-style', NEWS_CSS);
  const host = document.getElementById('view-news');
  host?.classList.add('nix-host');
  const store = new NewsStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  flushSync(() => { r.render(<NewsApp store={store} measured={deps.measured} />); });
  /* The previous News blocks stay in the page (other modules and tests read them by id) but are hidden. */
  const legacy = document.getElementById('newsLegacy');
  if (legacy) legacy.hidden = true;
  const sync = (fn: () => void) => {
    if (!reactRoot) return;
    try { flushSync(fn); } catch { fn(); }
  };
  return {
    start: () => sync(() => store.start()),
    stop: () => sync(() => store.stop()),
    refresh: () => sync(() => store.refresh(true)),
    liveEvents: () => store.liveEvents(),
    store: () => store,
    dispose: () => {
      store.dispose();
      const current = reactRoot; reactRoot = null;
      if (current) current.unmount();
      if (legacy) legacy.hidden = false;
      host?.classList.remove('nix-host');
    }
  };
}
