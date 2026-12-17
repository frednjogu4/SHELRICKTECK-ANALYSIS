/*
 * Mounts the Trading & Portfolio centre: one React root per page container
 * ([data-portfolio-page] inside the existing views), all bound to ONE PortfolioStore
 * (the shared broker book) and the app's single execution store (src/manual ManualStore).
 * src/main.js owns the lifecycle: start() while a Trading & Portfolio page is open,
 * stop() otherwise, ingest() after every broker sync.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { ManualStore } from '../manual/store.ts';
import { MANUAL_CSS } from '../manual/styles.ts';
import { COMMAND_CSS } from '../command/styles.ts';
import { PortfolioStore, type PortfolioDeps } from './store.ts';
import { PortfolioPage, PAGES, type PageId } from './PortfolioApp.tsx';
import type { Hooks } from './components/common.tsx';
import { PORTFOLIO_CSS } from './styles.ts';

export { PortfolioStore };
export type { PortfolioDeps };

export interface PortfolioController {
  readonly store: PortfolioStore;
  start(): void;
  stop(): void;
  refresh(): void;
  ingest(replies: { positions: unknown; pending?: unknown }): void;
  ingestPending(reply: unknown): void;
  ingestFailure(message: string): void;
  dispose(): void;
}

function inject(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id; style.textContent = css;
  document.head.appendChild(style);
}

/** The shared book is created first (the execution store reads its positions from it), then mounted. */
export function createPortfolioStore(deps: PortfolioDeps): PortfolioStore { return new PortfolioStore(deps); }

export function mountPortfolio(doc: Document, store: PortfolioStore, exec: ManualStore | null, hooks: Hooks): PortfolioController {
  inject('mcc-style', COMMAND_CSS); // shared button classes of the review dialog
  inject('mtc-style', MANUAL_CSS); // the shared review / confirm dialog
  inject('pf-style', PORTFOLIO_CSS);
  let ownerPage: PageId | null = null;
  const owner = { get: () => ownerPage, set: (p: PageId) => { ownerPage = p; } };
  // A finished (or workstation-started) flow releases the page that showed the review dialog.
  const offExec = exec ? exec.subscribe(() => { if (!exec.getSnapshot().flow) ownerPage = null; }) : () => undefined;
  const roots: Root[] = [];
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-portfolio-page]'))) {
    const page = el.dataset.portfolioPage as PageId;
    if (!PAGES.includes(page)) continue;
    const root = createRoot(el);
    flushSync(() => { root.render(<PortfolioPage page={page} store={store} exec={exec} hooks={hooks} owner={owner} />); });
    roots.push(root);
  }
  const sync = (fn: () => void) => { try { flushSync(fn); } catch { fn(); } };
  return {
    store,
    start: () => sync(() => store.start()),
    stop: () => store.stop(),
    refresh: () => sync(() => store.refresh()),
    ingest: replies => sync(() => store.ingest(replies)),
    ingestPending: reply => sync(() => store.ingestPending(reply)),
    ingestFailure: message => sync(() => store.ingestFailure(message)),
    dispose: () => { offExec(); store.dispose(); for (const r of roots.splice(0)) r.unmount(); }
  };
}
