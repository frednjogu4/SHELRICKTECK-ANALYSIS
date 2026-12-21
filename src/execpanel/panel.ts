/*
 * Market-execution panel (owner request 18 Dec 2026): "in all analysis views a market execution
 * button: confirm your volume / lot size, select Buy or Sell, then execute depending on the signal;
 * SL and TP auto-filled every time".
 *
 * Owner correction 21 Dec 2026 ("URGENT SYSTEM CORRECTION"): the SELECTED TIMEFRAME drives the analysis.
 * D1 / H4 are optional context, never a mandatory dependency. The direction comes from the Sniper
 * selected-timeframe decision (src/sniperdesk/decision.ts: four indicator models + market structure, one
 * central score, minimum R:R); the house decision S1 is shown alongside, not scored.
 *
 * One panel, opened from the button in the header of every analysis view (main.js decides where the
 * button shows). It adds no order path of its own: it drives the app's single execution store
 * (src/manual) — fresh bridge preview, then an explicit per-order confirmation, PC-local app only.
 *
 *   - Direction: BUY / SELL / WAIT for the selected market and timeframe, with the stage display
 *     Scanning → Data received → Indicators calculated → Structure confirmed → Signal validated → Analysis completed.
 *   - Lots: prefilled from risk sizing (0.25% of equity at the stop, broker step); editable. The store
 *     and the bridge refuse more than 0.10 lots per order or more than the owner-set risk per trade at the stop.
 *   - Buy and Sell are both allowed; against the signal or on WAIT the panel warns and needs an extra tick.
 *     Stale or missing selected-timeframe data blocks approval outright.
 *   - SL / TP: filled from the analysis for the chosen side every time (src/execpanel/plan.ts), editable;
 *     the broker validates them on preview and again on confirm.
 *   - Every preview field is shown with its value or the exact reason it is missing (never a bare N/A).
 *   - The market drop-down is never redrawn while it is focused or open, and a press that starts inside the
 *     dialog never closes it (owner report 21 Dec: "the dropdown disappears").
 *   - Automatic filling follows the signal until the operator chooses a side or edits a field; late quotes never overwrite typed values.
 *   - Nothing is sent until "Confirm & execute <MODE> order". REAL orders always need the real-money box.
 */
import { MARKETS, type ManualSnapshot } from '../manual/store.ts';
import { evidenceFrom, houseReadingFrom, type DeskSignal, type EvidenceTf, type HouseReading, type TfEvidence } from '../sniperdesk/engine.ts';
import { DEFAULT_MIN_RR, MIN_RR_RANGE, SNIPER_ENGINE, TF_PLAN, ROLE_TEXT, decide, isSelectableTf, planTfs, toDeskSignal, type SelectableTf, type SniperDecision } from '../sniperdesk/decision.ts';
import { prefillRiskPct, directionWarning, levelsFor, parseLots, type LevelPlan, type Side } from './plan.ts';

type Obj = Record<string, unknown>;
type Env = 'demo' | 'real';

export interface PanelStore {
  getSnapshot(): ManualSnapshot;
  subscribe(fn: () => void): () => void;
  start(): void;
  stop(): void;
  select(display: string): void;
  prefillMarket(plan: { symbol: string; side: Side; sl: number; tp: number; riskPct: number }): { code: string | null; lots: number | null; maxLots: number | null };
  editMarket(patch: { side?: Side; lots?: string; sl?: string; tp?: string }): void;
  reviewMarket(symbol: string, environment: Env): Promise<string | null>;
  confirm(): Promise<void>;
  closeFlow(): void;
  setLiveAck(v: boolean): void;
}

export interface PanelDeps {
  readonly manual: PanelStore | null;
  /** House decision S1 for a catalogue symbol (fresh run). */
  readonly houseReading: (symbol: string) => Promise<unknown>;
  /** Shared timeframe analysis for a catalogue symbol. */
  readonly analyze: (symbol: string, tf: string) => Promise<unknown>;
  readonly localApp: () => boolean;
  readonly hosted: () => boolean;
  readonly audit: (action: string, detail: Obj) => void;
  readonly now: () => number;
  /** Remembers the timeframe and minimum R:R across refreshes (optional). */
  readonly storage?: Storage | null;
}

export interface PanelHandle { open(contextSymbol: string | null, source: string): void; close(): void; isOpen(): boolean; dispose(): void }

const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const canon = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Timed out after ' + Math.round(ms / 1000) + ' s')), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

/** Map a view's symbol ("XAU/USD", "XAUUSD", "xauusdm") to the execution catalogue, or null. */
export function catalogueDisplay(symbol: string | null): string | null {
  if (!symbol) return null;
  const c = canon(symbol);
  const hit = MARKETS.find(m => canon(m.symbol) === c || canon(m.display) === c || m.aliases.some(a => canon(a) === c))
    ?? MARKETS.find(m => [m.display, ...m.aliases].some(a => c.startsWith(canon(a))));
  return hit ? hit.display : null;
}

const STYLE_ID = 'execPanelStyles';
const CSS = `
.xp-back{position:fixed;inset:0;background:rgba(3,6,12,.66);z-index:9000;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 10px}
.xp{width:min(560px,100%);background:#0d121c;color:#d8dee9;border:1px solid #2a3346;border-radius:12px;padding:14px;font-size:13px;box-shadow:0 20px 60px rgba(0,0,0,.5)}
.xp h2{font-size:15px;margin:0;color:#fff}.xp-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.xp-sp{justify-content:space-between}.xp-mut{color:#8b95a7;font-size:12px}
.xp-mode{font-weight:800;padding:2px 8px;border-radius:6px}.xp-mode[data-env=demo]{background:rgba(46,204,143,.15);color:#2ecc8f}
.xp-mode[data-env=real]{background:rgba(240,97,109,.2);color:#f0616d}.xp-mode[data-env=none]{background:#1a2130;color:#8b95a7}
.xp-dir{font-size:20px;font-weight:900;letter-spacing:.04em;padding:4px 12px;border-radius:8px;background:#1a2130}
.xp-dir[data-dir=BUY]{color:#2ecc8f}.xp-dir[data-dir=SELL]{color:#f0616d}.xp-dir[data-dir=WAIT]{color:#e0b45c}
.xp-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:10px 0}
.xp-grid label{display:flex;flex-direction:column;gap:3px;font-size:11px;color:#8b95a7;text-transform:uppercase;letter-spacing:.05em}
.xp input,.xp select{background:#141a26;border:1px solid #2a3346;color:#e6ebf3;border-radius:6px;padding:6px 8px;font-size:13px}
.xp-side{flex:1;padding:10px;border-radius:8px;border:1px solid #2a3346;background:#141a26;color:#e6ebf3;font-weight:800;font-size:14px;cursor:pointer}
.xp-side[data-side=BUY][aria-pressed=true]{background:#1c7a55;border-color:#2ecc8f}.xp-side[data-side=SELL][aria-pressed=true]{background:#8a2b34;border-color:#f0616d}
.xp-btn{background:#1a2130;border:1px solid #2a3346;color:#e6ebf3;border-radius:7px;padding:7px 12px;cursor:pointer;font-weight:700}
.xp-btn:disabled{opacity:.45;cursor:not-allowed}.xp-go{background:#e0b45c;color:#141a26;border-color:#e0b45c}
.xp-actions{margin-top:8px}.xp-actions .xp-go{flex:1;min-height:38px}
.xp-warn{border:1px solid rgba(240,97,109,.5);background:rgba(240,97,109,.08);color:#ffd4d8;border-radius:8px;padding:8px;margin:8px 0}
.xp-info{border:1px solid #2a3346;background:#111826;border-radius:8px;padding:8px;margin:8px 0}
.xp table{width:100%;border-collapse:collapse}.xp td{padding:3px 4px;border-bottom:1px solid rgba(42,51,70,.6)}
.xp .no{color:#f0616d}.xp .ok{color:#2ecc8f}.xp .wn{color:#e0b45c}
.xp-stages{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}.xp-stage{font-size:11px;padding:2px 6px;border-radius:5px;background:#141a26;color:#8b95a7;border:1px solid #1a2130}
.xp-stage[data-s=done]{color:#2ecc8f;border-color:rgba(46,204,143,.4)}.xp-stage[data-s=run]{color:#e0b45c;border-color:rgba(224,180,92,.5)}.xp-stage[data-s=fail]{color:#f0616d;border-color:rgba(240,97,109,.5)}
.xp details{background:#10151f;border:1px solid #1a2130;border-radius:8px;padding:6px 8px;margin:8px 0}.xp summary{cursor:pointer;color:#e0b45c;font-weight:700}
.xp-list{margin:4px 0 0 16px;padding:0}.xp-list li{margin:2px 0}
.xp-pick{position:relative;flex:1;min-width:180px;display:flex;flex-direction:column;gap:4px}
.xp-pick input[data-xp=search]{width:100%}
`;

