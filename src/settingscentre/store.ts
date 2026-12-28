/*
 * Settings & Automation Centre — screen state over the paper hub (settings,
 * scanner / paper automation, paper ledger). Simulation only.
 */
import type { PaperHub } from '../paper/hub.ts';
import { configErrors, defaultConfig, diffConfig, type CentreConfig } from '../paper/config.ts';
import type { AutomationStatus, ScanRow } from '../paper/automation.ts';
import type { Snapshot } from '../paper/ledger.ts';

export const SC_SECTIONS = [
  ['general', 'General'], ['marketData', 'Market data'], ['scanner', 'Scanner'], ['mtf', 'MTF signals'], ['indicators', 'Indicators'],
  ['confidence', 'Confidence'], ['strategy', 'Strategy'], ['automation', 'Paper automation'], ['sltp', 'Stop loss / take profit'], ['targets', 'Profit targets'],
  ['notifications', 'Notifications'], ['monitoring', 'Monitoring'], ['security', 'Security'], ['riskLimits', 'Risk limits'], ['history', 'Automation history'], ['backup', 'Backup / restore']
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

/** One staged (not yet saved) change, as shown in the preview before Save. */
export interface ScPending { readonly path: string; readonly before: string; readonly after: string }

type Path = readonly string[];
function setPath(o: unknown, p: Path, val: unknown): unknown {
  if (!p.length) return val;
  const [k, ...rest] = p as [string, ...string[]];
  const cur = o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined;
  return { ...(o as object), [k]: setPath(cur, rest, val) };
}

export class ScStore {
  readonly hub: PaperHub;
  /** Draft mode (Settings & Control Centre): edits are validated and staged; nothing is saved until commitDraft(). */
  readonly draftMode: boolean;
  private draft: CentreConfig | null = null;
  private draftBase: CentreConfig | null = null;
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
  constructor(deps: ScDeps, opts: { readonly draft?: boolean } = {}) {
    this.deps = deps; this.hub = deps.hub; this.draftMode = opts.draft === true;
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
    if (this.draftMode) return this.stage(mutate, what);
    const r = this.hub.settings.update(mutate, 'user');
    if (!r.ok) { this.flash(r.errors.join(' '), 'bad'); return false; }
    if (r.changes.length) this.flash(`${what} saved · recorded in the audit trail.`);
    return true;
  }
  private known = (s: string): boolean => this.hub.inst(s) !== null;
  /** Draft mode: validate the proposed configuration; invalid values are refused, valid ones are staged. */
  private stage(mutate: (c: CentreConfig) => CentreConfig, what: string): boolean {
    const base = this.draft ?? this.hub.config();
    const next = mutate(base);
    const errors = configErrors(next, this.known);
    if (errors.length) { this.flash(`${what} not accepted: ${errors.join(' ')}`, 'bad'); return false; }
    if (!this.draft) this.draftBase = this.hub.config();
    this.draft = next;
    if (!this.pending().length) { this.draft = null; this.draftBase = null; }
    this.emit();
    return true;
  }
  /** Staged changes (empty when nothing is pending). */
  pending(): ScPending[] { return this.draft && this.draftBase ? diffConfig(this.draftBase, this.draft) : []; }
  dirty(): boolean { return this.pending().length > 0; }
  /** Stage the factory defaults of some top-level sections (validated like any edit). */
  resetSections(sections: readonly (keyof CentreConfig)[], what = 'Section reset'): boolean {
    const d = defaultConfig(this.deps.now());
    return this.stage(c => {
      let n = c as unknown;
      for (const k of sections) if (k !== 'schema' && k !== 'updatedAt') n = setPath(n, [k], d[k]);
      /* a reset never switches automation on and never clears an active emergency stop */
      const out = n as CentreConfig;
      return { ...out, automation: { ...out.automation, enabled: sections.includes('automation') ? false : out.automation.enabled, emergency: c.automation.emergency } };
    }, what);
  }
  discardDraft(): number { const n = this.pending().length; this.draft = null; this.draftBase = null; this.emit(); return n; }
  /**
   * Save the staged changes. Only the paths the user changed are applied on top of the
   * CURRENT configuration (so a concurrent automation change is not reverted), then the
   * result goes through the normal validated, audited SettingsService.update().
   */
  commitDraft(): { ok: boolean; errors: string[]; changed: number } {
    const changes = this.pending();
    if (!changes.length) { this.draft = null; this.draftBase = null; return { ok: true, errors: [], changed: 0 }; }
    const r = this.hub.settings.update(cur => {
      let n: unknown = cur;
      for (const ch of changes) n = setPath(n, ch.path.split('.'), JSON.parse(ch.after) as unknown);
      return n as CentreConfig;
    }, 'user');
    if (!r.ok) { this.emit(); return { ok: false, errors: r.errors, changed: 0 }; }
    this.draft = null; this.draftBase = null; this.emit();
    return { ok: true, errors: [], changed: r.changes.length };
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
      version: this.version, cfg: this.draft ?? this.hub.config(), status: this.hub.automation.status(), rows: this.hub.automation.rowsList(), ledger: this.hub.ledger.getSnapshot(),
      section: this.section, focus: this.focus, now: this.deps.now(), loadNote: this.hub.settings.loadNote, auditVerified: this.hub.settings.auditVerified(), flash: this.flashMsg
    };
  }
}
