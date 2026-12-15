/*
 * Paper automation: market scanner → multi-timeframe signals → simulated
 * entries with simulated stop loss / take profit → monitoring → closure →
 * history. Every step acts on the paper ledger only.
 *
 * An automated paper entry is created only when ALL of these hold, and the
 * row shows which one failed otherwise:
 *   1. a validated BUY or SELL signal on the entry timeframe (valid data);
 *   2. the signal is current (its candle closed within two periods);
 *   3. the entry timeframe is enabled;
 *   4. confidence ≥ the timeframe threshold and the scanner minimum;
 *   5. the simulation rules: automation on, not paused, no emergency stop, the
 *      side enabled, the strategy gate, higher-timeframe alignment, open-position
 *      limit, one position per instrument, cool-down;
 *   6. a LIVE verified quote (a delayed quote never opens an automated entry).
 * The ledger refuses a second entry from the same signal event (idempotency key).
 */
import type { DeskData, SeriesView } from '../chartdesk/data.ts';
import { chooseSource } from '../chartdesk/data.ts';
import type { DeskInstrument } from '../chartdesk/instruments.ts';
import type { TfId } from '../chartdesk/types.ts';
import { TF } from '../chartdesk/timeframes.ts';
import type { CentreConfig, SettingsService, SignalTf } from './config.ts';
import { SIGNAL_TF_LABEL, SIGNAL_TFS, STRATEGY_LABEL } from './config.ts';
import type { PaperLedger } from './ledger.ts';
import type { PaperDir, PaperQuote, PositionStatus } from './types.ts';
import { contractOf, fin, levelForUsd, quoteToUsd, roundAway, roundTo, entryFill, validateScenario } from './math.ts';
import { alignmentOf, computeSignal, type TfSignal } from './signals.ts';

export interface AutomationDeps {
  readonly settings: SettingsService;
  readonly ledger: PaperLedger;
  readonly data: DeskData;
  readonly instruments: readonly DeskInstrument[];
  mt5Ready(): boolean;
  quote(symbol: string): PaperQuote | null;
  rate(pair: string): number | null;
  feed(): { status: string; lastTickAt: number };
  visible(): boolean;
  now(): number;
  notify(kind: 'signal' | 'entry' | 'exit' | 'error' | 'stale', title: string, body: string): void;
}

export type RowStatus = 'IDLE' | 'SCANNING' | 'READY' | 'UNAVAILABLE';
export interface ScanRow {
  readonly symbol: string;
  readonly name: string;
  readonly price: number | null;
  readonly priceAt: number | null;
  readonly priceState: string;
  readonly lastScan: number | null;
  readonly trend: string;
  readonly signal: TfSignal | null;           /* entry timeframe */
  readonly tfs: Readonly<Partial<Record<SignalTf, TfSignal>>>;
  readonly freshness: string;
  readonly status: RowStatus;
  readonly note: string;
  readonly entryCheck: readonly { readonly step: string; readonly ok: boolean; readonly detail: string }[];
  readonly alignment: { readonly text: string; readonly tone: string };
}

export interface AutomationStatus {
  readonly scanner: 'ON' | 'OFF' | 'PAUSED' | 'HALTED';
  readonly signalEngine: 'ON' | 'OFF';
  readonly technical: 'ON' | 'OFF';
  readonly mtf: 'ON' | 'OFF';
  readonly paper: 'ON' | 'OFF' | 'PAUSED' | 'HALTED';
  readonly sl: 'ON' | 'OFF';
  readonly tp: 'ON' | 'OFF';
  readonly notifications: 'ON' | 'OFF';
  readonly feed: 'CONNECTED' | 'DISCONNECTED' | 'STALE';
  readonly lastScan: number | null;
  readonly lastSignal: { readonly symbol: string; readonly tf: SignalTf; readonly signal: string; readonly confidence: number | null; readonly at: number } | null;
  readonly lastPosition: { readonly id: string; readonly symbol: string; readonly dir: PaperDir; readonly at: number } | null;
  readonly simulation: string;
  readonly emergency: { readonly active: boolean; readonly at: number | null; readonly reason: string };
  readonly scanning: boolean;
  readonly budget: string;
}

