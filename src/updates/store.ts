/*
 * Settings → System updates: screen state over the local updater records
 * (GET /api/system/updates). It changes only the automatic-update settings
 * and can ask for one check; it never installs, downloads or runs anything.
 */

export interface UpdCheck { readonly id: string; readonly label?: string; readonly ok: boolean; readonly critical: boolean; readonly detail: string }
export interface UpdHistoryEntry { readonly seq: number; readonly at: string; readonly event: string; readonly status: string; readonly from: string | null; readonly to: string | null; readonly detail: string | null; readonly backupDir?: string | null; readonly checks?: readonly UpdCheck[] }
export interface UpdSettings { readonly autoCheck: boolean; readonly autoDownload: boolean; readonly autoInstall: boolean; readonly schedule: string; readonly updatedAt: string | null; readonly updatedBy: string }
export interface UpdIdentity { readonly sha?: string | null; readonly buildId?: string | null; readonly version?: string | null; readonly commits?: number | null; readonly builtAt?: string | null; readonly source?: string | null }
export interface UpdState {
  readonly lastCheckAt?: string;
  readonly lastCheck?: { readonly status: string; readonly mode?: string; readonly installed?: UpdIdentity; readonly candidate?: UpdIdentity | null; readonly error?: string; readonly staged?: boolean; readonly stageError?: string };
  readonly staged?: { readonly sha: string; readonly buildId: string | null; readonly version: string | null; readonly ok: boolean; readonly verifiedAt: string; readonly archiveSha256: string; readonly summary: string } | null;
  readonly lastInstall?: { readonly status: string; readonly at: string; readonly phase?: string | null; readonly error?: string; readonly backupDir?: string | null; readonly to?: UpdIdentity; readonly checks?: readonly UpdCheck[] };
  readonly lastSuccessAt?: string;
  readonly lastBackup?: { readonly dir: string | null; readonly at: string; readonly previousBuildId: string | null; readonly previousSha?: string | null; readonly verified: boolean; readonly data?: readonly { readonly name: string; readonly files: number; readonly manifestSha256: string | null }[] };
  readonly rollback?: { readonly available: boolean; readonly backupDir: string; readonly previousBuildId: string | null; readonly previousSha?: string | null } | null;
}
export interface UpdStatus {
  readonly available: boolean;
  readonly reason: string | null;
  readonly installed: UpdIdentity | null;
  readonly settings: UpdSettings;
  readonly state: UpdState;
  readonly history: { readonly entries: readonly UpdHistoryEntry[]; readonly verified: boolean; readonly total: number };
  readonly schedules: readonly { readonly id: string; readonly label: string }[];
  readonly mandatory: readonly { readonly id: string; readonly label: string }[];
  readonly backups?: number;
  readonly running?: boolean;
}

export interface UpdDeps {
  request(path: string, init?: { method?: string; body?: unknown }): Promise<Response>;
  hosted(): boolean;
  now(): number;
  storage: Storage | null;
  setTimeout(fn: () => void, ms: number): unknown;
  notify?: ((title: string, body: string, kind: 'ok' | 'warn' | 'err') => void) | undefined;
}

export interface UpdSnap {
  readonly v: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly data: UpdStatus | null;
  readonly loadedAt: number | null;
  readonly saving: boolean;
  readonly flash: { readonly tone: 'good' | 'warn' | 'bad'; readonly text: string } | null;
  readonly now: number;
}

export const SEEN_KEY = 'shelricktech-updates-seen-seq';
const NOTIFY_EVENTS = new Set(['INSTALLED', 'ROLLED_BACK', 'INSTALL_FAILED', 'PACKAGE_REJECTED']);

function validStatus(x: unknown): x is UpdStatus {
  const o = x as Partial<UpdStatus> | null;
  return !!o && typeof o.available === 'boolean' && !!o.settings && typeof o.settings.autoCheck === 'boolean'
    && !!o.history && Array.isArray(o.history.entries) && Array.isArray(o.schedules) && Array.isArray(o.mandatory) && typeof o.state === 'object';
}

