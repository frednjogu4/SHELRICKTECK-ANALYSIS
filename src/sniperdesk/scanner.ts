/*
 * Sniper Entry — multi-market scanner and DEMO order review (owner correction, 21 Dec 2026).
 *
 * Part of the existing Sniper Entry desk (src/sniperdesk), not a second engine: every result comes from
 * decision.ts on the shared analysis service (main.js sharedAnalysis — one request per market and timeframe,
 * cached until the next candle closes), and every order goes through the app's single execution store
 * (src/manual: fresh bridge preview, explicit per-order confirmation, PC-local app, verified DEMO only).
 *
 *   A Market selection   one / several / all, search, remove, saved watchlists (localStorage)
 *   B Timeframe          D1 · H4 · H2 · H1 · M30 · M15 · M5 · M1 (H3 listed, not served), minimum R:R
 *   C Scanner            start / pause / resume / stop, stage per instrument, parallel (3 at a time), latency
 *   D Signal cards       ranked and filtered (src/sniperterminalmodel.js); one card opens at a time: levels, reasons,
 *                        1D · 4H · 2H · 15M · 5M · 1M (read on demand, never part of the scan), indicators, four models
 *   F DEMO order select  select all validated / deselect all / review selected / single order
 *   G Risk management    starting capital, risk per position, daily / weekly loss, concurrent, aggregate risk, exposure
 *   H Order review       one broker preview at a time, each confirmed on its own; cancel one / cancel all queued
 *   + Signal performance resolved from later closed candles only; accuracy from resolved signals only
 *
 * Nothing here can send an order without the store's preview and the operator's explicit confirmation.
 * REAL accounts are refused: this scanner is DEMO only.
 */
import { MARKETS } from '../manual/store.ts';
import type { Flow, Position, Deal } from '../manual/types.ts';
import { evidenceFrom, type EvidenceTf, type TfEvidence } from './engine.ts';
import { MIN_RR_RANGE, ROLE_TEXT, SELECTABLE_TFS, TF_PLAN, decide, planTfs, type SelectableTf, type SniperDecision } from './decision.ts';
import {
  DEFAULT_MARKETS, RISK_BOUNDS, basketCheck, checkRiskField, exposureCheck, loadOrders, loadPerf, loadPrefs, lossState, openRiskMoney, perfStats, recordSignal,
  resolveSignals, saveOrders, savePerf, savePrefs, sessionCount, signalKey, usedKeys, weekRealizedFrom,
  type Candidate, type OrderRecord, type PerfRecord, type RiskSettings, type ScanPrefs
} from './scanstate.ts';

import {
  FILTERS, MIN_SAMPLE, againstSignal, levelText, levelValue, RANK_RULE, TERMINAL_TFS, TF_LABEL, filterSignals, indicatorEvidence, rankSignals, riskBudget, riskPlan, signalFreshness, signalRow, timeframeLadder,
  type Ladder, type RiskBudget, type RiskPlan, type RiskSpec, type SignalRow
} from '../sniperterminalmodel.js';
import {
  HEARTBEAT_MS, alertDiff, gradeFreshness, quoteBatchFrom, rankLiveSignals, scanDue, setupKey, signalCategory,
  type AlertEvent, type ConnectionHealth, type LiveQuote, type QuoteFreshness, type SignalView
} from './live.ts';

type Obj = Record<string, unknown>;

export interface ScannerStore {
  getSnapshot(): {
    readonly flow: Flow | null;
    readonly account: { readonly environment: 'demo' | 'real' | null; readonly equity: number | null; readonly balance: number | null; readonly margin: number | null; readonly freeMargin: number | null; readonly dailyRealized: number | null; readonly floating: number | null; readonly currency: string | null } | null;
    readonly connection: { readonly capability: { readonly maxDailyLossPct: number; readonly maxRiskPct: number; readonly demoMaxOpenPositions?: number; readonly maxLotsPerOrder?: number } | null };
    readonly positions: { readonly items: readonly Position[]; readonly state: string };
    readonly pending: { readonly items: readonly unknown[]; readonly state: string };
    readonly deals: { readonly items: readonly Deal[]; readonly state: string };
    readonly rows: readonly { readonly display: string; readonly bridgeSymbol: string; readonly status: string; readonly spec: (RiskSpec & { readonly tickSize: number | null; readonly tickValue: number | null }) | null }[];
  };
  subscribe(fn: () => void): () => void;
  start(): void;
  stop(): void;
  stageSignal(plan: { symbol: string; side: 'BUY' | 'SELL'; sl: number; tp: number; riskPct: number }, environment: 'demo' | 'real'): Promise<string | null>;
  confirm(): Promise<void>;
  closeFlow(): void;
  setLiveAck(v: boolean): void;
}

export interface ScannerDeps {
  /** Shared timeframe analysis (catalogue symbol, e.g. "XAU/USD"). */
  readonly analyze: (symbol: string, tf: string) => Promise<unknown>;
  /** Bridge quotes for catalogue symbols (optional; without it the entry reference is the last close). */
  readonly quotes?: (symbols: string[]) => Promise<unknown>;
  readonly manual: ScannerStore | null;
  readonly localApp: () => boolean;
  readonly hosted: () => boolean;
  readonly audit: (action: string, detail: Obj) => void;
  readonly storage: Storage | null;
  readonly now: () => number;
  /** "Estimate volume" on a signal card: the page shows this market on the Orders & risk tab. */
  readonly onSize?: (display: string) => void;
  /** True when the operator's emergency STOP latch is active: heartbeat never triggers new scans or orders. */
  readonly stopped?: () => boolean;
  /** Emitted once per distinct alert event from the 5-second heartbeat. */
  readonly onAlerts?: (events: readonly AlertEvent[]) => void;
  /** Called when a staged or confirmed order is rejected, for the alert feed. */
  readonly onExecutionRejection?: (display: string, detail: string) => void;
  /** Optional timer injection for deterministic testing; defaults to global timers. */
  readonly setInterval?: (fn: () => void, ms: number) => unknown;
  readonly clearInterval?: (id: unknown) => void;
}
/** Read-only status for the Sniper Entry workspace header (src/sniperdesk/shell.ts). Real values only; null = not known. */
export interface ScanSummary {
  readonly running: boolean;
  readonly paused: boolean;
  readonly tf: string;
  readonly selected: number;
  readonly total: number;
  readonly done: number;
  readonly failed: number;
  readonly buy: number;
  readonly sell: number;
  readonly wait: number;
  readonly validated: number;
  readonly picked: number;
  readonly queued: number;
  readonly finishedAt: number | null;
  readonly environment: 'demo' | 'real' | null;
  readonly equity: number | null;
  readonly balance: number | null;
  readonly freeMargin: number | null;
  readonly currency: string | null;
  readonly positions: number | null;
  readonly positionCap: number;
  readonly loss: { readonly level: 'OK' | 'WARN' | 'BLOCKED' | 'UNKNOWN'; readonly dailyPct: number | null; readonly weeklyPct: number | null; readonly detail: string };
  readonly dailyLimitPct: number;
  readonly weeklyLimitPct: number;
  readonly ordersToday: number;
  /** Five-second heartbeat fields (real values only; null when not observed yet). */
  readonly heartbeatAt: number | null;
  readonly heartbeatMs: number;
  readonly freshness: QuoteFreshness;
  readonly connection: ConnectionHealth;
  readonly lastQuoteAt: number | null;
  readonly lastUpdateAt: number | null;
  readonly lastSuccessfulScanAt: number | null;
  readonly nextScheduledScanAt: number | null;
  readonly failedSymbols: readonly { readonly display: string; readonly detail: string }[];
  readonly stopped: boolean;
}
/** Read-only market-wide view for the Overview and Orders tabs. It repeats the scanner's own results, ranked. */
export interface TerminalView {
  readonly rows: readonly SignalRow[]; readonly tf: string; readonly running: boolean; readonly done: number; readonly finishedAt: number | null;
  readonly sources: readonly string[]; readonly environment: 'demo' | 'real' | null; readonly local: boolean; readonly currency: string | null;
}
export interface SizedSignal { readonly row: SignalRow; readonly plan: RiskPlan; readonly budget: RiskBudget; readonly lotCap: number | null }
export interface HeartbeatSnapshot {
  readonly at: number | null;
  readonly intervalMs: number;
  readonly tick: number;
  readonly freshness: QuoteFreshness;
  readonly connection: ConnectionHealth;
  readonly lastQuoteAt: number | null;
  readonly lastUpdateAt: number | null;
  readonly lastSuccessfulScanAt: number | null;
  readonly nextScheduledScanAt: number | null;
  readonly quotes: Readonly<Record<string, LiveQuote>>;
  readonly failedSymbols: Readonly<Record<string, string>>;
  readonly signals: readonly SignalView[];
  readonly alerts: readonly AlertEvent[];
  readonly stopped: boolean;
  readonly stats: {
    readonly total: number; readonly strongBuy: number; readonly buy: number; readonly strongSell: number; readonly sell: number;
    readonly wait: number; readonly invalidated: number; readonly expired: number; readonly unavailable: number;
    readonly liveQuotes: number; readonly staleQuotes: number; readonly failed: number; readonly scanned: number;
  };
}
export interface ScannerHandle {
  show(): void; hide(): void; dispose(): void;
  state(): { selected: string[]; tf: string; running: boolean; paused: boolean; maxSpreadPoints: number | null };
  summary(): ScanSummary;
  /** Single 5-second heartbeat snapshot: quotes, connection health, ranked signals, alerts and diagnostics. */
  heartbeat(): HeartbeatSnapshot;
  subscribeHeartbeat(fn: (s: HeartbeatSnapshot) => void): () => void;
  /** Compact mirror controls for the Live Centre; they change the same scanner state, never a second scanner. */
  setTimeframe(tf: string): boolean;
  setSearch(text: string): void;
  setMaxSpreadPoints(points: number | null): void;
  /** Manual BUY/SELL from a validated live signal → the existing DEMO preview + explicit confirmation flow. */
  stageManual(display: string, direction: 'BUY' | 'SELL'): Promise<string | null>;
  terminal(): TerminalView;
  /** Starts a scan of the selected markets, unless one runs or an order review is open. Returns whether it started. */
  scan(): boolean;
  /** Scans when there is no reading yet or a reading has expired; at most once a minute, never after Stop, never during a review. */
  scanIfDue(): boolean;
  /** Opens one signal card (and clears the filters that would hide it). */
  open(display: string): void;
  /** Bias on the six terminal timeframes; the first call for a market starts loading them. */
  ladder(display: string): Ladder;
  /** Stop, target and volume estimate for one market. It stages and sends nothing. */
  size(display: string): SizedSignal | null;
}

const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Timed out after ' + Math.round(ms / 1000) + ' s')), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

