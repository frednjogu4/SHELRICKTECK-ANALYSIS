/*
 * Sniper Entry desk (owner request 17 Dec 2026; REAL manual 18 Dec; REAL auto 18 Dec).
 *
 * One screen for broker discovery, house-engine signals and DEMO / REAL execution, built entirely on
 * services that already exist — it opens no feed and adds no engine or order path of its own:
 *   - broker facts   : the local MT5 bridge (account snapshot, `quotes` specs, `symbols`, `search`)
 *   - signal         : house decision S1 (gold-card-technical-mtf-v1) + shared timeframe analyses
 *   - AUTO           : bridge/autotrader.py (the validated automation pipeline) started with
 *                      origin 'sniper' on the verified account mode, tightened by the Sniper controls
 *   - MANUAL         : the app's single execution store (src/manual) preview → explicit confirm
 * REAL accounts (owner decisions, 18 Dec): manual orders each with their own explicit confirmation, and
 * AUTO only after the typed phrase "ENABLE SNIPER REAL AUTO" in the PC-local app, with the REAL automation
 * safeguards (owner-set risk per trade and daily loss limits, one position, broker SL/TP, STOP latch, OFF after a
 * restart). The mode is shown prominently; DEMO never switches to REAL.
 */
import { accountFrom } from '../manual/adapters.ts';
import type { Flow, ExecRecord, Position } from '../manual/types.ts';
import {
  EVIDENCE_TFS, HOUSE_ENGINE, QUOTE_FRESH_MS, STATUSES, TRADE_MODE_TEXT, autoStatus, buildSignal, evidenceFrom, houseReadingFrom, manualStatus, marginCheck,
  matchBrokerSymbols, preOrderChecks, quoteState, rankRows, specFrom, spreadPoints, timelineFromEvents
} from './engine.ts';
import type { BrokerSpec, DeskAccount, DeskSignal, DeskStatus, EvidenceTf, PreOrder, ScanRow, TfEvidence } from './engine.ts';
import { maStrategyText } from '../../server/lib/mastrategy.js';
import { buildTradeSetup, lossStreakText, setupFromBackend, type TradeSetup } from './tradesetup.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export interface ManualLike {
  getSnapshot(): { readonly visible?: boolean; readonly flow: Flow | null; readonly execLog: readonly ExecRecord[]; readonly positions: { readonly items: readonly Position[]; readonly state: string } };
  subscribe(fn: () => void): () => void;
  start(): void;
  stop(): void;
  stageSignal(plan: { symbol: string; side: 'BUY' | 'SELL'; sl: number; tp: number; riskPct: number }, environment: 'demo' | 'real'): Promise<string | null>;
  confirm(): Promise<void>;
  closeFlow(): void;
  setLiveAck(v: boolean): void;
}

export interface DeskDeps {
  readonly instruments: readonly { readonly s: string; readonly n?: string; readonly d?: number }[];
  readonly localApp: () => boolean;
  readonly hosted: () => boolean;
  readonly bridgeStatus: () => string;
  readonly brokerType: () => string | null;
  readonly account: () => unknown;
  readonly refreshAccount: () => Promise<unknown>;
  readonly quotes: (symbols: string[]) => Promise<unknown>;
  readonly search: (query: string) => Promise<unknown>;
  readonly symbols: () => Promise<unknown>;
  /** House decision S1 for a catalogue symbol or an exact broker name (fresh run). */
  readonly houseReading: (symbol: string) => Promise<unknown>;
  /** Timeframe analysis from the shared analysis service (catalogue symbols). */
  readonly analyze: (symbol: string, tf: string) => Promise<unknown>;
  /** Timeframe analysis from the broker's own candles (any broker name). */
  readonly analyzeBroker: (brokerSymbol: string, tf: string) => Promise<unknown>;
  readonly autotrade: (stage: string, payload?: Obj) => Promise<unknown>;
  /** Round-trip trading cost per lot saved for the bound account (bridge fee_config). Optional. */
  readonly feeConfig?: (payload?: Obj) => Promise<unknown>;
  readonly manual: ManualLike | null;
  readonly openTicket: () => void;
  readonly prompt: (text: string) => string | null;
  readonly confirm: (text: string) => boolean;
  readonly audit: (action: string, detail: Obj) => void;
  readonly storage: Storage | null;
  readonly now: () => number;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (id: unknown) => void;
}

interface LogRow { readonly at: number; readonly status: DeskStatus; readonly symbol: string; readonly detail: string; readonly source: 'AUTO' | 'MANUAL' | 'DESK' }

const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const canon = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const TIMEOUT_MS = 15_000;
function withTimeout<T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('Timed out after ' + Math.round(ms / 1000) + ' s'), { code: 'TIMEOUT' })), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}
const errText = (e: unknown): string => (e instanceof Error ? e.message : isObj(e) && typeof e.message === 'string' ? e.message : String(e)).slice(0, 200);
const replyError = (r: unknown): string | null => (isObj(r) && (r.type === 'error' || r.ok === false) ? String(r.message || r.code || 'Refused').slice(0, 200) + (r.code ? ' (' + String(r.code) + ')' : '') : null);

const ago = (ms: number): string => { const t = Math.max(0, Math.round(ms / 1000)); return (t < 90 ? t + ' s' : t < 5400 ? Math.round(t / 60) + ' min' : Math.round(t / 3600) + ' h') + ' ago'; };

const DISCOVERY_EVERY_MS = 5 * 60_000;
const STYLE_ID = 'sniperDeskStyles';
const CSS = `
.sdk{--bg:#0a0e16;--p1:#10151f;--p2:#141a26;--p3:#1a2130;--gold:#e0b45c;--pos:#2ecc8f;--neg:#f0616d;--mut:#8b95a7;--line:#232b3b;
 background:var(--bg);color:#d8dee9;border:1px solid var(--line);border-radius:12px;padding:12px;margin:0 0 16px;font-size:13px}
.sdk h2{font-size:15px;margin:0;color:#fff}.sdk h3{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin:0 0 8px}
.sdk-top{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px;margin:10px 0}
.sdk-kv{background:var(--p1);border:1px solid var(--line);border-radius:8px;padding:6px 8px;min-width:0}
.sdk-kv b{display:block;font-size:10px;color:var(--mut);font-weight:600;letter-spacing:.06em;text-transform:uppercase}
.sdk-kv span{font-variant-numeric:tabular-nums;white-space:normal;overflow-wrap:anywhere;display:block}
.sdk-kv input,.sdk-kv select{width:100%;box-sizing:border-box;margin-top:3px;min-width:0}
.sdk-mode{font-weight:800;padding:2px 8px;border-radius:6px;display:inline-block}
.sdk-mode[data-env=demo]{background:rgba(46,204,143,.15);color:var(--pos)}.sdk-mode[data-env=real]{background:rgba(240,97,109,.18);color:var(--neg)}
.sdk-mode[data-env=none]{background:var(--p3);color:var(--mut)}
.sdk-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:10px;align-items:start}@media(max-width:980px){.sdk-grid{grid-template-columns:1fr}}
.sdk-rail{display:grid;gap:10px;align-content:start;min-width:0;position:sticky;top:10px}@media(max-width:980px){.sdk-rail{position:static}}
.sdk-mon{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:10px;align-items:start;margin-top:10px}
.sdk-card[data-sdk=main]{border-top:3px solid rgba(224,180,92,.55)}
.sdk-card.sdk-exec{border-color:rgba(224,180,92,.45)}
.sdk-kv[data-sdk-kv=account]{border-left:3px solid var(--gold)}
.sdk-list table{min-width:480px}
.sdk-lock{display:flex;gap:6px 10px;align-items:center;flex-wrap:wrap;border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:10px 0 0;font-size:11px;font-weight:800;letter-spacing:.05em}
.sdk-lock[data-tone=demo]{border-color:rgba(46,204,143,.5);background:rgba(46,204,143,.09);color:var(--pos)}
.sdk-lock[data-tone=real]{border-color:rgba(240,97,109,.5);background:rgba(240,97,109,.08);color:var(--neg)}
.sdk-lock[data-tone=blocked]{border-color:rgba(224,180,92,.55);background:rgba(224,180,92,.08);color:var(--gold)}
.sdk-lock-note{font-weight:500;letter-spacing:0;color:var(--mut);flex-basis:100%}
.sdk-input{border:1px solid var(--line);border-left:3px solid var(--gold);border-radius:8px;padding:8px;margin:8px 0;background:var(--p2)}
.sdk-input b{display:block;color:var(--gold);font-size:11px;letter-spacing:.08em}
.sdk-input span{display:block;margin-top:3px}
.sdk-card{background:var(--p1);border:1px solid var(--line);border-radius:10px;padding:10px;min-width:0}
.sdk-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.sdk-seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.sdk-seg button{background:var(--p2);color:#cfd6e2;border:0;padding:6px 12px;cursor:pointer;font-weight:700}
.sdk-seg button[aria-pressed=true]{background:var(--gold);color:#141a26}
.sdk button.sdk-btn{background:var(--p3);border:1px solid var(--line);color:#e6ebf3;border-radius:7px;padding:6px 10px;cursor:pointer;font-weight:600}
.sdk button.sdk-btn:disabled{opacity:.45;cursor:not-allowed}
.sdk button.sdk-go{background:var(--gold);color:#141a26;border-color:var(--gold)}
.sdk button.sdk-stop{background:rgba(240,97,109,.15);color:var(--neg);border-color:rgba(240,97,109,.5)}
.sdk input,.sdk select{background:var(--p2);border:1px solid var(--line);color:#e6ebf3;border-radius:6px;padding:5px 7px}
.sdk-status{font-weight:800;letter-spacing:.04em;padding:3px 9px;border-radius:6px;background:var(--p3);display:inline-block}
.sdk-status[data-tone=good]{color:var(--pos)}.sdk-status[data-tone=bad]{color:var(--neg)}.sdk-status[data-tone=warn]{color:var(--gold)}
.sdk table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.sdk th{font-size:10px;color:var(--mut);text-align:left;font-weight:600;padding:4px;border-bottom:1px solid var(--line);text-transform:uppercase}
.sdk td{padding:4px;border-bottom:1px solid rgba(35,43,59,.6);vertical-align:top}
.sdk tr[data-sel=true] td{background:rgba(224,180,92,.08)}
.sdk .buy{color:var(--pos);font-weight:800}.sdk .sell{color:var(--neg);font-weight:800}.sdk .wait{color:var(--mut);font-weight:700}
.sdk .ok{color:var(--pos)}.sdk .no{color:var(--neg)}.sdk .na{color:var(--mut)}
.sdk-sig{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:6px;margin:8px 0}
.sdk-fee{border:1px solid var(--line);border-radius:8px;padding:8px;margin:8px 0;background:var(--p2)}.sdk-fee[data-set=false]{border-color:rgba(224,180,92,.6)}
.sdk-note{color:var(--mut);font-size:12px;margin:6px 0 0}
.sdk-warn{border:1px solid rgba(240,97,109,.5);background:rgba(240,97,109,.08);color:#ffd4d8;border-radius:8px;padding:8px;margin:8px 0}
.sdk-list{max-height:240px;overflow:auto}
.sdk details summary{cursor:pointer;color:var(--gold);font-weight:700}
`;

export interface DeskHandle { show(): void; hide(): void; dispose(): void; refresh(): void }

