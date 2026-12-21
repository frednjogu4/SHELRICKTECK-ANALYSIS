/*
 * Sniper Entry — multi-market scanner and DEMO order review (owner correction, 21 Dec 2026).
 *
 * Part of the existing Sniper Entry desk (src/sniperdesk), not a second engine: every result comes from
 * decision.ts on the shared analysis service (main.js sharedAnalysis — one request per market and timeframe,
 * cached until the next candle closes), and every order goes through the app's single execution store
 * (src/manual: fresh bridge preview, explicit per-order confirmation, PC-local app, verified DEMO only).
 *
 *   A Market selection   one / several / all, search, remove, saved watchlists (localStorage)
 *   B Timeframe          D1 · H4 · H1 · M30 · M15 · M5 · M1 (H3 listed, not served), minimum R:R
 *   C Scanner            start / pause / resume / stop, stage per instrument, parallel (3 at a time), latency
 *   D Signal results     Instrument · Direction · Timeframe · Confidence (model score) · Status — real results only
 *   E Analysis details   four models, structure, timeframes, supporting / conflicting evidence, limitations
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

type Obj = Record<string, unknown>;

export interface ScannerStore {
  getSnapshot(): {
    readonly flow: Flow | null;
    readonly account: { readonly environment: 'demo' | 'real' | null; readonly equity: number | null; readonly balance: number | null; readonly margin: number | null; readonly freeMargin: number | null; readonly dailyRealized: number | null; readonly floating: number | null; readonly currency: string | null } | null;
    readonly connection: { readonly capability: { readonly maxDailyLossPct: number; readonly maxRiskPct: number; readonly demoMaxOpenPositions?: number } | null };
    readonly positions: { readonly items: readonly Position[]; readonly state: string };
    readonly pending: { readonly items: readonly unknown[]; readonly state: string };
    readonly deals: { readonly items: readonly Deal[]; readonly state: string };
    readonly rows: readonly { readonly display: string; readonly bridgeSymbol: string; readonly status: string; readonly spec: { readonly tickSize: number | null; readonly tickValue: number | null } | null }[];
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
  readonly currency: string | null;
  readonly positions: number | null;
  readonly positionCap: number;
  readonly loss: { readonly level: 'OK' | 'WARN' | 'BLOCKED' | 'UNKNOWN'; readonly dailyPct: number | null; readonly weeklyPct: number | null; readonly detail: string };
  readonly dailyLimitPct: number;
  readonly weeklyLimitPct: number;
  readonly ordersToday: number;
}
export interface ScannerHandle { show(): void; hide(): void; dispose(): void; state(): { selected: string[]; tf: string; running: boolean; paused: boolean }; summary(): ScanSummary }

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
`;

interface Result {
  display: string;
  symbol: string;
  stage: string;
  status: 'QUEUED' | 'SCANNING' | 'DONE' | 'FAILED' | 'CANCELLED';
  decision: SniperDecision | null;
  evidence: TfEvidence[];
  ms: number | null;
  error: string;
}
interface QueueItem { key: string; display: string; status: 'QUEUED' | 'PREVIEW' | 'REVIEW' | 'SUBMITTING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED'; detail: string }

const CONCURRENCY = 3;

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
    queue: [] as QueueItem[], reviewing: null as string | null, message: '', riskErrors: {} as Record<string, string>, wlName: '', visible: false
  };
  let off: (() => void) | null = null, startedStore = false, deferred = false, disposed = false;
  const resume: (() => void)[] = [];

  const save = () => { if (!savePrefs(deps.storage, prefs)) st.message = 'Settings could not be saved in this browser (storage unavailable); they apply until the page reloads.'; };
  const snap = () => { try { return deps.manual?.getSnapshot() ?? null; } catch { return null; } };
  const local = () => deps.localApp() && !deps.hosted();
  const marketOf = (display: string) => MARKETS.find(m => m.display === display) ?? null;

  /* -------------------------------------------------------------- scanning */
  async function analyseOne(display: string, runId: number): Promise<void> {
    const m = marketOf(display);
    if (!m) return;
    const r: Result = { display, symbol: m.symbol, stage: 'Scanning', status: 'SCANNING', decision: null, evidence: [], ms: null, error: '' };
    st.results.set(display, r); render();
    const t0 = deps.now();
    try {
      const tf = prefs.tf;
      const [evidence, quote] = await Promise.all([
        Promise.all(planTfs(tf).map(t => withTimeout(deps.analyze(m.symbol, t), 25_000).then(x => evidenceFrom(t as EvidenceTf, x), (e: unknown) => evidenceFrom(t as EvidenceTf, { status: 'UNAVAILABLE', detail: errText(e) })))),
        quoteFor(m.symbol)
      ]);
      if (runId !== st.runId) return; // superseded (stopped or restarted)
      r.stage = 'Data received'; r.evidence = evidence;
      const d = decide({ symbol: m.symbol, tf, evidence, quote, minRR: prefs.minRR, now: deps.now() });
      r.stage = d.essentialMissing ? 'Data missing' : d.direction === 'WAIT' ? 'Analysis completed · WAIT' : 'Signal validated';
      r.decision = d; r.status = 'DONE'; r.ms = deps.now() - t0;
      track(display, d, evidence);
    } catch (e) { if (runId === st.runId) { r.status = 'FAILED'; r.error = errText(e); r.stage = 'Failed'; r.ms = deps.now() - t0; } }
    render();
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

  async function startScan(): Promise<void> {
    if (!prefs.selected.length) { st.message = 'Select at least one market (section A).'; render(); return; }
    const runId = ++st.runId;
    st.running = true; st.paused = false; st.startedAt = deps.now(); st.finishedAt = null; st.message = '';
    const list = [...prefs.selected];
    for (const d of list) st.results.set(d, { display: d, symbol: marketOf(d)?.symbol ?? d, stage: 'Queued', status: 'QUEUED', decision: null, evidence: [], ms: null, error: '' });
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
    try { deps.audit('SNIPER_SCAN', { markets: list.length, tf: prefs.tf, ms: st.finishedAt - st.startedAt }); } catch { /* best effort */ }
    render();
  }
  function pause(): void { if (st.running) { st.paused = true; render(); } }
  function resumeScan(): void { if (st.running && st.paused) { st.paused = false; resume.splice(0).forEach(f => f()); render(); } }
  function stopScan(): void {
    st.runId++; st.running = false; st.paused = false; resume.splice(0).forEach(f => f());
    for (const r of st.results.values()) if (r.status === 'QUEUED' || r.status === 'SCANNING') { r.status = 'CANCELLED'; r.stage = 'Stopped'; }
    render();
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
  const sections = ['msg', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'P'] as const;
  function render(): void {
    if (!st.visible || disposed) return;
    if (!root.querySelector('[data-ssc-root]')) {
      root.innerHTML = '<div class="ssc" data-ssc-root><div class="ssc-row" style="justify-content:space-between"><div><h2>Sniper Entry · multi-market scanner</h2><div class="ssc-mut">Selected timeframe drives every analysis · four models + structure · DEMO orders only, each with its own broker preview and confirmation · confidence is a model score, not a probability</div></div></div>'
        + '<div data-ssc-sec="msg"></div><div class="ssc-grid">' + ['A', 'B', 'C', 'G'].map(k => '<section class="ssc-card" data-ssc-sec="' + k + '"></section>').join('') + '</div>'
        + '<div class="ssc-grid">' + ['D', 'E'].map(k => '<section class="ssc-card" data-ssc-sec="' + k + '"></section>').join('') + '</div>'
        + '<div class="ssc-grid">' + ['F', 'H', 'P'].map(k => '<section class="ssc-card" data-ssc-sec="' + k + '"></section>').join('') + '</div></div>';
    }
    const active = doc.activeElement;
    for (const k of sections) {
      const el = root.querySelector('[data-ssc-sec="' + k + '"]') as HTMLElement | null;
      if (!el) continue;
      if (active && el.contains(active) && (active.tagName === 'SELECT' || active.tagName === 'INPUT')) { deferred = true; continue; }
      const markup = SECTION[k]();
      if (el.innerHTML !== markup) {
        const lists = Array.from(el.querySelectorAll('.ssc-list')).map(x => (x as HTMLElement).scrollTop);
        el.innerHTML = markup;
        Array.from(el.querySelectorAll('.ssc-list')).forEach((x, i) => { (x as HTMLElement).scrollTop = lists[i] ?? 0; });
      }
    }
  }
  const dirCls = (d: string) => (d === 'BUY' ? 'buy' : d === 'SELL' ? 'sell' : 'wait');
  const fmt = (v: number | null) => (v === null ? '—' : Math.abs(v) >= 100 ? v.toFixed(2) : Math.abs(v) >= 1 ? v.toFixed(4) : v.toFixed(5));
  const SECTION: Record<(typeof sections)[number], () => string> = {
    msg: () => (st.message ? '<div class="ssc-info" data-ssc="message" role="status">' + esc(st.message) + '</div>' : ''),
    A: () => {
      const f = st.search.toLowerCase().replace(/[^a-z0-9]/g, '');
      const list = MARKETS.filter(m => !f || [m.display, m.symbol, m.name ?? '', ...m.aliases].some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '').includes(f)));
      const offered = (d: string) => snap()?.rows.find(r => r.display === d)?.status === 'NOT_OFFERED' ? ' <span class="ssc-mut">(not on your account)</span>' : '';
      return '<h3>A · Market selection</h3>'
        + '<div class="ssc-row"><input data-ssc="search" type="search" placeholder="Search markets…" value="' + esc(st.search) + '" aria-label="Search markets"><button class="ssc-btn" data-ssc-act="all">Select all</button><button class="ssc-btn" data-ssc-act="defaults">Owner list</button><button class="ssc-btn" data-ssc-act="none">Clear</button></div>'
        + '<div class="ssc-list" data-ssc="markets" role="group" aria-label="Markets">' + list.map(m => '<label><input type="checkbox" data-ssc-mkt="' + esc(m.display) + '"' + (prefs.selected.includes(m.display) ? ' checked' : '') + '> ' + esc(m.display) + ' <span class="ssc-mut">' + esc(m.category) + '</span>' + offered(m.display) + '</label>').join('') + '</div>'
        + '<div data-ssc="chips" style="margin-top:6px">' + (prefs.selected.length ? prefs.selected.map(d => '<span class="ssc-chip">' + esc(d) + '<button data-ssc-rm="' + esc(d) + '" aria-label="Remove ' + esc(d) + '">×</button></span>').join('') : '<span class="ssc-mut">No market selected.</span>') + '</div>'
        + '<div class="ssc-mut">' + prefs.selected.length + ' selected · saved in this browser</div>'
        + '<div class="ssc-row" style="margin-top:6px"><input data-ssc="wlName" placeholder="Watchlist name" maxlength="32" value="' + esc(st.wlName) + '"><button class="ssc-btn" data-ssc-act="wlSave">Save watchlist</button>'
        + (prefs.watchlists.length ? '<select data-ssc="wlLoad" aria-label="Load watchlist"><option value="">Load watchlist…</option>' + prefs.watchlists.map(w => '<option value="' + esc(w.name) + '">' + esc(w.name) + ' (' + w.markets.length + ')</option>').join('') + '</select><button class="ssc-btn" data-ssc-act="wlDelete">Delete loaded</button>' : '') + '</div>';
    },
    B: () => '<h3>B · Timeframe</h3><div class="ssc-row"><select data-ssc="tf" aria-label="Scanner timeframe">'
      + (['D1', 'H4', 'H3', 'H1', 'M30', 'M15', 'M5', 'M1'] as const).map(t => t === 'H3' ? '<option value="H3" disabled>H3 — not served</option>' : '<option' + (t === prefs.tf ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>'
      + '<label class="ssc-mut">Min R:R 1:<input data-ssc="minRR" type="number" min="' + MIN_RR_RANGE[0] + '" max="' + MIN_RR_RANGE[1] + '" step="0.1" value="' + prefs.minRR + '" style="width:60px"></label></div>'
      + '<div class="ssc-mut" style="margin-top:6px">' + esc(prefs.tf) + ' drives the analysis' + (TF_PLAN[prefs.tf].length ? ' · ' + TF_PLAN[prefs.tf].map(p => p.tf + ' ' + ROLE_TEXT[p.role]).join(' · ') : '') + '. Supporting timeframes are optional: when one is missing the scan continues, says so and lowers the score. H3 candles are not served by the data provider, so H3 is never synthesised.</div>',
    C: () => {
      const rs = [...st.results.values()];
      const done = rs.filter(r => r.status === 'DONE' || r.status === 'FAILED').length;
      const ms = rs.map(r => r.ms).filter((x): x is number => x !== null);
      return '<h3>C · Scanner</h3><div class="ssc-row">'
        + '<button class="ssc-btn ssc-go" data-ssc-act="start"' + (st.running && !st.paused ? ' disabled' : '') + '>' + (st.running ? 'Restart scan' : 'Start scan') + '</button>'
        + '<button class="ssc-btn" data-ssc-act="pause"' + (!st.running || st.paused ? ' disabled' : '') + '>Pause</button>'
        + '<button class="ssc-btn" data-ssc-act="resume"' + (!st.paused ? ' disabled' : '') + '>Resume</button>'
        + '<button class="ssc-btn" data-ssc-act="stop"' + (!st.running ? ' disabled' : '') + '>Stop</button></div>'
        + '<div class="ssc-mut" data-ssc="scanState" style="margin-top:6px">' + (st.running ? (st.paused ? 'PAUSED' : 'SCANNING') + ' · ' + done + ' / ' + rs.length + ' markets · ' + CONCURRENCY + ' in parallel' : st.finishedAt ? 'Scan completed · ' + rs.length + ' markets in ' + ((st.finishedAt - st.startedAt) / 1000).toFixed(1) + ' s' + (ms.length ? ' · per market median ' + (median(ms) / 1000).toFixed(1) + ' s' : '') : 'Idle. Results come only from real provider candles; markets whose data is missing are shown as such.') + '</div>'
        + (rs.length ? '<div class="ssc-mut">Stages: Scanning → Data received → Indicators calculated → Structure confirmed → Signal validated → Analysis completed</div>' : '');
    },
    D: () => {
      const rs = [...st.results.values()];
      if (!rs.length) return '<h3>D · Signal results</h3><div class="ssc-mut">No scan yet. Choose markets (A) and a timeframe (B), then Start scan (C).</div>';
      return '<h3>D · Signal results</h3><table data-ssc="results"><thead><tr><th></th><th>Instrument</th><th>Direction</th><th>Timeframe</th><th>Confidence</th><th>Status</th></tr></thead><tbody>'
        + rs.map(r => {
          const d = r.decision, valid = !!d && d.direction !== 'WAIT' && d.fresh && !d.essentialMissing;
          const status = r.status === 'DONE' ? (d?.essentialMissing ? 'Data missing: ' + d.essentialMissing : d?.direction === 'WAIT' ? 'WAIT · ' + (d.reasons[0] ?? '') : 'Validated' + (d && d.limitations.length ? ' · ' + d.limitations.length + ' limitation(s)' : '')) : r.status === 'FAILED' ? 'Failed: ' + r.error : r.stage;
          return '<tr data-ssc-row="' + esc(r.display) + '" data-focus="' + (st.focus === r.display) + '"><td>' + (valid ? '<input type="checkbox" data-ssc-pick="' + esc(r.display) + '"' + (st.picked.has(r.display) ? ' checked' : '') + ' aria-label="Select ' + esc(r.display) + ' for a DEMO order">' : '') + '</td>'
            + '<td><button class="ssc-btn" data-ssc-focus="' + esc(r.display) + '">' + esc(r.display) + '</button></td><td class="' + dirCls(d?.direction ?? 'WAIT') + '">' + esc(d ? d.direction : '…') + '</td><td>' + esc(d?.tf ?? prefs.tf) + '</td>'
            + '<td>' + (d && !d.essentialMissing ? d.confidence + '/100' : '—') + '</td><td class="ssc-mut">' + esc(status.slice(0, 140)) + (r.ms !== null ? ' · ' + (r.ms / 1000).toFixed(1) + ' s' : '') + '</td></tr>';
        }).join('') + '</tbody></table>';
    },
    E: () => {
      const r = st.focus ? st.results.get(st.focus) : null, d = r?.decision;
      if (!r || !d) return '<h3>E · Analysis details</h3><div class="ssc-mut">Click an instrument in the results to see its four models, structure, timeframes and evidence.</div>';
      const li = (xs: readonly string[]) => xs.length ? '<ul>' + xs.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '<div class="ssc-mut">None.</div>';
      return '<h3>E · Analysis details · ' + esc(r.display) + ' ' + esc(d.tf) + '</h3>'
        + '<div class="ssc-row"><span class="' + dirCls(d.direction) + '" style="font-size:18px">' + d.direction + '</span><span class="ssc-mut">Model score ' + d.confidence + '/100 (not a probability) · data ' + d.dataQuality + (d.expiresAt ? ' · expires ' + new Date(d.expiresAt).toISOString().slice(11, 16) + ' UTC' : '') + '</span></div>'
        + (d.direction !== 'WAIT' ? '<div class="ssc-info">Entry ' + fmt(d.entry) + (d.entrySource === 'BROKER_QUOTE' ? ' (broker quote)' : ' (last close)') + ' · SL ' + fmt(d.sl) + ' · TP ' + fmt(d.tp) + ' · R:R 1:' + (d.rr ?? 0).toFixed(2) + '</div>' : '<div class="ssc-info">Why WAIT:' + li(d.reasons) + '</div>')
        + '<table><tbody>' + d.models.map(m => '<tr><td>' + esc(m.name) + '</td><td class="' + (m.vote === 'BULLISH' ? 'ok' : m.vote === 'BEARISH' ? 'no' : 'wn') + '">' + (m.available ? esc(m.vote) + ' ' + Math.round(m.strength * 100) + '%' : 'unavailable') + '</td></tr><tr><td colspan="2" class="ssc-mut">' + esc(m.detail) + '</td></tr>').join('') + '</tbody></table>'
        + '<div class="ssc-mut" style="margin-top:4px"><b>Structure:</b> ' + esc(d.structure ? d.structure.detail + (d.structure.sweep ? ' · ' + d.structure.sweep : '') : 'not available') + '</div>'
        + '<div class="ssc-mut"><b>Timeframes:</b> ' + esc(d.tf + ' selected · ' + d.context.map(c => c.tf + ' ' + ROLE_TEXT[c.role] + ' ' + (c.status === 'AVAILABLE' ? (c.agrees === true ? 'agrees' : c.agrees === false ? 'against' : 'neutral') : c.status)).join(' · ')) + '</div>'
        + '<b>Supporting</b>' + li(d.supporting) + '<b>Conflicting</b>' + li(d.conflicting) + '<b>Limitations</b>' + li(d.limitations);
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
      const p = perfStats(perf);
      const grp = (title: string, g: readonly { key: string; total: number; correct: number; incorrect: number; accuracy: number | null }[]) => g.length ? '<div class="ssc-mut"><b>' + title + ':</b> ' + g.slice(0, 8).map(x => esc(x.key) + ' ' + x.correct + '/' + (x.correct + x.incorrect) + (x.accuracy !== null ? ' (' + x.accuracy + '%)' : '')).join(' · ') + '</div>' : '';
      return '<h3>Signal performance</h3><div class="ssc-mut" data-ssc="perf">' + p.total + ' signals · BUY ' + p.buy + ' · SELL ' + p.sell + ' · WAIT ' + p.wait + '<br>Correct ' + p.correct + ' · incorrect ' + p.incorrect + ' · unresolved ' + p.unresolved + ' · still open ' + p.open
        + '<br>Accuracy ' + (p.accuracy !== null ? p.accuracy + '% of resolved signals' : 'not yet available (no resolved signal)') + ' · avg MAE ' + (p.avgMae ?? '—') + 'R · avg MFE ' + (p.avgMfe ?? '—') + 'R · avg R achieved ' + (p.avgRR ?? '—') + '</div>'
        + grp('By instrument', p.byInstrument) + grp('By timeframe', p.byTimeframe) + grp('By model', p.byModel)
        + '<div class="ssc-mut">Resolved from later closed candles of the same market and timeframe (a bar touching both stop and target counts as incorrect). Unresolved = neither level within ' + 48 + ' candles.</div>';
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
    if (fo) { st.focus = fo; render(); return; }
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
      case 'stop': stopScan(); break;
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
    if (k === 'tf' && (SELECTABLE_TFS as readonly string[]).includes(t.value)) { prefs = { ...prefs, tf: t.value as SelectableTf }; save(); st.picked.clear(); render(); return; }
    if (k === 'minRR') { const v = Number(t.value); if (Number.isFinite(v) && v >= MIN_RR_RANGE[0] && v <= MIN_RR_RANGE[1]) { prefs = { ...prefs, minRR: v }; save(); } else st.message = 'Minimum R:R must be between 1:' + MIN_RR_RANGE[0] + ' and 1:' + MIN_RR_RANGE[1] + '.'; render(); return; }
    if (k === 'wlLoad') { const w = prefs.watchlists.find(x => x.name === t.value); if (w) { st.message = 'Loaded watchlist "' + w.name + '".'; setSelected([...w.markets]); } return; }
    if (k === 'liveAck') { deps.manual?.setLiveAck(t.checked); render(); }
  }
  function onInput(e: Event): void {
    const t = e.target as HTMLInputElement, k = t.getAttribute('data-ssc');
    if (k === 'search') { st.search = t.value.slice(0, 24); const el = root.querySelector('[data-ssc-sec="A"]') as HTMLElement | null; const list = el?.querySelector('[data-ssc="markets"]'); if (list) { const f = st.search.toLowerCase().replace(/[^a-z0-9]/g, ''); for (const lab of Array.from(list.querySelectorAll('label'))) { const d = lab.querySelector('input')?.getAttribute('data-ssc-mkt') ?? ''; const m = marketOf(d); (lab as HTMLElement).style.display = !f || (m && [m.display, m.symbol, m.name ?? '', ...m.aliases].some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '').includes(f))) ? '' : 'none'; } } }
    else if (k === 'wlName') st.wlName = t.value.slice(0, 32);
  }
  function onFocusOut(): void { setTimeout(() => { if (deferred) { deferred = false; render(); } }, 0); }
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('focusout', onFocusOut);

  return {
    show(): void {
      st.visible = true;
      const M = deps.manual;
      if (M && !off) { off = M.subscribe(() => render()); try { startedStore = (M.getSnapshot() as { visible?: boolean }).visible !== true; if (startedStore) M.start(); } catch { startedStore = false; } }
      render();
    },
    hide(): void { st.visible = false; if (off) { off(); off = null; } if (startedStore) { try { deps.manual?.stop(); } catch { /* ignore */ } startedStore = false; } },
    dispose(): void {
      this.hide(); disposed = true; stopScan();
      root.removeEventListener('click', onClick); root.removeEventListener('change', onChange); root.removeEventListener('input', onInput); root.removeEventListener('focusout', onFocusOut);
      root.innerHTML = '';
    },
    state: () => ({ selected: [...prefs.selected], tf: prefs.tf, running: st.running, paused: st.paused }),
    summary: (): ScanSummary => {
      const f = facts(), rs = [...st.results.values()], dec = (d: string) => rs.filter(r => r.status === 'DONE' && r.decision?.direction === d).length;
      const s = snap(), cap = s?.connection.capability?.maxDailyLossPct ?? null;
      return {
        running: st.running, paused: st.paused, tf: prefs.tf, selected: prefs.selected.length, total: rs.length,
        done: rs.filter(r => r.status === 'DONE').length, failed: rs.filter(r => r.status === 'FAILED').length,
        buy: dec('BUY'), sell: dec('SELL'), wait: dec('WAIT'),
        validated: rs.filter(r => r.decision && r.decision.direction !== 'WAIT' && r.decision.fresh && !r.decision.essentialMissing).length,
        picked: st.picked.size, queued: st.queue.filter(q => q.status === 'QUEUED' || q.status === 'PREVIEW' || q.status === 'REVIEW' || q.status === 'SUBMITTING').length,
        finishedAt: st.finishedAt, environment: f.environment, equity: f.equity, currency: s?.account?.currency ?? null,
        positions: f.positions ? f.positions.length : null, positionCap: Math.max(1, Math.min(prefs.risk.maxConcurrent, f.bridgePositionCap)),
        loss: { level: f.loss.level, dailyPct: f.loss.dailyPct, weeklyPct: f.loss.weeklyPct, detail: f.loss.detail },
        dailyLimitPct: cap !== null && cap > 0 ? Math.min(cap, prefs.risk.maxDailyLossPct) : prefs.risk.maxDailyLossPct, weeklyLimitPct: prefs.risk.maxWeeklyLossPct,
        ordersToday: f.sessionCount
      };
    }
  };
}