const STYLE_ID = 'sniperScanStyles';
/* SHELRICKTECH palette: #0a0e16 · #10151f · #141a26 · #1a2130 · gold #e0b45c · green #2ecc8f · red #f0616d */
const CSS = `
.ssc{background:#0a0e16;color:#d8dee9;border:1px solid #1a2130;border-radius:12px;padding:14px;margin:0 0 14px;font-size:13px}
.ssc h2{margin:0;font-size:16px;color:#fff}.ssc h3{margin:0 0 6px;font-size:13px;color:#e0b45c;letter-spacing:.04em;text-transform:uppercase}
.ssc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:10px;margin-top:10px}
.ssc-card{background:#10151f;border:1px solid #1a2130;border-radius:10px;padding:10px;min-width:0}
.ssc-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.ssc-mut{color:#8b95a7;font-size:12px}
.ssc input,.ssc select{background:#141a26;border:1px solid #1a2130;color:#e6ebf3;border-radius:6px;padding:5px 7px;font-size:12px}
.ssc-btn{background:#1a2130;border:1px solid #2a3346;color:#e6ebf3;border-radius:7px;padding:6px 10px;cursor:pointer;font-weight:700;font-size:12px}
.ssc-btn:disabled{opacity:.45;cursor:not-allowed}.ssc-go{background:#e0b45c;color:#141a26;border-color:#e0b45c}
.ssc-list{max-height:220px;overflow:auto;border:1px solid #1a2130;border-radius:8px;padding:4px;background:#141a26;margin-top:6px}
.ssc-list label{display:flex;gap:6px;align-items:center;padding:3px 4px;border-radius:5px;cursor:pointer}.ssc-list label:hover{background:#1a2130}
.ssc-chip{display:inline-flex;gap:4px;align-items:center;background:#1a2130;border-radius:12px;padding:2px 4px 2px 8px;margin:2px;font-size:12px}
.ssc-chip button{background:none;border:0;color:#f0616d;cursor:pointer;font-weight:900}
.ssc table{width:100%;border-collapse:collapse}.ssc td,.ssc th{padding:4px;border-bottom:1px solid #1a2130;text-align:left;font-size:12px}
.ssc th{color:#8b95a7;font-weight:600}.ssc tr[data-focus=true]{background:#141a26}
.ssc .buy{color:#2ecc8f;font-weight:800}.ssc .sell{color:#f0616d;font-weight:800}.ssc .wait{color:#e0b45c;font-weight:800}
.ssc .ok{color:#2ecc8f}.ssc .no{color:#f0616d}.ssc .wn{color:#e0b45c}
.ssc-warn{border:1px solid rgba(240,97,109,.5);background:rgba(240,97,109,.08);color:#ffd4d8;border-radius:8px;padding:8px;margin:6px 0}
.ssc-info{border:1px solid #1a2130;background:#141a26;border-radius:8px;padding:8px;margin:6px 0}
.ssc ul{margin:4px 0 0 16px;padding:0}
.ssc .ssc-filters{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
.ssc .ssc-filters input{flex:1 1 130px;min-width:0}.ssc .ssc-filters select{flex:0 1 auto;min-width:0}
.ssc .ssc-cards{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:8px}
.ssc-sig{background:#10151f;border:1px solid #1a2130;border-left:3px solid #2a3346;border-radius:10px;min-width:0}
.ssc-sig[data-side=BUY]{border-left-color:#2ecc8f}.ssc-sig[data-side=SELL]{border-left-color:#f0616d}.ssc-sig[data-side=WAIT]{border-left-color:#e0b45c}
.ssc-sig[data-focus=true]{border-color:rgba(224,180,92,.45);background:#141a26}
.ssc-sig-head{display:flex;align-items:center;gap:4px;padding-left:10px}
.ssc-sig-btn{flex:1;min-width:0;display:grid;grid-template-columns:22px minmax(92px,1.1fr) 64px 78px minmax(0,3fr) auto 14px;gap:10px;align-items:center;background:none;border:0;color:inherit;font:inherit;text-align:left;padding:11px 12px 11px 4px;cursor:pointer}
.ssc-rank{color:#7a8496;font-size:12px;text-align:right}.ssc-name{font-weight:750;color:#fff;font-size:14px}.ssc-name small{display:block;font-weight:500;color:#8b95a7;font-size:11px}
.ssc-side{font-weight:800;font-size:12px;text-align:center;border-radius:6px;padding:4px 0;background:#1a2130;color:#a9b1c1}
.ssc-side[data-side=BUY]{background:rgba(46,204,143,.14);color:#2ecc8f}.ssc-side[data-side=SELL]{background:rgba(240,97,109,.14);color:#f0616d}.ssc-side[data-side=WAIT]{background:rgba(224,180,92,.12);color:#e0b45c}
.ssc-score{font-size:12px;color:#d8dee9}.ssc-score i{display:block;height:4px;border-radius:3px;background:#1a2130;margin-top:4px;overflow:hidden}.ssc-score i b{display:block;height:100%;background:#e0b45c}
.ssc-why{color:#a9b1c1;font-size:12.5px;line-height:1.35;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.ssc-age{font-size:11.5px;color:#8b95a7;text-align:right;white-space:nowrap}.ssc-age b{display:block;font-size:11px;font-weight:750;color:#a9b1c1}.ssc-age[data-fresh=CURRENT] b{color:#2ecc8f}.ssc-age[data-fresh=STALE] b{color:#e8a13a}
.ssc-chev{color:#7a8496;transition:transform .15s}.ssc-sig[data-focus=true] .ssc-chev{transform:rotate(90deg)}
.ssc-sig-body{padding:4px 14px 14px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.ssc-sig-body>section{min-width:0}.ssc-sig-body>.wide{grid-column:1/-1}
.ssc .ssc-sig-body h4{margin:0 0 7px;font-size:12.5px;font-weight:700;color:#fff}
.ssc-lv{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.ssc-lv div{background:#1a2130;border-radius:8px;padding:8px 10px;min-width:0}
.ssc-lv span{display:block;font-size:11px;color:#8b95a7}.ssc-lv b{font-size:14px;color:#fff;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.ssc-tfs{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px}
.ssc-tf{background:#1a2130;border:1px solid transparent;border-radius:8px;padding:8px 4px;color:#a9b1c1;font:inherit;font-size:11.5px;text-align:center;cursor:pointer;min-width:0}
.ssc-tf b{display:block;font-size:13px;color:#fff}.ssc-tf[aria-pressed=true]{border-color:#e0b45c}.ssc-tf[data-bias=UP] em{color:#2ecc8f}.ssc-tf[data-bias=DOWN] em{color:#f0616d}.ssc-tf em{font-style:normal;font-weight:750;display:block}
.ssc-ind{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:6px}
.ssc-ind div{background:#1a2130;border-radius:8px;padding:7px 10px;min-width:0;display:grid;grid-template-columns:1fr auto;gap:1px 8px;font-size:12px}
.ssc-ind span{color:#8b95a7}.ssc-ind b{grid-column:1/-1;color:#e6ebf3;font-weight:600;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.ssc-ind small{grid-column:1/-1;color:#7a8496;font-size:11px}
.ssc-ind em{font-style:normal;font-weight:700;font-size:11px;color:#a9b1c1}.ssc-ind em[data-t=good]{color:#2ecc8f}.ssc-ind em[data-t=bad]{color:#f0616d}.ssc-ind em[data-t=warn]{color:#e8a13a}.ssc-ind em[data-t=gold]{color:#e0b45c}
.ssc .ssc-ev{list-style:none;margin:0;display:grid;gap:4px;font-size:12.5px;line-height:1.4;color:#c5cedb}.ssc .ssc-ev li{padding-left:14px;position:relative}.ssc .ssc-ev li::before{content:"";position:absolute;left:0;top:7px;width:6px;height:6px;border-radius:50%;background:#7a8496}
.ssc .ssc-ev[data-t=good] li::before{background:#2ecc8f}.ssc .ssc-ev[data-t=bad] li::before{background:#f0616d}.ssc .ssc-ev[data-t=warn] li::before{background:#e8a13a}
.ssc-more>summary{cursor:pointer;color:#e0b45c;font-weight:650;font-size:12.5px;padding:6px 0}
.ssc-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin-bottom:12px}.ssc-stats div{background:#10151f;border:1px solid #1a2130;border-radius:10px;padding:10px 12px}
.ssc-stats span{display:block;font-size:11px;color:#8b95a7}.ssc-stats b{font-size:18px;color:#fff;font-variant-numeric:tabular-nums}
.ssc-perf{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin-top:10px}.ssc-perf h4{margin:0 0 6px;font-size:12.5px;color:#fff}
@media (max-width:760px){.ssc-sig-btn{grid-template-columns:minmax(0,1fr) 58px 14px;gap:6px 8px;padding:10px 10px 10px 2px}.ssc-rank{display:none}.ssc-chev{grid-column:3;grid-row:1}.ssc-score{grid-column:1}.ssc-why{grid-column:1/-1;grid-row:3}.ssc-age{grid-column:2/-1;grid-row:2}
.ssc-sig-body{grid-template-columns:minmax(0,1fr);padding:4px 10px 12px}.ssc-lv{grid-template-columns:repeat(2,minmax(0,1fr))}.ssc-tfs{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (prefers-reduced-motion:reduce){.ssc-chev{transition:none}}
`;

interface Result {
  display: string;
  symbol: string;
  stage: string;
  status: 'QUEUED' | 'SCANNING' | 'DONE' | 'FAILED' | 'CANCELLED';
  decision: SniperDecision | null;
  evidence: TfEvidence[];
  /** Shared analysis of the scanned timeframe (every indicator); shown, never scored again. */
  analysis: unknown;
  ms: number | null;
  error: string;
  /** Derived live category (STRONG_BUY … EXPIRED / INVALIDATED), recomputed on every 5-second heartbeat. */
  live: SignalView | null;
}
interface QueueItem { key: string; display: string; status: 'QUEUED' | 'PREVIEW' | 'REVIEW' | 'SUBMITTING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED'; detail: string }

const CONCURRENCY = 3;
/** Essential (selected) timeframe budget; context timeframes get a shorter one so a slow
 *  provider cannot stall a market slot for 25 s over non-essential evidence. */
const ANALYSIS_TIMEOUT_MS = 25_000, CONTEXT_TIMEOUT_MS = 12_000;
const AUTO_MIN_MS = 60_000, AUTO_RETRY_MS = 5 * 60_000;
const QUOTE_TIMEOUT_MS = 6_000, INCREMENTAL_MIN_MS = 15_000;