export function mountSniperDesk(root: HTMLElement, deps: DeskDeps): DeskHandle {
  const doc = root.ownerDocument;
  if (!doc.getElementById(STYLE_ID)) { const st = doc.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; doc.head.appendChild(st); }
  const saved = (k: string, d: string) => { try { return deps.storage?.getItem('sniperDesk.' + k) ?? d; } catch { return d; } };
  const save = (k: string, v: string) => { try { deps.storage?.setItem('sniperDesk.' + k, v); } catch { /* storage is optional */ } };

  const st = {
    mode: (saved('mode', 'MANUAL') === 'AUTO' ? 'AUTO' : 'MANUAL') as 'AUTO' | 'MANUAL',
    discovery: (saved('discovery', 'AUTO') === 'SPECIFIC' ? 'SPECIFIC' : 'AUTO') as 'AUTO' | 'SPECIFIC',
    tf: ((EVIDENCE_TFS as readonly string[]).includes(saved('tf', 'M15')) ? saved('tf', 'M15') : 'M15') as EvidenceTf,
    autoDiscovery: saved('autoDiscovery', '0') === '1',
    busy: '' as string,
    status: 'IDLE' as DeskStatus, statusDetail: 'Choose a discovery mode.',
    brokerCount: null as number | null, brokerError: '',
    rows: [] as ScanRow[], scanAt: null as number | null, discoveryTry: null as number | null,
    query: '', results: [] as string[], searchError: '',
    sel: null as { symbol: string | null; broker: string } | null,
    spec: null as BrokerSpec | null,
    signal: null as DeskSignal | null,
    pre: null as PreOrder | null,
    marginLine: null as { ok: boolean | null; detail: string; value?: number | null } | null,
    auto: null as Obj | null, autoEvents: [] as unknown[], autoError: '', autoNotice: '',
    fee: null as Obj | null, feeError: '', feeDraft: '',
    recent: [] as DeskSignal[],
    log: [] as LogRow[],
    visible: false
  };
  const timers: unknown[] = [];
  let manualOff: (() => void) | null = null;
  let lastFlowStage: string | null = null;
  let startedStore = false;
  let disposed = false;

  const account = (): DeskAccount | null => {
    const a = accountFrom(deps.account(), null);
    if (!a || deps.brokerType() !== 'mt5') return null;
    return { environment: a.environment, currency: a.currency, server: a.server, accountMasked: a.accountMasked, balance: a.balance, equity: a.equity, freeMargin: a.freeMargin,
      margin: a.margin, openPositions: a.openPositions, emergencyStopped: a.emergencyStopped, at: a.at };
  };
  const connected = () => { try { return deps.bridgeStatus() === 'connected' && deps.brokerType() === 'mt5' && !deps.hosted(); } catch { return false; } };
  const envOf = (): 'demo' | 'real' | null => { const e = account()?.environment; return e === 'demo' || e === 'real' ? e : null; };
  /* Manual and automatic execution: verified DEMO or REAL, PC-local app only. REAL AUTO needs its own phrase. */
  const canExecute = () => deps.localApp() && !deps.hosted() && connected() && envOf() !== null;
  const canAuto = () => canExecute();
  const catalogueFor = (broker: string): string | null => {
    const c = canon(broker);
    const hit = deps.instruments.find(I => canon(I.s) === c) ?? deps.instruments.find(I => c.startsWith(canon(I.s)) || c.endsWith(canon(I.s)));
    return hit ? hit.s : null;
  };
  const digitsOf = (sym: string | null, spec: BrokerSpec | null) => spec?.digits ?? (sym ? deps.instruments.find(I => I.s === sym)?.d ?? null : null);
  const fmt = (v: number | null | undefined, d: number | null = null) => (v === null || v === undefined || !Number.isFinite(v) ? 'N/A' : d !== null ? v.toFixed(Math.max(0, Math.min(8, d))) : String(Math.round(v * 1e6) / 1e6));
  const money = (v: number | null | undefined, cur: string | null) => (v === null || v === undefined ? 'N/A' : v.toFixed(2) + (cur ? ' ' + cur : ''));

  function setStatus(status: DeskStatus, detail: string, symbol = st.sel?.broker ?? '', source: LogRow['source'] = 'DESK') {
    st.status = status; st.statusDetail = detail;
    const prev = st.log[0];
    if (!prev || prev.status !== status || prev.detail !== detail) st.log = [{ at: deps.now(), status, symbol, detail: detail.slice(0, 240), source }, ...st.log].slice(0, 120);
    render();
  }

  /* -------------------------------------------------------------- broker facts */
  async function loadSpecs(requested: string[]): Promise<Map<string, BrokerSpec>> {
    const out = new Map<string, BrokerSpec>();
    for (let i = 0; i < requested.length; i += 20) {
      const r = await withTimeout(deps.quotes(requested.slice(i, i + 20)));
      const bad = replyError(r);
      if (bad) throw new Error(bad);
      const list = isObj(r) && Array.isArray(r.quotes) ? r.quotes : [];
      for (const q of list) { const s = specFrom(q); if (s) out.set(s.requested, s); }
    }
    return out;
  }

  async function evidenceFor(symbol: string | null, broker: string, tfs: readonly EvidenceTf[]): Promise<TfEvidence[]> {
    return Promise.all(EVIDENCE_TFS.filter(tf => tfs.includes(tf)).map(async tf => {
      if (tf === 'H3') return evidenceFrom(tf, null);
      try { return evidenceFrom(tf, await withTimeout(symbol ? deps.analyze(symbol, tf) : deps.analyzeBroker(broker, tf), 25_000)); }
      catch (e) { return evidenceFrom(tf, { status: 'UNAVAILABLE', detail: errText(e) }); }
    }));
  }

  async function readingFor(symbol: string | null, broker: string): Promise<ReturnType<typeof houseReadingFrom>> {
    try { return houseReadingFrom(await withTimeout(deps.houseReading(symbol ?? broker), 25_000), deps.now()); }
    catch (e) { return houseReadingFrom({ error: 'FEED_ERROR', detail: errText(e) }, deps.now()); }
  }

  /* -------------------------------------------------------------- discovery: AUTO */
  async function runDiscovery(): Promise<void> {
    if (st.busy) return;
    if (!connected()) { setStatus('BLOCKED', 'Exness MT5 is not connected in this tab; discovery needs the broker.'); return; }
    st.busy = 'discovery';
    st.discoveryTry = deps.now();
    try {
      setStatus('SCANNING', 'Reading the broker symbol list…', '');
      try {
        const r = await withTimeout(deps.symbols(), 30_000);
        const bad = replyError(r);
        if (bad) throw new Error(bad);
        st.brokerCount = isObj(r) && Array.isArray(r.symbols) ? r.symbols.length : isObj(r) && Array.isArray(r.list) ? r.list.length : null;
        st.brokerError = '';
      } catch (e) { st.brokerCount = null; st.brokerError = errText(e); }
      setStatus('SCANNING', 'Checking permissions, quotes and spreads for ' + deps.instruments.length + ' app markets on this account…', '');
      const specs = await loadSpecs(deps.instruments.map(I => I.s));
      const rows: ScanRow[] = [];
      const now = deps.now();
      const live = deps.instruments.filter(I => { const s = specs.get(I.s); return s && s.tradeMode === 4 && quoteState(s, now) === 'LIVE'; });
      for (const I of deps.instruments) {
        const s = specs.get(I.s) ?? null;
        if (!s) rows.push({ symbol: I.s, brokerSymbol: '—', signal: null, spec: null, note: 'Not offered on this account (no unique broker symbol).' });
        else if (s.tradeMode !== 4) rows.push({ symbol: I.s, brokerSymbol: s.symbol, signal: null, spec: s, note: 'Trade mode ' + (TRADE_MODE_TEXT[s.tradeMode ?? -1] ?? 'unknown') });
        else if (quoteState(s, now) !== 'LIVE') rows.push({ symbol: I.s, brokerSymbol: s.symbol, signal: null, spec: s, note: 'Quote ' + quoteState(s, now) + ' — market likely closed' });
      }
      setStatus('ANALYZING', 'Running the house engine on ' + live.length + ' tradable, ticking markets…', '');
      for (let i = 0; i < live.length; i += 2) {
        if (disposed) return;
        await Promise.all(live.slice(i, i + 2).map(async I => {
          const s = specs.get(I.s) as BrokerSpec;
          const [reading, ev] = await Promise.all([readingFor(I.s, s.symbol), evidenceFor(I.s, s.symbol, ['D1', 'H4'])]);
          const sig = buildSignal({ symbol: I.s, brokerSymbol: s.symbol, reading, evidence: ev, now: deps.now(), digits: digitsOf(I.s, s) });
          rows.push({ symbol: I.s, brokerSymbol: s.symbol, signal: sig, spec: s, note: sig.direction === 'WAIT' ? (sig.reasons[0] ?? 'WAIT') : 'Signal' });
        }));
      }
      st.rows = rankRows(rows, deps.now());
      st.scanAt = deps.now();
      const top = st.rows.find(r => r.signal && r.signal.direction !== 'WAIT');
      if (top) { await select(top.symbol, top.brokerSymbol); }
      else setStatus('NO SIGNAL', 'Scan complete: ' + live.length + ' markets analysed, no house BUY/SELL right now. WAIT is a valid result.', '');
    } catch (e) { setStatus('EXECUTION FAILED', 'Discovery failed: ' + errText(e), ''); }
    finally { st.busy = ''; render(); }
  }

  /* -------------------------------------------------------------- discovery: SPECIFIC */
  async function runSearch(q: string): Promise<void> {
    st.query = q.trim().slice(0, 24);
    if (!st.query) { st.results = []; render(); return; }
    if (!connected()) { st.searchError = 'Exness MT5 is not connected.'; render(); return; }
    try {
      const r = await withTimeout(deps.search(st.query));
      const bad = replyError(r);
      if (bad) throw new Error(bad);
      const names = isObj(r) && Array.isArray(r.names) ? r.names.filter((n): n is string => typeof n === 'string') : [];
      st.results = matchBrokerSymbols(st.query, names);
      st.searchError = st.results.length ? '' : 'The broker has no symbol matching "' + st.query + '".';
    } catch (e) { st.results = []; st.searchError = errText(e); }
    render();
  }

  async function select(symbol: string | null, broker: string): Promise<void> {
    st.sel = { symbol: symbol ?? catalogueFor(broker), broker };
    st.signal = null; st.pre = null; st.marginLine = null;
    setStatus('ANALYZING', 'Analysing ' + broker + ' on D1/H4/H1/M15/M5/M1 with the house engine…', broker);
    try {
      const specs = await loadSpecs([st.sel.symbol ?? broker]);
      st.spec = specs.get(st.sel.symbol ?? broker) ?? null;
      const brokerName = st.spec?.symbol ?? broker;
      st.sel = { symbol: st.sel.symbol, broker: brokerName };
      const [reading, ev] = await Promise.all([readingFor(st.sel.symbol, brokerName), evidenceFor(st.sel.symbol, brokerName, EVIDENCE_TFS)]);
      const sig = buildSignal({ symbol: st.sel.symbol ?? brokerName, brokerSymbol: brokerName, reading, evidence: ev, now: deps.now(), digits: digitsOf(st.sel.symbol, st.spec) });
      st.signal = sig;
      st.recent = [sig, ...st.recent.filter(x => !(x.brokerSymbol === sig.brokerSymbol && x.at === sig.at))].slice(0, 30);
      st.pre = preOrderChecks({ signal: sig, account: account(), spec: st.spec, limits: limits(), now: deps.now(), localApp: deps.localApp(), hosted: deps.hosted(), feePerLot: feePerLot() });
      if (sig.direction === 'WAIT') setStatus('NO SIGNAL', 'WAIT — ' + (sig.reasons[0] ?? 'no directional signal.'), brokerName);
      else setStatus('SIGNAL DETECTED', sig.direction + ' ' + brokerName + ' · ' + HOUSE_ENGINE + (st.pre.ok ? ' · local checks passed' : ' · ' + st.pre.code), brokerName);
    } catch (e) { st.spec = null; setStatus('EXECUTION FAILED', 'Analysis failed: ' + errText(e), broker); }
  }

  const positionsText = (n: number) => (n > 1 ? 'up to ' + n + ' positions at once (one per market)' : 'one position at a time');
  const positionsKv = () => {
    const a = isObj(st.auto) && isObj(st.auto.automation) ? st.auto.automation : null;
    const open = a && Array.isArray(a.open_trades) ? a.open_trades.length : a && isObj(a.open_trade) ? 1 : 0;
    const lim = a && isObj(a.limits) && Number.isInteger(a.limits.max_positions_account_wide) ? a.limits.max_positions_account_wide as number : limits().autoPositions;
    return (a?.on ? open + ' open · ' : '') + lim + ' max (account-wide' + (lim > 1 ? ', one per market)' : ')');
  };
  const limits = () => {
    const s = isObj(st.auto) && isObj(st.auto.automation) && isObj(st.auto.automation.sniper) && isObj(st.auto.automation.sniper.settings) ? st.auto.automation.sniper.settings : {};
    // Owner-set limits (bridge-reported ceilings; 0.25 % / 1 % until known); a Sniper control only tightens them.
    const c = isObj(st.auto) && isObj(st.auto.automation) && isObj(st.auto.automation.sniper) && isObj(st.auto.automation.sniper.ceilings) ? st.auto.automation.sniper.ceilings : {};
    const autoPos = Number.isInteger(s.max_positions) && (s.max_positions as number) >= 1 && (s.max_positions as number) <= 10 ? s.max_positions as number : 1;
    const capR = typeof c.risk_pct === 'number' && c.risk_pct > 0 ? Math.min(5, c.risk_pct) : 0.25, capD = typeof c.daily_loss_pct === 'number' && c.daily_loss_pct > 0 ? Math.min(80, c.daily_loss_pct) : 1;
    return { riskPct: typeof s.risk_pct === 'number' ? Math.min(capR, s.risk_pct) : capR, dailyLossPct: typeof s.daily_loss_pct === 'number' ? Math.min(capD, s.daily_loss_pct) : capD,
      // maxPositions = the manual protected-entry rule; autoPositions = the Sniper control "Max open positions".
      // Owner request 21 Dec 2026: on a verified DEMO account manual entries follow the same control (the bridge enforces
      // one per market and the combined risk); REAL manual entries stay at one position.
      maxSpreadPoints: typeof s.max_spread_points === 'number' ? s.max_spread_points : null, maxPositions: envOf() === 'demo' ? autoPos : 1,
      autoPositions: autoPos };
  };

  /* -------------------------------------------------------------- MANUAL (DEMO / REAL) */
  async function reviewManual(): Promise<void> {
    const m = deps.manual;
    if (!m || !st.sel || !st.signal) return;
    if (!canExecute()) { setStatus('BLOCKED', 'Execution needs the PC-local app with a verified Exness DEMO or REAL account.'); return; }
    const env = envOf() as 'demo' | 'real';
    if (!st.sel.symbol) { setStatus('BLOCKED', st.sel.broker + ' is analysed from broker data, but the order ticket covers the app markets only. Add it to the app catalogue to trade it.'); return; }
    st.busy = 'manual';
    try {
      setStatus('VALIDATING ACCOUNT', 'Refreshing the broker account snapshot…');
      await withTimeout(deps.refreshAccount()).catch(() => undefined);
      // Revalidate: a fresh house reading and fresh broker quote immediately before the preview.
      await select(st.sel.symbol, st.sel.broker);
      const sig = st.signal as DeskSignal | null, pre = st.pre as PreOrder | null;
      if (!sig || !pre) return;
      if (!pre.ok) { setStatus('BLOCKED', pre.code + ' — ' + pre.message); return; }
      setStatus('VALIDATING MARGIN', 'Asking the bridge for a no-send preview (broker margin, protection, risk)…');
      const code = await m.stageSignal({ symbol: st.sel.symbol, side: sig.direction as 'BUY' | 'SELL', sl: sig.sl as number, tp: sig.tp as number, riskPct: limits().riskPct }, env);
      if (code) { setStatus('BLOCKED', code); return; }
      const f = m.getSnapshot().flow;
      if (!f || f.stage !== 'review') { setStatus('ORDER REJECTED', 'Preview refused: ' + (f?.message || 'no preview'), st.sel.broker, 'MANUAL'); return; }
      const mc = marginCheck(f.brokerMargin, account()?.freeMargin ?? null);
      st.marginLine = { ok: mc.ok, detail: mc.detail, value: typeof f.brokerMargin === 'number' && Number.isFinite(f.brokerMargin) ? f.brokerMargin : null };
      if (mc.ok !== true) { m.closeFlow(); setStatus('BLOCKED', 'MARGIN_INSUFFICIENT — ' + mc.detail); return; }
      setStatus(env === 'real' ? 'READY FOR REAL EXECUTION' : 'READY FOR DEMO EXECUTION', 'Broker preview passed. Review the exact ' + env.toUpperCase() + ' order below; nothing is sent until you confirm.', st.sel.broker, 'MANUAL');
      setStatus('WAITING FOR CONFIRMATION', 'Confirm within 30 seconds or the preview expires.', st.sel.broker, 'MANUAL');
    } catch (e) { setStatus('EXECUTION FAILED', errText(e)); }
    finally { st.busy = ''; render(); }
  }

  async function confirmManual(): Promise<void> {
    const m = deps.manual;
    if (!m || !st.sel || !st.signal) return;
    const f = m.getSnapshot().flow;
    if (!f || f.stage !== 'review' || (f.environment !== 'demo' && f.environment !== 'real')) { setStatus('BLOCKED', 'No order is under review.'); return; }
    // Final revalidation: the house signal must still stand, on the same side, fresh.
    const before = st.signal;
    const reading = await readingFor(st.sel.symbol, st.sel.broker);
    const again = buildSignal({ symbol: before.symbol, brokerSymbol: before.brokerSymbol, reading, evidence: before.evidence, now: deps.now(), digits: digitsOf(st.sel.symbol, st.spec) });
    if (again.direction !== before.direction) { m.closeFlow(); setStatus('BLOCKED', 'The house signal changed to ' + again.direction + ' just before submit; the order was not sent.'); return; }
    if (envOf() !== f.environment) { m.closeFlow(); setStatus('BLOCKED', 'The account is no longer the verified ' + f.environment.toUpperCase() + ' account this order was reviewed on; nothing was sent.'); return; }
    if (!f.liveAck) { setStatus('BLOCKED', 'Tick the ' + f.environment.toUpperCase() + ' confirmation box first.'); return; }
    try { deps.audit(f.environment === 'real' ? 'SNIPER_MANUAL_REAL_CONFIRM' : 'SNIPER_MANUAL_DEMO_CONFIRM', { symbol: st.sel.broker, side: before.direction, engine: HOUSE_ENGINE }); } catch { /* best effort */ }
    await m.confirm();
  }

  /* -------------------------------------------------------------- AUTO (DEMO / REAL) */
  async function loadAuto(): Promise<void> {
    if (!connected()) { st.auto = null; st.autoError = 'Not connected.'; return; }
    try {
      const r = await withTimeout(deps.autotrade('log', { limit: 80 }));
      const bad = replyError(r);
      if (bad) throw new Error(bad);
      st.auto = r as Obj; st.autoEvents = isObj(r) && Array.isArray(r.events) ? r.events : []; st.autoError = '';
    } catch (e) { st.autoError = errText(e); }
  }
  async function loadFee(): Promise<void> {
    if (!deps.feeConfig || !connected()) return;
    try {
      const r = await withTimeout(deps.feeConfig({}));
      if (isObj(r) && r.type === 'fee_config') { st.fee = r; st.feeError = ''; }
      else { const bad = replyError(r); st.feeError = bad || 'The bridge did not report the trading cost; update the local bridge.'; }
    } catch (e) { st.feeError = errText(e); }
  }
  async function saveFee(): Promise<void> {
    if (!deps.feeConfig || st.busy) return;
    if (!canAuto()) { const text = 'The trading cost can be saved only in the PC-local app with a verified Exness account. Nothing was sent.'; setStatus('BLOCKED', text, '', 'AUTO'); st.autoNotice = text; render(); return; }
    const raw = (root.querySelector('[data-sdk="feeValue"]') as HTMLInputElement | null)?.value ?? st.feeDraft;
    const value = Number(String(raw).trim());
    if (String(raw).trim() === '' || !Number.isFinite(value) || value < 0 || value > 100) { const text = 'Enter the round-trip cost per 1.00 lot (0 to 100, account currency) first.'; setStatus('BLOCKED', text, '', 'AUTO'); st.autoNotice = text; render(); return; }
    const shown = String(Math.round(value * 100) / 100);
    const phrase = 'SET FEE ' + shown;
    const typed = deps.prompt('Save ' + shown + ' as the round-trip trading cost per 1.00 lot for ' + (account()?.accountMasked ?? 'this account') + '.'
      + (value === 0 ? ' 0 means the broker charges NO commission on this account; enter 0 only if you verified that.' : '')
      + ' The bridge uses it to check that every protected entry is worth its costs.\n\nType exactly: ' + phrase);
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== phrase) { const text = 'The confirmation did not match, so the trading cost was not saved. Type exactly: ' + phrase + '.'; setStatus('BLOCKED', text, '', 'AUTO'); st.autoNotice = text; render(); return; }
    st.busy = 'fee';
    try {
      const r = await withTimeout(deps.feeConfig({ set: { value, confirm_phrase: phrase } }));
      const bad = replyError(r);
      if (isObj(r) && r.type === 'fee_config') st.fee = r;
      if (bad) { const text = 'Trading cost not saved: ' + bad; setStatus('BLOCKED', text, '', 'AUTO'); st.autoNotice = text; }
      else { st.feeDraft = ''; st.autoNotice = ''; setStatus('IDLE', 'Trading cost saved for this account: ' + shown + ' per lot. You can now enable automatic execution.', '', 'AUTO'); }
      try { deps.audit('SNIPER_FEE_SET', { ok: !bad, value }); } catch { /* best effort */ }
    } catch (e) { const text = 'Saving the trading cost: ' + errText(e) + ' — state unverified; press Refresh.'; setStatus('EXECUTION FAILED', text, '', 'AUTO'); st.autoNotice = text; }
    finally { st.busy = ''; render(); }
  }
  async function autoCmd(stage: string, payload: Obj, label: string): Promise<void> {
    if (st.busy) return;
    st.busy = 'auto';
    st.autoNotice = '';
    try {
      // Mutating bridge commands get a longer budget than status reads: the bridge may hold the
      // journal lock and re-check the MT5 account before answering. The bridge frame itself allows
      // the same order of time (30 s), so the desk does not give up while the bridge is still working.
      const r = await withTimeout(deps.autotrade(stage, payload), 35_000);
      const bad = replyError(r);
      if (bad) { const text = label + ' refused: ' + bad; setStatus('BLOCKED', text, '', 'AUTO'); st.autoNotice = text; if (/FEE_UNCONFIGURED/.test(bad)) await loadFee(); }
      else { st.auto = r as Obj; st.autoNotice = ''; setStatus('IDLE', label + ': done.', '', 'AUTO'); }
      try { deps.audit('SNIPER_AUTO_' + stage.toUpperCase(), { ok: !bad, label }); } catch { /* best effort */ }
    } catch (e) { const text = label + ': ' + errText(e) + ' — outcome unverified; the status below was just refreshed from the bridge.'; setStatus('EXECUTION FAILED', text, '', 'AUTO'); st.autoNotice = text; }
    finally { st.busy = ''; await loadAuto(); render(); }
  }
  async function enableAuto(): Promise<void> {
    if (st.busy) return;
    const a = account();
    const env = envOf();
    if (!canAuto() || !a || !env) { const text = 'Needs the PC-local app with a verified Exness DEMO or REAL account. Nothing was sent.'; setStatus('BLOCKED', text, '', 'AUTO'); st.autoNotice = text; render(); return; }
    const phrases = isObj(st.auto) && isObj(st.auto.automation) && isObj(st.auto.automation.confirm_phrases) ? st.auto.automation.confirm_phrases : {};
    const key = env === 'real' ? 'sniper_real' : 'demo';
    const phrase = typeof phrases[key] === 'string' ? phrases[key] as string : '';
    if (!phrase) { const text = 'The bridge did not report the ' + (env === 'real' ? 'Sniper REAL' : 'DEMO') + ' confirmation phrase; update the local bridge or press Refresh. Nothing was sent.'; setStatus('BLOCKED', text, '', 'AUTO'); st.autoNotice = text; render(); return; }
    const lim = limits();
    if (env === 'real' && !deps.confirm('REAL MONEY. Switch ON automatic Sniper execution on the REAL account ' + (a.accountMasked ?? '') + '?\n\nThe bridge will open market orders by itself, with broker SL/TP, at most ' + lim.riskPct + '% risk each, a ' + lim.dailyLossPct + '% daily loss stop and ' + positionsText(lim.autoPositions) + '. It stays ON until you switch it OFF, press STOP, or the bridge restarts. Losses are real.')) return;
    const typed = deps.prompt('Automatic ' + env.toUpperCase() + ' execution on ' + (a.accountMasked ?? 'this ' + env.toUpperCase() + ' account') + '. The bridge sends market orders with broker SL/TP, at most ' + lim.riskPct + '% risk each, ' + positionsText(lim.autoPositions) + '.' + (env === 'real' ? ' REAL MONEY.' : '') + '\n\nType exactly: ' + phrase);
    if (typed === null) return;
    // Surrounding spaces are ignored; the words must match exactly (capital letters). A mismatch is caught here
    // with a plain explanation instead of a bridge refusal code; the bridge still checks the phrase itself.
    const entered = typed.trim();
    if (entered !== phrase) {
      const text = 'The confirmation did not match, so automatic ' + env.toUpperCase() + ' execution stays OFF. Type exactly: ' + phrase + (entered && entered.toUpperCase() === phrase ? ' (in capital letters)' : '') + '.';
      setStatus('BLOCKED', text, '', 'AUTO'); st.autoNotice = text;
      render(); return;
    }
    await autoCmd('enable', { environment: env, confirmed: true, acknowledge_risk: true, confirm_phrase: entered, origin: 'sniper' }, 'Enable automatic ' + env.toUpperCase() + ' execution');
  }
  function saveControls(form: HTMLElement): void {
    const val = (n: string) => (form.querySelector('[name="' + n + '"]') as HTMLInputElement | null)?.value.trim() ?? '';
    const intOrNull = (v: string) => (v === '' ? null : Number.isInteger(Number(v)) ? Number(v) : NaN);
    const sessions = [...form.querySelectorAll<HTMLInputElement>('input[name="session"]:checked')].map(x => x.value);
    const syms = val('symbols') ? val('symbols').split(/[\s,]+/).filter(Boolean) : null;
    const pick = (n: string, allowed: readonly string[], d: string) => { const v = (form.querySelector('[name="' + n + '"]') as HTMLSelectElement | null)?.value ?? d; return allowed.includes(v) ? v : d; };
    const patch: Obj = {
      // Empty = no extra Sniper tightening: your owner-set limit (Settings → Risk limits) applies.
      risk_pct: val('risk_pct') ? Number(val('risk_pct')) : null, daily_loss_pct: val('daily_loss_pct') ? Number(val('daily_loss_pct')) : null,
      max_spread_points: intOrNull(val('max_spread_points')), max_trades_per_day: intOrNull(val('max_trades_per_day')),
      sessions: sessions.length ? sessions : null, symbols: syms,
      take_profit: pick('take_profit', ['TP1', 'TP2'], 'TP2'), next_market: pick('next_market', ['any', 'same', 'other'], 'any'),
      max_positions: Number(pick('max_positions', ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], String(limits().autoPositions)))
    };
    const env = envOf() ?? 'demo';
    const extra: Obj = {};
    // Allowing more positions at once loosens exposure: it needs its own typed phrase (the bridge checks it too).
    if ((patch.max_positions as number) > limits().autoPositions) {
      const phrase = 'SET POSITIONS ' + String(patch.max_positions);
      const typed = deps.prompt('Allow up to ' + String(patch.max_positions) + ' open positions at once (one per market). Each trade keeps its own risk and broker SL/TP, and every new entry is sized so that all stops hit together still stay inside the ' + limits().dailyLossPct + '% daily loss stop.\n\nType exactly: ' + phrase);
      if (typed === null) return;
      if (typed.trim().toUpperCase() !== phrase) { setStatus('BLOCKED', 'The confirmation did not match, so the controls were not saved. Type exactly: ' + phrase + '.', '', 'AUTO'); render(); return; }
      extra.confirm_phrase = phrase;
    }
    autoCmd('settings', { environment: env, settings: patch, ...extra }, 'Save Sniper ' + env.toUpperCase() + ' controls');
  }

  /* -------------------------------------------------------------- rendering */
  function tone(s: DeskStatus): string {
    return ['ORDER ACCEPTED', 'POSITION OPENED', 'READY FOR DEMO EXECUTION', 'READY FOR REAL EXECUTION', 'SIGNAL DETECTED'].includes(s) ? 'good'
      : ['ORDER REJECTED', 'EXECUTION FAILED', 'BLOCKED'].includes(s) ? 'bad' : ['IDLE', 'NO SIGNAL'].includes(s) ? '' : 'warn';
  }
  const dirCls = (d: string) => (d === 'BUY' ? 'buy' : d === 'SELL' ? 'sell' : 'wait');
  const kv = (k: string, v: string, attr = '') => '<div class="sdk-kv"' + attr + '><b>' + esc(k) + '</b><span>' + v + '</span></div>';

  /* §5 display from the same verified signals execution already requires: a demo
     snapshot (envOf) means the identity-locked demo account; a real snapshot is
     shown honestly as REAL (gated paths unchanged); connected without a verified
     account snapshot means no order can be sent — TRADING BLOCKED with the reason. */
  function lockBanner(): string {
    const env = envOf();
    if (env === 'demo') return '<div class="sdk-lock" data-sdk="lock" data-tone="demo" role="status"><b>DEMO MODE ACTIVE</b><span>LIVE TRADING DISABLED</span><span>ACCOUNT VERIFIED</span><span class="sdk-lock-note">Exness MT5 demo account, identity-locked in the bridge. Nothing is sent until you review and confirm below.</span></div>';
    if (env === 'real') return '<div class="sdk-lock" data-sdk="lock" data-tone="real" role="alert"><b>REAL ACCOUNT</b><span>MANUAL ORDERS NEED CONFIRMATION</span><span>AUTOMATIC REAL NEEDS ITS OWN TYPED PHRASE</span><span class="sdk-lock-note">Demo-only mode is not active on this account. Switch the terminal to the Exness demo account for DEMO MODE ACTIVE.</span></div>';
    if (connected()) return '<div class="sdk-lock" data-sdk="lock" data-tone="blocked" role="alert"><b>TRADING BLOCKED</b><span>MT5 ACCOUNT IDENTITY NOT VERIFIED</span><span class="sdk-lock-note">No verified account snapshot yet — connect and verify the Exness account (Settings \u2192 Connections). Analysis continues; no order can be sent.</span></div>';
    return '';
  }

  function topBar(): string {
    const a = account(), now = deps.now();
    const env = a?.environment ?? null;
    const qs = st.spec ? quoteState(st.spec, now) : null;
    return '<div class="sdk-top">'
      + kv('Broker', connected() ? 'Exness MT5' + (a?.server ? ' · ' + esc(a.server) : '') : '<span class="na">NOT CONNECTED</span>')
      + kv('Account mode', '<span class="sdk-mode" data-sdk="mode" data-env="' + (env ?? 'none') + '">' + (env === 'real' ? 'REAL · REAL MONEY' : env === 'demo' ? 'DEMO' : 'UNVERIFIED') + '</span>', ' data-sdk-kv="account"')
      + kv('Connection', esc(deps.hosted() ? 'Hosted (no broker)' : (deps.bridgeStatus() || 'unknown').toUpperCase()) + (a?.accountMasked ? ' · ' + esc(a.accountMasked) : ''))
      + kv('Balance', esc(money(a?.balance, a?.currency ?? null)))
      + kv('Equity', esc(money(a?.equity, a?.currency ?? null)))
      + kv('Free margin', esc(money(a?.freeMargin, a?.currency ?? null)))
      + kv('Data', qs ? '<span class="' + (qs === 'LIVE' ? 'ok' : qs === 'UNAVAILABLE' ? 'na' : 'no') + '">' + qs + '</span>' + (a?.at ? ' · acct ' + Math.max(0, Math.round((now - a.at) / 1000)) + ' s' : '') : (a?.at ? 'Account ' + Math.max(0, Math.round((now - a.at) / 1000)) + ' s old' : '<span class="na">N/A</span>'))
      + '</div>';
  }

  function mainCard(): string {
    const s = st.signal, sp = st.spec, d = digitsOf(st.sel?.symbol ?? null, sp);
    const age = s?.ageMs !== null && s?.ageMs !== undefined ? Math.round(s.ageMs / 1000) + ' s' : 'N/A';
    return '<div class="sdk-card" data-sdk="main"><div class="sdk-row" style="justify-content:space-between"><h3>Signal</h3><span class="sdk-status" data-sdk="status" data-tone="' + tone(st.status) + '" role="status" aria-live="polite">' + esc(st.status) + '</span></div>'
      + '<div class="sdk-note" data-sdk="statusDetail">' + esc(st.statusDetail) + '</div>'
      + '<div class="sdk-sig">'
      + kv('Execution mode', st.mode) + kv('Discovery', st.discovery + (st.busy === 'discovery' ? ' · running' : ''))
      + kv('Instrument', s ? esc(s.brokerSymbol) + (st.sel?.symbol && st.sel.symbol !== s.brokerSymbol ? ' <span class="na">(' + esc(st.sel.symbol) + ')</span>' : '') : st.sel ? esc(st.sel.broker) : 'N/A')
      + kv('Signal', s ? '<span class="' + dirCls(s.direction) + '" data-sdk="signal">' + s.direction + '</span>' : '<span class="na" data-sdk="signal">N/A</span>')
      + kv('Entry', s?.entryLow !== null && s?.entryLow !== undefined ? esc(fmt(s.entryLow, d) + ' – ' + fmt(s.entryHigh, d)) : esc(fmt(s?.entry, d)))
      + kv('Stop loss', esc(fmt(s?.sl, d))) + kv('Take profit', esc(fmt(s?.tp, d))) + kv('R:R', s?.rr ? '1 : ' + esc(s.rr) : 'N/A')
      + kv('Confidence', s?.confidence !== null && s?.confidence !== undefined ? esc(s.confidence) + ' <span class="na">(not a win probability)</span>' : 'N/A') + kv('Trend (MA engine)', s?.trend ? '<span class="' + dirCls(s.trend.state === 'BUY' ? 'BUY' : s.trend.state === 'SELL' ? 'SELL' : 'WAIT') + '" data-sdk="trend">' + esc(s.trend.state) + '</span>' + (s.trend.strength !== null ? ' <span class="na">strength ' + esc(s.trend.strength) + '</span>' : '') + (s.trend.fastEma !== null && s.trend.slowEma !== null ? ' <span class="na">EMA ' + esc(fmt(s.trend.fastEma, d)) + ' / ' + esc(fmt(s.trend.slowEma, d)) + '</span>' : '') : 'N/A') + kv('Age', esc(age) + (s ? (s.fresh ? ' <span class="ok">fresh</span>' : ' <span class="no">stale</span>') : ''))
      + '</div>'
      + (s && (s.direction === 'BUY' || s.direction === 'SELL') ? '<div class="sdk-input" data-sdk="inputToSniper"><b>INPUT TO SNIPER</b><span>' + esc(s.brokerSymbol) + ' \u00b7 ' + esc(s.direction) + ' \u00b7 entry ' + esc(fmt(s.entry, d)) + ' \u00b7 SL ' + esc(fmt(s.sl, d)) + ' \u00b7 TP ' + esc(fmt(s.tp, d)) + ' \u00b7 source ' + esc(s.engineLabel) + ' \u00b7 account ' + esc(envOf() === 'demo' ? 'DEMO' : envOf() === 'real' ? 'REAL' : 'UNVERIFIED') + '</span><span class="sdk-note">Populated from the recommendation \u2014 review the Execution card, then Review order. Nothing is sent until you confirm, and a stale or changed signal is rechecked first.</span></div>' : '')
      + (s ? '<div class="sdk-note"><b>' + esc(s.engineLabel) + '</b> — the only engine that can trigger an order here. House reading: ' + esc(s.houseSignal) + '. ' + esc(s.invalidation) + '</div>'
        + (s.reasons.length ? '<div class="sdk-note">Why: ' + s.reasons.map(esc).join(' · ') + '</div>' : '') : '')
      + evidenceTable() + '</div>';
  }

  function evidenceTable(): string {
    const s = st.signal;
    if (!s) return '';
    const d = digitsOf(st.sel?.symbol ?? null, st.spec);
    const rows = s.evidence.map(e => '<tr data-sel="' + (e.tf === st.tf) + '"><td>' + e.tf + '</td><td>' + (e.status === 'AVAILABLE' ? '<span class="ok">OK</span>' : '<span class="na">' + esc(e.status) + '</span>') + '</td>'
      + '<td>' + esc(e.trend || '—') + '</td><td class="' + (e.direction === 'BULLISH' ? 'buy' : e.direction === 'BEARISH' ? 'sell' : 'wait') + '">' + esc(e.direction ?? '—') + '</td>'
      + '<td>' + esc(e.structure || '—') + '</td><td>' + esc(fmt(e.rsi, 1)) + '</td><td>' + esc(fmt(e.macdHist, d)) + '</td><td>' + esc(fmt(e.atr, d)) + '</td>'
      + '<td>' + esc(fmt(e.ema20, d)) + ' / ' + esc(fmt(e.ema50, d)) + '</td><td>' + esc(maStrategyText(e.maStrategy)) + '</td><td>' + esc(fmt(e.bbLower, d)) + ' – ' + esc(fmt(e.bbUpper, d)) + '</td><td>' + esc(e.volatility || '—') + '</td>'
      + '<td>' + esc(fmt(e.support, d)) + ' / ' + esc(fmt(e.resistance, d)) + '</td></tr>').join('');
    return '<details open style="margin-top:8px"><summary>Evidence by timeframe (focus ' + st.tf + ')</summary><div style="overflow:auto"><table><thead><tr><th>TF</th><th>Data</th><th>Trend</th><th>Bias</th><th>Structure</th><th>RSI</th><th>MACD h</th><th>ATR</th><th>EMA20/50</th><th>EMA 20/50 strategy</th><th>Bollinger</th><th>Vol</th><th>S / R</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      + '<div class="sdk-note">BOS/CHoCH and liquidity are read in Chart Desk; news risk in News Intelligence. They inform, they never trigger orders.</div></details>';
  }

  function scannerCard(): string {
    const now = deps.now();
    const search = '<div class="sdk-row" style="margin:6px 0"><input data-sdk="search" type="search" placeholder="Search broker symbols: XAUUSD, NAS100, GER40…" value="' + esc(st.query) + '" aria-label="Search broker symbols" style="flex:1;min-width:180px"><button type="button" class="sdk-btn" data-sdk-act="search">Search</button></div>'
      + (st.searchError ? '<div class="sdk-note no">' + esc(st.searchError) + '</div>' : '')
      + (st.results.length ? '<div class="sdk-row">' + st.results.map(n => '<button type="button" class="sdk-btn" data-sdk-pick="' + esc(n) + '">' + esc(n) + (catalogueFor(n) ? '' : ' <span class="na">broker only</span>') + '</button>').join('') + '</div>' : '');
    const head = '<div class="sdk-row" style="justify-content:space-between"><h3>Scanner</h3><div class="sdk-seg" role="group" aria-label="Discovery mode"><button type="button" data-sdk-disc="AUTO" aria-pressed="' + (st.discovery === 'AUTO') + '">Auto discovery</button><button type="button" data-sdk-disc="SPECIFIC" aria-pressed="' + (st.discovery === 'SPECIFIC') + '">Specific market</button></div></div>';
    const tfSel = '<label class="sdk-note">Timeframe focus <select data-sdk="tf">' + EVIDENCE_TFS.map(t => '<option' + (t === st.tf ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>';
    if (st.discovery === 'SPECIFIC') {
      const sp = st.spec;
      return '<div class="sdk-card" data-sdk="scanner">' + head + search + '<div class="sdk-sig">'
        + kv('Broker symbol', st.sel ? esc(st.sel.broker) : 'N/A') + kv('Availability', sp ? (sp.tradeMode === 4 ? '<span class="ok">FULL</span>' : '<span class="no">' + esc(TRADE_MODE_TEXT[sp.tradeMode ?? -1] ?? 'UNKNOWN') + '</span>') : 'N/A')
        + kv('Bid / Ask', sp ? esc(fmt(sp.bid, sp.digits) + ' / ' + fmt(sp.ask, sp.digits)) : 'N/A') + kv('Spread', sp ? esc(fmt(spreadPoints(sp))) + ' pts' : 'N/A')
        + kv('Quote', sp ? quoteState(sp, now) : 'N/A') + kv('Analysis', st.busy ? 'RUNNING' : st.signal ? 'COMPLETE' + (st.signal.complete ? '' : ' (partial)') : 'N/A')
        + kv('Signal status', esc(st.status)) + kv('Trend (MA engine)', st.signal?.trend ? esc(st.signal.trend.state) + (st.signal.trend.strength !== null ? ' · strength ' + esc(st.signal.trend.strength) : '') + (st.signal.trend.fastEma !== null && st.signal.trend.slowEma !== null ? ' · EMA ' + esc(fmt(st.signal.trend.fastEma, digitsOf(st.sel?.symbol ?? null, sp))) + ' / ' + esc(fmt(st.signal.trend.slowEma, digitsOf(st.sel?.symbol ?? null, sp))) : '') : 'N/A') + '</div>' + tfSel + specTable() + '</div>';
    }
    const rows = st.rows.slice(0, 30).map(r => {
      const s = r.signal, sp = r.spec;
      return '<tr data-sel="' + (st.sel?.broker === r.brokerSymbol) + '"><td>' + (sp ? '<button type="button" class="sdk-btn" data-sdk-pick="' + esc(r.brokerSymbol) + '" data-sdk-cat="' + esc(r.symbol) + '">' + esc(r.brokerSymbol) + '</button>' : esc(r.symbol)) + '</td>'
        + '<td>' + (sp ? esc(TRADE_MODE_TEXT[sp.tradeMode ?? -1] ?? '?') : '<span class="na">N/A</span>') + '</td><td>' + (sp ? quoteState(sp, now) : 'N/A') + '</td><td>' + esc(fmt(spreadPoints(sp))) + '</td>'
        + '<td class="' + dirCls(s?.direction ?? 'WAIT') + '">' + esc(s?.direction ?? '—') + '</td><td>' + esc(s?.confidence ?? '—') + '</td><td>' + (s?.trend ? '<span class="' + dirCls(s.trend.state === 'BUY' ? 'BUY' : s.trend.state === 'SELL' ? 'SELL' : 'WAIT') + '">' + esc(s.trend.state) + '</span>' + (s.trend.strength !== null ? ' ' + esc(s.trend.strength) : '') : '—') + '</td><td class="na">' + esc(r.note) + '</td></tr>';
    }).join('');
    return '<div class="sdk-card" data-sdk="scanner">' + head
      + '<div class="sdk-row"><button type="button" class="sdk-btn sdk-go" data-sdk-act="discover"' + (st.busy || !connected() ? ' disabled' : '') + '>Run discovery scan</button>'
      + '<label class="sdk-note"><input type="checkbox" data-sdk="autoDiscovery"' + (st.autoDiscovery ? ' checked' : '') + '> Enable auto discovery (every 5 min while open)</label>' + tfSel + '</div>'
      + '<div class="sdk-note">Broker symbols on this account: ' + (st.brokerCount === null ? (st.brokerError ? 'unavailable (' + esc(st.brokerError) + ')' : 'N/A') : esc(st.brokerCount)) + (st.scanAt ? ' · last scan ' + ago(now - st.scanAt) : '') + (st.autoDiscovery && st.discovery === 'AUTO' ? (connected() ? ' · next automatic scan ' + (st.discoveryTry === null ? 'now' : 'in ' + ago(Math.max(0, DISCOVERY_EVERY_MS - (now - st.discoveryTry))).replace(' ago', '')) : ' · auto discovery paused: Exness not connected') : '') + '. Auto discovery ranks the app markets this account can trade; any other broker symbol can be analysed through Specific market.</div>'
      + (rows ? '<div class="sdk-list"><table><thead><tr><th>Symbol</th><th>Trade</th><th>Quote</th><th>Spread</th><th>Signal</th><th>Conf</th><th>Trend</th><th>Note</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<div class="sdk-note">No scan yet.</div>')
      + specTable() + '</div>';
  }

  function specTable(): string {
    const sp = st.spec;
    if (!sp) return '';
    const fm = (k: string, v: string) => '<tr><td class="na">' + esc(k) + '</td><td>' + esc(v) + '</td></tr>';
    return '<details style="margin-top:8px"><summary>Broker specification · ' + esc(sp.symbol) + '</summary><table><tbody>'
      + fm('Description', sp.description || 'N/A') + fm('Category', sp.category || 'N/A') + fm('Trade permission', TRADE_MODE_TEXT[sp.tradeMode ?? -1] ?? 'N/A')
      + fm('Volume min / max / step', fmt(sp.volumeMin) + ' / ' + fmt(sp.volumeMax) + ' / ' + fmt(sp.volumeStep)) + fm('Contract size', fmt(sp.contractSize))
      + fm('Tick size / value', fmt(sp.tickSize) + ' / ' + fmt(sp.tickValue) + (sp.currencyProfit ? ' (profit ccy ' + sp.currencyProfit + ')' : '')) + fm('Digits / point', fmt(sp.digits) + ' / ' + fmt(sp.point))
      + fm('Min stop distance', sp.stopsLevel === null ? 'N/A' : sp.stopsLevel + ' points') + fm('Freeze level', sp.freezeLevel === null ? 'N/A' : sp.freezeLevel + ' points')
      + fm('Filling modes (bitmask)', fmt(sp.fillingMode)) + fm('Order types used', 'MARKET with broker SL/TP') + fm('Sessions', 'Not exposed by the MT5 Python API; open/closed is inferred from tick age')
      + fm('Source', sp.source) + '</tbody></table></details>';
  }

  function executionCard(): string {
    const a = account();
    const seg = '<div class="sdk-row" style="justify-content:space-between"><h3>Execution</h3><div class="sdk-seg" role="group" aria-label="Execution mode"><button type="button" data-sdk-mode="MANUAL" aria-pressed="' + (st.mode === 'MANUAL') + '">Manual ' + (a?.environment === 'real' ? 'REAL' : 'DEMO') + '</button><button type="button" data-sdk-mode="AUTO" aria-pressed="' + (st.mode === 'AUTO') + '">Auto ' + (a?.environment === 'real' ? 'REAL' : 'DEMO') + '</button></div></div>';
    const realWarn = a?.environment === 'real' ? '<div class="sdk-warn" data-sdk="realWarn"><b>REAL account connected — real money.</b> Each manual REAL order needs its own confirmation after a fresh broker preview. Automatic REAL execution stays OFF until you switch it on with its own typed confirmation; it then trades by itself (your risk per trade and daily loss limits from Settings → Risk limits, one position, broker SL/TP). The desk never switches DEMO to REAL.</div>' : '';
    const local = deps.localApp() && !deps.hosted();
    if (!local) return '<div class="sdk-card sdk-exec" data-sdk="execution">' + seg + '<div class="sdk-note">Execution is available only in the PC-local app with Exness MT5 connected. This page analyses only.</div></div>';
    return '<div class="sdk-card sdk-exec" data-sdk="execution">' + seg + realWarn + (st.mode === 'MANUAL' ? manualPane() : autoPane()) + '</div>';
  }

  function checksHtml(pre: PreOrder | null): string {
    if (!pre) return '<div class="sdk-note">Select or discover a market to run the pre-order checks.</div>';
    const icon = (ok: boolean | null) => (ok === true ? '<span class="ok">✔</span>' : ok === false ? '<span class="no">✖</span>' : '<span class="na">?</span>');
    return '<table data-sdk="checks"><tbody>' + pre.checks.map(c => '<tr><td>' + icon(c.ok) + '</td><td>' + esc(c.label) + '</td><td class="na">' + esc(c.detail) + '</td></tr>').join('')
      + (st.marginLine ? '<tr><td>' + icon(st.marginLine.ok) + '</td><td>Required margin (broker)</td><td class="na">' + esc(st.marginLine.detail) + '</td></tr>' : '') + '</tbody></table>'
      + '<div class="sdk-note">' + (pre.ok ? '<span class="ok">READY</span> ' : '<span class="no">' + esc(pre.code) + '</span> ') + esc(pre.message) + '</div>';
  }

  function manualPane(): string {
    const m = deps.manual, a = account(), pre = st.pre, s = st.signal;
    const f = m?.getSnapshot().flow ?? null;
    const volume = pre?.lots !== null && pre?.lots !== undefined ? pre.lots + ' lots' : 'N/A';
    const can = !!m && canExecute() && !!pre?.ok && !st.busy && !!st.sel?.symbol && (!f || !['previewing', 'review', 'submitting'].includes(f.stage));
    let flow = '';
    if (f) {
      flow = '<div class="sdk-card" style="margin-top:8px;background:#141a26" data-sdk="flow"><div class="sdk-row" style="justify-content:space-between"><b>' + esc(f.title) + '</b><span class="sdk-status" data-tone="' + tone(manualStatus(f.stage, f.message)) + '">' + esc(manualStatus(f.stage, f.message)) + '</span></div>'
        + '<table><tbody>' + f.lines.map(l => '<tr><td class="na">' + esc(l.label) + '</td><td class="' + (l.tone === 'bad' ? 'no' : l.tone === 'good' ? 'ok' : '') + '">' + esc(l.value) + '</td></tr>').join('') + '</tbody></table>'
        + '<div class="sdk-note" data-sdk="brokerResponse">Actual response: ' + esc(f.message || '—') + '</div>'
        + (f.stage === 'review' ? '<div class="sdk-row" style="margin-top:6px">' + (f.liveAck && f.environment !== 'real' ? '' : '<label><input type="checkbox" data-sdk="ack"' + (f.liveAck ? ' checked' : '') + '> I confirm this ' + f.environment.toUpperCase() + ' order' + (f.environment === 'real' ? ' with real money' : '') + '</label>')
          + '<button type="button" class="sdk-btn sdk-go" data-sdk-act="confirm" data-env="' + f.environment + '"' + (f.liveAck && f.environment === envOf() ? '' : ' disabled') + '>Confirm ' + f.environment.toUpperCase() + ' order</button><button type="button" class="sdk-btn" data-sdk-act="cancel">Cancel</button></div>' : '')
        + (['failed', 'confirmed', 'acknowledged'].includes(f.stage) ? '<div class="sdk-row" style="margin-top:6px"><button type="button" class="sdk-btn" data-sdk-act="cancel">Dismiss</button></div>' : '') + '</div>';
    }
    return '<div class="sdk-sig">' + kv('Direction', s ? '<span class="' + dirCls(s.direction) + '">' + s.direction + '</span>' : 'N/A') + kv('Volume (risk-sized)', esc(volume))
      + kv('Risk at stop', pre?.riskAmount !== null && pre?.riskAmount !== undefined ? esc(money(pre.riskAmount, a?.currency ?? null)) + ' (' + limits().riskPct + '%)' : 'N/A')
      + kv('Required margin', st.marginLine ? esc(st.marginLine.detail.split(' · ')[0] ?? '') : 'Broker preview') + kv('Available margin', esc(money(a?.freeMargin, a?.currency ?? null))) + '</div>'
      + checksHtml(pre)
      + '<div class="sdk-row" style="margin-top:8px"><button type="button" class="sdk-btn sdk-go" data-sdk-act="review"' + (can ? '' : ' disabled') + '>Review ' + (a?.environment === 'real' ? 'REAL' : 'DEMO') + ' order</button>'
      + '<button type="button" class="sdk-btn" data-sdk-act="openTicket">Open full order ticket</button></div>'
      + '<div class="sdk-note">Review asks the bridge for a no-send preview with the broker margin and risk. Nothing is sent until you press Confirm. Opening this screen never sends an order. Volume comes from risk only; spare free margin never increases it.</div>'
      + flow;
  }

  /* Five separate backend-verified facts (Auto DEMO diagnostic, owner screenshot: DEMO connected
     while automation was OFF and the Enable click appeared to do nothing). Account connectivity,
     the bridge scanner thread, market data, signal generation and execution availability are
     different things and are never merged into one label: RUNNING / ACTIVE appear only when the
     bridge snapshot itself confirms automation on; everything else says NOT RUNNING / INACTIVE /
     UNAVAILABLE with the reason. Bridge timestamps (last_tick, last_scan.at) are epoch seconds. */
  function autoDims(a: Obj): string {
    const now = deps.now();
    const acct = account();
    const env = envOf();
    const bridgeMs = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? (v > 1e11 ? v : v * 1000) : null);
    const on = a.on === true;
    const state = String(a.state ?? '?');
    const lastScan = isObj(a.last_scan) ? a.last_scan : null;
    const scanAt = lastScan ? bridgeMs(lastScan.at) : null;
    const scanAge = scanAt !== null ? now - scanAt : null;
    const scanErr = lastScan && typeof lastScan.error === 'string' ? lastScan.error : '';
    const lastScanTxt = scanAge !== null ? ' · last scan ' + ago(Math.max(0, scanAge)) : '';
    const acctRow = acct && env
      ? '<span class="ok">CONNECTED</span> ' + env.toUpperCase() + (acct.accountMasked ? ' · ' + esc(acct.accountMasked) : '') + (acct.at ? ' · verified ' + ago(Math.max(0, now - acct.at)) : '')
      : connected() ? '<span class="na">CONNECTED — account identity UNVERIFIED</span>'
      : '<span class="na">NOT CONNECTED</span>';
    const threadRow = !on
      ? '<span class="na">NOT RUNNING</span> — automation is OFF in the bridge' + (state !== 'OFF' && state !== '?' ? ' (bridge state ' + esc(state) + ')' : '')
      : state === 'PAUSED' ? '<span class="ok">RUNNING — PAUSED</span> by owner setting; no new scans' + lastScanTxt
      : state === 'BLOCKED' || state === 'HALTED_DAILY' || state === 'HALTED_LOSS_STREAK' ? '<span class="no">RUNNING — ' + esc(state) + '</span> ' + esc(String(a.reason ?? ''))
      : '<span class="ok">RUNNING</span> (bridge-confirmed ON' + (a.environment ? ' for ' + esc(String(a.environment).toUpperCase()) : '') + ')' + (scanAge !== null ? lastScanTxt : ' · waiting for the first closed 5-minute candle');
    const tickAt = bridgeMs(a.last_tick);
    let dataRow: string;
    if (tickAt !== null) {
      const ageMs = Math.max(0, now - tickAt);
      const qs = ageMs < QUOTE_FRESH_MS ? 'LIVE' : ageMs < 5 * 60_000 ? 'DELAYED' : 'STALE';
      dataRow = '<span class="' + (qs === 'LIVE' ? 'ok' : 'no') + '">' + qs + '</span> · bridge tick ' + ago(ageMs);
    } else if (st.spec) {
      const qs = quoteState(st.spec, now);
      dataRow = '<span class="' + (qs === 'LIVE' ? 'ok' : qs === 'UNAVAILABLE' ? 'na' : 'no') + '">' + qs + '</span> · selected-market quote' + (st.spec.tickAt ? ' ' + ago(Math.max(0, now - st.spec.tickAt)) : '');
    } else dataRow = '<span class="na">UNAVAILABLE</span> · no bridge tick reported and no market selected';
    const sigRow = !on
      ? '<span class="na">INACTIVE</span> — no bridge scans while automation is OFF'
      : scanErr ? '<span class="no">ACTIVE — LAST SCAN FAILED</span> (' + esc(scanErr) + '); the bridge retries on the next candle'
      : scanAge !== null && scanAge > 10 * 60_000 ? '<span class="no">ACTIVE — NO SCAN FOR ' + ago(scanAge) + '</span>; check that the local bridge is running'
      : '<span class="ok">ACTIVE</span>' + (scanAge !== null ? lastScanTxt + (typeof lastScan?.markets === 'number' ? ' · ' + esc(lastScan.markets) + ' markets' : '') : ' · waiting for the first closed 5-minute candle');
    const execRow = !deps.localApp() || deps.hosted()
      ? '<span class="na">UNAVAILABLE</span> — execution exists only in the PC-local app (this page analyses only)'
      : !connected() ? '<span class="na">UNAVAILABLE</span> — bridge not connected'
      : !env ? '<span class="na">UNAVAILABLE</span> — account identity not verified yet'
      : feeMissing() ? '<span class="no">BLOCKED</span> — trading cost not set (set it below; the bridge never assumes zero)'
      : on ? '<span class="ok">AVAILABLE — ON</span> for ' + esc(String(a.environment ?? env).toUpperCase())
      : '<span class="ok">AVAILABLE — OFF</span> (not enabled; enabling needs the typed confirmation phrase)';
    return '<div class="sdk-sig" data-sdk="autoDims">'
      + kv('Broker account', acctRow)
      + kv('Bridge scanner', threadRow)
      + kv('Market data', dataRow)
      + kv('Signal generation', sigRow)
      + kv('Execution', execRow)
      + '</div>';
  }
  function autoBlockReason(on: boolean): string {
    if (on || st.busy) return '';
    const reasons: string[] = [];
    if (!deps.localApp() || deps.hosted()) reasons.push('execution needs the PC-local app');
    if (!connected()) reasons.push('the bridge is not connected');
    else if (!envOf()) reasons.push('the Exness account identity is not verified yet');
    if (feeMissing()) reasons.push('set the trading cost below first');
    return reasons.length ? '<div class="sdk-note no" data-sdk="autoBlock" role="status">Enable is blocked: ' + esc(reasons.join('; ')) + '. Automation stays OFF.</div>' : '';
  }
  function autoPane(): string {
    const snap = st.auto, a = isObj(snap) && isObj(snap.automation) ? snap.automation : null;
    const sn = a && isObj(a.sniper) ? a.sniper : null, set = sn && isObj(sn.settings) ? sn.settings : null, ceil = sn && isObj(sn.ceilings) ? sn.ceilings : null;
    const as = autoStatus(snap);
    const on = !!a?.on, env = String(a?.environment ?? ''), origin = String(a?.origin ?? '');
    const realOn = on && env === 'real';
    const sniperRealOn = realOn && origin === 'sniper';
    const acct = envOf();
    const E = acct === 'real' ? 'REAL' : 'DEMO';
    const opt = (name: string, value: unknown, options: readonly (readonly [string, string])[]) => '<select name="' + name + '">' + options.map(([v, l]) => '<option value="' + v + '"' + (value === v ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>';
    const sessCat = sn && isObj(sn.sessions_catalog) ? Object.keys(sn.sessions_catalog) : ['asia', 'london', 'newyork'];
    const sessions = Array.isArray(set?.sessions) ? set.sessions as string[] : [];
    const num = (v: unknown) => (typeof v === 'number' ? String(v) : '');
    if (!a) return '<div class="sdk-note">Automation status: ' + esc(st.autoError || 'loading…') + '</div><button type="button" class="sdk-btn" data-sdk-act="autoRefresh">Refresh</button>';
    return autoDims(a) + '<div class="sdk-sig">' + kv('Auto state', '<span class="sdk-status" data-tone="' + tone(as.status) + '">' + esc(String(a.state ?? '?')) + '</span>') + kv('Automation account', env ? esc(env.toUpperCase()) + (origin ? ' · ' + esc(origin) : '') : '<span class="na">none — automation OFF</span>')
      + kv('Status', esc(as.status)) + kv('Trades today (' + E + ')', esc(num(sn?.trades_today) || '0') + (set?.max_trades_per_day ? ' / ' + esc(set.max_trades_per_day) : '')) + kv('Positions', esc(positionsKv())) + kv('Orders', 'MARKET · broker SL/TP') + '</div>'
      + '<div class="sdk-note">' + esc(as.detail) + '</div>'
      + backendSetupsHtml(a)
      + feeBlock()
      + (sniperRealOn ? '<div class="sdk-warn" data-sdk="sniperRealOn"><b>Sniper AUTO is ON for the REAL account — real money.</b> The bridge opens orders by itself: at most ' + esc(limits().riskPct) + '% risk each, ' + esc(limits().dailyLossPct) + '% daily loss stop, ' + esc(positionsText(limits().autoPositions)) + ', broker SL/TP. Switch it OFF here or press EMERGENCY STOP; a bridge restart leaves it OFF.</div>'
        : realOn ? '<div class="sdk-warn"><b>The separate Exness automation module is ON for a REAL account.</b> It was enabled outside the Sniper desk (owner authorisation of 16 Dec). Switch it OFF here, in the automation panel, or with EMERGENCY STOP.</div>' : '')
      + (st.autoNotice ? '<div class="sdk-warn" data-sdk="autoNotice" role="alert">' + esc(st.autoNotice) + '</div>' : '')
      + '<div class="sdk-row" style="margin:8px 0">'
      + (on ? '<button type="button" class="sdk-btn sdk-stop" data-sdk-act="autoOff">Switch automation OFF</button>' : '<button type="button" class="sdk-btn sdk-go" data-sdk-act="autoOn"' + (canAuto() && !st.busy && !feeMissing() ? '' : ' disabled') + (feeMissing() ? ' title="Set the trading cost below first"' : '') + '>Enable automatic ' + E + ' execution</button>')
      + '<button type="button" class="sdk-btn" data-sdk-act="pause"' + (set ? '' : ' disabled') + '>' + (set?.paused ? 'Resume scanning' : 'Pause scanning') + '</button>'
      + '<button type="button" class="sdk-btn" data-sdk-act="noNew"' + (set ? '' : ' disabled') + '>' + (set?.no_new_entries ? 'Allow new entries' : 'Stop new entries') + '</button>'
      + '<button type="button" class="sdk-btn" data-sdk-act="autoRefresh">Refresh</button></div>'
      + autoBlockReason(on)
      + '<form data-sdk="controls" onsubmit="return false"><h3>' + E + ' controls (can only tighten the policy; leave risk / daily loss empty to use your limits from Settings → Risk limits)</h3><div class="sdk-sig">'
      + '<label class="sdk-kv"><b>Max risk / position %</b><input name="risk_pct" type="number" step="0.01" min="0.01" max="' + esc(num(ceil?.risk_pct) || '0.25') + '" value="' + esc(num(set?.risk_pct)) + '" placeholder="' + esc(num(ceil?.risk_pct) || '0.25') + '" title="Empty = your limit (' + esc(num(ceil?.risk_pct) || '0.25') + '%)"></label>'
      + '<label class="sdk-kv"><b>Max daily ' + E + ' loss %</b><input name="daily_loss_pct" type="number" step="0.05" min="0.05" max="' + esc(num(ceil?.daily_loss_pct) || '1') + '" value="' + esc(num(set?.daily_loss_pct)) + '" placeholder="' + esc(num(ceil?.daily_loss_pct) || '1') + '" title="Empty = your limit (' + esc(num(ceil?.daily_loss_pct) || '1') + '%)"></label>'
      + '<label class="sdk-kv"><b>Max spread (points)</b><input name="max_spread_points" type="number" step="1" min="1" placeholder="default" value="' + esc(num(set?.max_spread_points)) + '"></label>'
      + '<label class="sdk-kv"><b>Max trades / session day</b><input name="max_trades_per_day" type="number" step="1" min="1" max="50" placeholder="no cap" value="' + esc(num(set?.max_trades_per_day)) + '"></label>'
      + '<label class="sdk-kv"><b>Max open positions (markets at once)</b>' + opt('max_positions', String(limits().autoPositions), [['1', '1 (one at a time)'], ...['2', '3', '4', '5', '6', '7', '8', '9', '10'].map(v => [v, v + ' markets'] as const)]) + '</label>'
      + '<label class="sdk-kv"><b>Target profit (per trade)</b>' + opt('take_profit', set?.take_profit ?? 'TP2', [['TP2', 'TP2 (else TP1)'], ['TP1', 'TP1 (nearer)']]) + '</label>'
      + '<label class="sdk-kv"><b>After the target is hit</b>' + opt('next_market', set?.next_market ?? 'any', [['any', 'Next entry: any market'], ['same', 'Same market only'], ['other', 'A different market']]) + '</label></div>'
      + '<div class="sdk-note" data-sdk="targetNote">Each trade closes at its broker take-profit (or its stop-loss). The desk then rescans on the next closed 5-minute candle and enters again ' + (set?.next_market === 'same' ? 'on the same market' : set?.next_market === 'other' ? 'on a different market' : 'on whichever market has the best fresh house signal') + (typeof sn?.last_symbol === 'string' ? ' (last: ' + esc(sn.last_symbol) + ')' : '') + '. The daily loss stop and the trade cap still apply.' + (limits().autoPositions > 1 ? ' Up to ' + limits().autoPositions + ' positions can be open at once, one per market; each finished candle fills the free slots with the best fresh signals, and each new entry is sized so that every stop hit together stays inside the daily loss stop.' : '') + '</div>'
      + '<div class="sdk-row"><span class="sdk-note">Sessions (UTC):</span>' + sessCat.map(k => '<label class="sdk-note"><input type="checkbox" name="session" value="' + esc(k) + '"' + (sessions.includes(k) ? ' checked' : '') + '> ' + esc(k) + '</label>').join('') + '<span class="sdk-note">(none = all)</span></div>'
      + '<label class="sdk-note" style="display:block;margin-top:6px">Instruments (app symbols, comma-separated; empty = all) <input name="symbols" style="width:100%" value="' + esc(Array.isArray(set?.symbols) ? (set.symbols as string[]).join(', ') : '') + '"></label>'
      + '<div class="sdk-row" style="margin-top:6px"><button type="button" class="sdk-btn" data-sdk-act="saveControls"' + (connected() && !st.busy ? '' : ' disabled') + '>Save ' + E + ' controls</button></div></form>'
      + '<div class="sdk-note">Auto ' + E + ' runs inside the bridge: on every closed 5-minute candle it scans, takes only a fresh house BUY/SELL, re-checks quote age, spread, stop distance, broker margin against free margin and exposure under the order lock, sends a market order with broker SL/TP (one per free position slot, one per market), and records the broker retcode. An unknown outcome is never retried.</div>';
  }

  function feePerLot(): number | null { return isObj(st.fee) && typeof st.fee.fee_per_lot === 'number' && Number.isFinite(st.fee.fee_per_lot) ? st.fee.fee_per_lot : null; }
  function feeMissing(): boolean { return isObj(st.fee) && st.fee.configured === false; }
  function feeBlock(): string {
    if (!deps.feeConfig) return '';
    const f = st.fee;
    if (!isObj(f)) return '<div class="sdk-fee" data-sdk="fee"><h3>Trading cost (round trip per 1.00 lot)</h3><div class="sdk-note">' + esc(st.feeError ? 'Unavailable: ' + st.feeError : connected() ? 'Reading from the bridge…' : 'Connect the Exness account to read it.') + '</div></div>';
    const cur = typeof f.currency === 'string' ? f.currency : 'account currency';
    const fee = typeof f.fee_per_lot === 'number' ? f.fee_per_lot : null;
    const ob = isObj(f.observed) ? f.observed : {};
    const evidence = typeof ob.positions === 'number' && ob.positions > 0 && typeof ob.median === 'number'
      ? 'MT5 history (90 days): your last ' + esc(ob.positions) + ' closed trade' + (ob.positions === 1 ? '' : 's') + ' on this account were charged ' + esc(ob.median) + ' ' + esc(cur) + ' per lot round trip (highest ' + esc(ob.max) + ').'
      : ob.unavailable ? 'MT5 deal history could not be read for a suggestion.'
      : 'No closed trades in the last 90 days of MT5 history to suggest a value. Check your account type in the Exness Personal Area: Exness lists Standard and Pro accounts without commission (enter 0) and Raw Spread / Zero with a commission per lot (enter the round-trip amount).';
    const source = f.source === 'environment' ? ' (set by START_PROTECTED_LOCAL.bat for this run)' : f.source === 'saved' ? ' (saved for this account)' : '';
    const status = fee !== null ? '<b class="ok">' + esc(fee) + ' ' + esc(cur) + ' per lot</b>' + esc(source)
      : '<b class="no">NOT SET</b> — automatic execution and protected entries stay blocked until you set it. The bridge never assumes zero.';
    const editable = f.source !== 'environment';
    return '<div class="sdk-fee" data-sdk="fee" data-set="' + (fee !== null) + '"><h3>Trading cost (round trip per 1.00 lot)</h3>'
      + '<div>' + status + '</div><div class="sdk-note">' + evidence + '</div>'
      + (editable ? '<div class="sdk-row" style="margin-top:6px"><input data-sdk="feeValue" name="feeValue" type="number" step="0.01" min="0" max="100" style="width:110px" placeholder="' + esc(fee ?? (typeof ob.median === 'number' && ob.positions ? ob.median : '0.00')) + '" value="' + esc(st.feeDraft) + '" aria-label="Round-trip cost per lot">'
        + '<span class="sdk-note" style="margin:0">' + esc(cur) + ' / lot</span><button type="button" class="sdk-btn' + (fee === null ? ' sdk-go' : '') + '" data-sdk-act="saveFee"' + (canAuto() && !st.busy ? '' : ' disabled') + '>' + (fee === null ? 'Save trading cost' : 'Change') + '</button></div>'
        + '<div class="sdk-note">Saving asks you to type SET FEE and the value. It is kept on this PC for this account only.</div>' : '')
      + '</div>';
  }

  /* Trade setup panel (MEGA PRO phase 1, 26 Dec 2026): every field of the selected setup and why it is or is not
     executable. Figures come only from the signal, the broker spec, the local checks and the broker preview
     (src/sniperdesk/tradesetup.ts); unavailable ones say so. It never sends anything. */
  function setupRowsHtml(t: TradeSetup): string {
    const cls = (tone: string) => (tone === 'ok' ? 'ok' : tone === 'bad' ? 'no' : tone === 'na' ? 'na' : '');
    return '<table data-sdk="setupRows"><tbody>' + t.rows.map(r => '<tr data-setup-key="' + esc(r.key) + '"><td class="na">' + esc(r.label) + '</td><td class="' + cls(r.tone) + '">' + esc(r.text) + '</td></tr>').join('') + '</tbody></table>'
      + (t.reasons.length ? '<div class="sdk-note" data-sdk="setupReasons"><b>Reasons:</b> ' + t.reasons.map(esc).join(' · ') + '</div>' : '')
      + (t.rejections.length ? '<div class="sdk-note no" data-sdk="setupRejections"><b>Rejection reasons:</b><ul style="margin:4px 0 0 16px;padding:0">' + t.rejections.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' : '');
  }
  function setupCard(): string {
    const fee = feePerLot();
    const t = buildTradeSetup({ signal: st.signal, pre: st.pre, spec: st.spec, account: account(), feePerLot: fee, previewMargin: st.marginLine?.value ?? null,
      digits: digitsOf(st.sel?.symbol ?? null, st.spec), now: deps.now() });
    const head = '<div class="sdk-row" style="justify-content:space-between"><h3>Trade setup</h3>'
      + (t ? '<span class="sdk-status" data-sdk="setupState" data-tone="' + (t.ready ? 'ok' : t.side === 'WAIT' ? 'idle' : 'bad') + '">' + (t.ready ? 'SETUP VALID' : t.side === 'WAIT' ? 'WAIT' : 'NOT EXECUTABLE') + '</span>' : '') + '</div>';
    return '<div class="sdk-card" data-sdk="setup">' + head
      + (t ? '<div class="sdk-note">' + esc(t.symbol) + ' · ' + esc(t.side) + ' · the bridge re-checks every figure (net R:R after costs, spread/stop, margin, risk cap, consecutive losses) before any send.</div>' + setupRowsHtml(t)
        : '<div class="sdk-note">Select or discover a market to see its entry, stop, targets, costs, size, maximum loss and rejection reasons.</div>')
      + '</div>';
  }
  function backendSetupsHtml(a: Obj): string {
    const acct = account();
    const list = Array.isArray(a.setups) ? (a.setups as unknown[]).slice(-3).reverse() : null;
    const streak = lossStreakText(a.loss_streak);
    const streakRow = '<div class="sdk-note" data-sdk="lossStreak"><b>Consecutive-loss gate:</b> <span class="' + (streak.tone === 'bad' ? 'no' : streak.tone === 'ok' ? 'ok' : 'na') + '">' + esc(streak.text) + '</span></div>';
    if (!list) return streakRow + '<div class="sdk-note na">The bridge does not report evaluated setups; update the local bridge.</div>';
    if (!list.length) return streakRow + '<div class="sdk-note">No setup evaluated by the bridge since it started.</div>';
    return streakRow + '<div data-sdk="backendSetups">' + list.map(raw => {
      const t = setupFromBackend(raw, deps.now(), null, acct?.currency ?? null);
      if (!t) return '';
      const when = t.at ? new Date(t.at).toISOString().slice(11, 19) + 'Z' : '—';
      return '<div class="sdk-card" style="margin-top:6px;background:#141a26"><div class="sdk-row" style="justify-content:space-between"><b>' + esc(t.symbol) + ' · ' + esc(t.side) + ' · ' + esc(when) + '</b><span class="' + (t.ready ? 'ok' : 'no') + '">' + (t.ready ? 'SENT' : 'REJECTED') + '</span></div>' + setupRowsHtml(t) + '</div>';
    }).join('') + '</div>';
  }

  function monitoringCard(): string {
    const m = deps.manual?.getSnapshot() ?? null;
    const pos = m?.positions.items ?? [];
    const execs = (m?.execLog ?? []).filter(r => r.environment === 'demo' || r.environment === 'real').slice(0, 12);
    const timeline = timelineFromEvents(st.autoEvents).reverse().slice(0, 20);
    const t = (ms: number) => { try { return new Date(ms).toISOString().slice(11, 19) + 'Z'; } catch { return '—'; } };
    const posRows = pos.map(p => '<tr><td>#' + esc(p.ticket) + '</td><td>' + esc(p.symbol) + '</td><td class="' + dirCls(p.side) + '">' + esc(p.side) + '</td><td>' + esc(p.volume) + '</td><td>' + esc(p.entry) + '</td><td>' + esc(p.sl ?? '—') + ' / ' + esc(p.tp ?? '—') + '</td><td class="' + ((p.netProfit ?? p.profit ?? 0) < 0 ? 'no' : 'ok') + '">' + esc(p.netProfit ?? p.profit ?? '—') + '</td></tr>').join('');
    const execRows = execs.map(r => '<tr><td>' + t(r.at) + '</td><td>' + esc(r.environment.toUpperCase()) + '</td><td>' + esc(r.symbol) + '</td><td>' + esc(r.kind) + '</td><td class="' + (r.status === 'REJECTED' || r.status === 'UNKNOWN' ? 'no' : r.status === 'BROKER_CONFIRMED' || r.status === 'ACKNOWLEDGED' ? 'ok' : 'na') + '">' + esc(r.status) + '</td><td class="na">' + esc(r.message) + '</td></tr>').join('');
    const autoRows = timeline.map(r => '<tr><td>' + t(r.at) + '</td><td>' + esc(r.environment.toUpperCase() || '—') + '</td><td>' + esc(r.symbol || '—') + '</td><td>' + esc(r.status) + '</td><td class="na">' + esc(r.detail) + '</td></tr>').join('');
    const sigRows = st.recent.slice(0, 10).map(s => '<tr><td>' + (s.at ? t(s.at) : '—') + '</td><td>' + esc(s.brokerSymbol) + '</td><td class="' + dirCls(s.direction) + '">' + s.direction + '</td><td>' + esc(s.confidence ?? '—') + '</td><td class="na">' + esc(s.engine) + '</td></tr>').join('');
    const logRows = st.log.slice(0, 25).map(r => '<tr><td>' + t(r.at) + '</td><td>' + r.source + '</td><td>' + esc(r.symbol || '—') + '</td><td>' + esc(r.status) + '</td><td class="na">' + esc(r.detail) + '</td></tr>').join('');
    const tbl = (title: string, head: string[], body: string, empty: string) => '<div class="sdk-card"><h3>' + esc(title) + '</h3>' + (body ? '<div class="sdk-list"><table><thead><tr>' + head.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + body + '</tbody></table></div>' : '<div class="sdk-note">' + esc(empty) + '</div>') + '</div>';
    return '<div class="sdk-mon" data-sdk="monitoring">'
      + tbl('Active positions (broker book)', ['Ticket', 'Symbol', 'Side', 'Lots', 'Entry', 'SL / TP', 'P/L'], posRows, m ? (m.positions.state === 'ready' ? 'No open positions.' : 'Broker book: ' + m.positions.state) : 'Unavailable.')
      + tbl('Manual orders (executed / rejected)', ['Time', 'Mode', 'Symbol', 'Kind', 'Status', 'Broker response'], execRows, 'No manual orders yet.')
      + tbl('Auto journal (bridge)', ['Time', 'Mode', 'Symbol', 'Status', 'Detail'], autoRows, st.autoError ? 'Unavailable: ' + st.autoError : 'No automation events.')
      + tbl('Recent signals', ['Time', 'Symbol', 'Signal', 'Conf', 'Engine'], sigRows, 'No signals analysed yet.')
      + '<div style="grid-column:1/-1">' + tbl('Desk log', ['Time', 'Source', 'Symbol', 'Status', 'Detail'], logRows, 'Nothing yet.') + '</div></div>';
  }

  let deferred = false, forceOnce = false;
  function render(): void {
    if (disposed) return;
    const force = forceOnce; forceOnce = false;
    const focus = doc.activeElement as HTMLInputElement | null;
    // Owner report (21 Dec 2026): "the drop-down list keeps on disappearing, not able to select". The desk redraws
    // every few seconds; an open <select> (or a controls field being edited) was replaced under the pointer.
    // Now the redraw waits until that field loses focus (or a choice is made), then runs once.
    if (!force && focus && root.contains(focus) && focus.matches('select,form[data-sdk=controls] input,form[data-sdk=controls] select')) { deferred = true; return; }
    deferred = false;
    const keep = focus && root.contains(focus) && focus.matches('input[type=search],form[data-sdk=controls] input,[data-sdk=feeValue]') ? { sel: focus.getAttribute('data-sdk') ? '[data-sdk="' + focus.getAttribute('data-sdk') + '"]' : '[name="' + focus.name + '"]', v: focus.value, pos: focus.selectionStart } : null;
    if (keep && keep.sel.startsWith('[name=')) return; // never wipe a controls form the user is editing
    root.innerHTML = '<div class="sdk" data-sdk-root><div class="sdk-row" style="justify-content:space-between"><div><h2>Sniper desk</h2><div class="sdk-note">Universal multi-market discovery · house decision ' + esc(HOUSE_ENGINE) + ' · DEMO and REAL · every manual order needs its own confirmation · REAL auto needs its own typed phrase</div></div>'
      + '<span class="sdk-note">Statuses: ' + STATUSES.length + ' broker-verified stages</span></div>'
      + lockBanner() + topBar() + '<div class="sdk-grid">' + mainCard() + '<div class="sdk-rail">' + scannerCard() + executionCard() + '</div></div>' + setupCard() + monitoringCard() + '</div>';
    if (keep) { const el = root.querySelector(keep.sel) as HTMLInputElement | null; if (el) { el.focus(); el.value = keep.v; try { el.setSelectionRange(keep.pos, keep.pos); } catch { /* not a text field */ } } }
  }

  /* -------------------------------------------------------------- events */
  root.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const btn = t.closest('button') as HTMLButtonElement | null;
    if (!btn || !root.contains(btn) || btn.disabled) return;
    const act = btn.getAttribute('data-sdk-act');
    if (btn.hasAttribute('data-sdk-mode')) { st.mode = btn.getAttribute('data-sdk-mode') === 'AUTO' ? 'AUTO' : 'MANUAL'; save('mode', st.mode); if (st.mode === 'AUTO') loadAuto().then(render); render(); return; }
    if (btn.hasAttribute('data-sdk-disc')) { st.discovery = btn.getAttribute('data-sdk-disc') === 'SPECIFIC' ? 'SPECIFIC' : 'AUTO'; save('discovery', st.discovery); render(); return; }
    if (btn.hasAttribute('data-sdk-pick')) { select(btn.getAttribute('data-sdk-cat') || null, btn.getAttribute('data-sdk-pick') as string); return; }
    switch (act) {
      case 'discover': runDiscovery(); break;
      case 'search': runSearch((root.querySelector('[data-sdk="search"]') as HTMLInputElement | null)?.value ?? ''); break;
      case 'review': reviewManual(); break;
      case 'confirm': confirmManual(); break;
      case 'cancel': {
        deps.manual?.closeFlow(); st.marginLine = null;
        const sig = st.signal as DeskSignal | null;
        setStatus(sig && sig.direction !== 'WAIT' ? 'SIGNAL DETECTED' : 'IDLE', 'Preview closed; nothing was sent.', st.sel?.broker ?? '', 'MANUAL');
        render(); break;
      }
      case 'openTicket': deps.openTicket(); break;
      case 'autoOn': enableAuto(); break;
      case 'autoOff': if (deps.confirm('Switch the Exness automation OFF? Open positions keep their broker SL/TP.')) autoCmd('disable', {}, 'Switch automation OFF'); break;
      case 'pause': { const s = currentSettings(); if (s) autoCmd('settings', { environment: envOf() ?? 'demo', settings: { paused: !s.paused } }, s.paused ? 'Resume scanning' : 'Pause scanning'); break; }
      case 'noNew': { const s = currentSettings(); if (s) autoCmd('settings', { environment: envOf() ?? 'demo', settings: { no_new_entries: !s.no_new_entries } }, s.no_new_entries ? 'Allow new entries' : 'Stop new entries'); break; }
      case 'saveControls': { const f = root.querySelector('[data-sdk="controls"]') as HTMLElement | null; if (f) saveControls(f); break; }
      case 'autoRefresh': Promise.all([loadAuto(), loadFee()]).then(render); break;
      case 'saveFee': saveFee(); break;
      default: break;
    }
  });
  root.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    const k = t.getAttribute('data-sdk');
    if (k === 'tf') { st.tf = t.value as EvidenceTf; save('tf', st.tf); forceOnce = true; render(); }
    else if (k === 'autoDiscovery') { st.autoDiscovery = t.checked; save('autoDiscovery', t.checked ? '1' : '0'); if (discoveryDue()) runDiscovery(); else render(); }
    else if (k === 'ack') deps.manual?.setLiveAck(t.checked);
  });
  root.addEventListener('focusout', () => { if (deferred) setTimeout(() => { if (deferred) render(); }, 0); });
  root.addEventListener('input', e => { const t = e.target as HTMLInputElement; if (t.getAttribute('data-sdk') === 'feeValue') st.feeDraft = t.value; });
  root.addEventListener('keydown', e => { const t = e.target as HTMLElement; if (e.key === 'Enter' && t.getAttribute('data-sdk') === 'search') { e.preventDefault(); runSearch((t as HTMLInputElement).value); } });
  const discoveryDue = (): boolean => st.visible && st.autoDiscovery && st.discovery === 'AUTO' && !st.busy && connected()
    && (st.discoveryTry === null || deps.now() - st.discoveryTry >= DISCOVERY_EVERY_MS);
  const currentSettings = (): Obj | null => (isObj(st.auto) && isObj(st.auto.automation) && isObj(st.auto.automation.sniper) && isObj(st.auto.automation.sniper.settings) ? st.auto.automation.sniper.settings : null);

  function onManual(): void {
    const f = deps.manual?.getSnapshot().flow ?? null;
    const stage = f?.stage ?? null;
    if (stage !== lastFlowStage) {
      lastFlowStage = stage;
      if (f && ['submitting', 'acknowledged', 'confirmed', 'failed'].includes(f.stage) && st.sel) setStatus(manualStatus(f.stage, f.message), f.message || f.stage, st.sel.broker, 'MANUAL');
    }
    if (st.visible) render();
  }

  render();
  return {
    show(): void {
      if (disposed || st.visible) return;
      st.visible = true;
      if (deps.manual) { manualOff = deps.manual.subscribe(onManual); startedStore = deps.manual.getSnapshot().visible !== true; if (startedStore) deps.manual.start(); }
      Promise.all([loadAuto(), loadFee()]).then(render);
      timers.push(deps.setInterval(() => { if (st.visible && st.mode === 'AUTO') loadAuto().then(() => (st.fee ? undefined : loadFee())).then(render); }, 10_000));
      // Auto discovery: every 5 minutes while the desk is open. Checked on the 5-second tick against the last scan
      // time, so a delayed or skipped browser timer (background tab, sleep) catches up instead of going stale.
      timers.push(deps.setInterval(() => { if (st.visible && !st.busy) { if (discoveryDue()) runDiscovery(); else render(); } }, 5_000));
      render();
    },
    hide(): void {
      st.visible = false;
      for (const t of timers.splice(0)) deps.clearInterval(t);
      if (manualOff) { manualOff(); manualOff = null; }
      if (startedStore) deps.manual?.stop();
      startedStore = false;
    },
    dispose(): void { this.hide(); disposed = true; root.innerHTML = ''; },
    refresh(): void { render(); }
  };
}
