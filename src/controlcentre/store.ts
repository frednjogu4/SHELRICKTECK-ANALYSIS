/*
 * Settings & Control Centre — screen state.
 *
 * One draft spans every section: edits to the Control Centre settings, the
 * paper scanner / signal / strategy configuration (ScStore in draft mode), the
 * AI Market Intelligence settings and the Chart Desk workspace are validated as
 * they are made, previewed as a list of pending changes, and only written when
 * the user presses Save. Cancel discards them. Every save first takes a verified
 * restore point, so "Restore previous" can always undo it.
 */
import { sanitizeConfig, type CentreConfig } from '../paper/config.ts';
import { DEFAULT_INTEL_SETTINGS, sanitizeSettings, type IntelSettings } from '../intel/settings.ts';
import type { ScStore, ScPending } from '../settingscentre/store.ts';
import type { ScSnap } from '../settingscentre/store.ts';
import type { PaperQuote } from '../paper/types.ts';
import { controlErrors, defaultControl, diffControl, labelOf, type ControlConfig } from './config.ts';
import type { ChartPort, ChartPrefs, IntelPort } from './adapters.ts';
import { chartPrefsErrors } from './adapters.ts';
import { SECTIONS_FOR_STARTUP, type AuditEntry, type ControlRuntime, type HealthRun, type NotifyStats, type OffsiteStatus, type RestorePoint, type RuntimeState } from './runtime.ts';
import { CC_SECTION_IDS, type CcSection } from './sections.ts';

export interface CcSession { readonly signedIn: boolean; readonly name: string | null; readonly mode: string; readonly broker: string }
export interface CcCredential { readonly name: string; readonly present: boolean; readonly where: string }
export interface CcFeed { readonly status: string; readonly lastTickAt: number }

export interface CcDeps {
  readonly runtime: ControlRuntime;
  readonly paper: ScStore | null;
  readonly intel: IntelPort | null;
  readonly chart: ChartPort | null;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  setTimeout(fn: () => void, ms: number): unknown;
  hosted(): boolean;
  session(): CcSession;
  sessionLog(): readonly { readonly t: number; readonly kind: string; readonly text: string }[];
  signOut(): void;
  go(view: string): void;
  openUpdates(): void;
  browserPermission(): string;
  requestPermission(): Promise<string>;
  /** Deliver a test notification through the app's notification centre (same path as real events). */
  testNotify(title: string, body: string): void;
  credentials(): readonly CcCredential[];
  cloudStatus(): string;
  mt5Ready(): boolean;
  feed(): CcFeed;
  quote(symbol: string): PaperQuote | null;
  download(name: string, text: string, type: string): void;
  /** Resolve a legacy settings card by id or data-cc-host; and the hidden parking container. */
  host(id: string): HTMLElement | null;
  park(): HTMLElement | null;
  confirm(text: string): boolean;
}

export interface PendingChange { readonly area: 'Control Centre' | 'Scanner & strategy' | 'AI Market Intelligence' | 'Chart Desk'; readonly label: string; readonly before: string; readonly after: string }
export interface CcFlash { readonly id: number; readonly tone: 'good' | 'warn' | 'bad'; readonly text: string }

export interface CcSnap {
  readonly v: number;
  readonly now: number;
  readonly section: CcSection;
  readonly query: string;
  readonly control: ControlConfig;
  readonly saved: ControlConfig;
  readonly intel: IntelSettings | null;
  readonly chart: ChartPrefs | null;
  readonly paper: ScSnap | null;
  readonly pending: readonly PendingChange[];
  readonly flash: CcFlash | null;
  readonly runtime: RuntimeState;
  readonly audit: readonly AuditEntry[];
  readonly points: readonly RestorePoint[];
  readonly notifyStats: NotifyStats;
  readonly errors: readonly { readonly at: number; readonly message: string }[];
  readonly checking: boolean;
  readonly loadNote: string | null;
  readonly auditVerified: boolean;
  /** Google Drive copy of the backups: the PC server's report on its folder, and whether copies are in flight. */
  readonly offsite: { readonly enabled: boolean; readonly checked: boolean; readonly status: OffsiteStatus | null; readonly pending: number };
}

const show = (v: unknown): string => (Array.isArray(v) ? v.join(', ') || '(none)' : String(v));

/** Display a flattened JSON value without the string quotes. */
const unq = (v: string): string => (/^"[^"]*"$/.test(v) ? v.slice(1, -1) : v);

