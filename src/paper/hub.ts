/*
 * Paper hub — one instance per page. It owns the settings service, the paper
 * ledger and the paper automation, turns the page's price stream into
 * verified paper quotes, marks paper positions on every tick, and runs the
 * scanner loop. The Manual Trading Centre and the Settings & Automation Centre
 * are views onto this hub, so they always show the same records and settings.
 *
 * Simulation only: the hub has no access to the broker bridge's trade commands.
 */
import { DeskData, marketOpen, type DataDeps } from '../chartdesk/data.ts';
import { buildInstruments, type CatalogueItem, type DeskInstrument } from '../chartdesk/instruments.ts';
import { PaperAutomation } from './automation.ts';
import { SETTINGS_KEY, SettingsService, type CentreConfig } from './config.ts';
import { PaperLedger, QUOTE_MAX_AGE_MS } from './ledger.ts';
import { fin } from './math.ts';
import type { PaperQuote } from './types.ts';

export const LIVE_MS = 15_000;
export const AUTOMATION_TICK_MS = 5_000;

export interface HubDeps {
  readonly storage: Storage | null;
  readonly data: DeskData;
  readonly instruments: readonly DeskInstrument[];
  /** The page's price of an app symbol (same stream as the Chart Desk). */
  quote(appSymbol: string): { price: number | null; at: number };
  feed(): { status: string; lastTickAt: number };
  mt5Ready(): boolean;
  visible(): boolean;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  /** In-app notification (the existing notification centre) and, when allowed, a browser notification. */
  notify(n: { kind: 'signal' | 'entry' | 'exit' | 'error' | 'stale'; title: string; body: string; browser: boolean; sound: boolean }): void;
}

export class PaperHub {
  readonly settings: SettingsService;
  readonly ledger: PaperLedger;
  readonly automation: PaperAutomation;
  private timer: unknown = null;
  private readonly deps: HubDeps;
  private lastStaleNote = 0;
  private offSettings: (() => void) | null = null;

  constructor(deps: HubDeps) {
    this.deps = deps;
    const known = (s: string) => deps.instruments.some(i => i.id === s);
    this.settings = new SettingsService({ storage: deps.storage, now: deps.now, known });
    this.ledger = new PaperLedger({ storage: deps.storage, now: deps.now, rate: p => this.rate(p), digits: s => this.inst(s)?.digits ?? 5 }, this.settings.get().paper.startingBalance);
    this.automation = new PaperAutomation({
      settings: this.settings, ledger: this.ledger, data: deps.data, instruments: deps.instruments, mt5Ready: deps.mt5Ready,
      quote: s => this.quote(s), rate: p => this.rate(p), feed: deps.feed, visible: deps.visible, now: deps.now,
      notify: (kind, title, body) => this.notify(kind, title, body)
    });
    this.offSettings = this.settings.subscribe((_c, sections) => { if (sections.includes('scanner') || sections.includes('timeframes') || sections.includes('strategy')) this.automation.scan(); });
  }

  inst(id: string): DeskInstrument | null { return this.deps.instruments.find(i => i.id === id) ?? null; }
  instruments(): readonly DeskInstrument[] { return this.deps.instruments; }
  data(): DeskData { return this.deps.data; }
  config(): CentreConfig { return this.settings.get(); }
  feed(): { status: string; lastTickAt: number } { return this.deps.feed(); }
  mt5Ready(): boolean { return this.deps.mt5Ready(); }