export function mountSniperScanner(root: HTMLElement, deps: ScannerDeps): ScannerHandle {
  const doc = root.ownerDocument;
  if (!doc.getElementById(STYLE_ID)) { const st = doc.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; doc.head.appendChild(st); }
  const known = MARKETS.map(m => m.display);
  let prefs: ScanPrefs = loadPrefs(deps.storage, known);
  let perf: PerfRecord[] = loadPerf(deps.storage);
  let orders: OrderRecord[] = loadOrders(deps.storage);
  const st = {
    search: '', running: false, paused: false, runId: 0, startedAt: 0, finishedAt: null as number | null,
    results: new Map<string, Result>(), focus: null as string | null, picked: new Set<string>(),
    queue: [] as QueueItem[], reviewing: null as string | null, message: '', riskErrors: {} as Record<string, string>, wlName: '', visible: false,
    filter: { status: '', freshness: '', category: '', search: '' }, evidenceTf: '', stopped: false, marketsOpen: false,
    ladders: new Map<string, { at: number; loading: boolean; analyses: Record<string, unknown> }>()
  };
  /* Single owner of the 5-second live update loop. Quotes are refreshed in one batched broker call;
     technical analysis is recalculated only when a new closed candle or expired reading requires it. */
  const hb = {
    tick: 0, at: null as number | null, quoteAt: null as number | null, updateAt: null as number | null,
    lastSuccessfulScanAt: null as number | null, nextScheduledScanAt: null as number | null,
    connection: 'UNKNOWN' as ConnectionHealth, freshness: 'UNAVAILABLE' as QuoteFreshness,
    quotes: new Map<string, LiveQuote>(), failedSymbols: new Map<string, string>(),
    previous: new Map<string, SignalView>(), signals: [] as SignalView[], alerts: [] as AlertEvent[], seen: new Set<string>(),
    connectionLost: false, failureStreak: 0, quoteInFlight: false, heartbeatInFlight: false,
    incrementalInFlight: false, lastIncrementalAt: 0
  };
  const hbListeners = new Set<(s: HeartbeatSnapshot) => void>();
  let ageTimer: unknown = null;
  let off: (() => void) | null = null, startedStore = false, deferred = false, disposed = false;
  const resume: (() => void)[] = [];
  const stopped = () => Boolean(deps.stopped?.());

  const save = () => { if (!savePrefs(deps.storage, prefs)) st.message = 'Settings could not be saved in this browser (storage unavailable); they apply until the page reloads.'; };
  const snap = () => { try { return deps.manual?.getSnapshot() ?? null; } catch { return null; } };
  const local = () => Boolean(deps.localApp?.()) && !Boolean(deps.hosted?.());
  const marketOf = (display: string) => MARKETS.find(m => m.display === display) ?? null;

  /* -------------------------------------------------------------- 5-second heartbeat */
  function ageQuotes(now: number): void {
    for (const [key, q] of hb.quotes) {
      // A broker timestamp without usable bid/ask is never a LIVE quote.
      const freshness = q.bid === null || q.ask === null || q.error !== null ? 'UNAVAILABLE'
        : hb.connectionLost && hb.failureStreak >= 2 ? 'STALE'
        : gradeFreshness(q.at, now);
      if (freshness !== q.freshness || q.ageMs !== (q.at !== null ? Math.max(0, now - q.at) : null)) {
        hb.quotes.set(key, { ...q, freshness, ageMs: q.at !== null ? Math.max(0, now - q.at) : null });
      }
    }
  }

  function liveViewOf(r: Result, now: number): SignalView {
    const q = hb.quotes.get(r.display) ?? null, d = r.decision;
    const cat = signalCategory(d, { now, quote: q, maxSpreadPoints: prefs.maxSpreadPoints, minRR: prefs.minRR, stopped: stopped(), connectionLost: hb.connectionLost && hb.failureStreak >= 2 });
    const refPrice = q && q.freshness === 'LIVE' ? (d?.direction === 'BUY' ? q.ask : q.bid) : q ? (q.bid !== null && q.ask !== null ? (q.bid + q.ask) / 2 : null) : null;
    const mtf = d?.context.length ? d.context.map(c => c.tf + (c.agrees === true ? ' ▲' : c.agrees === false ? ' ▼' : ' ·')).join(' ') : '—';
    return {
      display: r.display, symbol: r.symbol, category: cat.category, side: cat.side, executable: cat.executable, decision: d,
      price: refPrice ?? d?.price ?? null, entry: d?.entry ?? null, sl: d?.sl ?? null, tp1: d?.tp ?? null, tp2: d?.tp2 ?? null,
      rr: d?.rr ?? null, confidence: d?.confidence ?? null, timeframe: d?.tf ?? prefs.tf, mtf,
      spreadPoints: q?.spreadPoints ?? null, quoteFreshness: q?.freshness ?? 'UNAVAILABLE',
      signalAt: d?.at ?? null, expiresAt: d?.expiresAt ?? null,
      ageMs: d?.at !== null && d?.at !== undefined ? Math.max(0, now - d.at) : null,
      reasons: cat.reasons, rejectReasons: [...cat.rejectReasons, ...(r.error ? [r.error] : [])], setupKey: setupKey(d, r.display)
    };
  }

  function refreshLiveStatus(now: number): void {
    const views: SignalView[] = [];
    for (const r of st.results.values()) {
      const v = liveViewOf(r, now);
      r.live = v;
      views.push(v);
    }
    hb.signals = rankLiveSignals(views);
    const liveCount = [...hb.quotes.values()].filter(q => q.freshness === 'LIVE').length;
    const delayedCount = [...hb.quotes.values()].filter(q => q.freshness === 'DELAYED').length;
    const down = hb.connectionLost && hb.failureStreak >= 2;
    hb.freshness = down ? 'STALE' : liveCount > 0 ? 'LIVE' : delayedCount > 0 ? 'DELAYED' : hb.quotes.size > 0 ? 'STALE' : 'UNAVAILABLE';
    hb.connection = down ? 'CONNECTION_LOST' : liveCount > 0 ? 'CONNECTED' : delayedCount > 0 ? 'DEGRADED' : 'CONNECTION_LOST';
    const events = alertDiff({
      previous: hb.previous, current: hb.signals, now,
      connectionLost: hb.connectionLost && hb.failureStreak >= 2,
      scannerFailure: hb.failedSymbols.size > 0 ? [...hb.failedSymbols.values()][0] ?? null : null,
      stopActivated: stopped(), seenKeys: hb.seen
    });
    for (const e of events) hb.seen.add(e.key);
    if (hb.seen.size > 600) hb.seen = new Set([...hb.seen].slice(-300));
    if (events.length) {
      hb.alerts = [...events.reverse(), ...hb.alerts].slice(0, 40);
      try { deps.onAlerts?.(events); } catch { /* a notification failure never breaks the heartbeat */ }
    }
    hb.previous = new Map(hb.signals.map(v => [v.display, v]));
  }

  function heartbeatSnapshot(): HeartbeatSnapshot {
    const counts = { strongBuy: 0, buy: 0, strongSell: 0, sell: 0, wait: 0, invalidated: 0, expired: 0, unavailable: 0 };
    for (const v of hb.signals) {
      if (v.category === 'STRONG_BUY') counts.strongBuy++;
      else if (v.category === 'BUY') counts.buy++;
      else if (v.category === 'STRONG_SELL') counts.strongSell++;
      else if (v.category === 'SELL') counts.sell++;
      else if (v.category === 'WAIT') counts.wait++;
      else if (v.category === 'INVALIDATED') counts.invalidated++;
      else if (v.category === 'EXPIRED') counts.expired++;
      else if (v.category === 'UNAVAILABLE') counts.unavailable++;
      else counts.unavailable++;
    }
    const quotes: Record<string, LiveQuote> = {};
    for (const [k, v] of hb.quotes) quotes[k] = v;
    const failedSymbols: Record<string, string> = {};
    for (const [k, v] of hb.failedSymbols) failedSymbols[k] = v;
    return {
      at: hb.at, intervalMs: HEARTBEAT_MS, tick: hb.tick, freshness: hb.freshness, connection: hb.connection,
      lastQuoteAt: hb.quoteAt, lastUpdateAt: hb.updateAt, lastSuccessfulScanAt: hb.lastSuccessfulScanAt,
      nextScheduledScanAt: hb.nextScheduledScanAt, quotes, failedSymbols, signals: hb.signals, alerts: hb.alerts,
      stopped: stopped(),
      stats: {
        total: hb.signals.length, ...counts,
        liveQuotes: [...hb.quotes.values()].filter(q => q.freshness === 'LIVE').length,
        staleQuotes: [...hb.quotes.values()].filter(q => q.freshness !== 'LIVE').length,
        failed: hb.failedSymbols.size, scanned: st.results.size
      }
    };
  }

  function notifyHeartbeat(): void {
    const s = heartbeatSnapshot();
    for (const fn of hbListeners) { try { fn(s); } catch { /* listener errors are isolated */ } }
  }

  async function refreshQuotes(): Promise<void> {
    if (!deps.quotes || hb.quoteInFlight || !prefs.selected.length || !local()) return;
    if (hb.quoteAt !== null && deps.now() - hb.quoteAt < HEARTBEAT_MS - 500) return;
    hb.quoteInFlight = true;
    try {
      const symbols = prefs.selected.map(d => marketOf(d)?.symbol ?? d);
      const reply = await withTimeout(deps.quotes(symbols), QUOTE_TIMEOUT_MS);
      const now = deps.now();
      const parsed = quoteBatchFrom(reply, prefs.selected, now, symbols);
      for (const [display, q] of parsed) hb.quotes.set(display, q);
      for (const key of [...hb.quotes.keys()]) if (!prefs.selected.includes(key)) hb.quotes.delete(key);
      for (const [display, q] of parsed) {
        if (q.error) hb.failedSymbols.set(display, q.error);
        else hb.failedSymbols.delete(display);
      }
      hb.quoteAt = now; hb.updateAt = now; hb.failureStreak = 0; hb.connectionLost = false;
    } catch (e) {
      hb.failureStreak++;
      const detail = errText(e);
      for (const d of prefs.selected) hb.failedSymbols.set(d, detail);
      if (hb.failureStreak >= 2) {
        // Last known prices remain for context, but are never presented as live or executable.
        for (const [key, q] of hb.quotes) hb.quotes.set(key, { ...q, freshness: 'STALE' });
        hb.connection = 'CONNECTION_LOST';
        hb.connectionLost = true;
      } else {
        hb.connection = 'DEGRADED';
      }
    } finally { hb.quoteInFlight = false; }
  }

  async function heartbeatTick(): Promise<void> {
    if (disposed || !st.visible || hb.heartbeatInFlight) return;
    hb.heartbeatInFlight = true;
    try {
      const t0 = deps.now();
      hb.tick++; hb.at = t0;
      ageQuotes(t0);
      if (!doc.hidden) {
        await refreshQuotes();
        const t1 = deps.now();
        ageQuotes(t1);
        refreshLiveStatus(t1);
        const rows = [...st.results.values()].map(r => rowOf(r));
        const due = scanDue({
          now: t1, lastScanAt: st.finishedAt, inFlight: st.running, reviewOpen: reviewOpen(), stopped: stopped(),
          selected: prefs.selected.length, expired: rows.filter(r => r.state === 'STALE').length,
          failed: [...st.results.values()].filter(r => r.status === 'FAILED' || (r.status === 'DONE' && !!r.decision?.essentialMissing)).length,
          stale: hb.freshness === 'STALE' || hb.freshness === 'UNAVAILABLE' ? 1 : 0,
          minMs: INCREMENTAL_MIN_MS, retryMs: AUTO_RETRY_MS, failureStreak: hb.failureStreak
        });
        hb.nextScheduledScanAt = due.nextAt;
        if (due.run && !st.running && !reviewOpen() && !stopped()) void startScan(true);
        renderSoon();
      } else {
        refreshLiveStatus(t0);
      }
      notifyHeartbeat();
    } finally { hb.heartbeatInFlight = false; }
  }

  /* -------------------------------------------------------------- scanning */
  async function analyseOne(display: string, runId: number): Promise<void> {
    const m = marketOf(display);
    if (!m) return;
    const prev = st.results.get(display), keep = prev?.decision && prev.decision.tf === prefs.tf ? prev : null; // the last reading stays visible (with its own age) while it is refreshed
    const r: Result = { display, symbol: m.symbol, stage: 'Scanning', status: 'SCANNING', decision: keep?.decision ?? null, evidence: keep?.evidence ?? [], analysis: keep?.analysis ?? null, ms: null, error: '', live: null };
    st.results.set(display, r); renderSoon();
    const t0 = deps.now();
    try {
      const tf = prefs.tf;
      let selected: unknown = null;
      const cached = hb.quotes.get(display);
      const usableQuote = cached && cached.bid !== null && cached.ask !== null && cached.at !== null && cached.freshness === 'LIVE'
        ? { bid: cached.bid, ask: cached.ask, at: cached.at } : null;
      const quotePromise: Promise<{ bid: number | null; ask: number | null; at: number | null } | null> =
        Promise.resolve(usableQuote ?? await quoteFor(m.symbol));
      /* Selected timeframe first: if it is unavailable/stale, decide() reports DATA UNAVAILABLE
         from that alone, so the context requests are skipped entirely instead of spending up to
         four provider calls (and up to 25 s) per market on evidence that cannot be used. */
      let selEvidence: TfEvidence;
      try { selected = await withTimeout(deps.analyze(m.symbol, tf), ANALYSIS_TIMEOUT_MS); selEvidence = evidenceFrom(tf as EvidenceTf, selected); }
      catch (e) { selEvidence = evidenceFrom(tf as EvidenceTf, { status: 'UNAVAILABLE', detail: errText(e) }); }
      const essentialBad = selEvidence.status !== 'AVAILABLE';
      const evidence: TfEvidence[] = essentialBad ? [selEvidence] : [selEvidence, ...(await Promise.all(
        planTfs(tf).filter(t => t !== tf).map(t => withTimeout(deps.analyze(m.symbol, t), CONTEXT_TIMEOUT_MS)
          .then(x => evidenceFrom(t as EvidenceTf, x), (e: unknown) => evidenceFrom(t as EvidenceTf, { status: 'UNAVAILABLE', detail: errText(e) })))))];
      const quote = await quotePromise;
      if (runId !== st.runId) return; // superseded (stopped or restarted)
      r.stage = 'Data received'; r.evidence = evidence; r.analysis = selected;
      const d = decide({ symbol: m.symbol, tf, evidence, quote, minRR: prefs.minRR, now: deps.now() });
      r.stage = d.essentialMissing ? 'Data missing' : d.direction === 'WAIT' ? 'Analysis completed · WAIT' : 'Signal validated';
      r.decision = d; r.status = 'DONE'; r.ms = deps.now() - t0;
      track(display, d, evidence);
    } catch (e) { if (runId === st.runId) { r.status = 'FAILED'; r.decision = null; r.analysis = null; r.error = errText(e); r.stage = 'Failed'; r.ms = deps.now() - t0; } }
    renderSoon();
  }
  async function quoteFor(symbol: string): Promise<{ bid: number | null; ask: number | null; at: number | null } | null> {
    if (!deps.quotes || !local()) return null;
    try {
      const r = await withTimeout(deps.quotes([symbol]), 8_000);
      const q = isObj(r) && Array.isArray(r.quotes) ? r.quotes.find(isObj) : null;
      if (!q) return null;
      const at = typeof q.time_msc === 'number' ? q.time_msc : typeof q.time === 'number' ? q.time * 1000 : null;
      return { bid: typeof q.bid === 'number' ? q.bid : null, ask: typeof q.ask === 'number' ? q.ask : null, at };
    } catch { return null; }
  }
  function track(display: string, d: SniperDecision, evidence: TfEvidence[]): void {
    const chart = evidence.find(e => e.tf === d.tf)?.chart ?? [];
    perf = resolveSignals(perf, display, d.tf, chart);
    if (d.at !== null && !d.essentialMissing) {
      perf = recordSignal(perf, { id: signalKey(display, d.tf, d.direction, d.at), display, tf: d.tf, direction: d.direction, at: d.at, entry: d.entry, sl: d.sl, tp: d.tp, score: d.confidence,
        models: d.models.map(x => ({ id: x.id, vote: x.vote })) });
    }
    savePerf(deps.storage, perf);
  }

  async function startScan(auto = false): Promise<void> {
    if (auto && stopped()) return;
    if (!auto) st.stopped = false;
    if (!prefs.selected.length) { st.message = 'Select at least one market (section A).'; render(); return; }
    const runId = ++st.runId;
    resume.splice(0).forEach(f => f()); // release workers paused by a superseded run so none leak
    st.running = true; st.paused = false; st.startedAt = deps.now(); st.finishedAt = null; st.message = '';
    const list = [...prefs.selected];
    for (const d of list) {
      const prev = st.results.get(d), keep = prev?.decision && prev.decision.tf === prefs.tf ? prev : null;
      st.results.set(d, { display: d, symbol: marketOf(d)?.symbol ?? d, stage: 'Queued', status: 'QUEUED', decision: keep?.decision ?? null, evidence: keep?.evidence ?? [], analysis: keep?.analysis ?? null, ms: null, error: '', live: null });
    }
    for (const k of [...st.results.keys()]) if (!list.includes(k)) st.results.delete(k);
    render();
    let next = 0;
    const worker = async () => {
      while (next < list.length && runId === st.runId) {
        if (st.paused) { await new Promise<void>(res => resume.push(res)); continue; }
        const d = list[next++] as string;
        await analyseOne(d, runId);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker));
    if (runId !== st.runId) return;
    st.running = false; st.finishedAt = deps.now();
    const failedNow = [...st.results.values()].filter(r => r.status === 'FAILED' || (r.status === 'DONE' && !!r.decision?.essentialMissing)).length;
    if (failedNow === 0) hb.lastSuccessfulScanAt = st.finishedAt;
    refreshLiveStatus(st.finishedAt);
    if (!auto) try { deps.audit('SNIPER_SCAN', { markets: list.length, tf: prefs.tf, ms: st.finishedAt - st.startedAt }); } catch { /* best effort */ }
    render(); notifyHeartbeat();
  }
  function pause(): void { if (st.running) { st.paused = true; render(); } }
  function resumeScan(): void { if (st.running && st.paused) { st.paused = false; resume.splice(0).forEach(f => f()); render(); } }
  function stopScan(): void {
    st.runId++; st.running = false; st.paused = false; resume.splice(0).forEach(f => f());
    for (const r of st.results.values()) if (r.status === 'QUEUED' || r.status === 'SCANNING') { r.status = 'CANCELLED'; r.stage = 'Stopped'; }
    render();
  }

  /* -------------------------------------------------------------- terminal view (read-only; ranking and wording in src/sniperterminalmodel.js) */
  const rowOf = (r: Result, order = 0): SignalRow => signalRow({ display: r.display, symbol: r.symbol, category: marketOf(r.display)?.category ?? '', tf: r.decision?.tf ?? prefs.tf, status: r.status, error: r.error, decision: r.decision, analysis: r.analysis, picked: st.picked.has(r.display), order }, deps.now());
  const rankedRows = (): SignalRow[] => rankSignals([...st.results.values()].map((r, i) => rowOf(r, i)));
  const reviewOpen = () => st.reviewing !== null || st.queue.some(q => q.status === 'QUEUED');
  function scanNow(auto: boolean): boolean {
    if (disposed || st.running || reviewOpen() || !prefs.selected.length) return false;
    void startScan(auto); return true;
  }
  function scanIfDue(): boolean {
    if (st.stopped || stopped() || st.running || reviewOpen()) return false;
    const now = deps.now(), rows = [...st.results.values()].map(rowOf);
    const due = scanDue({
      now, lastScanAt: st.finishedAt, inFlight: st.running, reviewOpen: reviewOpen(), stopped: stopped(),
      selected: prefs.selected.length,
      expired: rows.filter(r => r.state === 'STALE').length,
      failed: [...st.results.values()].filter(r => r.status === 'FAILED' || (r.status === 'DONE' && !!r.decision?.essentialMissing)).length,
      stale: hb.freshness === 'STALE' || hb.freshness === 'UNAVAILABLE' ? 1 : 0,
      minMs: INCREMENTAL_MIN_MS, retryMs: AUTO_RETRY_MS, failureStreak: hb.failureStreak
    });
    hb.nextScheduledScanAt = due.nextAt;
    return due.run ? scanNow(true) : false;
  }
  /** The six terminal timeframes of one market. Read through the shared cache and only on demand. */
  function ladderOf(display: string): Ladder {
    const m = marketOf(display), now = deps.now(), hit = st.ladders.get(display);
    if (m && !(hit && (hit.loading || now - hit.at < AUTO_MIN_MS))) {
      const entry = { at: now, loading: true, analyses: { ...(hit?.analyses ?? {}) } as Record<string, unknown> };
      st.ladders.set(display, entry);
      void Promise.all(TERMINAL_TFS.map(async tf => {
        try { entry.analyses[tf] = await withTimeout(deps.analyze(m.symbol, tf), 25_000); }
        catch (e) { entry.analyses[tf] = { status: 'UNAVAILABLE', detail: errText(e) }; }
        if (!disposed && st.focus === display) renderSoon();
      })).then(() => { entry.loading = false; entry.at = deps.now(); if (!disposed && st.focus === display) render(); });
    }
    return timeframeLadder(st.ladders.get(display)?.analyses ?? {}, now);
  }
  function sizeOf(display: string): SizedSignal | null {
    const r = st.results.get(display); if (!r) return null;
    const row = rowOf(r), d = row.state === 'ACTIVE' ? row.decision : null, s = snap(), cap = s?.connection.capability ?? null;
    const budget = riskBudget({ equity: s?.account?.equity ?? null, startingCapital: prefs.risk.startingCapital, riskPct: prefs.risk.riskPct, bridgeMaxRiskPct: cap?.maxRiskPct ?? null });
    return { row, budget, lotCap: cap?.maxLotsPerOrder ?? null,
      plan: riskPlan({ side: d?.direction ?? null, entry: levelValue(d?.entry ?? null), stop: levelValue(d?.sl ?? null, d?.entry), target: levelValue(d?.tp ?? null, d?.entry), riskAmount: budget.amount, quoteCurrency: r.symbol.split('/')[1] ?? null, accountCurrency: s?.account?.currency ?? null, spec: s?.rows.find(x => x.display === display)?.spec ?? null, ...(cap?.maxLotsPerOrder ? { lotCap: cap.maxLotsPerOrder } : {}) }) };
  }

  /* -------------------------------------------------------------- orders */
  const candidates = (): Candidate[] => [...st.picked].map(display => {
    const r = st.results.get(display), d = r?.decision;
    const row = snap()?.rows.find(x => x.display === display);
    return { key: d ? signalKey(display, d.tf, d.direction, d.at) : display, display, brokerSymbol: row?.bridgeSymbol ?? null, direction: d?.direction ?? 'WAIT', entry: d?.entry ?? null, sl: d?.sl ?? null, tp: d?.tp ?? null,
      fresh: !!d && d.fresh, expiresAt: d?.expiresAt ?? null, dataQuality: d?.dataQuality ?? 'INSUFFICIENT' };
  });
  function facts() {
    const s = snap(), a = s?.account ?? null, now = deps.now();
    const positions = s && s.positions.state !== 'idle' && s.positions.state !== 'error' ? s.positions.items.map(p => ({ symbol: p.symbol, volume: p.volume, entry: p.entry, sl: p.sl, side: p.side })) : null;
    const perUnit = (p: { symbol: string; volume: number }) => { const row = s?.rows.find(x => x.bridgeSymbol === p.symbol); const sp = row?.spec; return sp && sp.tickSize && sp.tickValue ? (sp.tickValue / sp.tickSize) * p.volume : null; };
    const loss = lossState({ equity: a?.equity ?? null, dailyRealized: a?.dailyRealized ?? null, floating: a?.floating ?? null,
      weekRealized: s && s.deals.state === 'ready' ? weekRealizedFrom(s.deals.items.map(d => ({ at: d.at, net: d.net, entry: d.entry })), now) : null }, prefs.risk, s?.connection.capability?.maxDailyLossPct ?? null);
    return { environment: a?.environment ?? null, equity: a?.equity ?? null, margin: a?.margin ?? null, positions, pendingOrders: s ? s.pending.items.length : null,
      openRiskMoney: positions ? openRiskMoney(positions, perUnit) : null, loss, bridgePositionCap: s?.connection.capability?.demoMaxOpenPositions ?? 1,
      sessionCount: sessionCount(orders, now), usedKeys: usedKeys(orders), now };
  }
  function reviewSelected(): void {
    const M = deps.manual;
    if (!M) { st.message = 'The execution store is unavailable.'; render(); return; }
    if (!local()) { st.message = 'DEMO orders run only in the PC-local app next to MetaTrader 5; this page scans only.'; render(); return; }
    const check = basketCheck(candidates(), prefs.risk, facts());
    const ok = check.lines.filter(l => l.ok);
    if (!ok.length) { st.message = 'Nothing queued: ' + (check.lines[0]?.reasons[0] ?? check.summary); render(); return; }
    st.queue = ok.map(l => ({ key: l.key, display: l.key.split('|')[0] as string, status: 'QUEUED' as const, detail: 'Waiting for its own broker preview.' }));
    st.message = ok.length + ' order(s) queued. Each gets its own fresh broker preview and needs its own confirmation.' + (ok.length < check.lines.length ? ' ' + (check.lines.length - ok.length) + ' selected signal(s) were not queued (see the reasons in section F).' : '');
    void nextInQueue();
  }
  async function nextInQueue(): Promise<void> {
    const M = deps.manual;
    if (!M || st.reviewing) return;
    const item = st.queue.find(q => q.status === 'QUEUED');
    if (!item) { render(); return; }
    st.reviewing = item.key; item.status = 'PREVIEW'; item.detail = 'Re-validating and asking the bridge for a no-send preview…'; render();
    try {
      // Re-validate this one signal on its own, with fresh data, against the CURRENT account (positions may have changed).
      const r = st.results.get(item.display);
      if (r) await analyseOne(item.display, st.runId);
      const again = st.results.get(item.display)?.decision ?? null;
      const key = again ? signalKey(item.display, again.tf, again.direction, again.at) : '';
      if (!again || key !== item.key) { finish(item, 'REJECTED', 'The signal changed or expired before review (' + (again ? again.direction + ' ' + (again.reasons[0] ?? '') : 'no analysis') + '). Nothing was sent.'); return; }
      const line = basketCheck([candidateOf(item.display, again)], prefs.risk, facts()).lines[0];
      if (!line?.ok) { finish(item, 'REJECTED', 'Blocked: ' + (line?.reasons[0] ?? 'local checks failed') + ' Nothing was sent.'); return; }
      const m = marketOf(item.display);
      if (!m || again.direction === 'WAIT' || again.sl === null || again.tp === null) { finish(item, 'REJECTED', 'No valid levels. Nothing was sent.'); return; }
      const code = await M.stageSignal({ symbol: m.symbol, side: again.direction, sl: again.sl, tp: again.tp, riskPct: prefs.risk.riskPct }, 'demo');
      if (code) { finish(item, 'REJECTED', 'Preview refused: ' + code + '. Nothing was sent.'); return; }
      const f = M.getSnapshot().flow;
      if (!f || f.stage !== 'review') { finish(item, 'REJECTED', 'Preview refused: ' + (f?.message || 'no preview') + '. Nothing was sent.'); return; }
      const s = snap();
      const ex = exposureCheck(s?.account?.margin ?? null, typeof f.brokerMargin === 'number' ? f.brokerMargin : null, s?.account?.equity ?? null, prefs.risk);
      if (!ex.ok) { M.closeFlow(); finish(item, 'REJECTED', ex.detail + ' Nothing was sent.'); return; }
      item.status = 'REVIEW'; item.detail = 'Broker preview passed · ' + ex.detail + ' Confirm or skip within 30 seconds.';
    } catch (e) { finish(item, 'REJECTED', 'Preview failed: ' + errText(e) + '. Nothing was sent.'); }
    render();
  }
  const candidateOf = (display: string, d: SniperDecision): Candidate => ({ key: signalKey(display, d.tf, d.direction, d.at), display, brokerSymbol: snap()?.rows.find(x => x.display === display)?.bridgeSymbol ?? null,
    direction: d.direction, entry: d.entry, sl: d.sl, tp: d.tp, fresh: d.fresh, expiresAt: d.expiresAt, dataQuality: d.dataQuality });
  function finish(item: QueueItem, status: 'ACCEPTED' | 'REJECTED' | 'CANCELLED', detail: string): void {
    item.status = status; item.detail = detail;
    orders = [{ key: item.key, display: item.display, direction: (item.key.split('|')[2] === 'SELL' ? 'SELL' : 'BUY') as 'BUY' | 'SELL', at: deps.now(), status, detail: detail.slice(0, 200) }, ...orders].slice(0, 300);
    saveOrders(deps.storage, orders);
    if (status === 'ACCEPTED') st.picked.delete(item.display);
    if (st.reviewing === item.key) st.reviewing = null;
    if (status === 'REJECTED') {
      const key = 'ORDER|REJECT|' + item.display + '|' + detail.slice(0, 60);
      if (!hb.alerts.some(a => a.key === key)) {
        const alert: AlertEvent = { key, kind: 'EXECUTION_REJECTION', display: item.display, direction: '', message: 'Execution rejected (' + item.display + '): ' + detail.slice(0, 160), at: deps.now(), price: null };
        hb.alerts = [alert, ...hb.alerts].slice(0, 40);
        notifyHeartbeat();
      }
      try { deps.onExecutionRejection?.(item.display, detail); } catch { /* best effort */ }
    }
    try { deps.audit('SNIPER_SCAN_ORDER_' + status, { market: item.display, key: item.key }); } catch { /* best effort */ }
    render();
    void nextInQueue();
  }
  async function confirmCurrent(): Promise<void> {
    const M = deps.manual, item = st.queue.find(q => q.key === st.reviewing);
    const f = M?.getSnapshot().flow ?? null;
    if (!M || !item || !f || f.stage !== 'review') return;
    if (f.environment !== 'demo' || snap()?.account?.environment !== 'demo') { M.closeFlow(); finish(item, 'REJECTED', 'The account is not the verified DEMO account; nothing was sent.'); return; }
    if (!f.liveAck) { item.detail = 'Tick the DEMO confirmation box first.'; render(); return; }
    item.status = 'SUBMITTING'; render();
    await M.confirm();
    const g = M.getSnapshot().flow;
    if (g && (g.stage === 'acknowledged' || g.stage === 'confirmed')) { finish(item, 'ACCEPTED', g.message || 'Accepted by the broker.'); M.closeFlow(); }
    else finish(item, 'REJECTED', 'Not accepted: ' + (g?.message || 'no broker reply') + '.');
  }
  function cancelOne(key: string): void {
    const item = st.queue.find(q => q.key === key);
    if (!item || !['QUEUED', 'PREVIEW', 'REVIEW'].includes(item.status)) return;
    if (st.reviewing === key) deps.manual?.closeFlow();
    finish(item, 'CANCELLED', 'Cancelled by you; nothing was sent.');
  }
  function cancelAll(): void {
    for (const q of st.queue.filter(x => x.status === 'QUEUED')) { q.status = 'CANCELLED'; q.detail = 'Cancelled by you; nothing was sent.'; orders = [{ key: q.key, display: q.display, direction: 'BUY', at: deps.now(), status: 'CANCELLED', detail: q.detail }, ...orders]; }
    const cur = st.queue.find(q => q.key === st.reviewing);
    if (cur) cancelOne(cur.key); else { saveOrders(deps.storage, orders); render(); }
  }

  /* -------------------------------------------------------------- rendering (per section; a section holding a focused drop-down is deferred) */
  const sections = ['msg', 'A', 'B', 'C', 'DF', 'DL', 'F', 'G', 'H', 'P'] as const;
  /** Progress of a scan arrives in bursts: one redraw for each burst. The end of a scan always redraws at once. */
  let soon: ReturnType<typeof setTimeout> | null = null;
  const renderSoon = (): void => { soon ??= setTimeout(() => { soon = null; render(); }, 60); };
  /** Last markup per section element. The browser rewrites markup (disabled becomes disabled=""), so innerHTML never matches and would redraw every time. */
  const drawn = new WeakMap<Element, string>();
  function render(): void {
    if (!st.visible || disposed) return;
    if (!root.querySelector('[data-ssc-root]')) {
      root.innerHTML = '<div class="ssc" data-ssc-root><div class="ssc-row" style="justify-content:space-between"><div><h2>Sniper Entry · multi-market scanner</h2><div class="ssc-mut">Selected timeframe drives every analysis · four models + structure · DEMO orders only, each with its own broker preview and confirmation · confidence is a model score, not a probability</div></div></div>'
        + '<div data-ssc-sec="msg"></div><div class="ssc-grid">' + ['A', 'B', 'C', 'G'].map(k => '<section class="ssc-card" data-ssc-sec="' + k + '"></section>').join('') + '</div>'
        + '<div class="ssc-grid"><section class="ssc-card" data-ssc-sec="D"><div data-ssc-sec="DF"></div><div data-ssc-sec="DL"></div></section></div>'
        + '<div class="ssc-grid">' + ['F', 'H', 'P'].map(k => '<section class="ssc-card" data-ssc-sec="' + k + '"></section>').join('') + '</div></div>';
    }
    const active = doc.activeElement;
    for (const k of sections) {
      const el = root.querySelector('[data-ssc-sec="' + k + '"]') as HTMLElement | null;
      if (!el) continue;
      const inside = active && active !== el && el.contains(active) ? active : null;
      // An open drop-down or a half-typed field is never redrawn. A checkbox or button is: its focus is put back below.
      if (inside && (inside.tagName === 'SELECT' || (inside.tagName === 'INPUT' && (inside as HTMLInputElement).type !== 'checkbox'))) { deferred = true; continue; }
      const markup = SECTION[k]();
      if (drawn.get(el) !== markup) {
        drawn.set(el, markup);
        const lists = Array.from(el.querySelectorAll('.ssc-list')).map(x => (x as HTMLElement).scrollTop);
        el.innerHTML = markup;
        Array.from(el.querySelectorAll('.ssc-list')).forEach((x, i) => { (x as HTMLElement).scrollTop = lists[i] ?? 0; });
        const mark = inside ? Array.from(inside.attributes).find(a => a.name.startsWith('data-ssc')) : undefined;
        if (inside && mark) Array.from(el.querySelectorAll<HTMLElement>('[' + mark.name + ']')).find(x => x.tagName === inside.tagName && x.getAttribute(mark.name) === mark.value)?.focus({ preventScroll: true });
      }
    }
  }
  const ageText = (ms: number | null) => { if (ms === null) return ''; const m = Math.floor(ms / 60_000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 2880 ? Math.floor(m / 60) + ' h ago' : Math.floor(m / 1440) + ' d ago'; };
  const FRESH_TEXT: Readonly<Record<string, string>> = { CURRENT: 'Current', STALE: 'Expired', PENDING: 'Scanning', UNAVAILABLE: 'No data' };
  const evList = (title: string, xs: readonly string[], tone: string) => '<section><h4>' + title + '</h4>' + (xs.length ? '<ul class="ssc-ev" data-t="' + tone + '">' + xs.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '<div class="ssc-mut">None.</div>') + '</section>';
  /** One signal card: a one-line summary, and the full evidence when it is open. */
  function card(row: SignalRow): string {
    const d = row.decision, open = st.focus === row.display, side = row.side ?? '', fresh = signalFreshness(row), id = 'ssc-body-' + row.display.replace(/[^A-Za-z0-9]/g, '');
    const label = side || (row.state === 'SCANNING' ? '…' : row.state === 'STALE' ? 'OLD' : row.state === 'UNAVAILABLE' ? 'NO DATA' : '—');
    return '<li class="ssc-sig" data-ssc-row="' + esc(row.display) + '" data-side="' + side + '" data-focus="' + open + '"><div class="ssc-sig-head">'
      + (row.state === 'ACTIVE' ? '<input type="checkbox" data-ssc-pick="' + esc(row.display) + '"' + (st.picked.has(row.display) ? ' checked' : '') + ' aria-label="Select ' + esc(row.display) + ' for a DEMO order">' : '')
      + '<button type="button" class="ssc-sig-btn" data-ssc-focus="' + esc(row.display) + '" aria-expanded="' + open + '" aria-controls="' + id + '">'
      + '<span class="ssc-rank">' + (row.rank ?? '') + '</span><span class="ssc-name">' + esc(row.display) + '<small>' + esc(row.category) + ' · ' + esc(TF_LABEL[row.tf] ?? row.tf) + '</small></span>'
      + '<span class="ssc-side" data-side="' + side + '">' + label + '</span>'
      + '<span class="ssc-score">' + (row.score === null ? '—' : row.scoreText + '<i aria-hidden="true"><b style="width:' + row.score + '%"></b></i>') + '</span>'
      + '<span class="ssc-why">' + esc((row.held ? row.held + ' held back: ' : '') + row.reason) + '</span>'
      + '<span class="ssc-age" data-fresh="' + fresh + '"><b>' + FRESH_TEXT[fresh] + '</b>' + esc(ageText(row.ageMs)) + '</span><span class="ssc-chev" aria-hidden="true">›</span></button></div>'
      + (open ? '<div class="ssc-sig-body" id="' + id + '">' + body(row, d) + '</div>' : '') + '</li>';
  }
  function body(row: SignalRow, d: SniperDecision | null): string {
    if (!d) return '<section class="wide"><div class="ssc-info">' + esc(row.reason) + '</div></section>';
    const lad = ladderOf(row.display), tfs = TERMINAL_TFS, evTf = tfs.includes(st.evidenceTf) ? st.evidenceTf : tfs.includes(d.tf) ? d.tf : 'M15';
    // The signal's own timeframe shows the analysis stored WITH the signal (signal-time
    // snapshot), never a later refetch silently substituted for the original values.
    const raw = evTf === d.tf ? (st.results.get(row.display)?.analysis ?? st.ladders.get(row.display)?.analyses[evTf] ?? null) : (st.ladders.get(row.display)?.analyses[evTf] ?? null), ind = indicatorEvidence(raw);
    const active = row.state === 'ACTIVE', why = row.state === 'STALE' ? [row.reason] : d.reasons;
    const top = active
      ? '<section class="wide"><h4>Levels</h4><div class="ssc-lv" data-ssc="levels"><div><span>Entry (' + (d.entrySource === 'BROKER_QUOTE' ? 'broker quote' : 'last close') + ')</span><b>' + fmt(d.entry) + '</b></div><div><span>Stop loss</span><b class="no">' + fmt(d.sl) + '</b></div><div><span>Take profit</span><b class="ok">' + fmt(d.tp) + '</b></div><div><span>Reward to risk</span><b>' + (d.rr ?? 0).toFixed(2) + ' : 1</b></div></div>'
        + '<div class="ssc-mut" style="margin-top:6px">Stop: just past the last swing (0.2 × ATR), or 1.5 × ATR when no swing fits. Target: ' + prefs.minRR + ' × the stop distance, with no level in the way. <button type="button" class="ssc-btn" data-ssc-size="' + esc(row.display) + '">Estimate volume</button></div></section>'
      : '<section class="wide"><h4>' + (row.held ? 'Why the ' + row.held + ' is held back' : row.state === 'STALE' ? 'This reading is no longer valid' : 'Why it says WAIT') + '</h4><ul class="ssc-ev" data-t="warn" data-ssc="blocked">' + (why.length ? why : [row.reason]).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></section>';
    return top
      + '<section class="wide"><h4>Six timeframes: ' + esc(lad.words) + '</h4><div class="ssc-tfs" data-ssc="ladder" role="group" aria-label="Show the indicators of a timeframe">' + lad.steps.map(s => '<button type="button" class="ssc-tf" data-ssc-tf="' + s.tf + '" data-bias="' + (s.bias ?? '') + '" aria-pressed="' + (s.tf === evTf) + '" title="' + esc(s.detail) + '"><b>' + s.label + '</b><em>' + (s.bias === 'UP' ? '▲ Up' : s.bias === 'DOWN' ? '▼ Down' : s.bias === 'FLAT' ? 'Neutral' : s.status === 'PENDING' ? '…' : s.status === 'STALE' ? 'Old' : 'No data') + '</em>' + (s.rsi !== null && s.bias ? 'RSI ' + s.rsi.toFixed(0) : '&nbsp;') + '</button>').join('') + '</div></section>'
      + evList('For this direction', d.supporting, 'good') + evList('Against it', againstSignal(row, indicatorEvidence(st.results.get(row.display)?.analysis ?? null)), 'bad')
      + '<section class="wide"><h4>Indicators on ' + esc(TF_LABEL[evTf] ?? evTf) + '</h4>' + (ind.rows.length ? '<div class="ssc-ind" data-ssc="indicators">' + ind.rows.map(x => '<div data-ssc-ind="' + esc(x.key) + '"><span>' + esc(x.name) + '</span><em data-t="' + x.tone + '">' + esc(x.label) + '</em><b>' + esc(x.value) + '</b>' + (x.detail ? '<small>' + esc(x.detail) + '</small>' : '') + '</div>').join('') + '</div>' : '<div class="ssc-mut" data-ssc="indicators">' + esc(lad.steps.find(s => s.tf === evTf)?.detail || 'Unavailable.') + '</div>') + '</section>'
      + '<section><h4>Four models and structure</h4><table><tbody>' + d.models.map(m => '<tr title="' + esc(m.detail) + '"><td>' + esc(m.name) + '</td><td class="' + (m.vote === 'BULLISH' ? 'ok' : m.vote === 'BEARISH' ? 'no' : 'wn') + '">' + (m.available ? esc(m.vote) + ' ' + Math.round(m.strength * 100) + '%' : 'unavailable') + '</td></tr>').join('') + '</tbody></table>'
      + '<div class="ssc-mut" style="margin-top:4px">Structure: ' + esc(d.structure ? d.structure.detail + (d.structure.sweep ? ' · ' + d.structure.sweep : '') : 'not available') + '</div></section>'
      + evList('Limits of this reading', d.limitations, 'warn')
      + '<div class="ssc-mut wide" data-ssc="provenance">' + esc(ind.source ?? 'Source unavailable') + (ind.candleCount !== null ? ' · ' + ind.candleCount + ' closed candles' : '') + (row.closedAt !== null ? ' · ' + d.tf + ' candle closed ' + new Date(row.closedAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '') + (row.expiresAt !== null ? ' · valid until ' + new Date(row.expiresAt).toISOString().slice(11, 16) + ' UTC' : '') + ' · data ' + esc(row.data) + '</div>';
  }
  const fmt = levelText;
  const SECTION: Record<(typeof sections)[number], () => string> = {
    msg: () => (st.message ? '<div class="ssc-info" data-ssc="message" role="status">' + esc(st.message) + '</div>' : ''),
    A: () => {
      const f = st.search.toLowerCase().replace(/[^a-z0-9]/g, '');
      const list = MARKETS.filter(m => !f || [m.display, m.symbol, m.name ?? '', ...m.aliases].some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '').includes(f)));
      const offered = (d: string) => snap()?.rows.find(r => r.display === d)?.status === 'NOT_OFFERED' ? ' <span class="ssc-mut">(not on your account)</span>' : '';
      return '<h3>A · Markets</h3>'
        + '<div data-ssc="chips">' + (prefs.selected.length ? prefs.selected.map(d => '<span class="ssc-chip">' + esc(d) + '<button data-ssc-rm="' + esc(d) + '" aria-label="Remove ' + esc(d) + '">×</button></span>').join('') : '<span class="ssc-mut">No market selected.</span>') + '</div>'
        + '<details class="ssc-more" data-ssc="marketsMore"' + (st.marketsOpen ? ' open' : '') + '><summary>Change markets (' + prefs.selected.length + ' of ' + MARKETS.length + ' selected)</summary>'
        + '<div class="ssc-row"><input data-ssc="search" type="search" placeholder="Search markets…" value="' + esc(st.search) + '" aria-label="Search markets"><button class="ssc-btn" data-ssc-act="all">Select all</button><button class="ssc-btn" data-ssc-act="defaults">Owner list</button><button class="ssc-btn" data-ssc-act="none">Clear</button></div>'
        + '<div class="ssc-list" data-ssc="markets" role="group" aria-label="Markets">' + list.map(m => '<label><input type="checkbox" data-ssc-mkt="' + esc(m.display) + '"' + (prefs.selected.includes(m.display) ? ' checked' : '') + '> ' + esc(m.display) + ' <span class="ssc-mut">' + esc(m.category) + '</span>' + offered(m.display) + '</label>').join('') + '</div>'
        + '<div class="ssc-mut">Saved in this browser.</div>'
        + '<div class="ssc-row" style="margin-top:6px"><input data-ssc="wlName" placeholder="Watchlist name" maxlength="32" value="' + esc(st.wlName) + '"><button class="ssc-btn" data-ssc-act="wlSave">Save watchlist</button>'
        + (prefs.watchlists.length ? '<select data-ssc="wlLoad" aria-label="Load watchlist"><option value="">Load watchlist…</option>' + prefs.watchlists.map(w => '<option value="' + esc(w.name) + '">' + esc(w.name) + ' (' + w.markets.length + ')</option>').join('') + '</select><button class="ssc-btn" data-ssc-act="wlDelete">Delete loaded</button>' : '') + '</div></details>';
    },
    B: () => '<h3>B · Timeframe</h3><div class="ssc-row"><select data-ssc="tf" aria-label="Scanner timeframe">'
      + (['D1', 'H4', 'H3', 'H2', 'H1', 'M30', 'M15', 'M5', 'M1'] as const).map(t => t === 'H3' ? '<option value="H3" disabled>H3 — not served</option>' : '<option' + (t === prefs.tf ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>'
      + '<label class="ssc-mut">Min R:R 1:<input data-ssc="minRR" type="number" min="' + MIN_RR_RANGE[0] + '" max="' + MIN_RR_RANGE[1] + '" step="0.1" value="' + prefs.minRR + '" style="width:60px"></label>'
      + '<label class="ssc-mut">Max spread (pts):<input data-ssc="maxSpread" type="number" min="0" max="10000" step="1" placeholder="off" value="' + (prefs.maxSpreadPoints ?? '') + '" style="width:70px"></label></div>'
      + '<div class="ssc-mut" style="margin-top:6px">' + esc(prefs.tf) + ' drives the analysis' + (TF_PLAN[prefs.tf].length ? ' · ' + TF_PLAN[prefs.tf].map(p => p.tf + ' ' + ROLE_TEXT[p.role]).join(' · ') : '') + '. If one of these is missing, the signal says so and scores lower.</div>',
    C: () => {
      const rs = [...st.results.values()];
      const done = rs.filter(r => r.status === 'DONE' || r.status === 'FAILED').length;
      const ms = rs.map(r => r.ms).filter((x): x is number => x !== null);
      return '<h3>C · Scanner</h3><div class="ssc-row">'
        + '<button class="ssc-btn ssc-go" data-ssc-act="start"' + (st.running && !st.paused ? ' disabled' : '') + '>' + (st.running ? 'Restart scan' : 'Start scan') + '</button>'
        + '<button class="ssc-btn" data-ssc-act="pause"' + (!st.running || st.paused ? ' disabled' : '') + '>Pause</button>'
        + '<button class="ssc-btn" data-ssc-act="resume"' + (!st.paused ? ' disabled' : '') + '>Resume</button>'
        + '<button class="ssc-btn" data-ssc-act="stop"' + (!st.running ? ' disabled' : '') + '>Stop</button></div>'
        + '<div class="ssc-mut" data-ssc="scanState" style="margin-top:6px">' + (st.running ? (st.paused ? 'PAUSED' : 'SCANNING') + ' · ' + done + ' / ' + rs.length + ' markets · ' + CONCURRENCY + ' in parallel' : st.finishedAt ? 'Scan completed · ' + rs.length + ' markets in ' + ((st.finishedAt - st.startedAt) / 1000).toFixed(1) + ' s' + (ms.length ? ' · per market median ' + (median(ms) / 1000).toFixed(1) + ' s' : '') : 'Idle. The scan also repeats by itself when a new candle closes.') + '</div>'
        + '<div class="ssc-mut" data-ssc="scanHealth" style="margin-top:6px">Heartbeat every ' + (HEARTBEAT_MS / 1000) + ' s · data ' + hb.freshness + ' · quotes ' + (hb.quoteAt ? new Date(hb.quoteAt).toISOString().slice(11, 19) + ' UTC' : 'not received') + ' · last full scan ' + (hb.lastSuccessfulScanAt ? new Date(hb.lastSuccessfulScanAt).toISOString().slice(11, 19) + ' UTC' : 'none') + ' · next check ' + (hb.nextScheduledScanAt ? new Date(hb.nextScheduledScanAt).toISOString().slice(11, 19) + ' UTC' : 'on new candle') + '</div>'
        + (hb.failedSymbols.size ? '<div class="ssc-warn" data-ssc="failedDiag">Failed instruments (' + hb.failedSymbols.size + '): ' + [...hb.failedSymbols].slice(0, 6).map(([d, e]) => esc(d) + ' — ' + esc(e.slice(0, 70))).join('; ') + '</div>' : '');
    },
    DF: () => {
      if (!st.results.size) return '<h3>D · Signals</h3>';
      const f = st.filter, opt = (list: readonly (readonly [string, string])[], cur: string) => list.map(([v, l]) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(l) + '</option>').join('');
      const cats = [...new Set([...st.results.keys()].map(d => marketOf(d)?.category ?? '').filter(Boolean))].sort();
      return '<h3>D · Signals</h3><div class="ssc-filters" role="group" aria-label="Signal filters">'
        + '<select data-ssc="fStatus" aria-label="Signal status">' + opt(FILTERS.status, f.status) + '</select>'
        + '<select data-ssc="fFresh" aria-label="Reading age">' + opt(FILTERS.freshness, f.freshness) + '</select>'
        + '<select data-ssc="fCat" aria-label="Market group">' + opt([['', 'All market groups'], ...cats.map(c => [c, c] as const)], f.category) + '</select>'
        + '<input data-ssc="fSearch" type="search" placeholder="Filter by market…" maxlength="24" value="' + esc(f.search) + '" aria-label="Filter signals by market"></div>';
    },
    DL: () => {
      if (!st.results.size) return '<div class="ssc-mut">No scan yet. Choose markets (A) and a timeframe (B), then Start scan (C).</div>';
      const all = rankedRows(), rows = filterSignals(all, st.filter);
      return '<div class="ssc-mut" data-ssc="ranking" title="' + esc(RANK_RULE) + '">' + rows.length + ' of ' + all.length + ' markets · strongest current reading first · score 0–100, not a probability</div>'
        + (rows.length ? '<ul class="ssc-cards" data-ssc="results">' + rows.map(card).join('') + '</ul>' : '<div class="ssc-info">No market matches these filters. <button class="ssc-btn" data-ssc-act="clearFilters">Clear filters</button></div>');
    },
    F: () => {
      const valid = [...st.results.values()].filter(r => r.decision && r.decision.direction !== 'WAIT' && r.decision.fresh && !r.decision.essentialMissing);
      const check = basketCheck(candidates(), prefs.risk, facts());
      return '<h3>F · DEMO order selection</h3><div class="ssc-row">'
        + '<button class="ssc-btn" data-ssc-act="pickAll"' + (valid.length ? '' : ' disabled') + '>Select all validated (' + valid.length + ')</button><button class="ssc-btn" data-ssc-act="pickNone">Deselect all</button>'
        + '<button class="ssc-btn ssc-go" data-ssc-act="review"' + (st.picked.size && !st.reviewing ? '' : ' disabled') + '>Review selected (' + st.picked.size + ')</button></div>'
        + '<div class="ssc-mut" data-ssc="basket" style="margin-top:6px">' + esc(check.summary) + '</div>'
        + (check.lines.length ? '<table><tbody>' + check.lines.map(l => '<tr><td>' + esc(l.key.split('|').slice(0, 3).join(' ')) + '</td><td class="' + (l.ok ? 'ok' : 'no') + '">' + (l.ok ? 'OK' : esc(l.reasons.join(' '))) + '</td></tr>').join('') + '</tbody></table>' : '')
        + '<div class="ssc-mut">A single order = select one signal, then Review. Each order is checked on its own and against the running totals; rejected or cancelled orders never count as active.</div>';
    },
    G: () => {
      const r = prefs.risk, f = facts();
      const field = (k: keyof RiskSettings, label: string, unit: string) => '<label class="ssc-mut" style="display:flex;justify-content:space-between;gap:6px;margin:2px 0">' + esc(label) + ' <span><input data-ssc-risk="' + k + '" type="number" step="any" min="' + RISK_BOUNDS[k][0] + '" max="' + RISK_BOUNDS[k][1] + '" value="' + r[k] + '" style="width:90px"' + (RISK_BOUNDS[k][0] === RISK_BOUNDS[k][1] ? ' disabled' : '') + '> ' + unit + '</span></label>' + (st.riskErrors[k] ? '<div class="no" style="font-size:11px">' + esc(st.riskErrors[k]) + '</div>' : '');
      const cap = snap()?.connection.capability ?? null;
      return '<h3>G · Risk management</h3>'
        + field('startingCapital', 'Starting DEMO capital', '') + field('riskPct', 'Risk per position', '%') + field('maxDailyLossPct', 'Max daily loss', '%') + field('maxWeeklyLossPct', 'Max weekly loss', '%')
        + field('maxConcurrent', 'Max concurrent positions', '') + field('maxPerInstrument', 'Per instrument', '') + field('maxPerSession', 'Max orders per day', '') + field('maxSelected', 'Max signals per review', '')
        + field('maxAggregateRiskPct', 'Max aggregate risk', '%') + field('maxExposurePct', 'Max margin exposure', '%')
        + '<div class="' + (f.loss.level === 'OK' ? 'ssc-info' : 'ssc-warn') + '" data-ssc="loss">' + esc(f.loss.detail) + '</div>'
        + '<div class="ssc-mut">The bridge stays the authority: risk per trade ≤ ' + (cap?.maxRiskPct ?? '—') + '%, daily loss stop ' + (cap?.maxDailyLossPct ?? '—') + '%, DEMO position limit ' + (cap?.demoMaxOpenPositions ?? 1) + ' (Sniper control "Max open positions"). These settings can only be stricter. Sizing uses the broker\'s equity; starting capital is the reference for returns.</div>';
    },
    H: () => {
      const s = snap(), f = s?.flow ?? null, cur = st.queue.find(q => q.key === st.reviewing);
      const q = st.queue.length ? '<table data-ssc="queue"><tbody>' + st.queue.map(i => '<tr><td>' + esc(i.key.split('|').slice(0, 3).join(' ')) + '</td><td class="' + (i.status === 'ACCEPTED' ? 'ok' : i.status === 'REJECTED' || i.status === 'CANCELLED' ? 'no' : 'wn') + '">' + i.status + '</td><td class="ssc-mut">' + esc(i.detail) + '</td><td>'
        + (['QUEUED', 'PREVIEW', 'REVIEW'].includes(i.status) ? '<button class="ssc-btn" data-ssc-cancel="' + esc(i.key) + '">Cancel</button>' : '') + '</td></tr>').join('') + '</tbody></table>' : '<div class="ssc-mut">No orders queued.</div>';
      const review = cur && f && f.stage === 'review' ? '<div class="ssc-info" data-ssc="flow"><b>' + esc(f.title) + '</b><table><tbody>' + f.lines.map(l => '<tr><td class="ssc-mut">' + esc(l.label) + '</td><td>' + esc(l.value) + '</td></tr>').join('') + '</tbody></table>'
        + '<div class="ssc-row"><label><input type="checkbox" data-ssc="liveAck"' + (f.liveAck ? ' checked' : '') + '> I confirm this DEMO order</label><button class="ssc-btn ssc-go" data-ssc-act="confirm"' + (f.liveAck ? '' : ' disabled') + '>Confirm DEMO order</button><button class="ssc-btn" data-ssc-cancel="' + esc(cur.key) + '">Skip</button></div></div>' : '';
      return '<h3>H · Order review</h3>' + review + q + (st.queue.some(i => i.status === 'QUEUED') ? '<button class="ssc-btn" data-ssc-act="cancelAll">Cancel all queued</button>' : '');
    },
    P: () => {
      const p = perfStats(perf), resolved = p.correct + p.incorrect, val = (v: number | null, u = '') => (v === null ? 'unavailable' : v + u);
      const tile = (label: string, v: string) => '<div><span>' + label + '</span><b>' + v + '</b></div>';
      const grp = (title: string, g: readonly { key: string; total: number; correct: number; incorrect: number; accuracy: number | null }[]) => g.length
        ? '<div><h4>' + title + '</h4><table><thead><tr><th></th><th>Target</th><th>Stop</th><th>Hit rate</th></tr></thead><tbody>' + g.slice(0, 8).map(x => '<tr><td>' + esc(x.key) + '</td><td class="ok">' + x.correct + '</td><td class="no">' + x.incorrect + '</td><td>' + (x.accuracy !== null ? x.accuracy + '%' : '—') + '</td></tr>').join('') + '</tbody></table></div>' : '';
      return '<h3>How scanner signals turned out</h3><div data-ssc="perf"><div class="ssc-stats">'
        + tile('Hit rate of resolved signals', p.accuracy !== null ? p.accuracy + '%' : 'unavailable') + tile('Reached target', String(p.correct)) + tile('Reached stop', String(p.incorrect)) + tile('Still open', String(p.open)) + tile('No result in 48 candles', String(p.unresolved)) + tile('Ambiguous (stop + target in one candle)', String(p.ambiguous)) + tile('Average result', val(p.avgRR, ' R')) + '</div>'
        + '<div class="' + (resolved < MIN_SAMPLE ? 'ssc-info' : 'ssc-mut') + '">' + (resolved ? resolved + ' resolved signal' + (resolved === 1 ? '' : 's') + (resolved < MIN_SAMPLE ? ': too few to judge the method. ' + MIN_SAMPLE + ' or more is a fair start.' : '.') : 'No signal has been resolved yet. Results appear after later candles reach a target or stop.')
        + ' Recorded in this browser: ' + p.buy + ' BUY, ' + p.sell + ' SELL, ' + p.wait + ' WAIT.' + (p.avgMae !== null && p.avgMfe !== null ? ' Average move against ' + p.avgMae + ' R, in favour ' + p.avgMfe + ' R.' : '') + '</div>'
        + '<div class="ssc-perf">' + grp('By market', p.byInstrument) + grp('By timeframe', p.byTimeframe) + grp('By model', p.byModel) + '</div></div>'
        + '<div class="ssc-mut" style="margin-top:10px">Judged from later closed candles of the same market and timeframe, not from filled trades. A candle that touches both stop and target is recorded as AMBIGUOUS (the order inside the candle cannot be known from OHLC) and is excluded from the hit rate.</div>';
    }
  };
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] as number : ((s[s.length / 2 - 1] as number) + (s[s.length / 2] as number)) / 2; };

  /* -------------------------------------------------------------- events */
  function setSelected(list: string[]): void { prefs = { ...prefs, selected: [...new Set(list.filter(d => known.includes(d)))] }; save(); render(); }
  function onClick(e: Event): void {
    const t = e.target as HTMLElement;
    const b = t.closest('button') as HTMLButtonElement | null;
    if (!b || b.disabled || !root.contains(b)) return;
    const rm = b.getAttribute('data-ssc-rm'), fo = b.getAttribute('data-ssc-focus'), ca = b.getAttribute('data-ssc-cancel');
    if (rm) { setSelected(prefs.selected.filter(d => d !== rm)); return; }
    const tfPick = b.getAttribute('data-ssc-tf'), size = b.getAttribute('data-ssc-size');
    if (fo) { st.focus = st.focus === fo ? null : fo; st.evidenceTf = ''; render(); return; }
    if (tfPick) { st.evidenceTf = tfPick; render(); return; }
    if (size) { try { deps.onSize?.(size); } catch { /* the estimate is optional */ } return; }
    if (ca) { cancelOne(ca); return; }
    switch (b.getAttribute('data-ssc-act')) {
      case 'all': setSelected(MARKETS.map(m => m.display)); break;
      case 'defaults': setSelected([...DEFAULT_MARKETS]); break;
      case 'none': setSelected([]); break;
      case 'wlSave': {
        const name = st.wlName.trim().slice(0, 32);
        if (!name || !prefs.selected.length) { st.message = 'Name the watchlist and select at least one market first.'; render(); break; }
        prefs = { ...prefs, watchlists: [...prefs.watchlists.filter(w => w.name !== name), { name, markets: [...prefs.selected] }].slice(-20) }; save();
        st.message = 'Watchlist "' + name + '" saved (' + prefs.selected.length + ' markets).'; st.wlName = ''; render(); break;
      }
      case 'wlDelete': {
        const sel = root.querySelector('[data-ssc="wlLoad"]') as HTMLSelectElement | null;
        const name = sel?.value || '';
        if (!name) { st.message = 'Choose a watchlist in "Load watchlist…" first.'; render(); break; }
        prefs = { ...prefs, watchlists: prefs.watchlists.filter(w => w.name !== name) }; save(); st.message = 'Watchlist "' + name + '" deleted.'; render(); break;
      }
      case 'start': void startScan(); break;
      case 'pause': pause(); break;
      case 'resume': resumeScan(); break;
      case 'stop': st.stopped = true; stopScan(); break;
      case 'clearFilters': st.filter = { status: '', freshness: '', category: '', search: '' }; render(); break;
      case 'pickAll': for (const r of st.results.values()) if (r.decision && r.decision.direction !== 'WAIT' && r.decision.fresh && !r.decision.essentialMissing) st.picked.add(r.display); render(); break;
      case 'pickNone': st.picked.clear(); render(); break;
      case 'review': reviewSelected(); break;
      case 'confirm': void confirmCurrent(); break;
      case 'cancelAll': cancelAll(); break;
      default: break;
    }
  }
  function onChange(e: Event): void {
    const t = e.target as HTMLInputElement;
    const mkt = t.getAttribute('data-ssc-mkt'), pick = t.getAttribute('data-ssc-pick'), risk = t.getAttribute('data-ssc-risk') as keyof RiskSettings | null, k = t.getAttribute('data-ssc');
    if (mkt) { setSelected(t.checked ? [...prefs.selected, mkt] : prefs.selected.filter(d => d !== mkt)); return; }
    if (pick) { if (t.checked) st.picked.add(pick); else st.picked.delete(pick); render(); return; }
    if (risk) {
      const c = checkRiskField(risk, t.value);
      if (c.ok) { prefs = { ...prefs, risk: { ...prefs.risk, [risk]: c.value } }; delete st.riskErrors[risk]; save(); }
      else st.riskErrors[risk] = c.reason;
      render(); return;
    }
    if (k === 'fStatus') { st.filter.status = t.value; render(); return; }
    if (k === 'fFresh') { st.filter.freshness = t.value; render(); return; }
    if (k === 'fCat') { st.filter.category = t.value; render(); return; }
    if (k === 'tf' && (SELECTABLE_TFS as readonly string[]).includes(t.value)) { prefs = { ...prefs, tf: t.value as SelectableTf }; save(); st.picked.clear(); render(); return; }
    if (k === 'minRR') { const v = Number(t.value); if (Number.isFinite(v) && v >= MIN_RR_RANGE[0] && v <= MIN_RR_RANGE[1]) { prefs = { ...prefs, minRR: v }; save(); } else st.message = 'Minimum R:R must be between 1:' + MIN_RR_RANGE[0] + ' and 1:' + MIN_RR_RANGE[1] + '.'; render(); return; }
    if (k === 'maxSpread') {
      const v = t.value.trim() === '' ? null : Number(t.value);
      if (v === null || (Number.isFinite(v) && v > 0 && v <= 10000)) { prefs = { ...prefs, maxSpreadPoints: v }; save(); st.message = ''; }
      else st.message = 'Maximum spread must be a positive number of points, or blank for off.';
      render(); return;
    }
    if (k === 'wlLoad') { const w = prefs.watchlists.find(x => x.name === t.value); if (w) { st.message = 'Loaded watchlist "' + w.name + '".'; setSelected([...w.markets]); } return; }
    if (k === 'liveAck') { deps.manual?.setLiveAck(t.checked); render(); }
  }
  function onInput(e: Event): void {
    const t = e.target as HTMLInputElement, k = t.getAttribute('data-ssc');
    if (k === 'search') { st.search = t.value.slice(0, 24); const el = root.querySelector('[data-ssc-sec="A"]') as HTMLElement | null; const list = el?.querySelector('[data-ssc="markets"]'); if (list) { const f = st.search.toLowerCase().replace(/[^a-z0-9]/g, ''); for (const lab of Array.from(list.querySelectorAll('label'))) { const d = lab.querySelector('input')?.getAttribute('data-ssc-mkt') ?? ''; const m = marketOf(d); (lab as HTMLElement).style.display = !f || (m && [m.display, m.symbol, m.name ?? '', ...m.aliases].some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '').includes(f))) ? '' : 'none'; } } }
    else if (k === 'wlName') st.wlName = t.value.slice(0, 32);
    else if (k === 'fSearch') { st.filter.search = t.value.slice(0, 24); render(); }
  }
  function onToggle(e: Event): void { const t = e.target as HTMLElement; if (t.getAttribute?.('data-ssc') === 'marketsMore') st.marketsOpen = (t as HTMLDetailsElement).open; }
  function onFocusOut(): void { setTimeout(() => { if (deferred) { deferred = false; render(); } }, 0); }
  root.addEventListener('click', onClick);
  /* What a person typed or ticked is not in the markup: redraw that section next time, so a refused or limited value shows as it is stored. */
  const touched = (e: Event) => { const el = (e.target as Element | null)?.closest('[data-ssc-sec]'); for (let n: Element | null | undefined = el; n; n = n.parentElement?.closest('[data-ssc-sec]')) drawn.delete(n); };
  root.addEventListener('change', touched);
  root.addEventListener('input', touched);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('focusout', onFocusOut);
  root.addEventListener('toggle', onToggle, true); // "toggle" does not bubble

  return {
    show(): void {
      st.visible = true;
      const M = deps.manual;
      if (M && !off) { off = M.subscribe(() => render()); try { startedStore = (M.getSnapshot() as { visible?: boolean }).visible !== true; if (startedStore) M.start(); } catch { startedStore = false; } }
      render();
      void heartbeatTick(); // immediate first 5-second-cycle update (single-flight)
      if (ageTimer === null) ageTimer = (deps.setInterval ?? globalThis.setInterval)(() => { void heartbeatTick(); }, HEARTBEAT_MS); // ONE 5s timer: quotes, status, health, expiry, incremental analysis
    },
    hide(): void { st.visible = false; if (ageTimer !== null) { (deps.clearInterval ?? globalThis.clearInterval)(ageTimer as number); ageTimer = null; } if (off) { off(); off = null; } if (startedStore) { try { deps.manual?.stop(); } catch { /* ignore */ } startedStore = false; } },
    dispose(): void {
      this.hide(); disposed = true; stopScan();
      root.removeEventListener('click', onClick); if (soon !== null) { clearTimeout(soon); soon = null; } root.removeEventListener('change', touched); root.removeEventListener('input', touched); root.removeEventListener('change', onChange); root.removeEventListener('input', onInput); root.removeEventListener('focusout', onFocusOut); root.removeEventListener('toggle', onToggle, true);
      root.innerHTML = '';
    },
    heartbeat: heartbeatSnapshot,
    subscribeHeartbeat(fn: (s: HeartbeatSnapshot) => void): () => void {
      hbListeners.add(fn); return () => hbListeners.delete(fn);
    },
    setTimeframe(tf: string): boolean {
      if (!(SELECTABLE_TFS as readonly string[]).includes(tf)) return false;
      prefs = { ...prefs, tf: tf as SelectableTf };
      st.picked.clear(); save(); hb.previous.clear(); render(); notifyHeartbeat();
      return true;
    },
    setSearch(text: string): void {
      st.filter.search = String(text ?? '').slice(0, 24); render();
    },
    setMaxSpreadPoints(points: number | null): void {
      prefs = { ...prefs, maxSpreadPoints: points !== null && Number.isFinite(points) && points > 0 ? Math.min(10000, points) : null };
      save(); refreshLiveStatus(deps.now()); render(); notifyHeartbeat();
    },
    stageManual(display: string, direction: 'BUY' | 'SELL'): Promise<string | null> {
      if (stopped()) { st.message = 'EMERGENCY STOP ALL is active; no order was queued.'; render(); return Promise.resolve('EMERGENCY_STOP'); }
      if (!local()) { st.message = 'DEMO orders run only in the PC-local app next to MetaTrader 5.'; render(); return Promise.resolve('LOCAL_APP_REQUIRED'); }
      const r = st.results.get(display), v = r?.live ?? (r ? liveViewOf(r, deps.now()) : null);
      if (!v || !v.executable || v.side !== direction) {
        st.message = display + ' has no fresh executable ' + direction + ' signal; no order was queued.';
        render(); return Promise.resolve('NO_EXECUTABLE_SIGNAL');
      }
      if (st.reviewing || st.queue.some(q => q.status !== 'ACCEPTED' && q.status !== 'REJECTED' && q.status !== 'CANCELLED')) {
        st.message = 'Finish or cancel the current order review first.'; render(); return Promise.resolve('REVIEW_IN_PROGRESS');
      }
      st.picked = new Set([display]);
      reviewSelected();
      return Promise.resolve(st.queue.length ? null : (st.message || 'ORDER_NOT_QUEUED'));
    },
    terminal: (): TerminalView => {
      const rs = [...st.results.values()], src = new Set<string>();
      for (const x of rs) if (isObj(x.analysis) && typeof x.analysis.source === 'string' && x.analysis.source) src.add(x.analysis.source);
      return { rows: rankedRows(), tf: prefs.tf, running: st.running, done: rs.filter(x => x.status === 'DONE' || x.status === 'FAILED').length, finishedAt: st.finishedAt, sources: [...src].slice(0, 4), environment: snap()?.account?.environment ?? null, local: local(), currency: snap()?.account?.currency ?? null };
    },
    scan: () => { st.stopped = false; return scanNow(false); },
    scanIfDue,
    open(display: string): void { if (!st.results.has(display)) return; st.filter = { status: '', freshness: '', category: '', search: '' }; st.focus = display; st.evidenceTf = ''; render(); },
    ladder: ladderOf,
    size: sizeOf,
    state: () => ({ selected: [...prefs.selected], tf: prefs.tf, running: st.running, paused: st.paused, maxSpreadPoints: prefs.maxSpreadPoints }),
    summary: (): ScanSummary => {
      const f = facts(), rs = [...st.results.values()], dec = (d: string) => rs.filter(r => r.status === 'DONE' && !r.decision?.essentialMissing && r.decision?.direction === d).length; // a market without data is not a WAIT
      const s = snap(), cap = s?.connection.capability?.maxDailyLossPct ?? null;
      return {
        running: st.running, paused: st.paused, tf: prefs.tf, selected: prefs.selected.length, total: rs.length,
        done: rs.filter(r => r.status === 'DONE').length, failed: rs.filter(r => r.status === 'FAILED' || (r.status === 'DONE' && !!r.decision?.essentialMissing)).length,
        buy: dec('BUY'), sell: dec('SELL'), wait: dec('WAIT'),
        validated: rs.filter(r => r.decision && r.decision.direction !== 'WAIT' && r.decision.fresh && !r.decision.essentialMissing).length,
        picked: st.picked.size, queued: st.queue.filter(q => q.status === 'QUEUED' || q.status === 'PREVIEW' || q.status === 'REVIEW' || q.status === 'SUBMITTING').length,
        finishedAt: st.finishedAt, environment: f.environment, equity: f.equity,
        balance: s?.account?.balance ?? null, freeMargin: s?.account?.freeMargin ?? null,
        currency: s?.account?.currency ?? null,
        positions: f.positions ? f.positions.length : null, positionCap: Math.max(1, Math.min(prefs.risk.maxConcurrent, f.bridgePositionCap)),
        loss: { level: f.loss.level, dailyPct: f.loss.dailyPct, weeklyPct: f.loss.weeklyPct, detail: f.loss.detail },
        dailyLimitPct: cap !== null && cap > 0 ? Math.min(cap, prefs.risk.maxDailyLossPct) : prefs.risk.maxDailyLossPct, weeklyLimitPct: prefs.risk.maxWeeklyLossPct,
        ordersToday: f.sessionCount,
        heartbeatAt: hb.at, heartbeatMs: HEARTBEAT_MS,
        freshness: hb.freshness, connection: hb.connection, lastQuoteAt: hb.quoteAt, lastUpdateAt: hb.updateAt,
        lastSuccessfulScanAt: hb.lastSuccessfulScanAt, nextScheduledScanAt: hb.nextScheduledScanAt,
        failedSymbols: [...hb.failedSymbols].map(([display, detail]) => ({ display, detail })),
        stopped: stopped()
      };
    }
  };
}