const msg = (e: unknown) => String((e as Error)?.message || e || 'error').slice(0, 160);

export class PaperAutomation {
  private rows = new Map<string, ScanRow>();
  private lastScanAt: number | null = null;
  private lastSignal: AutomationStatus['lastSignal'] = null;
  private lastPosition: AutomationStatus['lastPosition'] = null;
  private notified = new Set<string>();
  private lastEntryAt = new Map<string, number>();
  private scanning = false;
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private readonly deps: AutomationDeps;
  constructor(deps: AutomationDeps) { this.deps = deps; }

  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private emit(): void { this.version++; for (const fn of this.listeners) fn(); }
  rowsList(): ScanRow[] { const cfg = this.deps.settings.get(); return cfg.scanner.instruments.map(s => this.rows.get(s) ?? this.blankRow(s)); }
  row(symbol: string): ScanRow | null { return this.rows.get(symbol) ?? null; }
  revision(): number { return this.version; }

  private inst(id: string): DeskInstrument | null { return this.deps.instruments.find(i => i.id === id) ?? null; }
  private blankRow(symbol: string): ScanRow {
    const i = this.inst(symbol);
    return { symbol, name: i?.name ?? symbol, price: null, priceAt: null, priceState: 'N/A', lastScan: null, trend: 'N/A', signal: null, tfs: {}, freshness: 'N/A', status: 'IDLE', note: 'Not scanned yet.', entryCheck: [], alignment: { text: '—', tone: 'neutral' } };
  }

  status(): AutomationStatus {
    const c = this.deps.settings.get();
    const f = this.deps.feed(), now = this.deps.now();
    const feed: AutomationStatus['feed'] = f.status === 'live' ? (now - f.lastTickAt > 120_000 ? 'STALE' : 'CONNECTED') : f.status === 'stale' ? 'STALE' : 'DISCONNECTED';
    const em = c.automation.emergency;
    const scanner = em.active ? 'HALTED' : !c.scanner.enabled ? 'OFF' : c.scanner.paused ? 'PAUSED' : 'ON';
    const paper = em.active ? 'HALTED' : !c.automation.enabled ? 'OFF' : c.automation.paused ? 'PAUSED' : 'ON';
    const st = this.deps.ledger.getSnapshot();
    const simulation = st.integrity === 'BROKEN' ? 'READ-ONLY (ledger integrity problem)' : `${st.portfolio.openCount} open · ${st.portfolio.waitingCount} waiting · balance USD ${st.portfolio.balance.toFixed(2)}`;
    return {
      scanner, signalEngine: c.scanner.enabled && c.automation.signals && !em.active ? 'ON' : 'OFF', technical: c.scanner.technical ? 'ON' : 'OFF', mtf: c.scanner.mtf ? 'ON' : 'OFF', paper,
      sl: c.automation.autoSl && c.sltp.sl.enabled ? 'ON' : 'OFF', tp: c.automation.autoTp && c.sltp.tp.enabled ? 'ON' : 'OFF',
      notifications: c.notifications.inApp || c.notifications.browser ? 'ON' : 'OFF', feed, lastScan: this.lastScanAt, lastSignal: this.lastSignal, lastPosition: this.lastPosition,
      simulation, emergency: em, scanning: this.scanning,
      budget: `${this.deps.data.stats.budgetUsed}/${this.deps.data.stats.budget} app history requests in the last minute · ${this.deps.data.stats.queuedNow} queued`
    };
  }

