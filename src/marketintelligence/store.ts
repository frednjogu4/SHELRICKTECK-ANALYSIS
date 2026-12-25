/* Shared selection state for the overview and Sniper Entry. Reads existing sources only; never writes production records. */
import { collectWorkspace, marketDisplay, sameOriginal, selectRecord, serviceRecord, timeframe, withFreshness, type AnalysisRecord, type Collected } from './model.ts';
import { localFetch } from '../localfetch.js';

export interface WorkspaceDeps {
  readonly storage: Pick<Storage, 'getItem'> | null;
  readonly now: () => number;
  readonly service: () => Promise<readonly unknown[] | null>;
  readonly lookup: (id: string) => Promise<unknown | null>;
  readonly audit?: (event: string, detail: Record<string, string>) => void;
}
export interface WorkspaceSnapshot extends Collected {
  readonly selected: AnalysisRecord | null;
  readonly selectionError: string | null;
  readonly lookup: 'idle' | 'loading' | 'ready' | 'absent' | 'failed' | 'mismatch';
  readonly service: 'idle' | 'loading' | 'ready' | 'absent' | 'failed';
  readonly market: string;
  readonly timeframe: string;
  readonly target: string;
}
const empty = (): Collected => ({ analyses: [], orders: [], history: [], rejected: 0, unreadable: [] });
const audit = (deps: WorkspaceDeps, event: string, detail: Record<string, string> = {}) => { try { deps.audit?.(event, detail); } catch { /* optional */ } };

export class WorkspaceStore {
  private readonly deps: WorkspaceDeps;
  private readonly listeners = new Set<() => void>();
  private data: readonly unknown[] = [];
  private snapshot: WorkspaceSnapshot = { ...empty(), selected: null, selectionError: null, lookup: 'idle', service: 'idle', market: '', timeframe: '', target: '' };
  private generation = 0;
  private selectionGeneration = 0;
  private refreshPromise: Promise<void> | null = null;
  private disposed = false;
  constructor(deps: WorkspaceDeps) { this.deps = deps; this.rebuild(); }
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = (): WorkspaceSnapshot => this.snapshot;
  private emit(patch: Partial<WorkspaceSnapshot>): void { this.snapshot = { ...this.snapshot, ...patch }; for (const fn of this.listeners) fn(); }
  private rebuild(): void {
    const collected = collectWorkspace(this.deps.storage, this.data, this.deps.now());
    const selected = this.snapshot.selected ? collected.analyses.find(r => r.key === this.snapshot.selected?.key) ?? this.snapshot.selected : null;
    const current = selected ? withFreshness(selected, this.deps.now()) : null;
    let selectionError = this.snapshot.selectionError;
    if (current?.freshness === 'STALE' && !selectionError) selectionError = 'Stale market data: rejected for current preview. The original remains available for historical inspection.';
    if (current?.freshness !== 'STALE' && selectionError?.startsWith('Stale market data:')) selectionError = null;
    this.emit({ ...collected, selected: current, selectionError });
  }
  tick(): void { if (!this.disposed) this.rebuild(); }
  refresh(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.refreshPromise) return this.refreshPromise;
    const gen = ++this.generation;
    this.rebuild(); this.emit({ service: 'loading' });
    const done = (async () => {
      try {
        const rows = await this.deps.service();
        if (this.disposed || gen !== this.generation) return;
        if (rows !== null) this.data = rows.slice(0, 500);
        this.rebuild(); this.emit({ service: rows === null ? 'absent' : 'ready' });
      } catch { if (!this.disposed && gen === this.generation) { this.rebuild(); this.emit({ service: 'failed' }); } }
      finally { if (gen === this.generation) this.refreshPromise = null; }
    })();
    this.refreshPromise = done; return done;
  }
  filter(market: string, tf: string): void {
    const m = market ? marketDisplay(market) : '', t = tf ? timeframe(tf) ?? tf : '';
    this.emit({ market: m, timeframe: t, selectionError: null });
    if (this.snapshot.selected && ((m && this.snapshot.selected.market !== m) || (t && this.snapshot.selected.timeframe !== t))) { this.selectionGeneration++; this.emit({ selected: null, lookup: 'idle' }); }
  }
  setTarget(value: string): void { if (value.length <= 12) this.emit({ target: value }); }
  select(key: string): void {
    if (this.disposed) return;
    const selection = selectRecord(this.snapshot.analyses, key, this.snapshot.market, this.snapshot.timeframe);
    const gen = ++this.selectionGeneration;
    if (!selection.ok) { this.emit({ selected: selection.record, lookup: 'idle', selectionError: selection.reason }); audit(this.deps, 'selection_rejected', { key: key.slice(0, 128) }); return; }
    const r = selection.record as AnalysisRecord;
    this.emit({ selected: r, selectionError: null, lookup: r.source === 'service' ? 'loading' : 'idle' });
    audit(this.deps, 'selection', { source: r.source, id: r.id.slice(0, 128) });
    if (r.source !== 'service') return;
    void (async () => {
      try {
        const raw = await this.deps.lookup(r.id);
        if (this.disposed || gen !== this.selectionGeneration) return;
        if (raw === null) { this.emit({ lookup: 'absent' }); return; }
        const checked = serviceRecord(raw);
        if (!checked || !sameOriginal(r, checked)) { this.emit({ lookup: 'mismatch', selectionError: 'The service response did not match the selected original analysis ID, market, timeframe, timestamp or recorded references.' }); audit(this.deps, 'selection_mismatch', { source: r.source, id: r.id }); return; }
        this.emit({ lookup: 'ready' });
      } catch { if (!this.disposed && gen === this.selectionGeneration) this.emit({ lookup: 'failed' }); }
    })();
  }
  clear(): void { this.selectionGeneration++; this.emit({ selected: null, selectionError: null, lookup: 'idle' }); }
  dispose(): void { this.disposed = true; this.selectionGeneration++; this.generation++; this.listeners.clear(); }
}

export function browserWorkspaceStore(): WorkspaceStore {
  let storage: Storage | null = null; try { storage = globalThis.localStorage ?? null; } catch { /* private mode */ }
  const cloud = () => /\.(workers|pages)\.dev$/i.test(globalThis.location?.hostname ?? '');
  const request = async (path: string) => {
    const response = await localFetch(path, { method: 'GET', cache: 'no-store', headers: { accept: 'application/json' }, ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : {}) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Service unavailable');
    return await response.json() as unknown;
  };
  return new WorkspaceStore({ storage, now: () => Date.now(), service: async () => {
    if (cloud()) return null;
    const v = await request('/api/sniper/signals/history?limit=100');
    if (v === null) return null;
    if (!v || typeof v !== 'object' || !Array.isArray((v as { signals?: unknown }).signals)) throw new Error('Invalid history response');
    return (v as { signals: unknown[] }).signals;
  }, lookup: async id => {
    if (cloud()) return null;
    const v = await request('/api/market-intelligence/analyses/' + encodeURIComponent(id));
    if (v === null) return null;
    if (!v || typeof v !== 'object' || (v as { mode?: unknown }).mode !== 'ANALYSIS_ONLY' || (v as { executionAvailable?: unknown }).executionAvailable !== false) throw new Error('Invalid service response');
    return (v as { analysis?: unknown }).analysis ?? null;
  } });
}
let singleton: WorkspaceStore | null = null;
export function sharedWorkspaceStore(): WorkspaceStore { if (!singleton) singleton = browserWorkspaceStore(); return singleton; }
export function resetWorkspaceStore(): void { singleton?.dispose(); singleton = null; }
