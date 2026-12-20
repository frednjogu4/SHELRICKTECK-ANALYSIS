/*
 * Market-execution panel (owner request 18 Dec 2026): "in all analysis views a market execution
 * button: confirm your volume / lot size, select Buy or Sell, then execute depending on the signal;
 * SL and TP auto-filled every time".
 *
 * One panel, opened from the button in the header of every analysis view (main.js decides where the
 * button shows). It adds no order path of its own: it drives the app's single execution store
 * (src/manual) — fresh bridge preview, then an explicit per-order confirmation, PC-local app only —
 * and the house decision S1 through the Sniper engine rules (src/sniperdesk/engine.ts).
 *
 *   - Direction: BUY / SELL / WAIT for the selected market (house engine + D1/H4 gate).
 *   - Lots: prefilled from risk sizing (0.25% of equity at the stop, broker step); editable. The store
 *     and the bridge refuse more than 0.10 lots per order or more than the owner-set risk per trade at the stop.
 *   - Buy and Sell are both allowed; against the signal or on WAIT the panel warns and needs an extra tick.
 *   - SL / TP: filled from the analysis for the chosen side every time (src/execpanel/plan.ts), editable;
 *     the broker validates them on preview and again on confirm.
 *   - Nothing is sent until "Confirm & execute <MODE> order". REAL orders always need the real-money box.
 */