  private source(inst: DeskInstrument, c: CentreConfig) { return chooseSource(inst, c.marketData.source, this.deps.mt5Ready()); }
  private tfsToRead(c: CentreConfig): SignalTf[] {
    if (!c.scanner.mtf) return [c.strategy.entryTf];
    const set = new Set<SignalTf>(SIGNAL_TFS.filter(t => c.timeframes[t].enabled));
    set.add(c.strategy.entryTf); if (c.strategy.requireAlignment) set.add(c.strategy.alignTf);
    return SIGNAL_TFS.filter(t => set.has(t));
  }

  /** Called every few seconds by the hub: start a scan when one is due. */
  tick(): void {
    const c = this.deps.settings.get(), now = this.deps.now();
    if (!c.scanner.enabled || c.scanner.paused || c.automation.emergency.active || !this.deps.visible()) { if (this.scanning) { this.scanning = false; this.emit(); } return; }
    if (this.lastScanAt === null || now - this.lastScanAt >= c.scanner.intervalSec * 1000) this.scan();
    else this.evaluate();
  }

  /** Request candles for every scanned instrument and timeframe (cached, de-duplicated, budgeted). */
  scan(): void {
    const c = this.deps.settings.get();
    if (!c.scanner.enabled || c.automation.emergency.active) return;
    this.scanning = true;
    this.lastScanAt = this.deps.now();
    const n = c.marketData.historyBars;
    for (const sym of c.scanner.instruments) {
      const inst = this.inst(sym); if (!inst) continue;
      const src = this.source(inst, c); if (!src.source) continue;
      for (const tf of this.tfsToRead(c)) if (this.deps.data.due(src.source, inst, tf as TfId, n)) void this.deps.data.load(src.source, inst, tf as TfId, n).then(() => this.evaluate(), () => this.evaluate());
    }
    this.evaluate();
  }

  private view(inst: DeskInstrument, tf: SignalTf, c: CentreConfig): SeriesView {
    const src = this.source(inst, c);
    return this.deps.data.view(src.source, inst, tf as TfId, c.marketData.historyBars, src.reason, null);
  }

  /** Recompute signals from the loaded candles; apply the entry checks. */
  evaluate(): void {
    const c = this.deps.settings.get();
    if (!c.scanner.enabled) return;
    const now = this.deps.now();
    let pending = false;
    for (const sym of c.scanner.instruments) {
      const inst = this.inst(sym);
      if (!inst) continue;
      const tfs: Partial<Record<SignalTf, TfSignal>> = {};
      let unavailable = '';
      for (const tf of this.tfsToRead(c)) {
        const v = this.view(inst, tf, c);
        if (v.status === 'LOADING' || v.status === 'QUEUED') pending = true;
        const stale = v.stale || (v.lastCloseEnd !== null && now / 1000 - v.lastCloseEnd > TF[tf as TfId].sec * c.marketData.staleMultiplier && v.status === 'OK' && !this.marketClosed(inst));
        const sig = c.scanner.technical ? computeSignal(tf, { status: v.status, closed: v.closed, stale, feed: v.feed, lastCloseEnd: v.lastCloseEnd, note: v.error || v.note, hasVolume: v.volume !== 'NONE' }, c, inst.digits) : null;
        if (sig) tfs[tf] = sig;
        if (v.status === 'UNAVAILABLE') unavailable = v.error || 'No candle source for this market.';
      }
      const q = this.deps.quote(sym);
      const entry = tfs[c.strategy.entryTf] ?? null;
      const prev = this.rows.get(sym);
      const all = Object.values(tfs) as TfSignal[];
      const row: ScanRow = {
        symbol: sym, name: inst.name, price: q && fin(q.price) ? q.price : null, priceAt: q?.at ?? null, priceState: q?.state ?? 'UNAVAILABLE',
        lastScan: this.lastScanAt, trend: (tfs.D1 ?? tfs.H4 ?? entry)?.trend ?? 'N/A', signal: entry, tfs,
        freshness: entry ? entry.quality : 'N/A', status: unavailable ? 'UNAVAILABLE' : pending ? 'SCANNING' : 'READY',
        note: unavailable || (pending ? 'Loading candles within the request budget…' : c.scanner.technical ? '' : 'Technical analysis is off: no signals are computed.'),
        entryCheck: prev?.entryCheck ?? [], alignment: alignmentOf(all)
      };
      this.rows.set(sym, row);
      if (entry && entry.signal !== 'WAIT' && entry.lastClosedT !== null) {
        const key = `${sym}|${entry.tf}|${entry.lastClosedT}|${entry.signal}`;
        if (!this.notified.has(key)) {
          this.notified.add(key);
          this.lastSignal = { symbol: sym, tf: entry.tf as SignalTf, signal: entry.signal, confidence: entry.confidence, at: now };
          if (c.scanner.notify && c.notifications.onSignal) this.deps.notify('signal', `${entry.signal} evidence · ${sym} ${SIGNAL_TF_LABEL[entry.tf as SignalTf]}`, `Confidence ${entry.confidence ?? 'N/A'} % (${entry.band}) · ${entry.bull} bullish / ${entry.bear} bearish votes. Technical evidence only — not an instruction.`);
        }
      }
      this.tryEntry(inst, row, c);
    }
    this.scanning = pending;
    this.emit();
  }

