/*
 * Paper ledger — the single record of the paper simulation (manual scenarios
 * and automated paper entries share it).
 *
 * Event-sourced and append-only: every change is a new record that carries the
 * hash of the one before it, so an edited or deleted record is detected on load
 * and the ledger turns read-only instead of silently repairing itself. State
 * (positions, balance, history) is always rebuilt from the records.
 *
 * Transaction safety: a change is applied to a copy, persisted, and only then
 * made current; when the browser refuses to store it, nothing changes.
 * Idempotency: a record with an idempotency key (e.g. one automated signal
 * event) can exist once only.
 *
 * Simulation only. Nothing here can reach a broker or the bridge.
 */
import type {
  CostModel, Origin, PaperDir, PaperEvent, PaperEventType, PaperPerformance, PaperPortfolio, PaperPosition, PaperQuote,
  PaperScenario, PaperTransaction, PositionMark, PositionStatus, Result, ScenarioInput
} from './types.ts';
import { FINAL_STATUSES, PAPER_ENGINE_VERSION } from './types.ts';
import {
  assumptionsOf, commissionOf, fixedCostsOf, contractOf, entryFill, exitFill, fail, fin, grossQuote, money, ok, quoteToUsd, scenarioMetrics, validateScenario
} from './math.ts';

export const LEDGER_KEY = 'shelricktech-paper-ledger-v1';
export const MARKS_KEY = 'shelricktech-paper-marks-v1';
export const LEDGER_SCHEMA = 'paper-ledger-v1';
export const MAX_EVENTS = 20_000;
export const RESET_PHRASE = 'RESET PAPER PORTFOLIO';
export const DEFAULT_START = 10_000;
/** A quote older than this cannot open, close or mark a simulated position. */
export const QUOTE_MAX_AGE_MS = 120_000;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
export interface LedgerDeps {
  readonly storage: Store | null;
  now(): number;
  /** Verified price of a currency pair (EURUSD, USDJPY …) for P/L conversion, or null. */
  rate(pair: string): number | null;
  /** Instrument digits for an id (from the instrument catalogue). */
  digits(symbol: string): number;
}

