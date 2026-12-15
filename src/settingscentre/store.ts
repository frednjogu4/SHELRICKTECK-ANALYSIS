/*
 * Settings & Automation Centre — screen state over the paper hub (settings,
 * scanner / paper automation, paper ledger). Simulation only.
 */
import type { PaperHub } from '../paper/hub.ts';
import type { CentreConfig } from '../paper/config.ts';
import type { AutomationStatus, ScanRow } from '../paper/automation.ts';
import type { Snapshot } from '../paper/ledger.ts';

export const SC_SECTIONS = [
  ['general', 'General'], ['marketData', 'Market data'], ['scanner', 'Scanner'], ['mtf', 'MTF signals'], ['indicators', 'Indicators'],
  ['confidence', 'Confidence'], ['strategy', 'Strategy'], ['automation', 'Paper automation'], ['sltp', 'Stop loss / take profit'], ['targets', 'Profit targets'],
  ['notifications', 'Notifications'], ['monitoring', 'Monitoring'], ['security', 'Security'], ['history', 'Automation history'], ['backup', 'Backup / restore']
] as const;
export type ScSection = typeof SC_SECTIONS[number][0];

export interface ScSnap {
  readonly version: number;
  readonly cfg: CentreConfig;
  readonly status: AutomationStatus;
  readonly rows: readonly ScanRow[];
  readonly ledger: Snapshot;
  readonly section: ScSection;
  readonly focus: string | null;
  readonly now: number;
  readonly loadNote: string | null;
  readonly auditVerified: boolean;
  readonly flash: { readonly id: number; readonly tone: 'good' | 'warn' | 'bad'; readonly text: string } | null;
}

export interface ScDeps {
  readonly hub: PaperHub;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

export class ScStore {
  readonly hub: PaperHub;
  private section: ScSection = 'monitoring';
  private focus: string | null = null;
  private version = 0;
  private snap: ScSnap | null = null;
  private flashMsg: ScSnap['flash'] = null;
  private flashSeq = 0;
  private clock: unknown = null;
  private readonly listeners = new Set<() => void>();
  private readonly offs: (() => void)[] = [];
  private readonly deps: ScDeps;
  constructor(deps: ScDeps) {
    this.deps = deps; this.hub = deps.hub;
    this.offs.push(this.hub.settings.subscribe(() => this.emit()));
    this.offs.push(this.hub.automation.subscribe(() => this.emit()));
    this.offs.push(this.hub.ledger.subscribe(() => this.emit()));
  }
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): ScSnap => { if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { this.version++; this.snap = null; for (const fn of this.listeners) fn(); }
  /** While shown: a 1-second clock for "ago" labels (no data requests). */
  start(): void { if (this.clock === null) this.clock = this.deps.setInterval(() => this.emit(), 1000); this.emit(); }
  stop(): void { if (this.clock !== null) this.deps.clearInterval(this.clock); this.clock = null; }
  dispose(): void { this.stop(); for (const off of this.offs.splice(0)) off(); this.listeners.clear(); }

  setSection(s: ScSection): void { this.section = s; this.emit(); }
  setFocus(symbol: string | null): void { this.focus = symbol; this.emit(); }
  flash(text: string, tone: 'good' | 'warn' | 'bad' = 'good'): void {
    const id = ++this.flashSeq;
    this.flashMsg = { id, tone, text: String(text).slice(0, 400) };
    this.emit();
    this.deps.setTimeout(() => { if (this.flashMsg?.id === id) { this.flashMsg = null; this.emit(); } }, 5600);
  }
  /** Validated save; plain-sentence errors on refusal. */
  save(mutate: (c: CentreConfig) => CentreConfig, what = 'Setting'): boolean {
    const r = this.hub.settings.update(mutate, 'user');
    if (!r.ok) { this.flash(r.errors.join(' '), 'bad'); return false; }
    if (r.changes.length) this.flash(`${what} saved · recorded in the audit trail.`);
    return true;
  }
  scanNow(): void {
    const c = this.hub.config();
    if (!c.scanner.enabled) { this.flash('Enable the scanner first.', 'warn'); return; }
    if (c.automation.emergency.active) { this.flash('The emergency stop is active: scanning is halted.', 'bad'); return; }
    this.hub.automation.scan(); this.flash('Scan started within the request budget.');
  }
  emergencyStop(reason: string): void {
    const r = this.hub.automation.emergencyStop(reason || 'Emergency stop from the Settings & Automation Centre');
    this.flash(`EMERGENCY STOP active: scanning and paper entries halted · ${r.closed} automated paper position(s) ended${r.kept ? ` · ${r.kept} kept (no verified quote): ${r.errors.join(' ')}` : ''}.`, r.kept ? 'warn' : 'good');
  }
  clearEmergency(): void {
    const r = this.hub.automation.clearEmergency();
    this.flash(r.ok ? 'Emergency stop cleared. Paper automation stays OFF until you switch it on.' : r.errors.join(' '), r.ok ? 'good' : 'bad');
  }
  private build(): ScSnap {
    return {
      version: this.version, cfg: this.hub.config(), status: this.hub.automation.status(), rows: this.hub.automation.rowsList(), ledger: this.hub.ledger.getSnapshot(),
      section: this.section, focus: this.focus, now: this.deps.now(), loadNote: this.hub.settings.loadNote, auditVerified: this.hub.settings.auditVerified(), flash: this.flashMsg
    };
  }
}