export class CcStore {
  readonly deps: CcDeps;
  private section: CcSection;
  private query = '';
  private controlDraft: ControlConfig | null = null;
  private intelDraft: Partial<IntelSettings> = {};
  private chartDraft: ChartPrefs | null = null;
  private flashMsg: CcFlash | null = null;
  private flashSeq = 0;
  private v = 0;
  private snap: CcSnap | null = null;
  private clock: unknown = null;
  private readonly listeners = new Set<() => void>();
  private readonly offs: (() => void)[] = [];

  constructor(deps: CcDeps) {
    this.deps = deps;
    const start = deps.runtime.get().general.startupSection;
    this.section = (CC_SECTION_IDS as readonly string[]).includes(start) ? start as CcSection : 'overview';
    this.offs.push(deps.runtime.subscribe(() => this.emit()));
    if (deps.paper) this.offs.push(deps.paper.subscribe(() => this.emit()));
  }
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): CcSnap => { if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { this.v++; this.snap = null; for (const fn of this.listeners) fn(); }

  /** While the view is shown: 1-second clock for relative times; status refresh at the configured interval. */
  start(): void {
    if (this.clock !== null) return;
    let ticks = 0;
    this.clock = this.deps.setInterval(() => {
      ticks++;
      const r = this.deps.runtime, every = r.get().general.refreshSec;
      const last = r.state().lastHealth?.at ?? 0;
      if (ticks % 5 === 0 && this.deps.now() - last >= every * 1000 && !r.isChecking()) void r.runHealthCheck('schedule');
      this.emit();
    }, 1000);
    this.deps.paper?.start();
    this.emit();
  }
  stop(): void { if (this.clock !== null) this.deps.clearInterval(this.clock); this.clock = null; this.deps.paper?.stop(); }
  dispose(): void { this.stop(); for (const off of this.offs.splice(0)) off(); this.listeners.clear(); }

  /* ---------------------------------------------------------------- navigation */
  setSection(s: CcSection): void { if (s === this.section) return; this.section = s; this.emit(); }
  setQuery(q: string): void { this.query = String(q).slice(0, 80); this.emit(); }
  flash(text: string, tone: CcFlash['tone'] = 'good'): void {
    const id = ++this.flashSeq;
    this.flashMsg = { id, tone, text: String(text).slice(0, 600) };
    this.emit();
    this.deps.setTimeout(() => { if (this.flashMsg?.id === id) { this.flashMsg = null; this.emit(); } }, 6500);
  }
  dismissFlash(): void { this.flashMsg = null; this.emit(); }

  /* ---------------------------------------------------------------- drafting */
  control(): ControlConfig { return this.controlDraft ?? this.deps.runtime.get(); }
  /** Stage a Control Centre change after strict validation; invalid values are refused. */
  editControl(mutate: (c: ControlConfig) => ControlConfig, what: string): boolean {
    const next = mutate(this.control());
    const errors = controlErrors(next, SECTIONS_FOR_STARTUP);
    if (errors.length) { this.flash(`${what} not accepted: ${errors.join(' ')}`, 'bad'); return false; }
    this.controlDraft = diffControl(this.deps.runtime.get(), next).length ? next : null;
    this.emit();
    return true;
  }
  intel(): IntelSettings | null { const p = this.deps.intel; if (!p) return null; try { return sanitizeSettings({ ...p.read(), ...this.intelDraft }); } catch { return null; } }
  editIntel(patch: Partial<IntelSettings>): void {
    const p = this.deps.intel; if (!p) return;
    const cur = p.read();
    const merged = { ...this.intelDraft, ...patch };
    const next = sanitizeSettings({ ...cur, ...merged });
    const kept: Partial<IntelSettings> = {};
    for (const k of Object.keys(merged) as (keyof IntelSettings)[]) {
      if (show(next[k]) !== show((merged as Record<string, unknown>)[k])) { this.flash(`AI setting "${k}" is not an allowed value.`, 'bad'); return; }
      if (show(next[k]) !== show(cur[k])) (kept as Record<string, unknown>)[k] = next[k];
    }
    this.intelDraft = kept;
    this.emit();
  }
  chart(): ChartPrefs | null { return this.chartDraft ?? this.deps.chart?.read() ?? null; }
  editChart(mutate: (p: ChartPrefs) => ChartPrefs): void {
    const cur = this.chart(); if (!cur) return;
    const next = mutate(cur);
    const errors = chartPrefsErrors(next);
    if (errors.length) { this.flash(errors.join(' '), 'bad'); return; }
    const base = this.deps.chart?.read() ?? null;
    this.chartDraft = base && JSON.stringify({ ...base, drawings: null, live: false }) === JSON.stringify({ ...next, drawings: null, live: false }) ? null : next;
    this.emit();
  }

  pending(): PendingChange[] {
    const out: PendingChange[] = [];
    for (const c of diffControl(this.deps.runtime.get(), this.control())) out.push({ area: 'Control Centre', label: labelOf(c.path), before: unq(c.before), after: unq(c.after) });
    for (const c of (this.deps.paper?.pending() ?? []) as ScPending[]) out.push({ area: 'Scanner & strategy', label: c.path.replace(/\./g, ' › '), before: c.before, after: c.after });
    const ip = this.deps.intel;
    if (ip) { const cur = ip.read(); for (const k of Object.keys(this.intelDraft) as (keyof IntelSettings)[]) out.push({ area: 'AI Market Intelligence', label: String(k), before: show(cur[k]), after: show(this.intelDraft[k]) }); }
    const base = this.deps.chart?.read() ?? null;
    if (this.chartDraft && base) {
      const d = this.chartDraft;
      const pairs: [string, unknown, unknown][] = [['Layout', base.grid, d.grid], ['Chart type', base.chartType, d.chartType], ['Volume', base.showVolume, d.showVolume], ['Timeframe', base.tf, d.tf],
        ['Panels', JSON.stringify(base.ui), JSON.stringify(d.ui)], ['Sync', JSON.stringify(base.sync), JSON.stringify(d.sync)],
        ['Indicator visibility', base.indicators.map(i => `${i.kind}:${i.visible ? 'on' : 'off'}`).join(' '), d.indicators.map(i => `${i.kind}:${i.visible ? 'on' : 'off'}`).join(' ')]];
      for (const [label, a, b] of pairs) if (String(a) !== String(b)) out.push({ area: 'Chart Desk', label, before: String(a), after: String(b) });
    }
    return out;
  }
  dirty(): boolean { return this.pending().length > 0; }

  /** Save every staged change (after a verified restore point). */
  save(): boolean {
    const pend = this.pending();
    if (!pend.length) { this.flash('Nothing to save.', 'warn'); return true; }
    const rp = this.deps.runtime.createRestorePoint(`Before saving ${pend.length} change(s)`);
    if (!rp.ok) { this.flash(`Not saved: ${rp.error ?? 'the restore point could not be verified'}. Your changes are still pending.`, 'bad'); return false; }
    const errors: string[] = [];
    let saved = 0;
    if (this.controlDraft) { const r = this.deps.runtime.save(this.controlDraft, 'user'); if (r.ok) { saved += r.changes.length; this.controlDraft = null; } else errors.push(...r.errors); }
    if (this.deps.paper?.dirty()) { const r = this.deps.paper.commitDraft(); if (r.ok) saved += r.changed; else errors.push(...r.errors.map(e => `Scanner & strategy: ${e}`)); }
    if (Object.keys(this.intelDraft).length && this.deps.intel) {
      const n = Object.keys(this.intelDraft).length;
      const r = this.deps.intel.write(this.intelDraft);
      if (r.ok) { saved += n; this.deps.runtime.record('settings', 'ok', `${n} AI Market Intelligence setting(s) saved`, Object.entries(this.intelDraft).map(([k, v]) => `${k} → ${show(v)}`).join('; ')); this.intelDraft = {}; }
      else errors.push(r.error ?? 'AI settings not saved.');
    }
    if (this.chartDraft && this.deps.chart) {
      const r = this.deps.chart.write(this.chartDraft);
      if (r.ok) { saved++; this.deps.runtime.record('settings', 'ok', 'Chart Desk workspace preferences saved', pend.filter(p => p.area === 'Chart Desk').map(p => `${p.label}: ${p.before} → ${p.after}`).join('; ')); this.chartDraft = null; }
      else errors.push(r.error ?? 'Chart preferences not saved.');
    }
    if (errors.length) { this.deps.runtime.record('settings', 'fail', 'Some settings were not saved', errors.join(' ')); this.flash(`Saved ${saved}; not saved: ${errors.join(' ')}`, 'bad'); this.emit(); return false; }
    this.flash(`Saved ${pend.length} change(s). Restore point ${rp.point?.id ?? ''} holds the previous configuration.`);
    /* The settings just saved go to Google Drive too (or are downloaded when Drive cannot be reached). */
    void this.deps.runtime.copyCurrent(`After saving ${pend.length} change(s)`);
    this.emit();
    return true;
  }
  cancel(): void {
    const n = this.pending().length;
    this.controlDraft = null; this.intelDraft = {}; this.chartDraft = null; this.deps.paper?.discardDraft();
    this.flash(n ? `Discarded ${n} unsaved change(s).` : 'No unsaved changes.', n ? 'good' : 'warn');
  }

  /** Which settings a section reset stages (defaults are staged, not saved). */
  resettable(s: CcSection): boolean { return RESET_MAP[s] !== undefined; }
  resetSection(s: CcSection): void {
    const r = RESET_MAP[s];
    if (!r) return;
    const d = defaultControl(this.deps.now());
    if (r.control.length) this.editControl(c => { let n: ControlConfig = c; for (const k of r.control) n = { ...n, [k]: d[k] }; return n; }, 'Reset');
    if (r.paper.length && this.deps.paper) this.deps.paper.resetSections(r.paper, 'Reset');
    if (r.intel) this.editIntel({ ...DEFAULT_INTEL_SETTINGS });
    this.flash('Defaults staged for this section. Review the pending changes, then Save or Cancel.', 'warn');
  }

  /** The newest automatic pre-save restore point. */
  previousPoint(): RestorePoint | null { const p = [...this.deps.runtime.restorePoints()].reverse().find(x => x.reason.startsWith('Before saving')); return p ?? null; }
  restorePoint(id: string): void {
    if (this.dirty()) { this.flash('Save or cancel the pending changes before restoring.', 'warn'); return; }
    const r = this.deps.runtime.restore(id);
    this.controlDraft = null; this.intelDraft = {}; this.chartDraft = null; this.deps.paper?.discardDraft();
    this.flash(r.ok ? `Restored ${id}. A safety point of the replaced settings was taken first.` : `Restore finished with problems: ${r.errors.join(' ')}`, r.ok ? 'good' : 'bad');
  }
  createPoint(): void { const r = this.deps.runtime.createRestorePoint('Manual restore point'); this.flash(r.ok ? `Restore point ${r.point?.id} created and verified.` : r.error ?? 'Restore point failed.', r.ok ? 'good' : 'bad'); }

  /** Ask the PC again where Google Drive backups go. */
  async checkDrive(): Promise<void> {
    const st = await this.deps.runtime.refreshOffsite();
    if (!this.deps.runtime.offsiteAvailable()) return;
    this.flash(st?.ready ? `Google Drive folder ready: ${st.folder}` : st?.reason ?? 'The PC app could not be asked about Google Drive; backups are downloaded to this computer.', st?.ready ? 'good' : 'warn');
  }
  /** Choose the Google Drive folder on the PC (empty: find Google Drive automatically). */
  async chooseDriveFolder(folder: string): Promise<boolean> {
    const f = String(folder || '').trim();
    const r = await this.deps.runtime.chooseOffsiteFolder(f ? f : null);
    this.flash(r.ok ? (f ? `Backups now go to ${this.deps.runtime.offsiteStatus()?.folder ?? f}.` : 'Google Drive is found automatically again.') : `Folder not changed: ${r.error ?? 'unknown error'}`, r.ok ? 'good' : 'bad');
    return r.ok;
  }
  /** Copy the current settings to Google Drive now (or download them when Drive cannot be reached). */
  async backupNow(): Promise<void> {
    const r = await this.deps.runtime.copyCurrent('Backup now');
    if (!r) { this.flash('Google Drive backups are not available here.', 'warn'); return; }
    this.flash(r.where === 'drive' ? `Saved to Google Drive: ${r.file ?? ''}` : r.where === 'download' ? `Google Drive not reached; downloaded ${r.file ?? 'the backup'} to this computer.` : r.detail, r.where === 'drive' ? 'good' : r.where === 'download' ? 'warn' : 'bad');
  }
  exportAll(): void {
    const text = this.deps.runtime.exportJson();
    this.deps.download(`shelricktech-settings-${new Date(this.deps.now()).toISOString().slice(0, 10)}.json`, text, 'application/json');
    this.deps.runtime.record('backup', 'ok', 'Settings exported', 'Control Centre, scanner/strategy and AI settings (no credentials).');
    this.flash('Settings exported (no passwords, keys or trading history).');
  }
  /** Validate an export and stage it; the user reviews and saves. */
  importAll(text: string): void {
    const r = this.deps.runtime.parseImport(text);
    if (!r.ok || !r.control) { this.deps.runtime.record('import', 'fail', 'Import rejected', r.errors.join(' ')); this.flash(`Import rejected: ${r.errors.join(' ')}`, 'bad'); return; }
    const control = r.control;
    this.editControl(() => control, 'Import');
    if (r.paper && this.deps.paper) {
      try {
        const doc = JSON.parse(r.paper) as { config?: unknown };
        const paper = this.deps.paper;
        const s = sanitizeConfig(doc.config, x => paper.hub.inst(x) !== null, this.deps.now());
        paper.save((cur: CentreConfig) => ({ ...s.config, scanner: { ...s.config.scanner, enabled: false }, automation: { ...s.config.automation, enabled: false, emergency: cur.automation.emergency } }), 'Imported scanner & strategy settings');
      } catch { this.flash('The scanner/strategy part of the file could not be read and was skipped.', 'warn'); }
    }
    if (r.intel) this.editIntel({ ...sanitizeSettings(r.intel) });
    this.deps.runtime.record('import', r.errors.length ? 'warn' : 'ok', 'Import validated and staged', r.errors.join(' ') || 'Review the pending changes and Save to apply.');
    this.flash(`Import validated and staged: ${this.pending().length} pending change(s). Review, then Save or Cancel.${r.errors.length ? ` ${r.errors.join(' ')}` : ''}`, r.errors.length ? 'warn' : 'good');
  }

  async testNotification(): Promise<void> {
    this.deps.testNotify('Test notification', 'Settings & Control Centre test — delivered through the notification centre.');
    this.deps.runtime.record('notification', 'ok', 'Test notification sent', `Browser permission: ${this.deps.browserPermission()}`);
    const st = this.deps.runtime.notifyStats;
    this.flash(st.lastReason ? `Test recorded in the notification centre; the pop-up was held back (${st.lastReason}).` : 'Test notification delivered to the notification centre.', st.lastReason ? 'warn' : 'good');
  }
  async enableBrowser(): Promise<void> {
    const p = await this.deps.requestPermission();
    this.deps.runtime.record('notification', p === 'granted' ? 'ok' : 'warn', 'Browser notification permission', p);
    this.flash(p === 'granted' ? 'Browser notifications allowed.' : `Browser notifications: ${p}.`, p === 'granted' ? 'good' : 'warn');
  }
  async runCheck(): Promise<HealthRun | null> {
    const r = await this.deps.runtime.runHealthCheck('manual');
    if (r) this.flash(`System check finished: ${r.ok} responding, ${r.fail} failing.`, r.fail ? 'warn' : 'good');
    return r;
  }

  private build(): CcSnap {
    const r = this.deps.runtime;
    return {
      v: this.v, now: this.deps.now(), section: this.section, query: this.query, control: this.control(), saved: r.get(),
      intel: this.intel(), chart: this.chart(), paper: this.deps.paper?.getSnapshot() ?? null, pending: this.pending(), flash: this.flashMsg,
      runtime: r.state(), audit: r.auditTrail(), points: r.restorePoints(), notifyStats: { ...r.notifyStats }, errors: r.clientErrors(), checking: r.isChecking(),
      loadNote: [r.loadNote, this.deps.paper?.getSnapshot().loadNote ?? null].filter(Boolean).join(' ') || null, auditVerified: r.auditVerified,
      offsite: { enabled: r.offsiteAvailable(), checked: r.offsiteChecked(), status: r.offsiteStatus(), pending: r.offsitePending() }
    };
  }
}

const RESET_MAP: Partial<Record<CcSection, { control: (keyof ControlConfig)[]; paper: (keyof CentreConfig)[]; intel: boolean }>> = {
  general: { control: ['general'], paper: ['general'], intel: false },
  appearance: { control: ['appearance'], paper: [], intel: false },
  marketData: { control: [], paper: ['marketData'], intel: false },
  scanner: { control: [], paper: ['scanner'], intel: false },
  ai: { control: [], paper: [], intel: true },
  strategy: { control: [], paper: ['strategy', 'indicators', 'confidence'], intel: false },
  signals: { control: ['signals'], paper: ['timeframes'], intel: false },
  risk: { control: ['risk'], paper: ['sltp', 'targets'], intel: false },
  notifications: { control: ['notifications'], paper: ['notifications'], intel: false },
  automation: { control: ['automation'], paper: [], intel: false },
  security: { control: ['security'], paper: [], intel: false },
  logs: { control: ['logs'], paper: [], intel: false }
};