/* ---------------- hashing ---------------- */
function fnv(str: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
export function hashEvent(e: Omit<PaperEvent, 'hash'>): string {
  const body = JSON.stringify([e.seq, e.id, e.at, e.type, e.epoch, e.key, e.payload, e.prev]);
  return fnv(body, 2166136261) + fnv(body, 0x811c9dc5 ^ 0x5bd1e995);
}

const clean = (v: unknown, n: number): string => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
let idSeq = 0;
export function paperId(prefix: string, now: number): string { idSeq = (idSeq + 1) % 1_000_000; return `${prefix}-${now.toString(36).toUpperCase()}-${idSeq.toString(36).toUpperCase().padStart(3, '0')}`; }

export interface LedgerState {
  readonly epoch: number;
  readonly startedAt: number;
  readonly startingBalance: number;
  readonly positions: ReadonlyMap<string, PaperPosition>;
  readonly scenarios: ReadonlyMap<string, PaperScenario>;
  readonly notes: ReadonlyMap<string, readonly { at: number; text: string }[]>;
  readonly keys: ReadonlySet<string>;
  readonly triggers: ReadonlyMap<string, 'AT_OR_BELOW' | 'AT_OR_ABOVE'>;
}

function emptyState(): LedgerState {
  return { epoch: 0, startedAt: 0, startingBalance: DEFAULT_START, positions: new Map(), scenarios: new Map(), notes: new Map(), keys: new Set(), triggers: new Map() };
}

/** Apply one record to a state (pure: returns a new state). Unknown or malformed records are ignored. */
export function applyEvent(st: LedgerState, e: PaperEvent): LedgerState {
  const p = e.payload as Record<string, unknown>;
  const keys = e.key ? new Set(st.keys).add(e.key) : st.keys;
  switch (e.type) {
    case 'LEDGER_CREATED':
    case 'PORTFOLIO_RESET':
      return { ...st, keys, epoch: e.epoch, startedAt: e.at, startingBalance: fin(p.startingBalance) ? p.startingBalance : DEFAULT_START };
    case 'SCENARIO_CREATED': {
      const sc = p.scenario as PaperScenario, pos = p.position as PaperPosition;
      if (!sc || !pos) return st;
      const scenarios = new Map(st.scenarios).set(sc.id, sc);
      const positions = new Map(st.positions).set(pos.id, pos);
      const triggers = new Map(st.triggers);
      if (p.trigger === 'AT_OR_BELOW' || p.trigger === 'AT_OR_ABOVE') triggers.set(pos.id, p.trigger);
      return { ...st, keys, scenarios, positions, triggers };
    }
    case 'POSITION_OPENED': {
      const cur = st.positions.get(String(p.id));
      if (!cur || cur.status !== 'WAITING' || !fin(p.fill)) return st;
      return { ...st, keys, positions: new Map(st.positions).set(cur.id, { ...cur, status: 'OPEN', entryFill: p.fill, openedAt: e.at }) };
    }
    case 'POSITION_CLOSED':
    case 'POSITION_EXPIRED': {
      const cur = st.positions.get(String(p.id));
      if (!cur || FINAL_STATUSES.includes(cur.status)) return st;
      const status = (['TARGET_REACHED', 'INVALIDATED', 'CLOSED', 'EXPIRED'] as const).find(x => x === p.status) ?? 'CLOSED';
      return {
        ...st, keys,
        positions: new Map(st.positions).set(cur.id, {
          ...cur, status, exitFill: fin(p.exit) ? p.exit : null, closedAt: e.at, exitReason: clean(p.reason, 200),
          realised: fin(p.realised) ? p.realised : 0, commission: fin(p.commission) ? p.commission : 0
        })
      };
    }
    case 'NOTE_ADDED': {
      const id = String(p.id), list = st.notes.get(id) ?? [];
      return { ...st, keys, notes: new Map(st.notes).set(id, [...list, { at: e.at, text: clean(p.text, 600) }]) };
    }
    default:
      return { ...st, keys };
  }
}

export interface Snapshot {
  readonly version: number;
  readonly integrity: 'OK' | 'BROKEN';
  readonly integrityNote: string | null;
  readonly persisted: boolean;
  readonly persistNote: string | null;
  readonly portfolio: PaperPortfolio;
  readonly positions: readonly PaperPosition[];
  readonly marks: ReadonlyMap<string, PositionMark>;
  readonly performance: PaperPerformance;
  readonly transactions: readonly PaperTransaction[];
  readonly events: readonly PaperEvent[];
  readonly scenarios: ReadonlyMap<string, PaperScenario>;
  readonly notes: ReadonlyMap<string, readonly { at: number; text: string }[]>;
}

export class PaperLedger {
  private events: PaperEvent[] = [];
  private st: LedgerState = emptyState();
  private marks = new Map<string, PositionMark>();
  private integrity: 'OK' | 'BROKEN' = 'OK';
  private integrityNote: string | null = null;
  private persistNote: string | null = null;
  private persisted = true;
  private version = 0;
  private snap: Snapshot | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly deps: LedgerDeps;

  constructor(deps: LedgerDeps, startingBalance = DEFAULT_START) {
    this.deps = deps;
    this.load(startingBalance);
  }

  /* ---------------- subscription ---------------- */
  readonly subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  readonly getSnapshot = (): Snapshot => { if (!this.snap) this.snap = this.build(); return this.snap; };
  private emit(): void { this.version++; this.snap = null; for (const fn of this.listeners) fn(); }

  /* ---------------- persistence ---------------- */
  private load(startingBalance: number): void {
    let raw: string | null = null;
    try { raw = this.deps.storage?.getItem(LEDGER_KEY) ?? null; } catch { raw = null; this.persisted = false; this.persistNote = 'Browser storage is not available: the simulation is kept for this visit only.'; }
    if (raw) {
      try {
        const doc = JSON.parse(raw) as { schema?: unknown; events?: unknown };
        if (doc.schema !== LEDGER_SCHEMA || !Array.isArray(doc.events)) throw new Error('unknown ledger format');
        const evs = doc.events as PaperEvent[];
        let prev = 'GENESIS', st = emptyState();
        for (let i = 0; i < evs.length; i++) {
          const e = evs[i] as PaperEvent;
          const { hash, ...rest } = e;
          if (e.seq !== i + 1 || e.prev !== prev || hashEvent(rest) !== hash) {
            this.integrity = 'BROKEN';
            this.integrityNote = `Record ${i + 1} of ${evs.length} does not match the audit chain (edited, reordered or deleted outside the app). The paper ledger is read-only; export it for review or start a new ledger (the old one is kept).`;
            break;
          }
          st = applyEvent(st, e); prev = hash;
        }
        this.events = evs; this.st = st;
        if (this.integrity === 'BROKEN') { this.st = st; }
      } catch (err) {
        this.integrity = 'BROKEN';
        this.integrityNote = `The stored paper ledger cannot be read (${clean((err as Error)?.message, 80)}). It is left untouched; export it or start a new ledger.`;
        this.events = []; this.st = emptyState();
        this.rawBroken = raw;
      }
    }
    try { const m = this.deps.storage?.getItem(MARKS_KEY); if (m) { const o = JSON.parse(m) as Record<string, PositionMark>; for (const [k, v] of Object.entries(o)) if (v && fin(v.price) && fin(v.at)) this.marks.set(k, v); } } catch { /* marks are a cache only */ }
    if (!this.events.length && this.integrity === 'OK') {
      const r = this.append('LEDGER_CREATED', { startingBalance: this.cleanStart(startingBalance), currency: 'USD', engine: PAPER_ENGINE_VERSION }, null, 1);
      if (!r.ok) this.persistNote = r.errors.join(' ');
    }
  }
  private rawBroken: string | null = null;
  /** The stored text of a ledger that failed verification (for export). */
  brokenExport(): string | null { return this.integrity === 'BROKEN' ? (this.rawBroken ?? JSON.stringify({ schema: LEDGER_SCHEMA, events: this.events })) : null; }

  private cleanStart(v: number): number { return fin(v) && v >= 100 && v <= 10_000_000 ? Math.round(v * 100) / 100 : DEFAULT_START; }

  private append(type: PaperEventType, payload: Record<string, unknown>, key: string | null, epoch = this.st.epoch): Result<PaperEvent> {
    return this.appendMany([{ type, payload, key, epoch }]).ok ? ok(this.events[this.events.length - 1] as PaperEvent) : fail(this.lastError);
  }
  private lastError = '';
  /** Append records atomically: all are stored, or none. */
  private appendMany(items: readonly { type: PaperEventType; payload: Record<string, unknown>; key: string | null; epoch?: number }[]): Result<true> {
    if (this.integrity === 'BROKEN') { this.lastError = 'The paper ledger is read-only until its integrity problem is resolved.'; return fail(this.lastError); }
    if (this.events.length + items.length > MAX_EVENTS) { this.lastError = `The paper ledger is full (${MAX_EVENTS} records). Export it, then reset the portfolio.`; return fail(this.lastError); }
    const now = this.deps.now();
    const next = [...this.events];
    let st = this.st;
    for (const it of items) {
      if (it.key && st.keys.has(it.key)) { this.lastError = `DUPLICATE: a record for “${clean(it.key, 80)}” already exists; nothing was added.`; return fail(this.lastError); }
      const prev = next.length ? (next[next.length - 1] as PaperEvent).hash : 'GENESIS';
      const base = { seq: next.length + 1, id: paperId('EV', now), at: now, type: it.type, epoch: it.epoch ?? st.epoch, key: it.key, payload: it.payload, prev };
      const e: PaperEvent = { ...base, hash: hashEvent(base) };
      next.push(e); st = applyEvent(st, e);
    }
    if (this.deps.storage) {
      try { this.deps.storage.setItem(LEDGER_KEY, JSON.stringify({ schema: LEDGER_SCHEMA, events: next })); this.persisted = true; this.persistNote = null; }
      catch (err) { this.lastError = `Not recorded: the browser refused to store the paper ledger (${clean((err as Error)?.message, 80)}). Nothing changed.`; return fail(this.lastError); }
    } else { this.persisted = false; this.persistNote = 'Browser storage is not available: the simulation is kept for this visit only.'; }
    this.events = next; this.st = st;
    this.emit();
    return ok(true);
  }
  private saveMarks(): void {
    try { this.deps.storage?.setItem(MARKS_KEY, JSON.stringify(Object.fromEntries(this.marks))); } catch { /* cache only */ }
  }

  /** Start a new, empty ledger after an integrity failure. The old text stays under a backup key. */
  startNewLedger(confirm: string, startingBalance: number): Result<true> {
    if (confirm !== RESET_PHRASE) return fail(`Type ${RESET_PHRASE} to confirm.`);
    if (this.integrity !== 'BROKEN') return fail('The ledger is healthy; use Reset portfolio instead.');
    const backupKey = `${LEDGER_KEY}-unverified-${this.deps.now()}`;
    try { this.deps.storage?.setItem(backupKey, this.brokenExport() ?? ''); } catch (err) { return fail(`The old ledger could not be backed up (${clean((err as Error)?.message, 80)}); nothing changed.`); }
    this.integrity = 'OK'; this.integrityNote = null; this.rawBroken = null; this.events = []; this.st = emptyState(); this.marks.clear();
    const r = this.append('LEDGER_CREATED', { startingBalance: this.cleanStart(startingBalance), currency: 'USD', engine: PAPER_ENGINE_VERSION, previousLedgerBackup: backupKey }, null, 1);
    return r.ok ? ok(true) : fail(...r.errors);
  }

  /* ---------------- quotes ---------------- */
  private usable(q: PaperQuote | null, nowMs: number): q is PaperQuote & { price: number } {
    return !!q && fin(q.price) && q.price > 0 && (q.state === 'LIVE' || q.state === 'DELAYED') && nowMs - q.at <= QUOTE_MAX_AGE_MS && q.at <= nowMs + 5_000;
  }
  private factor(symbol: string, price: number): { factor: number | null; how: string } {
    const spec = contractOf(symbol, this.deps.digits(symbol));
    return spec ? quoteToUsd(spec, price, this.deps.rate) : { factor: null, how: 'Not supported.' };
  }

  /* ---------------- actions ---------------- */
  /**
   * Create a hypothetical scenario and its virtual position. MARKET scenarios open at once at
   * the verified quote (with the cost model); LEVEL scenarios wait for their entry level.
   */
  createScenario(input: ScenarioInput, quote: PaperQuote | null, costs: CostModel, opts: { origin: Origin; conditions: string; key?: string | null; signalKey?: string | null }): Result<PaperPosition> {
    const now = this.deps.now();
    if (!this.usable(quote, now)) return fail('No verified, current quote for this instrument: the simulation cannot create a scenario from missing or stale data.');
    const ref = quote.price;
    const spec = contractOf(input.symbol, this.deps.digits(input.symbol));
    const errs = validateScenario(input, ref, spec);
    if (errs.length) return fail(...errs);
    const c = spec as NonNullable<typeof spec>;
    const conv = quoteToUsd(c, ref, this.deps.rate);
    if (conv.factor === null) return fail(conv.how);
    const pf = this.portfolio(now);
    const m = scenarioMetrics(input, ref, c, costs, pf.balance, this.deps.rate);
    if (m.riskUsd !== null && m.riskUsd > pf.available) return fail(`The planned simulated loss (USD ${m.riskUsd.toFixed(2)}) is larger than the available virtual funds (USD ${pf.available.toFixed(2)}).`);
    const key = opts.key ?? null;
    if (key && this.st.keys.has(key)) return fail(`DUPLICATE: a scenario for this signal event already exists (${clean(key, 80)}).`);
    const id = paperId('PS', now);
    const sc: PaperScenario = {
      ...input, description: clean(input.description, 600), evidence: clean(input.evidence, 1200), timeframe: clean(input.timeframe, 8), symbol: clean(input.symbol, 16),
      id, createdAt: now, reference: { price: ref, at: quote.at, provider: clean(quote.provider, 80), state: quote.state },
      origin: opts.origin, conditions: clean(opts.conditions, 600), signalKey: opts.signalKey ?? null
    };
    const market = input.entryMode === 'MARKET';
    const pos: PaperPosition = {
      id, scenarioId: id, symbol: sc.symbol, timeframe: sc.timeframe, dir: input.dir, origin: opts.origin, lots: input.lots, stop: input.stop, target: input.target,
      createdAt: now, expiresAt: now + input.expiryHours * 3_600_000, status: market ? 'OPEN' : 'WAITING',
      entryFill: market ? entryFill(input.dir, ref, c, costs) : null, openedAt: market ? now : null,
      exitFill: null, closedAt: null, exitReason: null, realised: null, commission: 0,
      assumptions: assumptionsOf(c, costs, conv.how)
    };
    const trigger = market ? null : input.entry <= ref ? 'AT_OR_BELOW' : 'AT_OR_ABOVE';
    const r = this.appendMany([{ type: 'SCENARIO_CREATED', payload: { scenario: sc, position: pos, trigger, metrics: { riskUsd: m.riskUsd, rewardUsd: m.rewardUsd, rr: m.rr } }, key }]);
    if (!r.ok) return fail(...r.errors);
    if (market) { this.markOne(this.st.positions.get(id) as PaperPosition, quote); this.saveMarks(); this.emit(); }
    return ok(this.st.positions.get(id) as PaperPosition);
  }

  /** Close (OPEN) or cancel (WAITING) a position at the current verified quote. */
  close(id: string, quote: PaperQuote | null, reason = 'Closed by the user'): Result<PaperPosition> {
    const pos = this.st.positions.get(id);
    if (!pos) return fail('Unknown paper position.');
    if (FINAL_STATUSES.includes(pos.status)) return fail('This paper position is already closed; its record cannot change.');
    if (pos.status === 'WAITING') return this.finish(pos, 'CLOSED', null, 0, 0, `${clean(reason, 120)} (cancelled before entry)`);
    const now = this.deps.now();
    if (!this.usable(quote, now)) return fail('No verified, current quote: the position keeps its last valid state until data returns.');
    return this.closeAt(pos, 'CLOSED', exitFill(pos.dir, quote.price, pos.assumptions.contract, pos.assumptions.costs), quote.price, clean(reason, 120));
  }

  private closeAt(pos: PaperPosition, status: PositionStatus, fill: number, refPrice: number, reason: string): Result<PaperPosition> {
    const c = pos.assumptions.contract;
    const conv = this.factor(pos.symbol, refPrice);
    const comm = commissionOf(pos.lots, pos.assumptions.costs);
    if (conv.factor === null) return fail(conv.how + ' The position stays open.');
    const realised = money(grossQuote(pos.dir, pos.entryFill as number, fill, pos.lots, c) * conv.factor - fixedCostsOf(pos.lots, pos.assumptions.costs));
    return this.finish(pos, status, fill, realised, comm, reason);
  }
  private finish(pos: PaperPosition, status: PositionStatus, fill: number | null, realised: number, comm: number, reason: string): Result<PaperPosition> {
    const type: PaperEventType = status === 'EXPIRED' ? 'POSITION_EXPIRED' : 'POSITION_CLOSED';
    const r = this.appendMany([{ type, payload: { id: pos.id, status, exit: fill, realised, commission: comm, reason }, key: `close|${pos.id}` }]);
    if (!r.ok) return fail(...r.errors);
    this.marks.delete(pos.id); this.saveMarks();
    return ok(this.st.positions.get(pos.id) as PaperPosition);
  }

  addNote(id: string, text: string): Result<true> {
    const t = clean(text, 600);
    if (!this.st.positions.has(id)) return fail('Unknown paper position.');
    if (t.length < 2) return fail('Write a note first.');
    const r = this.append('NOTE_ADDED', { id, text: t }, null);
    return r.ok ? ok(true) : fail(...r.errors);
  }

  /** Reset: a new epoch with a new starting balance. Earlier records stay in the ledger and the history. */
  reset(confirm: string, startingBalance: number): Result<true> {
    if (confirm !== RESET_PHRASE) return fail(`Type ${RESET_PHRASE} exactly to confirm the reset.`);
    const live = [...this.st.positions.values()].filter(p => p.status === 'OPEN' || p.status === 'WAITING');
    if (live.length) return fail(`Close or cancel the ${live.length} open or waiting paper position(s) first.`);
    const r = this.append('PORTFOLIO_RESET', { startingBalance: this.cleanStart(startingBalance), previousEpoch: this.st.epoch }, null, this.st.epoch + 1);
    return r.ok ? ok(true) : fail(...r.errors);
  }

  /** Mark open and waiting positions against verified quotes; apply entry, target, stop and expiry rules. */
  mark(quoteOf: (symbol: string) => PaperQuote | null): { transitions: { id: string; status: PositionStatus; symbol: string; realised: number | null }[] } {
    const transitions: { id: string; status: PositionStatus; symbol: string; realised: number | null }[] = [];
    if (this.integrity === 'BROKEN') return { transitions };
    const now = this.deps.now();
    let marked = false;
    for (const pos of [...this.st.positions.values()]) {
      if (pos.status !== 'OPEN' && pos.status !== 'WAITING') continue;
      const q = quoteOf(pos.symbol);
      const before = pos.status;
      if (!this.usable(q, now) || q.at < pos.createdAt - 1000) {
        if (now > pos.expiresAt && pos.status === 'WAITING') { const r = this.finish(pos, 'EXPIRED', null, 0, 0, 'Expired before the entry level was reached'); if (r.ok) transitions.push({ id: pos.id, status: 'EXPIRED', symbol: pos.symbol, realised: 0 }); continue; }
        const last = this.marks.get(pos.id);
        const note = 'No verified current quote: last valid simulation state kept.';
        if (!last || last.note !== note) { this.marks.set(pos.id, { price: last?.price ?? NaN, at: last?.at ?? 0, provider: last?.provider ?? '', unrealised: last?.unrealised ?? null, note }); marked = true; }
        continue;
      }
      const r = this.step(pos, q, now);
      if (r && r.status !== before) transitions.push({ id: pos.id, status: r.status, symbol: pos.symbol, realised: r.realised });
      marked = true;
    }
    if (marked) { this.saveMarks(); if (!transitions.length) this.emit(); }
    return { transitions };
  }

  private step(pos: PaperPosition, q: PaperQuote & { price: number }, now: number): PaperPosition | null {
    const c = pos.assumptions.contract, costs = pos.assumptions.costs, px = q.price;
    if (pos.status === 'WAITING') {
      if (now > pos.expiresAt) { const r = this.finish(pos, 'EXPIRED', null, 0, 0, 'Expired before the entry level was reached'); return r.ok ? r.value : null; }
      const sc = this.st.scenarios.get(pos.scenarioId);
      const trig = this.st.triggers.get(pos.id);
      if (!sc || !trig) return null;
      const hit = trig === 'AT_OR_BELOW' ? px <= sc.entry : px >= sc.entry;
      if (!hit) { this.markOne(pos, q); return pos; }
      /* a limit-style entry fills at its level; a stop-style entry that gapped fills at the observed price */
      const base = trig === 'AT_OR_BELOW' ? sc.entry : Math.max(sc.entry, px);
      const fill = entryFill(pos.dir, base, c, costs);
      const r = this.appendMany([{ type: 'POSITION_OPENED', payload: { id: pos.id, fill, observed: px, observedAt: q.at, provider: clean(q.provider, 80) }, key: `open|${pos.id}` }]);
      if (!r.ok) return null;
      const opened = this.st.positions.get(pos.id) as PaperPosition;
      this.markOne(opened, q);
      return this.step(opened, q, now) ?? opened;
    }
    /* OPEN: levels refer to the verified reference price */
    const buy = pos.dir === 'BUY';
    const stopHit = buy ? px <= pos.stop : px >= pos.stop;
    const targetHit = buy ? px >= pos.target : px <= pos.target;
    if (stopHit) {
      const gapped = buy ? px < pos.stop : px > pos.stop;
      const r = this.closeAt(pos, 'INVALIDATED', exitFill(pos.dir, gapped ? px : pos.stop, c, costs), px, gapped ? `Invalidation level gapped: filled at the observed price ${px} (${clean(q.provider, 40)})` : `Invalidation level ${pos.stop} reached (${clean(q.provider, 40)})`);
      return r.ok ? r.value : null;
    }
    if (targetHit) {
      const r = this.closeAt(pos, 'TARGET_REACHED', exitFill(pos.dir, pos.target, c, costs), px, `Target ${pos.target} reached (${clean(q.provider, 40)})`);
      return r.ok ? r.value : null;
    }
    if (now > pos.expiresAt) {
      const r = this.closeAt(pos, 'EXPIRED', exitFill(pos.dir, px, c, costs), px, 'Expired: closed at the verified price at expiry');
      return r.ok ? r.value : null;
    }
    this.markOne(pos, q);
    return pos;
  }

  private markOne(pos: PaperPosition, q: PaperQuote & { price: number }): void {
    let unrealised: number | null = null;
    if (pos.status === 'OPEN' && fin(pos.entryFill)) {
      const conv = this.factor(pos.symbol, q.price);
      const exit = exitFill(pos.dir, q.price, pos.assumptions.contract, pos.assumptions.costs);
      unrealised = conv.factor === null ? null : money(grossQuote(pos.dir, pos.entryFill, exit, pos.lots, pos.assumptions.contract) * conv.factor - fixedCostsOf(pos.lots, pos.assumptions.costs));
    }
    this.marks.set(pos.id, { price: q.price, at: q.at, provider: clean(q.provider, 80), unrealised, note: q.state === 'DELAYED' ? 'Marked on a delayed quote.' : null });
  }

  /* ---------------- derived ---------------- */
  private epochPositions(): PaperPosition[] {
    const ids = new Set<string>();
    for (const e of this.events) if (e.type === 'SCENARIO_CREATED' && e.epoch === this.st.epoch) ids.add(String((e.payload.position as PaperPosition | undefined)?.id));
    return [...this.st.positions.values()].filter(p => ids.has(p.id));
  }
  private plannedRisk(p: PaperPosition): number {
    const c = p.assumptions.contract, costs = p.assumptions.costs;
    const fill = p.entryFill ?? entryFill(p.dir, this.st.scenarios.get(p.scenarioId)?.entry ?? p.stop, c, costs);
    const conv = this.factor(p.symbol, fill);
    if (conv.factor === null) return 0;
    return Math.max(0, money(-grossQuote(p.dir, fill, exitFill(p.dir, p.stop, c, costs), p.lots, c) * conv.factor + fixedCostsOf(p.lots, costs)));
  }

  portfolio(_now = this.deps.now()): PaperPortfolio {
    const ps = this.epochPositions();
    const closed = ps.filter(p => FINAL_STATUSES.includes(p.status));
    const open = ps.filter(p => p.status === 'OPEN');
    const waiting = ps.filter(p => p.status === 'WAITING');
    const realised = money(closed.reduce((a, p) => a + (p.realised ?? 0), 0));
    const balance = money(this.st.startingBalance + realised);
    let unrealised: number | null = 0;
    for (const p of open) { const m = this.marks.get(p.id); if (!m || m.unrealised === null || !fin(m.unrealised)) { unrealised = null; break; } unrealised += m.unrealised; }
    if (unrealised !== null) unrealised = money(unrealised);
    let exposure = 0;
    for (const p of open) { const conv = this.factor(p.symbol, p.entryFill as number); if (conv.factor !== null) exposure += (p.entryFill as number) * p.lots * p.assumptions.contract.units * conv.factor; }
    const reserve = money([...open, ...waiting].reduce((a, p) => a + this.plannedRisk(p), 0));
    const equity = unrealised === null ? null : money(balance + unrealised);
    return {
      epoch: this.st.epoch, startedAt: this.st.startedAt, startingBalance: this.st.startingBalance, currency: 'USD', balance, unrealised, equity,
      exposure: money(exposure), marginReserve: reserve, available: money(balance + Math.min(0, unrealised ?? 0) - reserve), openCount: open.length, waitingCount: waiting.length
    };
  }

  performance(): PaperPerformance {
    const ps = this.epochPositions().filter(p => FINAL_STATUSES.includes(p.status) && p.entryFill !== null).sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
    const wins = ps.filter(p => (p.realised ?? 0) > 0), losses = ps.filter(p => (p.realised ?? 0) < 0);
    const sum = (xs: PaperPosition[]) => xs.reduce((a, p) => a + (p.realised ?? 0), 0);
    const equity: { t: number; v: number }[] = [{ t: this.st.startedAt, v: this.st.startingBalance }];
    let v = this.st.startingBalance;
    for (const p of ps) { v = money(v + (p.realised ?? 0)); equity.push({ t: p.closedAt as number, v }); }
    const pf = this.portfolio();
    if (pf.equity !== null && pf.openCount) equity.push({ t: this.deps.now(), v: pf.equity });
    let peak = -Infinity, dd = 0, ddPct: number | null = null;
    for (const pt of equity) { peak = Math.max(peak, pt.v); const d = peak - pt.v; if (d > dd) { dd = d; ddPct = peak > 0 ? (d / peak) * 100 : null; } }
    return {
      trades: ps.length, wins: wins.length, losses: losses.length, winRate: ps.length ? (wins.length / ps.length) * 100 : null,
      realised: money(sum(ps)), avgWin: wins.length ? money(sum(wins) / wins.length) : null, avgLoss: losses.length ? money(sum(losses) / losses.length) : null,
      profitFactor: losses.length && sum(losses) !== 0 ? Math.abs(sum(wins) / sum(losses)) : null,
      maxDrawdown: money(dd), maxDrawdownPct: ddPct, equity
    };
  }

  transactions(): PaperTransaction[] {
    const out: PaperTransaction[] = [];
    for (const p of this.st.positions.values()) {
      if (p.entryFill !== null && p.openedAt !== null) out.push({ id: `${p.id}-O`, positionId: p.id, symbol: p.symbol, kind: 'OPEN', dir: p.dir, price: p.entryFill, lots: p.lots, at: p.openedAt, amount: null, note: p.origin === 'AUTOMATION' ? 'Automated paper entry' : 'Manual paper scenario' });
      if (p.exitFill !== null && p.closedAt !== null) out.push({ id: `${p.id}-C`, positionId: p.id, symbol: p.symbol, kind: 'CLOSE', dir: p.dir, price: p.exitFill, lots: p.lots, at: p.closedAt, amount: p.realised, note: p.exitReason ?? '' });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  position(id: string): PaperPosition | null { return this.st.positions.get(id) ?? null; }
  hasKey(key: string): boolean { return this.st.keys.has(key); }
  epoch(): number { return this.st.epoch; }

  private build(): Snapshot {
    return {
      version: this.version, integrity: this.integrity, integrityNote: this.integrityNote, persisted: this.persisted, persistNote: this.persistNote,
      portfolio: this.portfolio(), positions: [...this.st.positions.values()].sort((a, b) => b.createdAt - a.createdAt),
      marks: new Map(this.marks), performance: this.performance(), transactions: this.transactions(), events: this.events,
      scenarios: this.st.scenarios, notes: this.st.notes
    };
  }

  /** Full export (JSON): records, verification state and the engine version. Never includes credentials. */
  exportJson(): string {
    return JSON.stringify({ schema: LEDGER_SCHEMA, engine: PAPER_ENGINE_VERSION, exportedAt: new Date(this.deps.now()).toISOString(), integrity: this.integrity, label: 'PAPER / DEMO simulation records — not financial transactions', events: this.events }, null, 2);
  }
}

/** CSV of simulation history rows (plain text; values are quoted and formula-neutralised). */
export function historyCsv(rows: readonly PaperPosition[], scenarios: ReadonlyMap<string, PaperScenario>): string {
  const q = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const head = ['Scenario ID', 'Label', 'Origin', 'Instrument', 'Timeframe', 'Direction', 'Created (UTC)', 'Reference', 'Entry level', 'Entry fill', 'Stop', 'Target', 'Lots', 'Exit fill', 'Closed (UTC)', 'Status', 'Simulated P/L USD', 'Exit reason', 'Data source', 'Conditions', 'Evidence', 'Method', 'Engine'];
  const iso = (t: number | null) => (t ? new Date(t).toISOString() : '');
  const lines = [head.map(q).join(',')];
  for (const p of rows) {
    const s = scenarios.get(p.scenarioId);
    lines.push([p.id, 'PAPER / DEMO', p.origin, p.symbol, p.timeframe, p.dir, iso(p.createdAt), s?.reference.price ?? '', s?.entry ?? '', p.entryFill ?? '', p.stop, p.target, p.lots, p.exitFill ?? '', iso(p.closedAt), p.status, p.realised ?? '', p.exitReason ?? '', s?.reference.provider ?? '', s?.conditions ?? '', s?.evidence ?? '', p.assumptions.fillModel, p.assumptions.engine].map(q).join(','));
  }
  return lines.join('\r\n');
}

export type { PaperDir };