export function mountExecPanel(doc: Document, deps: PanelDeps): PanelHandle {
  if (!doc.getElementById(STYLE_ID)) { const st = doc.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; doc.head.appendChild(st); }
  const st = {
    open: false, display: 'XAUUSD', source: '', contextNote: '',
    loading: false, error: '',
    reading: null as HouseReading | null, signal: null as DeskSignal | null, atr: null as number | null, analysedAt: null as number | null,
    decision: null as SniperDecision | null, evidence: [] as TfEvidence[],
    tf: 'M15' as SelectableTf, minRR: DEFAULT_MIN_RR, search: '',
    stages: [] as { name: string; state: 'run' | 'done' | 'fail'; ms: number | null }[], startedAt: 0, latencyMs: null as number | null,
    side: null as Side | null, levels: null as LevelPlan | null, fillPending: false,
    /** Automatic filling follows a new signal until the operator chooses a side or edits a field. */
    sideManual: false, fieldsManual: false, filling: false, analysisBroker: '',
    ackAgainst: false, busy: '', message: '', seq: 0
  };
  let back: HTMLElement | null = null;
  let off: (() => void) | null = null;
  let startedStore = false;
  let downOnBackdrop = false;
  let pendingPaint = false;
  const load = (k: string) => { try { return deps.storage?.getItem('execPanel.' + k) ?? null; } catch { return null; } };
  const keep = (k: string, v: string) => { try { deps.storage?.setItem('execPanel.' + k, v); } catch { /* optional */ } };
  { const t = load('tf'); if (isSelectableTf(t)) st.tf = t; const r = Number(load('minRR')); if (Number.isFinite(r) && r >= MIN_RR_RANGE[0] && r <= MIN_RR_RANGE[1]) st.minRR = r; }

  const store = () => deps.manual;
  const snap = (): ManualSnapshot | null => { try { return store()?.getSnapshot() ?? null; } catch { return null; } };
  const local = () => deps.localApp() && !deps.hosted();
  const envOf = (): Env | null => { const e = snap()?.account?.environment; return e === 'demo' || e === 'real' ? e : null; };
  const spec = () => MARKETS.find(m => m.display === st.display) ?? MARKETS[8];
  /** Bridge-verified: the connected MT5 terminal has no symbol for this market (store status NOT_OFFERED). */
  const rowFor = (display: string) => snap()?.rows.find(r => r.display === display) ?? null;
  const notOffered = (display: string): string | null => {
    const r = rowFor(display);
    return r && r.status === 'NOT_OFFERED' ? display + ' is not offered by your connected Exness account: the MT5 terminal has no matching symbol (' + (r.detail || 'not in its symbol catalogue') + '). Choose a market your account trades; nothing can be sent for this one.' : null;
  };
  const q = <T extends HTMLElement>(sel: string): T | null => (back ? back.querySelector(sel) as T | null : null);
  /** Use the exact name returned by MT5 when available; the bridge still resolves a candidate fail-closed. */
  const brokerSymbolFor = (m: { readonly display: string; readonly symbol: string }): string => {
    const sel = snap()?.selected;
    return sel?.spec?.brokerSymbol || sel?.bridgeSymbol || m.display;
  };
  const readingSymbolFor = (m: { readonly display: string; readonly symbol: string }): string => {
    const sel = snap()?.selected;
    return sel?.spec?.brokerSymbol || sel?.bridgeSymbol || m.symbol;
  };
  /** Re-read when MT5 resolves a candidate to its exact decorated name after the first response. */
  function refreshBrokerReading(m: { readonly display: string; readonly symbol: string }): boolean {
    if (!st.analysisBroker || st.loading || st.filling || st.busy) return false;
    const current = brokerSymbolFor(m);
    if (current === st.analysisBroker) return false;
    st.message = 'MT5 symbol resolved to ' + current + '; refreshing the analysis…';
    analyse();
    return true;
  }

  /* ------------------------------------------------------------ analysis */
  const STAGES = ['Scanning', 'Data received', 'Indicators calculated', 'Structure confirmed', 'Signal validated', 'Analysis completed'] as const;
  function stage(name: (typeof STAGES)[number], state: 'run' | 'done' | 'fail'): void {
    const ms = deps.now() - st.startedAt;
    const i = st.stages.findIndex(x => x.name === name);
    const row = { name, state, ms: state === 'run' ? null : ms };
    if (i >= 0) st.stages[i] = row; else st.stages.push(row);
  }
  const brokerQuote = () => { const q = snap()?.selected.quote; return q && q.source === 'bridge' ? { bid: q.bid, ask: q.ask, at: q.at || null } : null; };

  /** Evidence for the selected timeframe and its plan (shared analysis service: cached until the next candle closes). */
  async function evidenceFor(symbol: string, tf: SelectableTf): Promise<TfEvidence[]> {
    return Promise.all(planTfs(tf).map(t => withTimeout(deps.analyze(symbol, t), 25_000).then(r => evidenceFrom(t as EvidenceTf, r), (e: unknown) => evidenceFrom(t as EvidenceTf, { status: 'UNAVAILABLE', detail: errText(e) }))));
  }
  function decideNow(symbol: string, evidence: TfEvidence[], reading: HouseReading | null): SniperDecision {
    return decide({ symbol, tf: st.tf, evidence, house: reading, quote: brokerQuote(), minRR: st.minRR, now: deps.now() });
  }

  async function analyse(): Promise<void> {
    const seq = ++st.seq;
    const m = spec();
    if (!m) return;
    const broker = brokerSymbolFor(m), readingSymbol = readingSymbolFor(m);
    st.loading = true; st.error = ''; st.reading = null; st.signal = null; st.decision = null; st.atr = null; st.levels = null; st.evidence = []; st.analysisBroker = broker;
    st.startedAt = deps.now(); st.stages = []; st.latencyMs = null;
    stage('Scanning', 'run');
    paint();
    try {
      // The house reading is informational and slower: never wait for it to show the decision.
      const house = withTimeout(deps.houseReading(readingSymbol), 25_000).catch((e: unknown) => ({ error: 'FEED_ERROR', detail: errText(e) }));
      const evidence = await evidenceFor(m.symbol, st.tf);
      if (seq !== st.seq) return; // superseded by a newer request (market, timeframe or broker symbol changed)
      // A quote can resolve a decorated MT5 name while analysis is in flight. Never attach the old
      // symbol's levels to the new instrument; run the complete selected-timeframe analysis again.
      if (brokerSymbolFor(m) !== broker) { analyse(); return; }
      stage('Scanning', 'done');
      const sel = evidence.find(e => e.tf === st.tf);
      stage('Data received', sel && sel.status === 'AVAILABLE' ? 'done' : 'fail');
      const d0 = decideNow(m.symbol, evidence, null);
      stage('Indicators calculated', d0.models.length && d0.models.some(x => x.available) ? 'done' : 'fail');
      stage('Structure confirmed', d0.structure ? 'done' : 'fail');
      st.evidence = evidence;
      apply(d0, evidence);
      stage('Signal validated', d0.essentialMissing ? 'fail' : 'done');
      stage('Analysis completed', 'done');
      st.latencyMs = deps.now() - st.startedAt;
      st.loading = false; fill(); paint();
      const raw = await house;
      if (seq !== st.seq || brokerSymbolFor(m) !== broker) { if (seq === st.seq) analyse(); return; }
      st.reading = houseReadingFrom(raw, deps.now());
      apply(decideNow(m.symbol, evidence, st.reading), evidence);
    } catch (e) {
      if (seq === st.seq) {
        st.error = errText(e); stage('Analysis completed', 'fail');
        if (!st.sideManual) { st.side = null; clearAutomaticFields(); }
      }
    }
    finally {
      if (seq === st.seq) {
        st.loading = false; fill();
        if (seq === st.seq && refreshBrokerReading(m)) return;
        paint();
      }
    }
  }
  function apply(d: SniperDecision, evidence: TfEvidence[]): void {
    const m = spec();
    if (!m) return;
    const previous = st.decision, previousBroker = st.signal?.brokerSymbol, broker = brokerSymbolFor(m);
    // The informational house reading arrives after the first decision. It can change the explanation
    // and score, but must not repeat an identical ticket fill. A real decision/level/symbol change can.
    const refill = !previous || !st.levels || previousBroker !== broker || previous.direction !== d.direction
      || previous.entry !== d.entry || previous.sl !== d.sl || previous.tp !== d.tp || previous.atr !== d.atr
      || previous.essentialMissing !== d.essentialMissing || previous.fresh !== d.fresh || previous.tf !== d.tf || previous.minRR !== d.minRR;
    st.decision = d;
    st.signal = toDeskSignal(d, broker, evidence, deps.now(), snap()?.selected.spec?.digits ?? snap()?.selected.digits ?? null);
    st.atr = d.atr;
    st.analysedAt = deps.now();
    if (!st.sideManual) {
      st.side = d.direction === 'WAIT' || notOffered(m.display) ? null : d.direction;
      if (st.side === null) { st.fillPending = false; clearAutomaticFields(); }
    }
    if (notOffered(m.display)) st.fillPending = false;
    else if (st.side !== null && refill && !st.fieldsManual) st.fillPending = true;
  }
  /** Approval is blocked outright (even against the signal) when the selected timeframe's own data is stale or missing. */
  const dataBlocker = (): string => {
    const d = st.decision;
    if (!d || st.loading) return '';
    if (d.essentialMissing) return 'Approval blocked: ' + d.essentialMissing;
    if (d.direction !== 'WAIT' && !d.fresh) return 'Approval blocked: the ' + d.tf + ' signal has expired (its next candle closed). Refresh the analysis.';
    return '';
  };

  /** Fill SL / TP (and the risk-sized lots) for the chosen side from the analysis. */
  function fill(): void {
    const s = snap(), m = spec(), M = store();
    if (!st.fillPending || !st.side || !m || !M || st.loading || st.filling || st.fieldsManual || notOffered(m.display)) return;
    const sel = s?.selected;
    // Against the signal: mirror the decision's own stop / target distances (the levels the operator saw), else the house reading's.
    const d = st.decision;
    const mirror = d && d.entry !== null && d.sl !== null && d.tp !== null ? { entry: d.entry, sl: d.sl, tp1: d.tp, tp2: null } : st.reading;
    st.levels = levelsFor({ side: st.side, signal: st.signal, reading: mirror, bid: sel?.quote.bid ?? null, ask: sel?.quote.ask ?? null, atr: st.atr,
      tickSize: sel?.spec?.tickSize ?? null, digits: sel?.spec?.digits ?? sel?.digits ?? null });
    // A signal can have levels before its first broker quote. Keep the fill pending so the quote
    // subscription retries both the levels and the risk-sized volume when the specification arrives.
    if (st.levels.source === 'UNAVAILABLE' && !(sel?.quote.bid && sel.quote.ask)) return;
    st.filling = true;
    try {
      const result = M.prefillMarket({ symbol: m.symbol, side: st.side, sl: st.levels.sl ?? Number.NaN, tp: st.levels.tp ?? Number.NaN, riskPct: prefillRiskPct(s?.connection.capability) });
      const ticket = M.getSnapshot().ticket;
      const complete = result.code === null && !!(ticket.lots && ticket.sl && ticket.tp1);
      // SIZING_UNAVAILABLE is retryable when the account/quote arrives. Other refusals are not
      // hidden by repeatedly resetting the operator's ticket.
      st.fillPending = !complete && result.code === 'SIZING_UNAVAILABLE' && !!(ticket.sl && ticket.tp1) && !st.fieldsManual;
      if (result.code && result.code !== 'SIZING_UNAVAILABLE') {
        st.fillPending = false;
        st.message = 'Auto-fill unavailable: ' + result.code + '. Nothing was sent.';
      }
    } catch (e) {
      st.fillPending = false;
      st.message = 'Auto-fill failed: ' + errText(e) + '. Nothing was sent.';
    } finally { st.filling = false; }
  }

  /** Withdraw values that were automatic when the directional signal disappears; typed values stay. */
  function clearAutomaticFields(): void {
    if (st.fieldsManual) return;
    st.fillPending = false;
    store()?.editMarket({ lots: '', sl: '', tp: '' });
  }

  /* ------------------------------------------------------------ actions */
  function choose(side: Side): void {
    if (st.busy || notOffered(st.display)) return;
    st.side = side; st.sideManual = true; st.fieldsManual = false; st.ackAgainst = false; st.fillPending = false; st.message = '';
    store()?.editMarket({ side });
    st.fillPending = true;
    fill(); paint();
  }

  async function review(): Promise<void> {
    const M = store(), m = spec(), env = envOf();
    if (!M || !m || !st.side || st.busy) return;
    if (!local()) { st.message = 'Execution runs only in the PC-local app next to MetaTrader 5; this page analyses only.'; paint(); return; }
    if (!env) { st.message = 'Connect and verify your Exness DEMO or REAL account first.'; paint(); return; }
    const missing = notOffered(m.display);
    if (missing) { st.message = missing; paint(); return; }
    const blocked = dataBlocker();
    if (blocked) { st.message = blocked; paint(); return; }
    const seen = st.signal?.direction ?? 'WAIT';
    const broker = brokerSymbolFor(m);
    if (st.signal && broker !== st.signal.brokerSymbol) {
      st.message = 'The MT5 symbol changed to ' + broker + '. Nothing was sent; the analysis is being refreshed.';
      await analyse(); return;
    }
    if (directionWarning(seen, st.side) && !st.ackAgainst) { st.message = 'Tick the box to confirm you want to ' + st.side + ' ' + (seen === 'WAIT' ? 'without a signal' : 'against the ' + seen + ' signal') + '.'; paint(); return; }
    st.busy = 'review'; st.message = 'Re-checking the analysis, then asking the bridge for a no-send preview…'; paint();
    try {
      // Revalidate the direction the operator saw immediately before the preview (fresh selected-timeframe data and quote).
      const evidence = await evidenceFor(m.symbol, st.tf);
      if (brokerSymbolFor(m) !== broker) { st.message = 'The MT5 symbol changed during the check. Nothing was sent; review again.'; await analyse(); return; }
      const again = decideNow(m.symbol, evidence, st.reading);
      if (again.essentialMissing || again.direction !== seen) {
        st.evidence = evidence; apply(again, evidence); st.ackAgainst = false; st.levels = null;
        st.message = again.essentialMissing ? 'Not sent: ' + again.essentialMissing : 'The market direction changed from ' + seen + ' to ' + again.direction + ' just now. Nothing was sent; check the levels and review again.';
        st.fillPending = st.side !== null && !st.fieldsManual; fill(); return;
      }
      const code = await M.reviewMarket(m.symbol, env);
      const f = M.getSnapshot().flow;
      st.message = code ? 'Not sent: ' + code : f && f.stage === 'review' ? 'Broker preview passed. Check the exact ' + env.toUpperCase() + ' order and confirm within 30 seconds.' : (f?.message || 'Preview refused; nothing was sent.');
      try { deps.audit('EXEC_PANEL_REVIEW', { symbol: m.display, side: st.side, environment: env, direction: seen, against: seen !== st.side, source: st.source, code, tf: st.tf, engine: SNIPER_ENGINE, score: st.decision?.confidence ?? null }); } catch { /* best effort */ }
    } catch (e) { st.message = 'Preview failed: ' + errText(e) + '. Nothing was sent.'; }
    finally { st.busy = ''; paint(); }
  }

  async function confirm(): Promise<void> {
    const M = store();
    const f = M?.getSnapshot().flow ?? null;
    if (!M || !f || f.stage !== 'review' || st.busy) return;
    if (envOf() !== f.environment) { M.closeFlow(); st.message = 'The account is no longer the verified ' + f.environment.toUpperCase() + ' account this order was reviewed on; nothing was sent.'; paint(); return; }
    if (!f.liveAck) { st.message = 'Tick the ' + f.environment.toUpperCase() + ' confirmation box first.'; paint(); return; }
    st.busy = 'confirm'; paint();
    try {
      try { deps.audit(f.environment === 'real' ? 'EXEC_PANEL_REAL_CONFIRM' : 'EXEC_PANEL_DEMO_CONFIRM', { symbol: f.symbol, title: f.title, source: st.source, engine: SNIPER_ENGINE, tf: st.tf }); } catch { /* best effort */ }
      await M.confirm();
      st.message = M.getSnapshot().flow?.message ?? '';
    } finally { st.busy = ''; paint(); }
  }

  /* ------------------------------------------------------------ rendering */
  function skeleton(): string {
    const tfOpts = (['D1', 'H4', 'H3', 'H1', 'M30', 'M15', 'M5', 'M1'] as const).map(t => t === 'H3'
      ? '<option value="H3" disabled>H3 — not served by the data provider</option>'
      : '<option value="' + t + '"' + (t === st.tf ? ' selected' : '') + '>' + t + '</option>').join('');
    return '<div class="xp" role="dialog" aria-modal="true" aria-labelledby="xpTitle" data-xp="panel">'
      + '<div class="xp-row xp-sp"><h2 id="xpTitle">Market execution</h2><div class="xp-row"><span class="xp-mode" data-xp="mode" data-env="none">UNVERIFIED</span><button type="button" class="xp-btn" data-xp-act="close" aria-label="Close market execution">✕</button></div></div>'
      + '<div class="xp-mut" data-xp="context"></div>'
      + '<div class="xp-row" style="margin-top:8px;align-items:flex-end">'
      + '<div class="xp-pick"><input data-xp="search" type="search" placeholder="Search market…" aria-label="Search markets" autocomplete="off"><select data-xp="symbol" aria-label="Market">' + marketOptions('') + '</select></div>'
      + '<label class="xp-mut" style="display:flex;flex-direction:column;gap:3px">Timeframe<select data-xp="tf" aria-label="Timeframe">' + tfOpts + '</select></label>'
      + '<label class="xp-mut" style="display:flex;flex-direction:column;gap:3px">Min R:R 1:<input data-xp="minRR" type="number" min="' + MIN_RR_RANGE[0] + '" max="' + MIN_RR_RANGE[1] + '" step="0.1" value="' + st.minRR + '" style="width:64px"></label>'
      + '<button type="button" class="xp-btn" data-xp-act="analyse">Refresh analysis</button></div>'
      + '<div class="xp-mut" data-xp="plan" style="margin-top:4px"></div>'
      + '<div class="xp-stages" data-xp="stages" aria-label="Analysis progress"></div>'
      + '<div class="xp-row xp-sp" style="margin-top:10px"><div><div class="xp-mut" data-xp="engine">Market direction · Sniper selected-timeframe decision</div><span class="xp-dir" data-xp="dir" data-dir="WAIT">…</span></div><div class="xp-mut" data-xp="dirInfo" style="max-width:60%;text-align:right"></div></div>'
      + '<div class="xp-info" data-xp="signal"></div>'
      + '<details data-xp="detailsBox"><summary>Analysis details: four models, structure, timeframes, evidence</summary><div data-xp="details"></div></details>'
      + '<div class="xp-row" style="margin-top:10px"><button type="button" class="xp-side" data-side="BUY" data-xp-act="buy" aria-pressed="false">BUY</button><button type="button" class="xp-side" data-side="SELL" data-xp-act="sell" aria-pressed="false">SELL</button></div>'
      + '<div data-xp="against"></div>'
      + '<div class="xp-grid"><label>Volume (lots)<input data-xp="lots" type="number" min="0" step="0.01" inputmode="decimal"></label><label>Stop-loss<input data-xp="sl" type="number" step="any" inputmode="decimal"></label><label>Take-profit<input data-xp="tp" type="number" step="any" inputmode="decimal"></label></div>'
      + '<div class="xp-mut" data-xp="levelNote"></div>'
      + '<div class="xp-row" style="margin-top:6px"><button type="button" class="xp-btn" data-xp-act="refill">Re-fill SL / TP / lots from analysis</button></div>'
      + '<div data-xp="checks"></div>'
      + '<div class="xp-row xp-actions"><button type="button" class="xp-btn xp-go" data-xp-act="review" data-xp="execute">Review &amp; execute order</button></div>'
      + '<div data-xp="flow"></div>'
      + '<div class="xp-info" data-xp="risk"></div>'
      + '<div class="xp-mut" data-xp="msg" role="status" aria-live="polite" style="margin-top:6px"></div>'
      + '<div class="xp-mut" style="margin-top:8px">Review &amp; execute only asks for a no-send preview. Nothing is sent until you press Confirm &amp; execute. The bridge re-checks price, protection, the 0.10-lot cap, your risk limit and your daily loss limit when you confirm. Opening this panel never sends an order. Confidence is a model score, not a probability of winning.</div>'
      + '</div>';
  }
  const marketLabel = (display: string) => { const m = MARKETS.find(x => x.display === display); return (m ? m.display + (m.name ? ' · ' + m.name : '') : display) + (rowFor(display)?.status === 'NOT_OFFERED' ? ' — not on your account' : ''); };
  function marketOptions(filter: string): string {
    const f = canon(filter);
    const list = MARKETS.filter(m => !f || m.display === st.display || [m.display, m.symbol, m.name ?? '', ...m.aliases].some(a => canon(a).includes(f)));
    return list.map(m => '<option value="' + esc(m.display) + '"' + (m.display === st.display ? ' selected' : '') + '>' + esc(marketLabel(m.display)) + '</option>').join('');
  }

  function setVal(sel: string, v: string): void { const el = q<HTMLInputElement>(sel); if (el && el !== doc.activeElement && el.value !== v) el.value = v; }
  const text = (sel: string, v: string) => { const el = q(sel); if (el && el.textContent !== v) el.textContent = v; };
  const html = (sel: string, v: string) => { const el = q(sel); if (el && el.innerHTML !== v) el.innerHTML = v; };
  const fmtPx = (v: number | null | undefined): string | null => {
    if (v === null || v === undefined || !Number.isFinite(v)) return null;
    const d = snap()?.selected.spec?.digits ?? snap()?.selected.digits ?? null;
    return d !== null ? v.toFixed(Math.max(0, Math.min(8, d))) : String(Math.round(v * 1e6) / 1e6);
  };
  const ago = (ms: number) => (ms < 90_000 ? Math.round(ms / 1000) + ' s' : ms < 5_400_000 ? Math.round(ms / 60_000) + ' min' : (ms / 3_600_000).toFixed(1) + ' h');
  const clock = (t: number | null) => (t ? new Date(t).toISOString().slice(11, 16) + ' UTC' : null);
  /** One row: the value, or the exact reason it is missing (never a bare N/A). */
  const row = (label: string, value: string | null, why: string, tone = '') => '<tr><td class="xp-mut">' + esc(label) + '</td><td' + (tone ? ' class="' + tone + '"' : '') + '>'
    + (value !== null && value !== '' ? esc(value) : '<span class="wn">Unavailable — ' + esc(why) + '</span>') + '</td></tr>';

  /** True while the operator is using a drop-down / field: redrawing it would close a native list. */
  const busyControl = (): boolean => { const a = doc.activeElement; return !!a && !!back && back.contains(a) && a.tagName === 'SELECT'; };

  function paint(): void {
    if (!back || !st.open) return;
    const s = snap(), env = envOf(), f = s?.flow ?? null, sig = st.signal, d = st.decision;
    const mode = q('[data-xp="mode"]');
    if (mode) { mode.setAttribute('data-env', env ?? 'none'); mode.textContent = env === 'real' ? 'REAL · REAL MONEY' : env === 'demo' ? 'DEMO' : 'UNVERIFIED'; }
    text('[data-xp="context"]', (st.source ? 'From ' + st.source + '. ' : '') + st.contextNote);
    // Drop-downs: never touched while focused/open (a redraw closes a native list); refreshed on focusout instead.
    const sym = q<HTMLSelectElement>('[data-xp="symbol"]');
    if (sym && sym !== doc.activeElement) {
      const want = marketOptions(st.search);
      if (sym.innerHTML !== want) sym.innerHTML = want;
      if (sym.value !== st.display) sym.value = st.display;
    } else if (sym) pendingPaint = true;
    const tfSel = q<HTMLSelectElement>('[data-xp="tf"]'); if (tfSel && tfSel !== doc.activeElement && tfSel.value !== st.tf) tfSel.value = st.tf;
    text('[data-xp="plan"]', st.tf + ' drives the analysis · ' + (TF_PLAN[st.tf].length ? TF_PLAN[st.tf].map(p => p.tf + ' ' + ROLE_TEXT[p.role]).join(' · ') + ' (optional: if missing, the analysis continues with a stated limitation)' : 'no supporting timeframe'));
    html('[data-xp="stages"]', st.stages.map(x => '<span class="xp-stage" data-s="' + x.state + '">' + (x.state === 'done' ? '✓ ' : x.state === 'fail' ? '✖ ' : '… ') + esc(x.name) + (x.ms !== null ? ' · ' + (x.ms / 1000).toFixed(1) + ' s' : '') + '</span>').join('')
      + (st.latencyMs !== null ? '<span class="xp-stage">total ' + (st.latencyMs / 1000).toFixed(1) + ' s</span>' : ''));
    text('[data-xp="engine"]', 'Market direction · Sniper ' + st.tf + ' decision (4 models + structure)' + (st.reading && !st.reading.error ? ' · house S1 ' + st.reading.signal + ' (shown, not scored)' : ''));
    const dir = q('[data-xp="dir"]');
    const dd = st.loading ? '…' : sig ? sig.direction : 'WAIT';
    if (dir) { dir.setAttribute('data-dir', st.loading ? 'WAIT' : dd); dir.textContent = st.loading ? 'ANALYSING…' : dd; }
    const missing = notOffered(st.display);
    text('[data-xp="dirInfo"]', st.loading ? 'Reading ' + planTfs(st.tf).join(' / ') + '…' : missing ? missing : st.error ? 'Analysis unavailable: ' + st.error
      : d ? 'Model score ' + d.confidence + '/100 (not a probability). ' + (d.direction === 'WAIT' ? (d.reasons[0] ?? 'No confirmed setup.') : 'Validated on ' + d.tf + (d.limitations.length ? ' with ' + d.limitations.length + ' stated limitation(s).' : '.')) : '');
    html('[data-xp="signal"]', d && !st.loading ? signalTable(d) : st.loading ? '<span class="xp-mut">Analysing…</span>' : '<span class="xp-mut">No analysis yet.</span>');
    html('[data-xp="details"]', d && !st.loading ? detailsHtml(d) : '');
    for (const sd of ['BUY', 'SELL'] as const) { const b = q('[data-xp-act="' + sd.toLowerCase() + '"]'); if (b) { b.setAttribute('aria-pressed', String(st.side === sd)); (b as HTMLButtonElement).disabled = !!st.busy || st.loading || !!missing; } }
    const warn = st.side && !st.loading ? directionWarning(sig?.direction ?? 'WAIT', st.side) : '';
    html('[data-xp="against"]', warn ? '<div class="xp-warn" data-xp="againstWarn"><b>' + esc(warn) + '</b><br><label><input type="checkbox" data-xp="ackAgainst"' + (st.ackAgainst ? ' checked' : '') + '> I understand and still want to ' + esc(st.side) + '</label></div>' : '');
    const t = s?.ticket;
    if (t) { setVal('[data-xp="lots"]', t.lots); setVal('[data-xp="sl"]', t.sl); setVal('[data-xp="tp"]', t.tp1); }
    const levelNote = !st.side ? 'Choose BUY or SELL: the stop-loss, take-profit and lot size are filled from the analysis.'
      : st.fieldsManual ? 'Manual values are kept. Use Re-fill SL / TP / lots from analysis to resume automatic filling.'
      : st.levels ? 'SL / TP source: ' + st.levels.source.replace('_', ' ') + ' — ' + st.levels.note + ' You can edit them; the broker validates them.'
      : st.fillPending ? 'Waiting for a live quote to place the levels…' : '';
    text('[data-xp="levelNote"]', levelNote + (st.fillPending && st.side && st.levels ? ' Volume will fill when broker sizing is available.' : ''));
    html('[data-xp="risk"]', !s ? 'The execution store is unavailable.' : previewTable(s));
    const errors = s && st.side ? s.validation.errors : [], warnings = s && st.side ? s.validation.warnings : [];
    const blocker = !local() ? 'Analysis only on this page: execution runs only in the PC-local app (http://127.0.0.1:8788/app) next to MetaTrader 5.' : missing ? missing : dataBlocker() || (s && !s.executionReady ? s.executionBlocker : '');
    html('[data-xp="checks"]', (blocker ? '<div class="xp-warn" data-xp="blocker">' + esc(blocker) + '</div>' : '')
      + (errors.length ? '<div class="xp-warn" data-xp="errors">' + errors.slice(0, 4).map(e => '✖ ' + esc(e)).join('<br>') + '</div>' : '')
      + (warnings.length ? '<div class="xp-info" data-xp="warnings">' + warnings.slice(0, 3).map(w => '⚠ ' + esc(w)).join('<br>') + '</div>' : ''));
    const inFlight = !!f && ['previewing', 'review', 'submitting'].includes(f.stage);
    const rv = q<HTMLButtonElement>('[data-xp-act="review"]');
    if (rv) {
      const action = (st.side ? st.side + ' ' : '') + (env ? env.toUpperCase() + ' ' : '') + 'order';
      rv.textContent = 'Review & execute ' + action;
      rv.setAttribute('aria-label', 'Execute ' + action + ' after a no-send preview and explicit confirmation');
      rv.disabled = !st.side || !!st.busy || st.loading || !!blocker || errors.length > 0 || inFlight || (!!warn && !st.ackAgainst);
    }
    let flow = '';
    if (f && (st.busy || inFlight || ['confirmed', 'acknowledged', 'failed'].includes(f.stage))) {
      flow = '<div class="xp-info" data-xp="flowBox"><div class="xp-row xp-sp"><b>' + esc(f.title) + '</b><span>' + esc(f.stage.toUpperCase()) + '</span></div>'
        + '<table><tbody>' + f.lines.map(l => '<tr><td class="xp-mut">' + esc(l.label) + '</td><td class="' + (l.tone === 'bad' ? 'no' : l.tone === 'good' ? 'ok' : '') + '">' + esc(l.value) + '</td></tr>').join('') + '</tbody></table>'
        + '<div class="xp-mut">Broker: ' + esc(f.message || '—') + '</div>'
        + (f.stage === 'review' ? '<div class="xp-row" style="margin-top:6px">' + (f.liveAck && f.environment !== 'real' ? '' : '<label><input type="checkbox" data-xp="liveAck"' + (f.liveAck ? ' checked' : '') + '> I confirm this ' + esc(f.environment.toUpperCase()) + ' order' + (f.environment === 'real' ? ' with real money' : '') + '</label>')
          + '<button type="button" class="xp-btn xp-go" data-xp-act="confirm" data-xp="confirm"' + (f.liveAck && f.environment === env && !st.busy ? '' : ' disabled') + '>Confirm &amp; execute ' + esc(f.environment.toUpperCase()) + ' order</button><button type="button" class="xp-btn" data-xp-act="cancel">Cancel</button></div>'
          : ['confirmed', 'acknowledged', 'failed'].includes(f.stage) ? '<div class="xp-row" style="margin-top:6px"><button type="button" class="xp-btn" data-xp-act="cancel">Dismiss</button></div>' : '')
        + '</div>';
    }
    html('[data-xp="flow"]', flow);
    text('[data-xp="msg"]', st.message);
  }

  function signalTable(d: SniperDecision): string {
    const now = deps.now();
    const why = d.essentialMissing ?? (d.direction === 'WAIT' ? 'WAIT: ' + (d.reasons[0] ?? 'no confirmed setup') : '');
    return '<table data-xp="signalTable"><tbody>'
      + row('Instrument / timeframe', st.display + ' · ' + d.tf, '')
      + row('Direction', d.direction, '', d.direction === 'BUY' ? 'ok' : d.direction === 'SELL' ? 'no' : 'wn')
      + row('Entry', fmtPx(d.entry) !== null ? fmtPx(d.entry) + (d.entrySource === 'BROKER_QUOTE' ? ' (live broker quote)' : ' (last ' + d.tf + ' close; the broker preview re-prices it)') : null, why || 'no entry')
      + row('Stop-loss', fmtPx(d.sl), why || 'no reliable stop')
      + row('Take-profit', fmtPx(d.tp), why || 'no target')
      + row('Risk : reward', d.rr !== null ? '1:' + d.rr.toFixed(2) + ' (minimum 1:' + d.minRR + ')' : null, why ? 'no levels (' + why + ')' : 'no levels')
      + row('Model score', d.confidence + '/100 · combined ' + (d.score > 0 ? '+' : '') + d.score + ' (not a probability)', '')
      + row('Data quality', d.dataQuality + (d.dataQuality === 'PARTIAL' ? ' — optional timeframe(s) missing, score reduced' : d.dataQuality === 'FULL' ? ' — every planned timeframe present' : ''), '', d.dataQuality === 'FULL' ? 'ok' : d.dataQuality === 'PARTIAL' ? 'wn' : 'no')
      + row('Signal time', d.at ? clock(d.at) + ' (' + d.tf + ' candle close, ' + ago(Math.max(0, now - d.at)) + ' ago)' : null, 'no closed candle')
      + row('Expires', d.expiresAt ? clock(d.expiresAt) + (now > d.expiresAt ? ' — expired, refresh' : ' (next ' + d.tf + ' close)') : null, 'no closed candle', d.expiresAt && now > d.expiresAt ? 'no' : '')
      + '</tbody></table>';
  }

  function detailsHtml(d: SniperDecision): string {
    const li = (xs: readonly string[], empty: string) => xs.length ? '<ul class="xp-list">' + xs.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '<div class="xp-mut">' + esc(empty) + '</div>';
    const models = d.models.length ? '<table data-xp="models"><tbody>' + d.models.map(m => '<tr><td>' + esc(m.name) + '</td><td class="' + (m.vote === 'BULLISH' ? 'ok' : m.vote === 'BEARISH' ? 'no' : 'wn') + '">' + (m.available ? esc(m.vote) + ' ' + Math.round(m.strength * 100) + '%' : 'unavailable') + '</td></tr><tr><td colspan="2" class="xp-mut">' + esc(m.detail) + '</td></tr>').join('') + '</tbody></table>' : '<div class="xp-mut">Models not run: ' + esc(d.essentialMissing ?? '') + '</div>';
    const ctx = '<table><tbody>' + [{ tf: d.tf, role: 'selected', status: d.essentialMissing ? 'MISSING' : 'AVAILABLE', detail: d.essentialMissing ?? 'drives the analysis' }, ...d.context.map(c => ({ tf: c.tf, role: ROLE_TEXT[c.role], status: c.status, detail: c.detail + (c.agrees === true ? ' · agrees' : c.agrees === false ? ' · against' : '') }))]
      .map(c => '<tr><td>' + esc(c.tf) + '</td><td class="xp-mut">' + esc(c.role) + '</td><td class="' + (c.status === 'AVAILABLE' ? 'ok' : 'wn') + '">' + esc(c.status === 'AVAILABLE' ? 'OK' : c.status) + '</td><td class="xp-mut">' + esc(c.detail) + '</td></tr>').join('') + '</tbody></table>';
    return '<b>Four models</b>' + models
      + '<b>Market structure</b><div class="xp-mut">' + esc(d.structure ? d.structure.detail + (d.structure.sweep ? ' · ' + d.structure.sweep : '') : 'Not available (needs 30+ closed candles).') + '</div>'
      + '<b>Timeframes</b>' + ctx
      + '<b>Supporting evidence</b>' + li(d.supporting, 'None.')
      + '<b>Conflicting evidence</b>' + li(d.conflicting, 'None.')
      + '<b>Limitations</b>' + li(d.limitations, 'None.')
      + (d.direction === 'WAIT' ? '<b>Why WAIT</b>' + li(d.reasons, '—') : '');
  }

  function previewTable(s: ManualSnapshot): string {
    const r = s.risk, a = s.account, cap = s.connection.capability, cur = a?.currency ?? '';
    const money = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : v.toFixed(2) + (cur ? ' ' + cur : ''));
    const noAcct = !s.connection.localApp || s.connection.hosted ? 'account figures come from the PC-local bridge (http://127.0.0.1:8788/app)' : s.connection.bridge !== 'connected' ? 'the local MT5 bridge is not connected' : 'the broker account snapshot has not arrived yet';
    const sizing = !st.side ? 'choose BUY or SELL first' : r.reason || r.notes[0] || 'needs equity, a stop-loss and the broker tick value';
    const quote = s.selected.quote;
    const qAge = quote.at ? Math.max(0, deps.now() - quote.at) : null;
    const d = st.decision;
    const dailyLoss = a && Number.isFinite(a.dailyRealized as number) && Number.isFinite(a.floating as number) && a.equity ? Math.max(0, -((a.dailyRealized as number) + (a.floating as number))) : null;
    const positionsCap = a?.environment === 'demo' && cap?.demoMaxOpenPositions && cap.demoMaxOpenPositions > 1 ? cap.demoMaxOpenPositions : cap?.maxOpenPositions ?? null;
    return '<table><tbody>'
      + '<tr><td class="xp-mut">Bid / ask</td><td>' + esc(s.selected.quote.bid ?? '—') + ' / ' + esc(s.selected.quote.ask ?? '—')
        + (s.selected.quote.source === 'bridge' ? ' <span class="xp-mut">(your broker, MT5)</span>' : s.selected.quote.source === 'none' ? ' <span class="wn">(no price yet: the bridge has not quoted ' + esc(st.display) + ')</span>' : ' <span class="xp-mut" data-xp="feedPrice">(public feed: indicative, not your broker\u2019s bid / ask)</span>') + '</td></tr>'
      + row('Price freshness', qAge !== null ? ago(qAge) + ' old' + (qAge > 60_000 ? ' — stale; the market may be closed' : '') : null, 'no tick received yet', qAge !== null && qAge > 60_000 ? 'no' : '')
      + row('Data freshness (' + st.tf + ')', d ? (d.essentialMissing ? null : d.at ? 'last closed candle ' + ago(Math.max(0, deps.now() - d.at)) + ' ago' : null) : null, d?.essentialMissing ?? (st.loading ? 'analysing' : 'press Refresh analysis'))
      + row('Score / status', d ? d.confidence + '/100 · ' + d.direction + (dataBlocker() ? ' · BLOCKED' : d.direction === 'WAIT' ? ' · no setup' : ' · validated') : null, st.loading ? 'analysing' : 'no analysis yet')
      + '<tr><td class="xp-mut">Risk-sized volume (' + esc(prefillRiskPct(cap)) + '%' + (cap?.riskOwnerSet ? ', your setting' : ' default; set yours in Settings → Risk limits') + ')</td><td>' + (r.recommendedLots !== null ? esc(r.recommendedLots) + ' lots' + (a?.environment === 'demo' ? ' (DEMO)' : '') : '<span class="wn">Unavailable — ' + esc(sizing) + '</span>') + '</td></tr>'
      + row('Largest allowed volume', r.maxLots !== null ? r.maxLots + ' lots (0.10 per order, ' + (cap?.maxRiskPct ?? '?') + '% risk at stop)' : null, cap ? sizing : 'the bridge has not reported its limits (PC-local app only)')
      + row('Risk at stop for your volume', r.riskMoney !== null ? money(r.riskMoney) + (r.riskPct !== null ? ' · ' + r.riskPct.toFixed(2) + '% of equity' : '') : null, sizing)
      + row('Reward at target', r.rewardMoney !== null ? money(r.rewardMoney) + (r.rr !== null ? ' · R:R ' + r.rr.toFixed(2) : '') : null, !st.side ? 'choose BUY or SELL first' : r.reason || 'set a take-profit beyond the entry')
      + row('Balance', money(a?.balance), noAcct)
      + row('Free margin', money(a?.freeMargin), noAcct)
      + row('Max exposure', positionsCap !== null ? (a?.openPositions ?? 0) + ' open · limit ' + positionsCap + (positionsCap > 1 ? ' (DEMO, one per market)' : ' account-wide') : null, cap ? noAcct : 'the bridge has not reported its position limit')
      + row('Daily loss limit', cap ? cap.maxDailyLossPct + '% of equity' + (a?.equity ? ' = ' + money((a.equity * cap.maxDailyLossPct) / 100) : '') : null, 'the bridge has not reported the daily loss limit (PC-local app only)')
      + row('Current daily loss', dailyLoss !== null ? money(dailyLoss) + ' (realised ' + money(a?.dailyRealized) + ' + open ' + money(a?.floating) + ')' + (a?.equity ? ' · ' + ((dailyLoss / a.equity) * 100).toFixed(2) + '%' : '') : null, noAcct)
      + '</tbody></table>';
  }

  /* ------------------------------------------------------------ events */
  /* A click is dispatched to the common ancestor of press and release: a press inside the dialog (e.g. on the
   * market drop-down) released over the dimmed backdrop arrives as a click ON the backdrop. Close only when the
   * press also started on the backdrop (owner report 21 Dec 2026: "the dropdown disappears"). */
  function onDown(e: Event): void { downOnBackdrop = e.target === back; }
  function onClick(e: Event): void {
    const t = e.target as HTMLElement;
    if (t === back) { if (downOnBackdrop) close(); downOnBackdrop = false; return; }
    downOnBackdrop = false;
    const b = t.closest('button') as HTMLButtonElement | null;
    if (!b || b.disabled) return;
    switch (b.getAttribute('data-xp-act')) {
      case 'close': close(); break;
      case 'analyse': analyse(); break;
      case 'buy': choose('BUY'); break;
      case 'sell': choose('SELL'); break;
      case 'refill': if (st.side) { st.fieldsManual = false; st.fillPending = true; st.message = ''; fill(); paint(); } break;
      case 'review': review(); break;
      case 'confirm': confirm(); break;
      case 'cancel': store()?.closeFlow(); st.message = 'Closed; nothing was sent.'; paint(); break;
      default: break;
    }
  }
  function onInput(e: Event): void {
    const t = e.target as HTMLInputElement;
    const k = t.getAttribute('data-xp');
    const M = store();
    if (!M) return;
    if (k === 'search') { st.search = t.value.slice(0, 24); paint(); return; }
    if (k === 'lots' || k === 'sl' || k === 'tp') {
      // A late quote or signal must never overwrite a value the operator is typing.
      st.fieldsManual = true; st.fillPending = false;
      if (k === 'lots') { M.editMarket({ lots: t.value }); if (t.value && parseLots(t.value) === null) st.message = 'Enter a positive lot size.'; }
      else if (k === 'sl') M.editMarket({ sl: t.value });
      else M.editMarket({ tp: t.value });
    }
  }
  function onChange(e: Event): void {
    const t = e.target as HTMLInputElement;
    const k = t.getAttribute('data-xp');
    if (k === 'symbol') { if (t.value !== st.display) { setMarket(t.value); analyse(); } }
    else if (k === 'tf') { if (isSelectableTf(t.value) && t.value !== st.tf) { st.tf = t.value; keep('tf', t.value); st.side = null; st.sideManual = false; st.fieldsManual = false; st.levels = null; st.ackAgainst = false; analyse(); } }
    else if (k === 'minRR') {
      const v = Number(t.value);
      if (Number.isFinite(v) && v >= MIN_RR_RANGE[0] && v <= MIN_RR_RANGE[1]) { st.minRR = v; keep('minRR', String(v)); st.levels = null; st.side = null; st.sideManual = false; st.fieldsManual = false; st.ackAgainst = false; analyse(); }
      else { st.message = 'Minimum R:R must be between 1:' + MIN_RR_RANGE[0] + ' and 1:' + MIN_RR_RANGE[1] + '.'; t.value = String(st.minRR); paint(); }
    }
    else if (k === 'ackAgainst') { st.ackAgainst = t.checked; paint(); }
    else if (k === 'liveAck') store()?.setLiveAck(t.checked);
  }
  function onKey(e: KeyboardEvent): void {
    // Escape inside an open drop-down closes the list (browser default), not the dialog.
    if (e.key === 'Escape' && st.open && !(back && doc.activeElement && back.contains(doc.activeElement) && doc.activeElement.tagName === 'SELECT')) close();
  }
  function onFocusOut(): void { setTimeout(() => { if (pendingPaint && !busyControl()) { pendingPaint = false; paint(); } }, 0); }

  function setMarket(display: string): void {
    if (!MARKETS.some(m => m.display === display)) return;
    st.seq++; // invalidate a late reading for the previous market
    st.display = display; st.side = null; st.sideManual = false; st.fieldsManual = false; st.filling = false;
    st.levels = null; st.reading = null; st.signal = null; st.decision = null; st.evidence = []; st.atr = null; st.analysedAt = null; st.analysisBroker = '';
    st.fillPending = false; st.ackAgainst = false; st.message = ''; st.error = ''; st.stages = []; st.latencyMs = null;
    const M = store();
    if (M) { const f = M.getSnapshot().flow; if (f && f.stage === 'review') M.closeFlow(); M.select(display); }
  }

  function open(contextSymbol: string | null, source: string): void {
    if (st.open) close();
    const hit = catalogueDisplay(contextSymbol);
    st.source = source;
    st.contextNote = hit ? '' : contextSymbol ? contextSymbol + ' is not in the execution catalogue; choose a market below.' : '';
    back = doc.createElement('div');
    back.className = 'xp-back';
    back.setAttribute('data-xp', 'backdrop');
    back.innerHTML = skeleton();
    doc.body.appendChild(back);
    back.addEventListener('mousedown', onDown);
    back.addEventListener('pointerdown', onDown);
    back.addEventListener('click', onClick);
    back.addEventListener('focusout', onFocusOut);
    back.addEventListener('input', onInput);
    back.addEventListener('change', onChange);
    doc.addEventListener('keydown', onKey);
    st.open = true;
    const M = store();
    if (M) {
      startedStore = M.getSnapshot().visible !== true;
      if (startedStore) M.start();
      // Background updates (quotes every 2 s, the book every 5 s) repaint values only; drop-downs are deferred while open.
      off = M.subscribe(() => {
        if (!st.open) return;
        const m = spec();
        if (m && refreshBrokerReading(m)) return;
        if (st.fillPending) fill();
        if (m && refreshBrokerReading(m)) return;
        paint();
      });
    }
    setMarket(hit ?? st.display);
    paint();
    analyse();
    (q('[data-xp-act="close"]') as HTMLButtonElement | null)?.focus();
  }

  function close(): void {
    if (!st.open) return;
    const M = store();
    const f = M?.getSnapshot().flow ?? null;
    if (M && f && f.stage === 'review') M.closeFlow();
    st.open = false; st.seq++;
    if (off) { off(); off = null; }
    if (M && startedStore) M.stop();
    startedStore = false;
    doc.removeEventListener('keydown', onKey);
    back?.remove(); back = null;
  }

  return { open, close, isOpen: () => st.open, dispose: close };
}