  private marketClosed(inst: DeskInstrument): boolean {
    const d = new Date(this.deps.now());
    const day = d.getUTCDay(), h = d.getUTCHours();
    if (inst.group === 'Crypto') return false;
    return day === 6 || (day === 0 && h < 21) || (day === 5 && h >= 22);
  }

  /** The six entry checks; the outcome is shown on the row. */
  private tryEntry(inst: DeskInstrument, row: ScanRow, c: CentreConfig): void {
    const checks: { step: string; ok: boolean; detail: string }[] = [];
    const sig = row.signal, now = this.deps.now();
    const add = (step: string, ok: boolean, detail: string) => { checks.push({ step, ok, detail }); return ok; };
    const done = () => { this.rows.set(row.symbol, { ...row, entryCheck: checks }); };
    const a = c.automation;
    if (!add('Paper automation', a.enabled && a.signals && !a.paused && !a.emergency.active, a.emergency.active ? 'Emergency stop is active.' : !a.enabled ? 'Paper automation is off.' : a.paused ? 'Paused.' : !a.signals ? 'Automatic signal generation is off.' : 'On.')) return done();
    if (!add('1 · Validated signal', !!sig && sig.signal !== 'WAIT' && sig.quality === 'VALID', !sig ? 'No signal on the entry timeframe.' : sig.signal === 'WAIT' ? `WAIT: ${sig.reasons[0] ?? ''}` : `${sig.signal} on ${SIGNAL_TF_LABEL[sig.tf as SignalTf]}.`)) return done();
    const s = sig as TfSignal;
    const fresh = s.nextReviewT !== null && now / 1000 <= s.nextReviewT + TF[s.tf as TfId].sec;
    if (!add('2 · Signal is current', fresh, fresh ? 'Its candle closed within the last two periods.' : 'The signal candle is older than two periods.')) return done();
    const stf = s.tf as SignalTf;
    if (!add('3 · Timeframe enabled', c.timeframes[stf].enabled, c.timeframes[stf].enabled ? `${SIGNAL_TF_LABEL[stf]} enabled.` : `${SIGNAL_TF_LABEL[stf]} is disabled.`)) return done();
    const need = Math.max(c.timeframes[stf].minConfidence, c.scanner.minConfidence);
    if (!add('4 · Confidence threshold', (s.confidence ?? 0) >= need, `${s.confidence ?? 'N/A'} % vs ${need} % required.`)) return done();
    const dir: PaperDir = s.signal === 'BUY' ? 'BUY' : 'SELL';
    const rules: string[] = [];
    if (dir === 'BUY' && !a.buy) rules.push('simulated BUY entries are off');
    if (dir === 'SELL' && !a.sell) rules.push('simulated SELL entries are off');
    if (c.strategy.mode === 'breakout' && s.breakout !== (dir === 'BUY' ? 1 : -1)) rules.push(`${STRATEGY_LABEL.breakout}: no breakout / retest in this direction`);
    if (c.strategy.mode === 'reversal') {
      const lb = s.lastBreak, recent = lb && s.lastClosedT !== null && s.lastClosedT - lb.t <= 10 * TF[s.tf as TfId].sec;
      if (!(lb && lb.type === 'CHOCH' && lb.dir === (dir === 'BUY' ? 'BULLISH' : 'BEARISH') && recent)) rules.push(`${STRATEGY_LABEL.reversal}: no recent CHOCH in this direction`);
    }
    if (c.strategy.requireAlignment) {
      const al = row.tfs[c.strategy.alignTf];
      const want = dir === 'BUY' ? 'BULLISH' : 'BEARISH';
      if (!al || al.quality !== 'VALID') rules.push(`${SIGNAL_TF_LABEL[c.strategy.alignTf]} alignment has no valid data`);
      else if (al.trend !== want) rules.push(`${SIGNAL_TF_LABEL[c.strategy.alignTf]} trend is ${al.trend.toLowerCase()}, not ${want.toLowerCase()}`);
    }
    const snap = this.deps.ledger.getSnapshot();
    const autoOpen = snap.positions.filter(p => p.origin === 'AUTOMATION' && (p.status === 'OPEN' || p.status === 'WAITING'));
    if (autoOpen.length >= a.maxOpen) rules.push(`${autoOpen.length} automated paper positions are open (limit ${a.maxOpen})`);
    if (snap.positions.some(p => p.symbol === row.symbol && (p.status === 'OPEN' || p.status === 'WAITING'))) rules.push('a paper position on this instrument is already open');
    const last = this.lastEntryAt.get(row.symbol) ?? snap.positions.filter(p => p.symbol === row.symbol && p.origin === 'AUTOMATION').reduce((m, p) => Math.max(m, p.createdAt), 0);
    if (last && now - last < a.cooldownMin * 60_000) rules.push(`cool-down: ${Math.ceil((a.cooldownMin * 60_000 - (now - last)) / 60_000)} min left`);
    if (!add('5 · Simulation rules', !rules.length, rules.length ? rules.join('; ') + '.' : 'Satisfied.')) return done();
    const q = this.deps.quote(row.symbol);
    const live = !!q && q.state === 'LIVE' && fin(q.price);
    if (!add('6 · Live verified quote', live, live ? `${q?.price} from ${q?.provider}.` : `Quote is ${q?.state ?? 'unavailable'}: automated entries need a live quote.`)) return done();
    const key = `auto|${row.symbol}|${s.tf}|${s.lastClosedT}|${dir}`;
    if (this.deps.ledger.hasKey(key)) { add('Duplicate guard', false, 'An entry from this signal event already exists.'); return done(); }
    const levels = this.levels(inst, dir, (q as PaperQuote).price as number, s, c);
    if (!levels.ok) { add('SL / TP', false, levels.error); return done(); }
    add('SL / TP', true, `Stop ${levels.stop} · target ${levels.target} (${levels.how}).`);
    const r = this.deps.ledger.createScenario(
      { symbol: row.symbol, timeframe: SIGNAL_TF_LABEL[stf], dir, entryMode: 'MARKET', entry: (q as PaperQuote).price as number, stop: levels.stop, target: levels.target, lots: a.lots, description: `Automated paper entry · ${STRATEGY_LABEL[c.strategy.mode]}`, evidence: s.contributors.filter(x => x.directional && x.vote !== null).map(x => `${x.label}: ${x.vote === 1 ? 'bullish' : x.vote === -1 ? 'bearish' : 'neutral'} (${x.value})`).join('; '), expiryHours: a.expiryHours },
      q, c.paper.costs,
      { origin: 'AUTOMATION', key, signalKey: key, conditions: `${SIGNAL_TF_LABEL[stf]} ${s.signal} · confidence ${s.confidence} % (${s.band}) · agreement ${s.agreement} % · ${s.structure} · ${row.alignment.text} · feed ${s.feed}` }
    );
    if (!r.ok) { add('Paper ledger', false, r.errors.join(' ')); if (c.notifications.onError) this.deps.notify('error', `Paper entry refused · ${row.symbol}`, r.errors.join(' ')); return done(); }
    add('Paper ledger', true, `Paper position ${r.value.id} opened (simulated).`);
    this.lastEntryAt.set(row.symbol, now);
    this.lastPosition = { id: r.value.id, symbol: row.symbol, dir, at: now };
    this.deps.settings.record('AUTOMATION_EVENT', { event: 'PAPER_ENTRY', id: r.value.id, symbol: row.symbol, dir, tf: s.tf, confidence: s.confidence, stop: levels.stop, target: levels.target, how: levels.how }, key);
    if (c.notifications.onEntry) this.deps.notify('entry', `Paper ${dir} opened · ${row.symbol}`, `Simulated entry ${r.value.entryFill?.toFixed(inst.digits)} · stop ${levels.stop} · target ${levels.target}. PAPER / DEMO — no broker order.`);
    done();
  }

