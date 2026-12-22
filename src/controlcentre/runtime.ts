/*
 * Control runtime — started once per page (independent of whether the Settings
 * view is open). It owns the Control Centre configuration and applies it:
 *   • appearance classes on <html> (reduce motion, text size);
 *   • the notification policy (categories, frequency, quiet hours) used by notify();
 *   • the idle sign-out (existing sign-out function; off by default);
 *   • scheduled read-only health checks (GET probes only) and local restore points;
 *   • an append-only, hash-chained audit trail of what it changed or ran;
 *   • a counter of client errors since the page loaded (messages only, no data).
 *
 * It has no order, bridge or broker function. Requests are GET only and their
 * responses are reduced to a few non-secret fields before they are stored.
 */
import {
  CONTROL_AUDIT_KEY, CONTROL_HISTORY_KEY, CONTROL_KEY, CONTROL_RUNTIME_KEY, CONTROL_SCHEMA,
  controlErrors, defaultControl, diffControl, inQuietHours, labelOf, sanitizeControl,
  type ControlConfig, type NotifyCategory
} from './config.ts';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
export interface ProbeResult {
  readonly id: string; readonly label: string; readonly path: string;
  readonly ok: boolean; readonly status: number; readonly ms: number | null; readonly at: number;
  readonly detail: string; readonly applicable: boolean;
}
export interface HealthRun { readonly at: number; readonly ok: number; readonly warn: number; readonly fail: number; readonly results: readonly ProbeResult[]; readonly trigger: 'manual' | 'schedule' | 'startup' }
export interface ServerFacts {
  readonly release: { readonly version: string | null; readonly sha: string | null; readonly buildId: string | null; readonly builtAt: string | null } | null;
  readonly engines: Readonly<Record<string, boolean>> | null;
  readonly symbols: number | null;
  readonly releaseCode: string | null;
  readonly executionAvailable: boolean | null;
  readonly whatsapp: { readonly configured: boolean } | null;
  readonly updates: {
    readonly available: boolean; readonly reason: string | null; readonly installedSha: string | null; readonly installedVersion: string | null;
    readonly candidateSha: string | null; readonly lastCheckAt: string | null; readonly lastCheckStatus: string | null; readonly lastCheckError: string | null;
    readonly lastInstallStatus: string | null; readonly lastInstallAt: string | null; readonly lastBackupAt: string | null; readonly lastBackupVerified: boolean | null;
    readonly rollbackAvailable: boolean | null; readonly backups: number | null; readonly autoCheck: boolean | null; readonly autoInstall: boolean | null; readonly schedule: string | null;
    readonly history: readonly { readonly at: string; readonly event: string; readonly status: string; readonly detail: string }[];
  } | null;
}
export interface AuditEntry {
  readonly seq: number; readonly at: number;
  readonly type: 'settings' | 'restore' | 'import' | 'backup' | 'health' | 'notification' | 'auth' | 'integration' | 'error' | 'system';
  readonly result: 'ok' | 'warn' | 'fail';
  readonly title: string; readonly detail: string; readonly prev: string; readonly hash: string;
}
export interface RestorePoint {
  readonly id: string; readonly at: number; readonly reason: string;
  readonly control: ControlConfig;
  /** Paper scanner / strategy settings backup text (SettingsService.exportJson), no credentials. */
  readonly paper: string | null;
  /** AI Market Intelligence settings (no credentials). */
  readonly intel: unknown;
}
/** Where a backup went after the browser made it (src/drivebackup.js): Google Drive through the PC, or a download. */
export interface OffsiteResult {
  readonly ok: boolean;
  readonly where: 'drive' | 'download' | 'none';
  readonly file: string | null;
  readonly folder: string | null;
  readonly detail: string;
}
export interface OffsiteRecord extends OffsiteResult { readonly at: number; readonly tag: string; readonly reason: string }
/** The PC server's report on the Google Drive folder (server/lib/drivebackup.js status()). */
export interface OffsiteStatus {
  readonly available: boolean;
  readonly hosted: boolean;
  readonly source: 'setting' | 'env' | 'auto' | null;
  readonly folder: string | null;
  readonly ready: boolean;
  readonly exists: boolean;
  readonly looksLikeDrive: boolean;
  readonly files: number;
  readonly latest: { readonly name: string; readonly bytes: number | null; readonly at: string | null } | null;
  readonly keep: number | null;
  readonly reason: string | null;
}
/**
 * Copies every backup off this browser (owner decision: Backup & Recovery always goes to Google Drive, or is
 * downloaded when Drive cannot be reached). The port does the network work; this runtime has none.
 */