  /** Verified paper quote of an instrument: LIVE (≤ 15 s), DELAYED (≤ 2 min), CLOSED, STALE or UNAVAILABLE. */
  quote(symbol: string): PaperQuote | null {
    const inst = this.inst(symbol);
    if (!inst) return null;
    const now = this.deps.now();
    if (!inst.appSymbol) return { symbol, price: null, at: 0, state: 'UNAVAILABLE', provider: 'No price stream for this instrument in the app.' };
    const q = this.deps.quote(inst.appSymbol);
    if (!fin(q.price) || q.price <= 0 || !(q.at > 0)) return { symbol, price: null, at: 0, state: 'UNAVAILABLE', provider: 'No verified price received yet.' };
    const provider = inst.appCandles ? 'Deriv public tick (display price, not a broker quote)' : 'App price stream';
    const age = now - q.at;
    const state = !marketOpen(inst, now) ? 'CLOSED' : age <= LIVE_MS ? 'LIVE' : age <= QUOTE_MAX_AGE_MS ? 'DELAYED' : 'STALE';
    return { symbol, price: q.price, at: q.at, state, provider };
  }
  /** Verified price of a currency pair for P/L conversion (fresh quotes only). */
  rate(pair: string): number | null {
    const q = this.quote(pair);
    return q && fin(q.price) && (q.state === 'LIVE' || q.state === 'DELAYED') ? q.price : null;
  }

  private notify(kind: 'signal' | 'entry' | 'exit' | 'error' | 'stale', title: string, body: string): void {
    const n = this.settings.get().notifications;
    if (!n.inApp && !n.browser) return;
    try { this.deps.notify({ kind, title: `PAPER · ${title}`, body, browser: n.browser, sound: n.sound }); } catch { /* notifications are best effort */ }
  }

  /** A price tick on the page: mark paper positions (monitoring) against verified quotes. */
  tick(): void {
    const cfg = this.settings.get();
    try {
      const monitorAuto = cfg.automation.monitor && !cfg.automation.emergency.active;
      const r = this.ledger.mark(s => {
        const pos = this.ledger.getSnapshot().positions.find(p => p.symbol === s && (p.status === 'OPEN' || p.status === 'WAITING'));
        if (pos && pos.origin === 'AUTOMATION' && !monitorAuto) return null;
        return this.quote(s);
      });
      if (r.transitions.length) this.automation.onTransitions(r.transitions);
      const now = this.deps.now();
      const stale = this.ledger.getSnapshot().positions.some(p => (p.status === 'OPEN' || p.status === 'WAITING') && this.quote(p.symbol)?.state === 'STALE');
      if (stale && cfg.notifications.onStale && now - this.lastStaleNote > 15 * 60_000) { this.lastStaleNote = now; this.notify('stale', 'Market data stale', 'An open paper position has no current verified quote; its last valid state is kept until data returns.'); }
    } catch (e) { this.automation.fail(e); }
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = this.deps.setInterval(() => { try { this.automation.tick(); this.tick(); } catch (e) { this.automation.fail(e); } }, AUTOMATION_TICK_MS);
  }
  stop(): void { if (this.timer !== null) this.deps.clearInterval(this.timer); this.timer = null; }
  /** Another tab changed the settings. */
  onStorage(key: string | null): void { if (key === SETTINGS_KEY) this.settings.reload(); }
  dispose(): void { this.stop(); this.offSettings?.(); this.offSettings = null; }
}

/** Page inputs for {@link createPaperHub}: read-only candle history, the page's price stream and notifications. No trade command. */
export interface PaperHubInput extends Omit<HubDeps, 'data' | 'instruments'> {
  readonly catalogue: readonly CatalogueItem[];
  app: DataDeps['app'];
  mt5: DataDeps['mt5'];
  setTimeout(fn: () => void, ms: number): unknown;
}

/** Builds the page's one paper hub with its own candle data layer (shareable with the Chart Desk via `hub.data()`). */
export function createPaperHub(input: PaperHubInput): PaperHub {
  const data = new DeskData({ app: input.app, mt5: input.mt5, mt5Ready: input.mt5Ready, now: input.now, setTimeout: input.setTimeout });
  return new PaperHub({
    storage: input.storage, data, instruments: buildInstruments(input.catalogue),
    quote: input.quote, feed: input.feed, mt5Ready: input.mt5Ready, visible: input.visible, now: input.now,
    setInterval: input.setInterval, clearInterval: input.clearInterval, notify: input.notify
  });
}