export class UpdStore {
  private readonly deps: UpdDeps;
  private readonly listeners = new Set<() => void>();
  private snap: UpdSnap;
  private seq = 0;
  private disposed = false;
  constructor(deps: UpdDeps) {
    this.deps = deps;
    this.snap = { v: 0, loading: false, error: null, data: null, loadedAt: null, saving: false, flash: null, now: deps.now() };
  }
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): UpdSnap => this.snap;
  private set(p: Partial<UpdSnap>): void {
    if (this.disposed) return;
    this.snap = { ...this.snap, ...p, v: this.snap.v + 1, now: this.deps.now() };
    for (const fn of this.listeners) fn();
  }
  dispose(): void { this.disposed = true; this.listeners.clear(); }

  async load(): Promise<UpdStatus | null> {
    if (this.deps.hosted()) { this.set({ loading: false, error: 'Automatic updates apply to the Windows installation. This hosted website is updated by its own deployment.', data: null }); return null; }
    const my = ++this.seq;
    this.set({ loading: true });
    try {
      const r = await this.deps.request('/api/system/updates');
      if (!r.ok) throw new Error(r.status === 404 ? 'The local API on this PC is older than this screen or not running (start the app with START_ALL_LOCAL.bat).' : r.status === 401 ? 'The local API refused the request (local session missing). Reload the page from http://127.0.0.1:8788/app.' : `Local API answered HTTP ${r.status}.`);
      const body: unknown = await r.json();
      if (!validStatus(body)) throw new Error('The local API returned an unexpected update status.');
      if (my === this.seq) this.set({ loading: false, error: null, data: body, loadedAt: this.deps.now() });
      return body;
    } catch (e) {
      if (my === this.seq) this.set({ loading: false, error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  private flash(text: string, tone: 'good' | 'warn' | 'bad'): void {
    this.set({ flash: { text, tone } });
    this.deps.setTimeout(() => { if (this.snap.flash?.text === text) this.set({ flash: null }); }, 6000);
  }

  async save(patch: Partial<Pick<UpdSettings, 'autoCheck' | 'autoDownload' | 'autoInstall' | 'schedule'>>): Promise<boolean> {
    this.set({ saving: true });
    try {
      const r = await this.deps.request('/api/system/updates/settings', { method: 'POST', body: patch });
      if (!r.ok) throw new Error(`Settings were not saved (HTTP ${r.status}).`);
      this.flash('Saved · recorded in the update history.', 'good');
      await this.load();
      return true;
    } catch (e) {
      this.flash(e instanceof Error ? e.message : String(e), 'bad');
      return false;
    } finally { this.set({ saving: false }); }
  }

  async checkNow(): Promise<void> {
    try {
      const r = await this.deps.request('/api/system/updates/check', { method: 'POST', body: {} });
      if (r.status === 429) { this.flash('A check was started less than a minute ago.', 'warn'); return; }
      if (r.status === 409) { this.flash('An update run is already in progress.', 'warn'); return; }
      if (!r.ok) throw new Error(`The check could not be started (HTTP ${r.status}).`);
      this.flash('Checking GitHub for a verified release…', 'good');
      for (const ms of [6000, 20000, 45000]) this.deps.setTimeout(() => { void this.load(); }, ms);
    } catch (e) { this.flash(e instanceof Error ? e.message : String(e), 'bad'); }
  }

  /** One notification per new install / rollback / rejection since this browser last looked. */
  notifyNews(data: UpdStatus | null): number {
    if (!data || !this.deps.notify) return 0;
    let seen = 0;
    try { seen = Number(this.deps.storage?.getItem(SEEN_KEY)) || 0; } catch { seen = 0; }
    const fresh = data.history.entries.filter((e) => e.seq > seen && NOTIFY_EVENTS.has(e.event)).reverse();
    const top = data.history.entries[0]?.seq ?? seen;
    try { this.deps.storage?.setItem(SEEN_KEY, String(Math.max(seen, top))); } catch { /* private mode */ }
    if (!seen) return 0; /* first look: record position only */
    for (const e of fresh.slice(-3)) {
      const kind = e.event === 'INSTALLED' ? 'ok' : 'err';
      const title = e.event === 'INSTALLED' ? 'Update installed' : e.event === 'ROLLED_BACK' ? 'Update rolled back' : e.event === 'PACKAGE_REJECTED' ? 'Update package rejected' : 'Update failed';
      this.deps.notify(title, `${e.from ?? '?'} → ${e.to ?? '?'}: ${e.detail ?? e.status}`.slice(0, 240), kind);
    }
    return fresh.length;
  }
}