export interface OffsitePort {
  save(f: { tag: string; at: number; text: string }): Promise<OffsiteResult>;
  status(): Promise<unknown>;
  setFolder(folder: string | null): Promise<{ ok: boolean; error: string | null; status: unknown }>;
}
export interface RuntimeState {
  readonly lastHealth: HealthRun | null;
  readonly healthRuns: readonly { readonly at: number; readonly ok: number; readonly warn: number; readonly fail: number; readonly trigger: string }[];
  readonly lastBackupAt: number | null;
  readonly lastBackupResult: string | null;
  readonly lastBackupError: string | null;
  /** The last copy of a backup off this browser (Google Drive or download). */
  readonly lastOffsite: OffsiteRecord | null;
  readonly facts: ServerFacts;
}
export interface NotifyStats { lastDeliveredAt: number | null; lastSuppressedAt: number | null; suppressed: number; delivered: number; lastReason: string | null }

export interface RuntimeDeps {
  readonly storage: Store | null;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  /** GET only. Resolves with the HTTP status and parsed JSON (null when not JSON). Never throws for HTTP errors. */
  request(path: string): Promise<{ ok: boolean; status: number; data: unknown }>;
  hosted(): boolean;
  readonly doc: Document | null;
  /** Paper settings backup text and restore (SettingsService); null when the paper hub is unavailable. */
  paperExport(): string | null;
  paperRestore(text: string): { ok: boolean; errors: string[] };
  intelRead(): unknown;
  intelWrite(v: unknown): { ok: boolean; error: string | null };
  signedIn(): boolean;
  signOut(reason: string): void;
  /** Google Drive / download copy of every backup; absent in tests that do not need it. */
  readonly offsite?: OffsitePort | null;
}

export const SECTIONS_FOR_STARTUP: readonly string[] = ['overview', 'general', 'appearance', 'marketData', 'scanner', 'ai', 'strategy', 'signals', 'risk', 'chart', 'notifications', 'automation', 'updates', 'backup', 'security', 'api', 'performance', 'logs', 'about'];

const EMPTY_FACTS: ServerFacts = { release: null, engines: null, symbols: null, releaseCode: null, executionAvailable: null, whatsapp: null, updates: null };
const MAX_ERRORS = 50;

