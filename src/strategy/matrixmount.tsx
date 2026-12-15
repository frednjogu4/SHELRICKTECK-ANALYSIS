/*
 * Mounts the Timeframe Strength Matrix into #sniperStrengthMatrixRoot on the
 * Sniper Entry page. src/main.js mounts it once, next to the Sniper Entry
 * dashboard: it follows that page's Instrument selector, refreshes every 60 s
 * while Sniper Entry is on screen and the tab is visible, and stops when the
 * page is left. Read-only: it reads candles and draws a table.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { buildMatrix, type MatrixDeps, type MatrixView } from './matrix.ts';
import type { RawCache } from './store.ts';
import { MatrixCard } from './MatrixCard.tsx';
import { MATRIX_CSS } from './matrixstyles.ts';

export const MATRIX_AUTO_MS = 60000;
const TICK_MS = 5000;

export interface MatrixState {
  readonly symbol: string;
  readonly status: 'IDLE' | 'LOADING' | 'READY' | 'ERROR';
  readonly view: MatrixView | null;
  readonly error: string | null;
  readonly running: boolean;
  readonly busy: boolean;
  readonly lastAt: number | null;
  readonly nextAt: number;
}

export interface MatrixMountDeps extends MatrixDeps {
  /** The instrument currently selected on Sniper Entry. */
  symbol(): string;
  storage: Pick<Storage, 'getItem'> | null;
  now(): number;
  hidden(): boolean;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(id: unknown): void;
  /** Wait after an instrument change before reading, so quick changes cost one read (default 350 ms). */
  debounceMs?: number;
}

export interface MatrixController {
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  setSymbol(symbol: string): void;
  snapshot(): MatrixState;
  dispose(): void;
}

export class MatrixStore {
  private snap: MatrixState;
  private readonly listeners = new Set<() => void>();
  constructor(symbol: string) { this.snap = { symbol, status: 'IDLE', view: null, error: null, running: false, busy: false, lastAt: null, nextAt: 0 }; }
  readonly subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly get = () => this.snap;
  set(patch: Partial<MatrixState>): void { this.snap = { ...this.snap, ...patch }; for (const fn of this.listeners) fn(); }
}

function injectCss(doc: Document, id: string, css: string): void {
  if (doc.getElementById(id)) return;
  const style = doc.createElement('style');
  style.id = id;
  style.textContent = css;
  doc.head.appendChild(style);
}

const errText = (e: unknown) => String((e as Error)?.message || e || 'The matrix could not be built.').slice(0, 200);

export function mountStrengthMatrix(root: HTMLElement, deps: MatrixMountDeps): MatrixController {
  injectCss(root.ownerDocument, 'sdm-style', MATRIX_CSS);
  const store = new MatrixStore(deps.symbol());
  const cache: RawCache = new Map();
  let generation = 0, timer: unknown = null, pending: unknown = null, disposed = false;
  const setT = deps.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((id: unknown) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>));

  let reactRoot: Root | null = createRoot(root);
  const r = reactRoot;
  const sync = (fn: () => void) => { if (!reactRoot) { fn(); return; } try { flushSync(fn); } catch { fn(); } };

  async function refresh(): Promise<void> {
    const s = store.get();
    if (disposed || !s.symbol) return;
    const gen = ++generation, symbol = s.symbol, at = deps.now();
    sync(() => store.set({ busy: true, status: s.view ? s.status : 'LOADING', nextAt: at + MATRIX_AUTO_MS }));
    try {
      const view = await buildMatrix(deps, symbol, deps.storage, Math.floor(at / 1000), cache);
      if (disposed || gen !== generation) return;
      sync(() => store.set({ busy: false, status: 'READY', view, error: null, lastAt: deps.now() }));
    } catch (e) {
      if (disposed || gen !== generation) return;
      sync(() => store.set({ busy: false, status: 'ERROR', error: errText(e) }));
    }
  }
  const due = () => { const s = store.get(); return s.running && !s.busy && !deps.hidden() && deps.now() >= s.nextAt; };
  const tick = () => { if (due()) void refresh(); };

  const controller: MatrixController = {
    start() {
      if (disposed) return;
      const sym = deps.symbol();
      if (sym && sym !== store.get().symbol) controller.setSymbol(sym);
      if (store.get().running) return;
      sync(() => store.set({ running: true }));
      if (timer === null) timer = deps.setInterval(tick, TICK_MS);
      tick();
    },
    stop() {
      if (timer !== null) { deps.clearInterval(timer); timer = null; }
      if (pending !== null) { clearT(pending); pending = null; }
      generation++; /* a read still in flight is dropped, and is done again on the next start */
      const s = store.get();
      sync(() => store.set({ running: false, busy: false, nextAt: s.busy ? 0 : s.nextAt }));
    },
    refresh,
    setSymbol(symbol: string) {
      if (disposed || !symbol || symbol === store.get().symbol) return;
      generation++;
      /* never show one instrument's readings under another's name */
      sync(() => store.set({ symbol, view: null, error: null, busy: false, status: store.get().running ? 'LOADING' : 'IDLE', lastAt: null, nextAt: 0 }));
      if (pending !== null) clearT(pending);
      pending = setT(() => { pending = null; tick(); }, deps.debounceMs ?? 350);
    },
    snapshot: () => store.get(),
    dispose() {
      if (disposed) return;
      controller.stop();
      disposed = true;
      const rr = reactRoot; reactRoot = null;
      try { rr?.unmount(); } catch { /* already gone */ }
    }
  };
  flushSync(() => { r.render(<MatrixCard store={store} clock={deps.now} onRefresh={() => { void refresh(); }} />); });
  return controller;
}