  /** Simulated stop loss and take profit from the configured rules (validated against price precision). */
  levels(inst: DeskInstrument, dir: PaperDir, price: number, s: TfSignal, c: CentreConfig): { ok: true; stop: number; target: number; how: string } | { ok: false; error: string } {
    const spec = contractOf(inst.id, inst.digits);
    if (!spec) return { ok: false, error: 'No contract assumptions for this instrument.' };
    const d = spec.digits, sg = dir === 'BUY' ? 1 : -1;
    const fill = entryFill(dir, price, spec, c.paper.costs);
    const conv = quoteToUsd(spec, price, this.deps.rate);
    const SL = c.sltp.sl, TP = c.sltp.tp;
    let stop: number | null = null, how = '';
    if (SL.mode === 'atr') { if (s.atr === null) return { ok: false, error: 'ATR unavailable for the ATR stop.' }; stop = price - sg * SL.atrMult * s.atr; how = `stop ${SL.atrMult} × ATR`; }
    else if (SL.mode === 'fixed') { stop = price - sg * SL.fixedPips * spec.pip; how = `stop ${SL.fixedPips} pips`; }
    else if (SL.mode === 'percent') { stop = price * (1 - sg * SL.percent / 100); how = `stop ${SL.percent} %`; }
    else if (SL.mode === 'strategy') {
      const lvl = dir === 'BUY' ? s.support : s.resistance;
      if (lvl === null || s.atr === null) return { ok: false, error: `No ${dir === 'BUY' ? 'support' : 'resistance'} level for the strategy stop.` };
      stop = lvl - sg * 0.1 * s.atr; how = `stop beyond ${dir === 'BUY' ? 'support' : 'resistance'} ${lvl}`;
    } else {
      if (conv.factor === null) return { ok: false, error: conv.how };
      stop = levelForUsd(dir, fill, SL.dollar, c.automation.lots, spec, c.paper.costs, conv.factor, 'stop'); how = `stop at a USD ${SL.dollar} simulated loss`;
      if (stop === null) return { ok: false, error: `A USD ${SL.dollar} stop is smaller than the trading costs at this size.` };
    }
    stop = roundTo(stop, d);
    const risk = Math.abs(price - stop);
    let target: number | null = null;
    if (TP.mode === 'rr') { target = price + sg * TP.rr * risk; how += `, target ${TP.rr} R`; }
    else if (TP.mode === 'fixed') { target = price + sg * TP.fixedPips * spec.pip; how += `, target ${TP.fixedPips} pips`; }
    else if (TP.mode === 'percent') { target = price * (1 + sg * TP.percent / 100); how += `, target ${TP.percent} %`; }
    else if (TP.mode === 'strategy') {
      const lvl = dir === 'BUY' ? s.resistance : s.support;
      if (lvl === null) return { ok: false, error: `No ${dir === 'BUY' ? 'resistance' : 'support'} level for the strategy target.` };
      target = lvl; how += `, target at ${dir === 'BUY' ? 'resistance' : 'support'}`;
    } else {
      if (conv.factor === null) return { ok: false, error: conv.how };
      const usd = c.targets.perStrategy[c.strategy.mode];
      target = levelForUsd(dir, fill, usd, c.automation.lots, spec, c.paper.costs, conv.factor, 'target'); how += `, target at a USD ${usd} simulated net profit`;
      if (target === null) return { ok: false, error: 'The dollar target cannot be computed.' };
    }
    target = roundAway(target, price, d);
    const errs = validateScenario({ symbol: inst.id, timeframe: s.tf, dir, entryMode: 'MARKET', entry: price, stop, target, lots: c.automation.lots, description: '', evidence: '', expiryHours: c.automation.expiryHours }, price, spec);
    if (errs.length) return { ok: false, error: errs.join(' ') };
    return { ok: true, stop, target, how };
  }