function fnv(s: string): string { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, n = 120): string | null => (typeof v === 'string' && v ? v.replace(/[\u0000-\u001f]/g, ' ').slice(0, n) : null);
const sha = (v: unknown): string | null => (typeof v === 'string' && /^[a-f0-9]{7,40}$/i.test(v) ? v.toLowerCase() : null);
/** Strip anything that looks like a credential from a free-text detail before it is stored. */
export function redact(s: string): string {
  return String(s).replace(/(sk-[A-Za-z0-9_-]{6,}|pplx-[A-Za-z0-9_-]{6,}|sb_[A-Za-z0-9_-]{6,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|gh[pousr]_[A-Za-z0-9]{10,})/g, '[redacted]')
    .replace(/((?:token|password|secret|key|authorization)\s*[=:]\s*)\S+/gi, '$1[redacted]').slice(0, 300);
}
export const hashAudit = (e: Omit<AuditEntry, 'hash'>): string => fnv(JSON.stringify([e.seq, e.at, e.type, e.result, e.title, e.detail, e.prev]));

export class ControlRuntime {
  private cfg: ControlConfig;
  private audit: AuditEntry[] = [];
  private points: RestorePoint[] = [];
  private st: RuntimeState;
  private errs: { at: number; message: string }[] = [];
  readonly loadNote: string | null;
  readonly auditVerified: boolean;
  readonly notifyStats: NotifyStats = { lastDeliveredAt: null, lastSuppressedAt: null, suppressed: 0, delivered: 0, lastReason: null };
  private lastPop = new Map<NotifyCategory, number>();
  private timer: unknown = null;
  private idleAt: number;
  private checking = false;
  private offsiteState: OffsiteStatus | null = null;
  private offsiteAsked = false;
  private offsiteBusy = 0;
  private readonly listeners = new Set<() => void>();
  private readonly deps: RuntimeDeps;
  private readonly offs: (() => void)[] = [];

  constructor(deps: RuntimeDeps) {
    this.deps = deps;
    this.idleAt = deps.now();
    let raw: unknown = null, note: string | null = null;
    try { const t = deps.storage?.getItem(CONTROL_KEY); raw = t ? JSON.parse(t) : null; } catch { raw = null; note = 'The stored Control Centre settings could not be read; defaults are used.'; }
    const s = sanitizeControl(raw, SECTIONS_FOR_STARTUP, deps.now());
    this.cfg = s.config;
    if (raw && s.repaired.length) note = `Some stored Control Centre settings were invalid and use their defaults: ${s.repaired.map(labelOf).join(', ').slice(0, 240)}.`;
    let verified = true;
    try {
      const arr = JSON.parse(deps.storage?.getItem(CONTROL_AUDIT_KEY) || '[]') as AuditEntry[];
      let prev = 'GENESIS';
      for (const [i, e] of (Array.isArray(arr) ? arr : []).entries()) { const { hash, ...rest } = e; if (e.seq !== i + 1 || e.prev !== prev || hashAudit(rest) !== hash) { verified = false; break; } prev = hash; }
      this.audit = Array.isArray(arr) ? arr : [];
    } catch { this.audit = []; }
    if (!verified) { note = `${note ? note + ' ' : ''}The Control Centre audit trail does not verify (it was edited outside the app); new entries start a fresh trail and the old one is kept under a separate key.`; try { deps.storage?.setItem(`${CONTROL_AUDIT_KEY}-unverified-${deps.now()}`, JSON.stringify(this.audit)); } catch { /* best effort */ } this.audit = []; }
    this.auditVerified = verified;
    try { const p = JSON.parse(deps.storage?.getItem(CONTROL_HISTORY_KEY) || '[]') as unknown; this.points = Array.isArray(p) ? p.filter((x): x is RestorePoint => isObj(x) && typeof x.id === 'string' && typeof x.at === 'number' && isObj(x.control)).map(x => ({ ...x, control: sanitizeControl(x.control, SECTIONS_FOR_STARTUP, x.at).config })) : []; } catch { this.points = []; }
    let rs: Partial<RuntimeState> = {};
    try { const t = deps.storage?.getItem(CONTROL_RUNTIME_KEY); rs = t ? JSON.parse(t) as Partial<RuntimeState> : {}; } catch { rs = {}; }
    this.st = {
      lastHealth: isObj(rs.lastHealth) ? rs.lastHealth as HealthRun : null,
      healthRuns: Array.isArray(rs.healthRuns) ? rs.healthRuns.slice(-20) : [],
      lastBackupAt: typeof rs.lastBackupAt === 'number' ? rs.lastBackupAt : null,
      lastBackupResult: str(rs.lastBackupResult), lastBackupError: str(rs.lastBackupError),
      lastOffsite: offsiteRecord(rs.lastOffsite),
      facts: isObj(rs.facts) ? { ...EMPTY_FACTS, ...(rs.facts as Partial<ServerFacts>) } : EMPTY_FACTS
    };
    this.loadNote = note;
  }

  /* ---------------------------------------------------------------- read */
  get(): ControlConfig { return this.cfg; }
  state(): RuntimeState { return this.st; }
  auditTrail(): readonly AuditEntry[] { return this.audit; }
  restorePoints(): readonly RestorePoint[] { return this.points; }
  clientErrors(): readonly { at: number; message: string }[] { return this.errs; }
  isChecking(): boolean { return this.checking; }
  /** The Drive folder as the PC server last reported it (null: not asked yet, the website, or the server is down). */
  offsiteStatus(): OffsiteStatus | null { return this.offsiteState; }
  offsiteChecked(): boolean { return this.offsiteAsked; }
  offsiteAvailable(): boolean { return !!this.deps.offsite; }
  offsitePending(): number { return this.offsiteBusy; }
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private emit(): void { for (const fn of this.listeners) { try { fn(); } catch { /* a listener never breaks the runtime */ } } }

  /* ---------------------------------------------------------------- write */
  /** Validate and save. Nothing is saved when there are errors. */
  save(next: ControlConfig, actor: 'user' | 'restore' | 'import' = 'user'): { ok: boolean; errors: string[]; changes: { path: string; before: string; after: string }[] } {
    const proposed = { ...next, schema: CONTROL_SCHEMA, updatedAt: this.deps.now() } as ControlConfig;
    const errors = controlErrors(proposed, SECTIONS_FOR_STARTUP);
    if (errors.length) return { ok: false, errors, changes: [] };
    const changes = diffControl(this.cfg, proposed);
    if (!changes.length) return { ok: true, errors: [], changes };
    try { this.deps.storage?.setItem(CONTROL_KEY, JSON.stringify(proposed)); }
    catch (e) { return { ok: false, errors: [`Not saved: the browser refused to store the settings (${String((e as Error)?.message || e).slice(0, 80)}).`], changes: [] }; }
    this.cfg = proposed;
    this.record(actor === 'user' ? 'settings' : actor, 'ok', `${changes.length} Control Centre setting(s) ${actor === 'user' ? 'saved' : actor === 'restore' ? 'restored' : 'imported'}`, changes.map(c => `${labelOf(c.path)}: ${c.before} → ${c.after}`).join('; '));
    this.apply();
    this.emit();
    return { ok: true, errors: [], changes };
  }

  /** Append to the audit trail (hash-chained; capped at the configured size, the cut is re-chained). */
  record(type: AuditEntry['type'], result: AuditEntry['result'], title: string, detail = ''): void {
    const at = this.deps.now();
    const prev = this.audit.length ? (this.audit[this.audit.length - 1] as AuditEntry).hash : 'GENESIS';
    const base = { seq: this.audit.length + 1, at, type, result, title: redact(title).slice(0, 160), detail: redact(detail), prev };
    let next = [...this.audit, { ...base, hash: hashAudit(base) }];
    const max = this.cfg.logs.max;
    if (next.length > max) {
      let p = 'GENESIS';
      next = next.slice(-max).map((x, i) => { const { hash: _h, ...r } = x; const y = { ...r, seq: i + 1, prev: p }; const h = hashAudit(y); p = h; return { ...y, hash: h }; });
    }
    this.audit = next;
    try { this.deps.storage?.setItem(CONTROL_AUDIT_KEY, JSON.stringify(next)); } catch { /* kept for this visit */ }
    this.emit();
  }

  private persistState(): void { try { this.deps.storage?.setItem(CONTROL_RUNTIME_KEY, JSON.stringify(this.st)); } catch { /* kept for this visit */ } }

  /* ---------------------------------------------------------------- effects */
  /** Apply appearance to <html>. Called at start and after every save. */
  apply(): void {
    const el = this.deps.doc?.documentElement;
    if (!el) return;
    el.classList.toggle('cc-reduce-motion', this.cfg.appearance.reducedMotion);
    el.classList.toggle('cc-text-large', this.cfg.appearance.textSize === 'large');
  }

  /**
   * Notification policy for notify(): decides whether an event may pop up, use the
   * browser notification and play a sound. The event is always kept in the
   * notification centre history; only the interruption is held back.
   */
  policy(o: { kind?: string; tag?: string; source?: string; title?: string }): { popup: boolean; browser: boolean; sound: boolean; category: NotifyCategory; reason: string | null } {
    const category = categoryOf(o);
    const now = this.deps.now();
    let reason: string | null = null;
    if (!this.cfg.notifications.categories[category]) reason = `category ${category} is off`;
    else if (inQuietHours(this.cfg, now)) reason = 'quiet hours';
    else {
      const gap = this.cfg.notifications.frequency === '1m' ? 60_000 : this.cfg.notifications.frequency === '5m' ? 300_000 : 0;
      const last = this.lastPop.get(category) ?? 0;
      if (gap && now - last < gap) reason = `frequency limit (${this.cfg.notifications.frequency})`;
    }
    if (reason) { this.notifyStats.suppressed++; this.notifyStats.lastSuppressedAt = now; this.notifyStats.lastReason = reason; }
    else { this.lastPop.set(category, now); this.notifyStats.delivered++; this.notifyStats.lastDeliveredAt = now; this.notifyStats.lastReason = null; }
    return { popup: !reason, browser: !reason, sound: !reason, category, reason };
  }

  noteError(message: string): void {
    this.errs = [...this.errs, { at: this.deps.now(), message: redact(message).slice(0, 200) }].slice(-MAX_ERRORS);
    this.emit();
  }
  clearErrors(): void { this.errs = []; this.record('system', 'ok', 'Client error counter cleared', ''); }

  /** Idle sign-out: any user input counts as activity. */
  activity(): void { this.idleAt = this.deps.now(); }
  private idleCheck(): void {
    const m = this.cfg.security.idleMinutes;
    if (!m || !this.deps.signedIn()) { this.idleAt = this.deps.now(); return; }
    if (this.deps.now() - this.idleAt >= m * 60_000) {
      this.record('auth', 'ok', 'Signed out after inactivity', `No activity for ${m} minutes (Security › Idle sign-out).`);
      this.idleAt = this.deps.now();
      this.deps.signOut(`idle ${m} min`);
    }
  }

  /* ---------------------------------------------------------------- health checks */
  probes(): { id: string; label: string; path: string; local: boolean }[] {
    return [
      { id: 'api', label: 'Application API', path: '/api/health', local: false },
      { id: 'platform', label: 'Platform status', path: '/api/platform/status', local: false },
      { id: 'policy', label: 'Release policy', path: '/api/release-policy', local: false },
      { id: 'updates', label: 'System updates service', path: '/api/system/updates', local: true },
      { id: 'news', label: 'News intelligence', path: '/api/news/intel/health', local: false },
      { id: 'whatsapp', label: 'WhatsApp integration', path: '/api/wa/status', local: false }
    ];
  }

  async runHealthCheck(trigger: HealthRun['trigger'] = 'manual'): Promise<HealthRun | null> {
    if (this.checking) return null;
    this.checking = true; this.emit();
    const results: ProbeResult[] = [];
    let facts: ServerFacts = { ...this.st.facts };
    try {
      for (const p of this.probes()) {
        const at = this.deps.now();
        if (p.local && this.deps.hosted()) { results.push({ id: p.id, label: p.label, path: p.path, ok: true, status: 0, ms: null, at, detail: 'Not applicable on a hosted deployment (local installation only).', applicable: false }); continue; }
        const t0 = this.deps.now();
        try {
          const r = await this.deps.request(p.path);
          const ms = Math.max(0, this.deps.now() - t0);
          const x = interpret(p.id, r.status, r.data);
          facts = { ...facts, ...x.facts };
          results.push({ id: p.id, label: p.label, path: p.path, ok: r.ok && x.ok, status: r.status, ms, at, detail: redact(x.detail), applicable: true });
        } catch (e) {
          results.push({ id: p.id, label: p.label, path: p.path, ok: false, status: 0, ms: null, at, detail: redact(`Request failed: ${String((e as Error)?.message || e)}`), applicable: true });
        }
      }
      const ok = results.filter(r => r.applicable && r.ok).length, fail = results.filter(r => r.applicable && !r.ok).length;
      const run: HealthRun = { at: this.deps.now(), ok, warn: 0, fail, results, trigger };
      this.st = { ...this.st, lastHealth: run, healthRuns: [...this.st.healthRuns, { at: run.at, ok, warn: 0, fail, trigger }].slice(-20), facts };
      this.persistState();
      this.record('health', fail ? 'warn' : 'ok', `System check (${trigger}): ${ok} responding, ${fail} failing`, results.filter(r => r.applicable && !r.ok).map(r => `${r.label}: ${r.detail}`).join('; '));
      for (const r of results) if (r.applicable && !r.ok && (r.id === 'news' || r.id === 'whatsapp' || r.id === 'updates')) this.record('integration', 'fail', `${r.label} check failed`, `${r.path} → HTTP ${r.status || 'no response'} · ${r.detail}`);
      return run;
    } finally { this.checking = false; this.emit(); }
  }

  /* ---------------------------------------------------------------- restore points */
  createRestorePoint(reason: string): { ok: boolean; error: string | null; point: RestorePoint | null } {
    const at = this.deps.now();
    let paper: string | null = null, intel: unknown = null;
    try { paper = this.deps.paperExport(); } catch { paper = null; }
    try { intel = this.deps.intelRead(); } catch { intel = null; }
    const point: RestorePoint = { id: `RP-${at.toString(36).toUpperCase()}`, at, reason: redact(reason).slice(0, 80), control: this.cfg, paper, intel };
    /* verification: the stored copy must read back identically before it counts */
    const next = [...this.points, point].slice(-this.cfg.automation.backup.keep);
    const text = JSON.stringify(next);
    try {
      this.deps.storage?.setItem(CONTROL_HISTORY_KEY, text);
      const back = this.deps.storage ? this.deps.storage.getItem(CONTROL_HISTORY_KEY) : text;
      if (back !== text) throw new Error('read-back did not match');
    } catch (e) {
      const error = `Restore point not created: ${String((e as Error)?.message || e).slice(0, 100)}`;
      this.st = { ...this.st, lastBackupAt: at, lastBackupResult: 'FAILED', lastBackupError: error }; this.persistState();
      this.record('backup', 'fail', 'Restore point failed', error);
      return { ok: false, error, point: null };
    }
    this.points = next;
    this.st = { ...this.st, lastBackupAt: at, lastBackupResult: 'VERIFIED', lastBackupError: null }; this.persistState();
    this.record('backup', 'ok', `Restore point ${point.id} created and verified`, `${reason} · Control Centre${paper ? ' + scanner/strategy' : ''}${intel ? ' + AI settings' : ''}`);
    void this.copyOffsite(point.id, at, point.reason, this.backupJson(point.control, paper, intel, { id: point.id, at, reason: point.reason }));
    return { ok: true, error: null, point };
  }

  /** Copy the settings as they are now off this browser (after a Save). Resolves with where they went. */
  copyCurrent(reason: string): Promise<OffsiteRecord | null> {
    let paper: string | null = null, intel: unknown = null;
    try { paper = this.deps.paperExport(); } catch { paper = null; }
    try { intel = this.deps.intelRead(); } catch { intel = null; }
    return this.copyOffsite('SAVED', this.deps.now(), redact(reason).slice(0, 80), this.backupJson(this.cfg, paper, intel, null));
  }

  /** Hand one backup to the offsite port (Google Drive through the PC, else a download) and record the outcome. */
  private async copyOffsite(tag: string, at: number, reason: string, text: string): Promise<OffsiteRecord | null> {
    const port = this.deps.offsite;
    if (!port) return null;
    this.offsiteBusy++; this.emit();
    let r: OffsiteResult;
    try { r = await port.save({ tag, at, text }); }
    catch (e) { r = { ok: false, where: 'none', file: null, folder: null, detail: `Backup copy failed: ${String((e as Error)?.message || e).slice(0, 120)}` }; }
    finally { this.offsiteBusy = Math.max(0, this.offsiteBusy - 1); }
    const rec: OffsiteRecord = { ok: r.ok, where: r.where, file: str(r.file, 120), folder: str(r.folder, 400), detail: redact(String(r.detail || '')), at, tag, reason };
    this.st = { ...this.st, lastOffsite: rec }; this.persistState();
    const what = tag === 'SAVED' ? 'Saved settings' : `Restore point ${tag}`;
    if (rec.where === 'drive') this.record('backup', 'ok', `${what} saved to Google Drive`, `${rec.file ?? ''} · ${rec.detail}`);
    else if (rec.where === 'download') this.record('backup', 'warn', `${what} downloaded to this computer (Google Drive not reached)`, `${rec.file ?? ''} · ${rec.detail}`);
    else this.record('backup', 'fail', `${what} not copied off this browser`, rec.detail);
    if (rec.where === 'drive' && this.offsiteState) void this.refreshOffsite();
    this.emit();
    return rec;
  }

  /** Ask the PC server where Google Drive backups go. */
  async refreshOffsite(): Promise<OffsiteStatus | null> {
    const port = this.deps.offsite;
    if (!port) return null;
    let raw: unknown = null;
    try { raw = await port.status(); } catch { raw = null; }
    this.offsiteState = offsiteStatusOf(raw);
    this.offsiteAsked = true;
    this.emit();
    return this.offsiteState;
  }

  /** Choose the Google Drive folder on the PC (null: find it automatically). */
  async chooseOffsiteFolder(folder: string | null): Promise<{ ok: boolean; error: string | null }> {
    const port = this.deps.offsite;
    if (!port) return { ok: false, error: 'Google Drive backups are not available here.' };
    let r: { ok: boolean; error: string | null; status: unknown };
    try { r = await port.setFolder(folder); } catch (e) { r = { ok: false, error: String((e as Error)?.message || e).slice(0, 160), status: null }; }
    if (r.ok) {
      this.offsiteState = offsiteStatusOf(r.status) ?? this.offsiteState; this.offsiteAsked = true;
      this.record('backup', 'ok', folder ? 'Google Drive backup folder chosen' : 'Google Drive backup folder: automatic', this.offsiteState?.folder ?? '');
    } else this.record('backup', 'fail', 'Google Drive backup folder not changed', r.error ?? '');
    this.emit();
    return { ok: r.ok, error: r.error };
  }

  /** Restore a point (the caller asked for confirmation). A safety point of the current state is taken first. */
  restore(id: string): { ok: boolean; errors: string[] } {
    const p = this.points.find(x => x.id === id);
    if (!p) return { ok: false, errors: ['That restore point no longer exists.'] };
    const safety = this.createRestorePoint(`Automatic safety point before restoring ${id}`);
    if (!safety.ok) return { ok: false, errors: [`Restore stopped: the safety point of the current settings could not be created (${safety.error}).`] };
    const errors: string[] = [];
    const r = this.save(p.control, 'restore');
    if (!r.ok) errors.push(...r.errors);
    if (p.paper) { const pr = this.deps.paperRestore(p.paper); if (!pr.ok) errors.push(...pr.errors.map(e => `Scanner/strategy: ${e}`)); }
    if (p.intel) { const ir = this.deps.intelWrite(p.intel); if (!ir.ok && ir.error) errors.push(`AI settings: ${ir.error}`); }
    this.record('restore', errors.length ? 'warn' : 'ok', `Restored ${id}`, errors.length ? errors.join(' ') : 'Control Centre, scanner/strategy (scanner and paper automation stay OFF until switched on) and AI settings restored.');
    return { ok: !errors.length, errors };
  }

  /* ---------------------------------------------------------------- scheduler */
  start(): void {
    if (this.timer !== null) return;
    this.apply();
    if (this.deps.offsite) void this.refreshOffsite();
    const doc = this.deps.doc;
    if (doc) {
      const on = () => this.activity();
      for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) { doc.addEventListener(ev, on, { passive: true }); this.offs.push(() => doc.removeEventListener(ev, on)); }
    }
    this.timer = this.deps.setInterval(() => this.tick(), 30_000);
  }
  stop(): void { if (this.timer !== null) this.deps.clearInterval(this.timer); this.timer = null; for (const off of this.offs.splice(0)) off(); }
  /** Due-job check (every 30 s while the app is open). */
  tick(): void {
    const now = this.deps.now(), c = this.cfg.automation;
    this.idleCheck();
    const h = this.st.lastHealth;
    if (c.healthCheck.enabled && (!h || now - h.at >= c.healthCheck.everyMin * 60_000)) void this.runHealthCheck(h ? 'schedule' : 'startup');
    if (c.backup.enabled && (!this.st.lastBackupAt || now - this.st.lastBackupAt >= c.backup.everyHours * 3_600_000)) this.createRestorePoint('Scheduled restore point');
  }
  nextHealthAt(): number | null { const c = this.cfg.automation.healthCheck; if (!c.enabled) return null; const h = this.st.lastHealth; return h ? h.at + c.everyMin * 60_000 : this.deps.now(); }
  nextBackupAt(): number | null { const c = this.cfg.automation.backup; if (!c.enabled) return null; return this.st.lastBackupAt ? this.st.lastBackupAt + c.everyHours * 3_600_000 : this.deps.now(); }

  /* ---------------------------------------------------------------- export / import */
  exportJson(): string {
    return this.backupJson(this.cfg, this.deps.paperExport(), this.deps.intelRead(), null);
  }
  /** The export format (also the Google Drive backup file). A restore point backup names its point; import ignores it. */
  private backupJson(control: ControlConfig, paper: string | null, intel: unknown, point: { id: string; at: number; reason: string } | null): string {
    return JSON.stringify({
      kind: 'shelricktech-control-centre-export', schema: CONTROL_SCHEMA, exportedAt: new Date(this.deps.now()).toISOString(),
      note: 'Settings only: no passwords, API keys, tokens, positions or trading history.',
      ...(point ? { restorePoint: { id: point.id, createdAt: new Date(point.at).toISOString(), reason: point.reason } } : {}),
      control, paper: safeParse(paper), intel
    }, null, 2);
  }
  /** Parse and validate an export. Returns the parts to stage; nothing is saved here. */
  parseImport(text: string): { ok: boolean; errors: string[]; control: ControlConfig | null; paper: string | null; intel: unknown } {
    if (typeof text !== 'string' || !text.trim() || text.length > 400_000) return { ok: false, errors: ['The file is empty or larger than 400 KB.'], control: null, paper: null, intel: null };
    let doc: unknown;
    try { doc = JSON.parse(text); } catch { return { ok: false, errors: ['The file is not valid JSON.'], control: null, paper: null, intel: null }; }
    if (!isObj(doc) || doc.kind !== 'shelricktech-control-centre-export' || !isObj(doc.control)) return { ok: false, errors: ['This file is not a SHELRICKTECK Control Centre export.'], control: null, paper: null, intel: null };
    if (doc.schema !== CONTROL_SCHEMA) return { ok: false, errors: [`Unsupported export version (${String(doc.schema).slice(0, 40)}).`], control: null, paper: null, intel: null };
    if (/"(password|apiKey|secret|token)"\s*:/i.test(text)) return { ok: false, errors: ['The file contains credential fields; credentials are never imported. Remove them and try again.'], control: null, paper: null, intel: null };
    const s = sanitizeControl(doc.control, SECTIONS_FOR_STARTUP, this.deps.now());
    const errors = s.repaired.length ? [`These values are invalid and were not imported: ${s.repaired.map(labelOf).join(', ')}.`] : [];
    return { ok: true, errors, control: s.config, paper: isObj(doc.paper) ? JSON.stringify(doc.paper) : null, intel: isObj(doc.intel) ? doc.intel : null };
  }
  dispose(): void { this.stop(); this.listeners.clear(); }
}