import { MARKETS, type ManualSnapshot } from '../manual/store.ts';
import { HOUSE_ENGINE, buildSignal, evidenceFrom, houseReadingFrom, type DeskSignal, type EvidenceTf, type HouseReading, type TfEvidence } from '../sniperdesk/engine.ts';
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
.xp .no{color:#f0616d}.xp .ok{color:#2ecc8f}
`;

export function mountExecPanel(doc: Document, deps: PanelDeps): PanelHandle {
  if (!doc.getElementById(STYLE_ID)) { const st = doc.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; doc.head.appendChild(st); }
  const st = {
    open: false, display: 'XAUUSD', source: '', contextNote: '',
    loading: false, error: '',
    reading: null as HouseReading | null, signal: null as DeskSignal | null, atr: null as number | null, analysedAt: null as number | null,
    side: null as Side | null, levels: null as LevelPlan | null, fillPending: false,
    /** Automatic filling follows a new signal until the operator chooses a side or edits a field. */
    sideManual: false, fieldsManual: false, filling: false, analysisBroker: '',
    ackAgainst: false, busy: '', message: '', seq: 0
  };
  let back: HTMLElement | null = null;
  let off: (() => void) | null = null;
  let startedStore = false;

  const store = () => deps.manual;
  const snap = (): ManualSnapshot | null => { try { return store()?.getSnapshot() ?? null; } catch { return null; } };
  const local = () => deps.localApp() && !deps.hosted();
  const envOf = (): Env | null => { const e = snap()?.account?.environment; return e === 'demo' || e === 'real' ? e : null; };
  const spec = () => MARKETS.find(m => m.display === st.display) ?? MARKETS[8];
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
  async function analyse(): Promise<void> {
    const seq = ++st.seq;
    const m = spec();
    if (!m) return;
    const broker = brokerSymbolFor(m), readingSymbol = readingSymbolFor(m);
    st.loading = true; st.error = ''; st.reading = null; st.signal = null; st.atr = null; st.levels = null; st.analysisBroker = broker;
    paint();
    try {
      const [rawReading, ...ev] = await Promise.all([
        // main.js accepts an exact MT5 name here as well as a catalogue symbol. Never invent a variant.
        withTimeout(deps.houseReading(readingSymbol), 25_000).catch((e: unknown) => ({ error: 'FEED_ERROR', detail: errText(e) })),
        ...(['D1', 'H4', 'M15'] as EvidenceTf[]).map(tf => withTimeout(deps.analyze(m.symbol, tf), 25_000).then(r => evidenceFrom(tf, r), (e: unknown) => evidenceFrom(tf, { status: 'UNAVAILABLE', detail: errText(e) })))
      ]);
      if (seq !== st.seq) return;
      // A quote can resolve a decorated MT5 name while the reading is in flight. Do not attach the
      // old symbol's levels to the new instrument; run the reading again with the resolved name.
      if (brokerSymbolFor(m) !== broker) { analyse(); return; }
      const now = deps.now();
      const reading = houseReadingFrom(rawReading, now);
      const evidence = ev as TfEvidence[];
      st.reading = reading;
      st.signal = buildSignal({ symbol: m.symbol, brokerSymbol: broker, reading, evidence, now, digits: snap()?.selected.digits ?? null });
      st.atr = evidence.find(e => e.tf === 'M15')?.atr ?? null;
      st.analysedAt = now;
      if (!st.sideManual) {
        st.side = st.signal.direction === 'WAIT' ? null : st.signal.direction;
        if (st.side === null) clearAutomaticFields();
      }
      st.fillPending = st.side !== null && !st.fieldsManual;
    } catch (e) {
      if (seq === st.seq) {
        st.error = errText(e);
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

  /** Fill SL / TP (and the risk-sized lots) for the chosen side from the analysis. */
  function fill(): void {
    const s = snap(), m = spec(), M = store();
    if (!st.fillPending || !st.side || !m || !M || st.loading || st.filling || st.fieldsManual) return;
    const sel = s?.selected;
    st.levels = levelsFor({ side: st.side, signal: st.signal, reading: st.reading, bid: sel?.quote.bid ?? null, ask: sel?.quote.ask ?? null, atr: st.atr,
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
    if (st.busy) return;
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
    const seen = st.signal?.direction ?? 'WAIT';
    if (directionWarning(seen, st.side) && !st.ackAgainst) { st.message = 'Tick the box to confirm you want to ' + st.side + ' ' + (seen === 'WAIT' ? 'without a signal' : 'against the ' + seen + ' signal') + '.'; paint(); return; }
    const broker = brokerSymbolFor(m);
    if (st.signal && broker !== st.signal.brokerSymbol) {
      st.message = 'The MT5 symbol changed to ' + broker + '. Nothing was sent; the analysis is being refreshed.';
      await analyse(); return;
    }
    st.busy = 'review'; st.message = 'Re-checking the analysis, then asking the bridge for a no-send preview…'; paint();
    try {
      // Revalidate the direction and exact broker name immediately before the preview.
      const reading = houseReadingFrom(await withTimeout(deps.houseReading(readingSymbolFor(m)), 25_000), deps.now());
      if (brokerSymbolFor(m) !== broker) { st.message = 'The MT5 symbol changed during the check. Nothing was sent; review again.'; await analyse(); return; }
      const again = buildSignal({ symbol: m.symbol, brokerSymbol: broker, reading, evidence: st.signal?.evidence ?? [], now: deps.now(), digits: snap()?.selected.digits ?? null });
      if (reading.error) {
        st.reading = reading; st.signal = again; st.fillPending = false;
        st.message = 'Analysis is unavailable: ' + reading.reason + ' Nothing was sent.';
        return;
      }
      if (again.direction !== seen) {
        st.reading = reading; st.signal = again; st.ackAgainst = false;
        if (!st.sideManual) {
          st.side = again.direction === 'WAIT' ? null : again.direction;
          if (st.side === null) clearAutomaticFields();
        }
        st.message = 'The market direction changed from ' + seen + ' to ' + again.direction + ' just now. Nothing was sent; check the levels and review again.';
        st.fillPending = st.side !== null && !st.fieldsManual; fill(); return;
      }
      const code = await M.reviewMarket(m.symbol, env);
      const f = M.getSnapshot().flow;
      st.message = code ? 'Not sent: ' + code : f && f.stage === 'review' ? 'Broker preview passed. Check the exact ' + env.toUpperCase() + ' order and confirm within 30 seconds.' : (f?.message || 'Preview refused; nothing was sent.');
      try { deps.audit('EXEC_PANEL_REVIEW', { symbol: m.display, side: st.side, environment: env, direction: seen, against: seen !== st.side, source: st.source, code }); } catch { /* best effort */ }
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
      try { deps.audit(f.environment === 'real' ? 'EXEC_PANEL_REAL_CONFIRM' : 'EXEC_PANEL_DEMO_CONFIRM', { symbol: f.symbol, title: f.title, source: st.source, engine: HOUSE_ENGINE }); } catch { /* best effort */ }
      await M.confirm();
      st.message = M.getSnapshot().flow?.message ?? '';
    } finally { st.busy = ''; paint(); }
  }

  /* ------------------------------------------------------------ rendering */
  function skeleton(): string {
    const opts = MARKETS.map(m => '<option value="' + esc(m.display) + '">' + esc(m.display) + (m.name ? ' · ' + esc(m.name) : '') + '</option>').join('');
    return '<div class="xp" role="dialog" aria-modal="true" aria-labelledby="xpTitle" data-xp="panel">'
      + '<div class="xp-row xp-sp"><h2 id="xpTitle">Market execution</h2><div class="xp-row"><span class="xp-mode" data-xp="mode" data-env="none">UNVERIFIED</span><button type="button" class="xp-btn" data-xp-act="close" aria-label="Close market execution">✕</button></div></div>'
      + '<div class="xp-mut" data-xp="context"></div>'
      + '<div class="xp-row" style="margin-top:8px"><select data-xp="symbol" aria-label="Market">' + opts + '</select><button type="button" class="xp-btn" data-xp-act="analyse">Refresh analysis</button></div>'
      + '<div class="xp-row xp-sp" style="margin-top:10px"><div><div class="xp-mut">Market direction · house engine ' + esc(HOUSE_ENGINE) + '</div><span class="xp-dir" data-xp="dir" data-dir="WAIT">…</span></div><div class="xp-mut" data-xp="dirInfo" style="max-width:60%;text-align:right"></div></div>'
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
      + '<div class="xp-mut" style="margin-top:8px">Review &amp; execute only asks for a no-send preview. Nothing is sent until you press Confirm &amp; execute. The bridge re-checks price, protection, the 0.10-lot cap, your risk limit and your daily loss limit when you confirm. Opening this panel never sends an order.</div>'
      + '</div>';
  }

  function setVal(sel: string, v: string): void { const el = q<HTMLInputElement>(sel); if (el && el !== doc.activeElement && el.value !== v) el.value = v; }
  const text = (sel: string, v: string) => { const el = q(sel); if (el) el.textContent = v; };
  const html = (sel: string, v: string) => { const el = q(sel); if (el && el.innerHTML !== v) el.innerHTML = v; };

  function paint(): void {
    if (!back || !st.open) return;
    const s = snap(), env = envOf(), f = s?.flow ?? null, sig = st.signal;
    const mode = q('[data-xp="mode"]');
    if (mode) { mode.setAttribute('data-env', env ?? 'none'); mode.textContent = env === 'real' ? 'REAL · REAL MONEY' : env === 'demo' ? 'DEMO' : 'UNVERIFIED'; }
    text('[data-xp="context"]', (st.source ? 'From ' + st.source + '. ' : '') + st.contextNote);
    const sym = q<HTMLSelectElement>('[data-xp="symbol"]'); if (sym && sym !== doc.activeElement) sym.value = st.display;
    const dir = q('[data-xp="dir"]');
    const d = st.loading ? '…' : sig ? sig.direction : 'WAIT';
    if (dir) { dir.setAttribute('data-dir', st.loading ? 'WAIT' : d); dir.textContent = st.loading ? 'ANALYSING…' : d; }
    text('[data-xp="dirInfo"]', st.loading ? 'Reading the house engine and D1 / H4 / M15…' : st.error ? 'Analysis unavailable: ' + st.error
      : sig ? (sig.confidence !== null ? 'Confidence ' + sig.confidence + ' (not a probability). ' : '') + (sig.direction === 'WAIT' ? (sig.reasons[0] ?? 'No confirmed setup.') : 'Fresh closed-candle reading.') : '');
    for (const sd of ['BUY', 'SELL'] as const) { const b = q('[data-xp-act="' + sd.toLowerCase() + '"]'); if (b) { b.setAttribute('aria-pressed', String(st.side === sd)); (b as HTMLButtonElement).disabled = !!st.busy || st.loading; } }
    const warn = st.side && !st.loading ? directionWarning(sig?.direction ?? 'WAIT', st.side) : '';
    html('[data-xp="against"]', warn ? '<div class="xp-warn" data-xp="againstWarn"><b>' + esc(warn) + '</b><br><label><input type="checkbox" data-xp="ackAgainst"' + (st.ackAgainst ? ' checked' : '') + '> I understand and still want to ' + esc(st.side) + '</label></div>' : '');
    const t = s?.ticket;
    if (t) { setVal('[data-xp="lots"]', t.lots); setVal('[data-xp="sl"]', t.sl); setVal('[data-xp="tp"]', t.tp1); }
    const levelNote = !st.side ? 'Choose BUY or SELL: the stop-loss, take-profit and lot size are filled from the analysis.'
      : st.fieldsManual ? 'Manual values are kept. Use Re-fill SL / TP / lots from analysis to resume automatic filling.'
      : st.levels ? 'SL / TP source: ' + st.levels.source.replace('_', ' ') + ' — ' + st.levels.note + ' You can edit them; the broker validates them.'
      : st.fillPending ? 'Waiting for a live quote to place the levels…' : '';
    text('[data-xp="levelNote"]', levelNote + (st.fillPending && st.side && st.levels ? ' Volume will fill when broker sizing is available.' : ''));
    const r = s?.risk, cur = s?.account?.currency ?? '';
    html('[data-xp="risk"]', !s ? 'The execution store is unavailable.' : '<table><tbody>'
      + '<tr><td class="xp-mut">Risk-sized volume (' + esc(prefillRiskPct(s.connection.capability)) + '%)</td><td>' + esc(r?.recommendedLots ?? 'N/A') + ' lots</td></tr>'
      + '<tr><td class="xp-mut">Largest allowed volume</td><td>' + esc(r?.maxLots ?? 'N/A') + ' lots (0.10 per order, ' + esc(s.connection.capability?.maxRiskPct ?? 'N/A') + '% risk at stop · daily loss limit ' + esc(s.connection.capability?.maxDailyLossPct ?? 'N/A') + '%)</td></tr>'
      + '<tr><td class="xp-mut">Risk at stop for your volume</td><td>' + (r?.riskMoney !== null && r?.riskMoney !== undefined ? esc(r.riskMoney.toFixed(2) + ' ' + cur) + (r.riskPct !== null ? ' · ' + esc(r.riskPct.toFixed(2)) + '% of equity' : '') : 'N/A') + '</td></tr>'
      + '<tr><td class="xp-mut">Reward at target</td><td>' + (r?.rewardMoney !== null && r?.rewardMoney !== undefined ? esc(r.rewardMoney.toFixed(2) + ' ' + cur) + (r.rr !== null ? ' · R:R ' + esc(r.rr.toFixed(2)) : '') : 'N/A') + '</td></tr>'
      + '<tr><td class="xp-mut">Bid / ask</td><td>' + esc(s.selected.quote.bid ?? '—') + ' / ' + esc(s.selected.quote.ask ?? '—') + '</td></tr>'
      + '</tbody></table>');
    const errors = s && st.side ? s.validation.errors : [], warnings = s && st.side ? s.validation.warnings : [];
    const blocker = !local() ? 'Analysis only on this page: execution runs only in the PC-local app (http://127.0.0.1:8788/app) next to MetaTrader 5.' : s && !s.executionReady ? s.executionBlocker : '';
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

  /* ------------------------------------------------------------ events */
  function onClick(e: Event): void {
    const t = e.target as HTMLElement;
    if (t === back) { close(); return; }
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
    if (k === 'symbol') { setMarket(t.value); analyse(); }
    else if (k === 'ackAgainst') { st.ackAgainst = t.checked; paint(); }
    else if (k === 'liveAck') store()?.setLiveAck(t.checked);
  }
  function onKey(e: KeyboardEvent): void { if (e.key === 'Escape' && st.open) close(); }

  function setMarket(display: string): void {
    if (!MARKETS.some(m => m.display === display)) return;
    st.seq++; // invalidate a late reading for the previous market
    st.display = display; st.side = null; st.sideManual = false; st.fieldsManual = false; st.filling = false;
    st.levels = null; st.reading = null; st.signal = null; st.atr = null; st.analysedAt = null; st.analysisBroker = '';
    st.fillPending = false; st.ackAgainst = false; st.message = '';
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
    back.addEventListener('click', onClick);
    back.addEventListener('input', onInput);
    back.addEventListener('change', onChange);
    doc.addEventListener('keydown', onKey);
    st.open = true;
    const M = store();
    if (M) {
      startedStore = M.getSnapshot().visible !== true;
      if (startedStore) M.start();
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