  /** Emergency stop: halts scanning and entries; closes automated paper positions at verified prices (others stay flagged). */
  emergencyStop(reason: string): { closed: number; kept: number; errors: string[] } {
    const now = this.deps.now();
    const r = this.deps.settings.update(c => ({ ...c, automation: { ...c.automation, emergency: { active: true, at: now, reason: reason.slice(0, 160) || 'Emergency stop' } } }), 'automation');
    const errors = [...r.errors];
    let closed = 0, kept = 0;
    for (const p of this.deps.ledger.getSnapshot().positions) {
      if (p.origin !== 'AUTOMATION' || (p.status !== 'OPEN' && p.status !== 'WAITING')) continue;
      const res = this.deps.ledger.close(p.id, this.deps.quote(p.symbol), 'Emergency stop');
      if (res.ok) closed++; else { kept++; errors.push(`${p.symbol}: ${res.errors.join(' ')}`); }
    }
    this.scanning = false;
    this.deps.settings.record('AUTOMATION_EVENT', { event: 'EMERGENCY_STOP', reason, closed, kept });
    this.emit();
    return { closed, kept, errors };
  }
  /** Clear the emergency stop. Paper automation stays OFF until it is switched on again. */
  clearEmergency(): { ok: boolean; errors: string[] } {
    const r = this.deps.settings.update(c => ({ ...c, automation: { ...c.automation, enabled: false, emergency: { active: false, at: null, reason: '' } } }), 'user');
    if (r.ok) this.deps.settings.record('AUTOMATION_EVENT', { event: 'EMERGENCY_CLEARED' });
    this.emit();
    return r;
  }

  /** Notifications and audit entries for position status changes reported by the ledger. */
  onTransitions(ts: readonly { id: string; status: PositionStatus; symbol: string; realised: number | null }[]): void {
    const c = this.deps.settings.get();
    for (const t of ts) {
      if (t.status === 'OPEN' || t.status === 'WAITING') continue;
      const p = this.deps.ledger.position(t.id);
      if (p?.origin === 'AUTOMATION') this.deps.settings.record('AUTOMATION_EVENT', { event: 'PAPER_EXIT', id: t.id, symbol: t.symbol, status: t.status, realised: t.realised }, `exit|${t.id}`);
      if (c.notifications.onExit) this.deps.notify('exit', `Paper position ${t.status.replace('_', ' ').toLowerCase()} · ${t.symbol}`, `Simulated result USD ${t.realised?.toFixed(2) ?? 'N/A'} (PAPER / DEMO).`);
    }
  }
  /** Explain an error in the automation loop without stopping the page. */
  fail(e: unknown): void { const c = this.deps.settings.get(); if (c.notifications.onError) this.deps.notify('error', 'Paper automation error', msg(e)); }
}