function safeParse(t: string | null): unknown { if (!t) return null; try { return JSON.parse(t); } catch { return null; } }

function offsiteRecord(v: unknown): OffsiteRecord | null {
  if (!isObj(v) || typeof v.at !== 'number' || !['drive', 'download', 'none'].includes(String(v.where))) return null;
  return { ok: v.ok === true, where: v.where as OffsiteRecord['where'], file: str(v.file, 120), folder: str(v.folder, 400), detail: str(v.detail, 300) ?? '', at: v.at, tag: str(v.tag, 24) ?? '', reason: str(v.reason, 80) ?? '' };
}
/** Reduce the PC server's Drive report to what the page shows. */
export function offsiteStatusOf(v: unknown): OffsiteStatus | null {
  if (!isObj(v) || v.schema !== 'shelricktech-drive-backup-v1') return null;
  const src = v.source === 'setting' || v.source === 'env' || v.source === 'auto' ? v.source : null;
  const l = isObj(v.latest) ? v.latest : null;
  return {
    available: v.available === true, hosted: v.hosted === true, source: src, folder: str(v.folder, 400), ready: v.ready === true, exists: v.exists === true,
    looksLikeDrive: v.looksLikeDrive === true, files: typeof v.files === 'number' ? v.files : 0,
    latest: l && typeof l.name === 'string' ? { name: str(l.name, 120) ?? '', bytes: typeof l.bytes === 'number' ? l.bytes : null, at: str(l.at, 40) } : null,
    keep: typeof v.keep === 'number' ? v.keep : null, reason: str(v.reason, 300)
  };
}

