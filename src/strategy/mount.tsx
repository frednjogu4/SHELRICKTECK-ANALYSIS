/*
 * Mounts the Strategy Builder into #strategyBuilderRoot at the top of the Gold
 * view of index.html. src/main.js calls mountStrategyBuilder once (lazily, on
 * the first visit) and drives it through the returned controller. The legacy
 * Gold monitor stays below it, unchanged.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { StrategyApp } from './StrategyApp.tsx';
import { StrategyStore, type StrategyDeps } from './store.ts';
import { STRATEGY_CSS } from './styles.ts';

export interface StrategyController {
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  store(): StrategyStore;
  dispose(): void;
}

function injectCss(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = css;
  document.head.appendChild(style);
}

export function mountStrategyBuilder(root: HTMLElement, deps: StrategyDeps): StrategyController {
  injectCss('sb-style', STRATEGY_CSS);
  const store = new StrategyStore(deps);
  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  const clock = () => deps.now();
  flushSync(() => { r.render(<StrategyApp store={store} clock={clock} />); });
  const sync = (fn: () => void) => {
    if (!reactRoot) { fn(); return; }
    try { flushSync(fn); } catch { fn(); }
  };
  return {
    start: () => sync(() => store.start()),
    stop: () => sync(() => store.stop()),
    refresh: () => store.refresh(),
    store: () => store,
    dispose: () => {
      store.dispose();
      const current = reactRoot; reactRoot = null;
      if (current) current.unmount();
    }
  };
}