/** Map a notify() call to a category. */
export function categoryOf(o: { kind?: string; tag?: string; source?: string; title?: string }): NotifyCategory {
  const tag = String(o.tag || '').toLowerCase(), src = String(o.source || '').toLowerCase(), title = String(o.title || '').toLowerCase();
  if (o.kind === 'err' || /error|fail/.test(title)) return 'error';
  if (/update/.test(tag) || /update/.test(title)) return 'update';
  if (/backup|restore/.test(tag) || /backup|restore point/.test(title)) return 'backup';
  if (/alert|price|move|watch/.test(tag) || /price alert|crossed|moved/.test(title)) return 'market';
  if (/signal|sniper|paper|scan/.test(tag) || /signal|sniper|paper/.test(src) || /signal|sniper/.test(title)) return 'signal';
  return 'system';
}

/** Reduce a probe response to non-secret facts and a one-line detail. */
export function interpret(id: string, status: number, data: unknown): { ok: boolean; detail: string; facts: Partial<ServerFacts> } {
  const d = isObj(data) ? data : {};
  if (status === 401) return { ok: false, detail: 'HTTP 401 — this browser has no API session (sign-in or local session required).', facts: {} };
  if (status === 403) return { ok: false, detail: 'HTTP 403 — refused (origin or permission).', facts: {} };
  if (status === 404) return { ok: false, detail: 'HTTP 404 — not provided by this deployment.', facts: {} };
  if (status < 200 || status >= 300) return { ok: false, detail: `HTTP ${status || 'no response'}${str(d.error) ? ` · ${str(d.error, 80)}` : ''}`, facts: {} };
  if (id === 'api') {
    const rel = isObj(d.release) ? d.release : {};
    const eng = isObj(d.engines) ? Object.fromEntries(Object.entries(d.engines).map(([k, v]) => [k, v === true])) : null;
    const facts: Partial<ServerFacts> = { release: { version: str(rel.version, 40), sha: sha(rel.sha) ?? sha(rel.git), buildId: str(rel.buildId, 60) ?? str(rel.id, 60), builtAt: str(rel.builtAt, 40) }, engines: eng, symbols: typeof d.symbols === 'number' ? d.symbols : null };
    return { ok: d.ok === true, detail: `${d.ok === true ? 'Responding' : 'Responded without ok'} · runtime ${str(d.runtime, 30) ?? 'unknown'} · ${typeof d.symbols === 'number' ? d.symbols : 'N/A'} feed symbols`, facts };
  }
  if (id === 'platform') {
    const rel = isObj(d.release) ? d.release : {};
    const ex = isObj(d.execution) ? d.execution : {};
    return { ok: d.authority === 'READ_ONLY_DIAGNOSTICS', detail: `Read-only diagnostics · runtime ${str(d.runtime, 30) ?? 'unknown'} · execution ${ex.available === true ? 'AVAILABLE' : 'not available'}`, facts: { executionAvailable: ex.available === true, ...(isObj(d.release) ? { release: { version: str(rel.version, 40), sha: sha(rel.sha) ?? sha(rel.git), buildId: str(rel.buildId, 60) ?? str(rel.id, 60), builtAt: str(rel.builtAt, 40) } } : {}) } };
  }
  if (id === 'policy') return { ok: true, detail: `Policy ${str(d.code, 40) ?? 'unknown'} · execution ${d.executionAvailable === true ? 'available' : 'disabled'}`, facts: { releaseCode: str(d.code, 40), executionAvailable: d.executionAvailable === true } };
  if (id === 'whatsapp') return { ok: true, detail: d.configured === true ? 'Configured on the server' : 'Not configured (optional)', facts: { whatsapp: { configured: d.configured === true } } };
  if (id === 'news') return { ok: d.ok !== false, detail: str(d.status, 60) ?? (d.ok === false ? 'Reported a problem' : 'Responding'), facts: {} };
  if (id === 'updates') {
    const s = isObj(d.state) ? d.state : {}, set = isObj(d.settings) ? d.settings : {}, inst = isObj(d.installed) ? d.installed : {};
    const lc = isObj(s.lastCheck) ? s.lastCheck : {}, cand = isObj(lc.candidate) ? lc.candidate : {}, li = isObj(s.lastInstall) ? s.lastInstall : {}, lb = isObj(s.lastBackup) ? s.lastBackup : {}, rb = isObj(s.rollback) ? s.rollback : {};
    const hist = isObj(d.history) && Array.isArray(d.history.entries) ? (d.history.entries as unknown[]).filter(isObj).slice(-30).map(e => ({ at: str(e.at, 40) ?? '', event: str(e.event, 60) ?? '', status: str(e.status, 40) ?? '', detail: redact(str(e.detail, 200) ?? str(e.error, 200) ?? '') })) : [];
    return {
      ok: true,
      detail: d.available === true ? `Available · last check ${str(s.lastCheckAt, 30) ?? 'never'}` : `Not available: ${str(d.reason, 100) ?? 'unknown reason'}`,
      facts: { updates: {
        available: d.available === true, reason: str(d.reason, 160), installedSha: sha(inst.sha), installedVersion: str(inst.version, 40), candidateSha: sha(cand.sha),
        lastCheckAt: str(s.lastCheckAt, 40), lastCheckStatus: str(lc.status, 40), lastCheckError: str(lc.error, 160), lastInstallStatus: str(li.status, 40), lastInstallAt: str(li.at, 40),
        lastBackupAt: str(lb.at, 40), lastBackupVerified: typeof lb.verified === 'boolean' ? lb.verified : null, rollbackAvailable: typeof rb.available === 'boolean' ? rb.available : null,
        backups: typeof d.backups === 'number' ? d.backups : null, autoCheck: typeof set.autoCheck === 'boolean' ? set.autoCheck : null, autoInstall: typeof set.autoInstall === 'boolean' ? set.autoInstall : null,
        schedule: str(set.schedule, 40), history: hist
      } }
    };
  }
  return { ok: true, detail: 'Responding', facts: {} };
}

export { defaultControl };
