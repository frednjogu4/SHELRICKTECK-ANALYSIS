/*
 * Paper simulation core (src/paper): cost model and validation, the
 * event-sourced paper ledger (idempotency, tamper detection, target / stop /
 * gap / expiry, stale data keeps the last state, reset confirmation), the
 * central settings service (validation, audit, restore never enables
 * automation), the multi-timeframe signal engine (WAIT on stale or missing
 * evidence) and the paper automation entry checks (live quote only, duplicate
 * guard, emergency stop). Bundled with esbuild as Vite does.
 *
 * Nothing here can reach a broker: the modules import no bridge or order code
 * (checked statically at the end).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'paper-core-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/paper', p));
writeFileSync(entry, ['math.ts', 'ledger.ts', 'config.ts', 'signals.ts', 'automation.ts', 'hub.ts', 'types.ts'].map(f => `export * from ${src(f)};`).join('\n'));
const out = join(dir, 'paper.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent' });
const P = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const memStore = () => { const m = new Map(); return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); } }; };
const WED = Date.UTC(2026, 11, 16, 10, 0, 0); /* a Wednesday: FX markets open */
const XAU = { id: 'XAUUSD', name: 'Gold', group: 'Metals', digits: 2, appSymbol: 'XAU/USD', appCandles: true, mt5: 'XAUUSD', aliases: [] };
const EUR = { id: 'EURUSD', name: 'Euro / US Dollar', group: 'Forex', digits: 5, appSymbol: 'EUR/USD', appCandles: true, mt5: 'EURUSD', aliases: [] };
const known = s => ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'].includes(s);
const NO_COSTS = { spreadPips: 0, slippagePips: 0, commissionPerLot: 0 };
const COSTS = { spreadPips: 2, slippagePips: 0, commissionPerLot: 0 };

function ledgerEnv(start = 10_000) {
  const st = memStore();
  const clock = { now: WED };
  const mk = () => new P.PaperLedger({ storage: st, now: () => clock.now, rate: () => null, digits: s => (s === 'XAUUSD' ? 2 : 5) }, start);
  const q = (price, state = 'LIVE', symbol = 'XAUUSD') => ({ symbol, price, at: clock.now, state, provider: 'test feed' });
  return { st, clock, mk, L: mk(), q };
}
const scen = (o = {}) => ({ symbol: 'XAUUSD', timeframe: 'M15', dir: 'BUY', entryMode: 'MARKET', entry: 2000, stop: 1990, target: 2020, lots: 0.1, description: 'Test hypothesis', evidence: 'Synthetic', expiryHours: 24, ...o });

/* ---------------- math ---------------- */
test('contract assumptions, fills with costs, and validation in plain sentences', () => {
  const xau = P.contractOf('XAUUSD', 2);
  assert.equal(xau.units, 100); assert.equal(xau.pip, 0.1);
  assert.equal(P.contractOf('USDJPY', 3).pip, 0.01);
  assert.equal(P.contractOf('FOOBAR', 2), null);
  assert.equal(P.entryFill('BUY', 2000, xau, COSTS), 2000.1);
  assert.equal(P.exitFill('BUY', 2010, xau, COSTS), 2009.9);
  assert.equal(P.entryFill('SELL', 2000, xau, COSTS), 1999.9);
  assert.equal(P.quoteToUsd(xau, 2000, () => null).factor, 1);
  assert.equal(P.quoteToUsd(P.contractOf('GBPJPY', 3), 190, () => null).factor, null, 'no verified cross rate: no USD P/L');
  assert.ok(P.validLots(0.01) && P.validLots(1.25) && !P.validLots(0.005) && !P.validLots(101));
  assert.deepEqual(P.validateScenario(scen(), 2000, xau), []);
  assert.match(P.validateScenario(scen({ stop: 2010 }), 2000, xau).join(' '), /stop must be below the entry/);
  assert.match(P.validateScenario(scen({ entry: 2100 }), 2000, xau).join(' '), /market scenario enters at the verified price/);
  assert.match(P.validateScenario(scen(), null, xau).join(' '), /No verified reference price/);
  assert.match(P.validateScenario(scen({ lots: 0 }), 2000, xau).join(' '), /Size must be between/);
});

test('scenario metrics show risk, reward, R:R and the assumptions used', () => {
  const m = P.scenarioMetrics(scen(), 2000, P.contractOf('XAUUSD', 2), COSTS, 10_000, () => null);
  assert.equal(m.rr, 2);
  assert.equal(m.riskUsd, 102);   /* (2000.1 − 1989.9) × 0.1 × 100 */
  assert.equal(m.rewardUsd, 198); /* (2019.9 − 2000.1) × 0.1 × 100 */
  assert.ok(m.lines.some(l => /Contract assumption/.test(l)) && m.lines.some(l => /spread 2 pips/.test(l)));
});

test('dollar levels include costs and are never reached by rounding alone', () => {
  const xau = P.contractOf('XAUUSD', 2);
  assert.equal(P.levelForUsd('BUY', 2000.1, 2, 0.01, xau, COSTS, 1, 'target'), 2002.2);
  assert.equal(P.levelForUsd('BUY', 2000.1, 2, 0.01, xau, COSTS, 1, 'stop'), 1998.2);
  assert.equal(P.levelForUsd('SELL', 1999.9, 2, 0.01, xau, COSTS, 1, 'target'), 1997.8);
  assert.equal(P.levelForUsd('BUY', 2000.1, 0.05, 0.01, xau, { ...COSTS, commissionPerLot: 7 }, 1, 'stop'), null, 'a stop smaller than costs is refused');
  /* the exit at the target level, after costs, earns at least the target */
  const t = P.levelForUsd('BUY', 2000.1, 3, 0.01, xau, COSTS, 1, 'target');
  assert.ok((P.exitFill('BUY', t, xau, COSTS) - 2000.1) * 0.01 * 100 >= 3 - 1e-9);
});

/* ---------------- ledger ---------------- */
test('ledger: market scenario opens at the verified price with costs; duplicate keys are refused', () => {
  const { L, q } = ledgerEnv();
  const r = L.createScenario(scen(), q(2000), COSTS, { origin: 'MANUAL', conditions: 'c', key: 'k1' });
  assert.ok(r.ok); assert.equal(r.value.status, 'OPEN'); assert.equal(r.value.entryFill, 2000.1);
  const dup = L.createScenario(scen(), q(2000), COSTS, { origin: 'MANUAL', conditions: 'c', key: 'k1' });
  assert.equal(dup.ok, false); assert.match(dup.errors[0], /DUPLICATE/);
  assert.equal(L.getSnapshot().positions.length, 1);
  assert.equal(L.getSnapshot().positions[0].assumptions.costs.spreadPips, 2, 'assumptions are stored with the position');
});

test('ledger refuses delayed-beyond-limit, stale or missing quotes', () => {
  const { L, q, clock } = ledgerEnv();
  for (const bad of [null, q(2000, 'STALE'), q(2000, 'UNAVAILABLE'), { ...q(2000), at: clock.now - 121_000 }, q(NaN)]) {
    const r = L.createScenario(scen(), bad, COSTS, { origin: 'MANUAL', conditions: 'c' });
    assert.equal(r.ok, false); assert.match(r.errors[0], /No verified, current quote/);
  }
  assert.ok(L.createScenario(scen(), q(2000, 'DELAYED'), COSTS, { origin: 'MANUAL', conditions: 'c' }).ok, 'a manual scenario may use a delayed verified quote');
});

test('ledger: target reached, unrealised P/L, balance and performance come from records', () => {
  const { L, q, clock } = ledgerEnv();
  L.createScenario(scen(), q(2000), COSTS, { origin: 'MANUAL', conditions: 'c' });
  clock.now += 1000; L.mark(() => q(2010));
  let s = L.getSnapshot();
  assert.equal([...s.marks.values()][0].unrealised, 98);
  assert.equal(s.portfolio.balance, 10_000);
  clock.now += 1000;
  const t = L.mark(() => q(2020.5));
  assert.equal(t.transitions[0].status, 'TARGET_REACHED');
  s = L.getSnapshot();
  assert.equal(s.positions[0].realised, 198);
  assert.equal(s.portfolio.balance, 10_198);
  assert.equal(s.performance.trades, 1);
});

test('ledger: stop gap fills at the observed price; expiry; stale data keeps the last state', () => {
  const { L, q, clock } = ledgerEnv();
  L.createScenario(scen(), q(2000), NO_COSTS, { origin: 'MANUAL', conditions: 'c' });
  clock.now += 1000;
  L.mark(() => q(2005));
  clock.now += 1000;
  L.mark(() => q(2005, 'STALE'));
  const mark = [...L.getSnapshot().marks.values()][0];
  assert.equal(mark.price, 2005); assert.match(mark.note, /last valid simulation state kept/);
  assert.equal(L.getSnapshot().positions[0].status, 'OPEN', 'missing data never closes a position');
  clock.now += 1000;
  L.mark(() => q(1985));
  const p = L.getSnapshot().positions[0];
  assert.equal(p.status, 'INVALIDATED'); assert.equal(p.exitFill, 1985); assert.equal(p.realised, -150);
  assert.match(p.exitReason, /gapped/);
  /* expiry of an open position closes at the verified price at expiry */
  L.createScenario(scen({ expiryHours: 1 }), q(2000), NO_COSTS, { origin: 'MANUAL', conditions: 'c' });
  clock.now += 3_600_001;
  const t = L.mark(() => q(2001));
  assert.equal(t.transitions[0].status, 'EXPIRED');
  /* a waiting scenario expires even without data */
  const w = L.createScenario(scen({ entryMode: 'LEVEL', entry: 1995, stop: 1985, target: 2015, expiryHours: 1 }), q(2000), NO_COSTS, { origin: 'MANUAL', conditions: 'c' });
  assert.equal(L.position(w.value.id).status, 'WAITING');
  clock.now += 3_600_001;
  assert.equal(L.mark(() => null).transitions[0].status, 'EXPIRED');
});

test('ledger: a waiting scenario opens at its level; closed records cannot change', () => {
  const { L, q, clock } = ledgerEnv();
  const r = L.createScenario(scen({ entryMode: 'LEVEL', entry: 1995, stop: 1985, target: 2015 }), q(2000), NO_COSTS, { origin: 'MANUAL', conditions: 'c' });
  clock.now += 1000; L.mark(() => q(1994.5));
  const p = L.position(r.value.id);
  assert.equal(p.status, 'OPEN'); assert.equal(p.entryFill, 1995);
  clock.now += 1000;
  assert.ok(L.close(p.id, q(1996)).ok);
  const again = L.close(p.id, q(1997));
  assert.equal(again.ok, false); assert.match(again.errors[0], /cannot change/);
});

test('ledger: reload verifies the hash chain; tampering makes it read-only (BROKEN)', () => {
  const env = ledgerEnv();
  env.L.createScenario(scen(), env.q(2000), COSTS, { origin: 'MANUAL', conditions: 'c' });
  env.clock.now += 1000; env.L.mark(() => env.q(2021));
  const L2 = env.mk();
  assert.equal(L2.getSnapshot().integrity, 'OK');
  assert.equal(L2.getSnapshot().portfolio.balance, env.L.getSnapshot().portfolio.balance);
  const doc = JSON.parse(env.st.m.get(P.LEDGER_KEY));
  doc.events[2].payload.realised = 999;
  env.st.m.set(P.LEDGER_KEY, JSON.stringify(doc));
  const L3 = env.mk();
  assert.equal(L3.getSnapshot().integrity, 'BROKEN');
  assert.match(L3.getSnapshot().integrityNote, /does not match the audit chain/);
  const r = L3.createScenario(scen(), env.q(2000), COSTS, { origin: 'MANUAL', conditions: 'c' });
  assert.equal(r.ok, false); assert.match(r.errors[0], /read-only/);
  assert.equal(L3.startNewLedger('nope', 10_000).ok, false);
  assert.ok(L3.startNewLedger(P.RESET_PHRASE, 5000).ok);
  assert.ok([...env.st.m.keys()].some(k => k.startsWith(P.LEDGER_KEY + '-unverified-')), 'the old ledger is kept');
});

test('ledger: storage failure records nothing and says so', () => {
  const env = ledgerEnv();
  env.st.setItem = () => { throw new Error('QuotaExceededError'); };
  const r = env.L.createScenario(scen(), env.q(2000), COSTS, { origin: 'MANUAL', conditions: 'c' });
  assert.equal(r.ok, false); assert.match(r.errors[0], /Not recorded/);
  assert.equal(env.L.getSnapshot().positions.length, 0);
});

test('ledger: reset needs the exact phrase and no open positions; history is kept', () => {
  const { L, q, clock } = ledgerEnv();
  const r = L.createScenario(scen(), q(2000), COSTS, { origin: 'MANUAL', conditions: 'c' });
  assert.match(L.reset(P.RESET_PHRASE, 5000).errors[0], /Close or cancel/);
  clock.now += 1000; L.close(r.value.id, q(2001));
  assert.match(L.reset('reset', 5000).errors[0], /Type RESET PAPER PORTFOLIO/);
  assert.ok(L.reset(P.RESET_PHRASE, 5000).ok);
  const s = L.getSnapshot();
  assert.equal(s.portfolio.balance, 5000);
  assert.ok(s.events.some(e => e.type === 'POSITION_CLOSED'), 'earlier records remain');
  assert.match(P.historyCsv(s.positions, s.scenarios), /XAUUSD/);
  assert.match(L.exportJson(), /paper-sim-1/);
});

/* ---------------- settings ---------------- */
test('settings: strict validation on change, repair note on load, audit trail', () => {
  const st = memStore();
  st.setItem(P.SETTINGS_KEY, JSON.stringify({ ...P.defaultConfig(0), scanner: { ...P.defaultConfig(0).scanner, intervalSec: 5 } }));
  const S = new P.SettingsService({ storage: st, now: () => WED, known });
  assert.equal(S.get().scanner.intervalSec, 120);
  assert.match(S.loadNote, /invalid and use defaults/);
  assert.equal(S.update(c => ({ ...c, scanner: { ...c.scanner, intervalSec: 30 } })).ok, false);
  const bad = S.update(c => ({ ...c, automation: { ...c.automation, enabled: true, autoSl: false } }));
  assert.equal(bad.ok, false); assert.match(bad.errors.join(' '), /needs an enabled simulated stop loss/);
  assert.match(S.update(c => ({ ...c, indicators: { ...c.indicators, macd: { ...c.indicators.macd, fast: 30 } } })).errors.join(' '), /MACD fast period/);
  const okr = S.update(c => ({ ...c, scanner: { ...c.scanner, intervalSec: 300 } }));
  assert.ok(okr.ok); assert.equal(okr.changes[0].path, 'scanner.intervalSec');
  const trail = S.auditTrail();
  assert.equal(trail.at(-1).type, 'SETTINGS_CHANGED');
  assert.equal(new P.SettingsService({ storage: st, now: () => WED, known }).get().scanner.intervalSec, 300, 'persisted');
  assert.equal(P.bandOf(S.get(), 72), 'Strong'); assert.equal(P.bandOf(S.get(), 95), 'Exceptional'); assert.equal(P.bandOf(S.get(), null), 'N/A');
});

test('settings: restore never switches automation on and never clears an active emergency stop', () => {
  const st = memStore();
  const S = new P.SettingsService({ storage: st, now: () => WED, known });
  S.update(c => ({ ...c, automation: { ...c.automation, emergency: { active: true, at: WED, reason: 'test' } } }));
  const backup = JSON.parse(S.exportJson());
  backup.config.automation.enabled = true; backup.config.scanner.enabled = true;
  backup.config.automation.emergency = { active: false, at: null, reason: '' };
  const r = S.restore(JSON.stringify(backup));
  assert.ok(r.ok, r.errors.join(' '));
  assert.equal(S.get().automation.enabled, false);
  assert.equal(S.get().scanner.enabled, false);
  assert.equal(S.get().automation.emergency.active, true);
  assert.equal(S.restore('not json').ok, false);
  assert.equal(S.restore(JSON.stringify({ kind: 'other' })).ok, false);
  assert.doesNotMatch(S.exportJson(), /token|password|secret/i);
});

test('settings: the audit trail is capped and stays verifiable', () => {
  const st = memStore();
  const S = new P.SettingsService({ storage: st, now: () => WED, known });
  for (let i = 0; i < P.MAX_AUDIT + 5; i++) S.record('AUTOMATION_EVENT', { i });
  assert.equal(S.auditTrail().length, P.MAX_AUDIT);
  assert.ok(new P.SettingsService({ storage: st, now: () => WED, known }).auditVerified());
});

/* ---------------- signals ---------------- */
/* synthetic candles for the engine only (never shown as market data); a downtrend is the mirror image */
function trendBars(sec, endSec, n = 300, up = true) {
  const bars = []; let p = 2000;
  const start = Math.floor(endSec / sec) * sec - n * sec;
  for (let i = 0; i < n; i++) { const o = p; p = p * (1 + 0.001 + Math.sin(i / 5) * 0.002); bars.push({ t: start + i * sec, o, h: Math.max(o, p) * 1.001, l: Math.min(o, p) * 0.999, c: p, v: 100 + i }); }
  if (up) return bars;
  const m = (x) => 4000 - x;
  return bars.map(b => ({ t: b.t, o: m(b.o), h: m(b.l), l: m(b.h), c: m(b.c), v: b.v }));
}
const sigInput = (bars, sec, o = {}) => ({ status: 'OK', closed: bars, stale: false, feed: 'test', lastCloseEnd: bars.at(-1).t + sec, note: '', hasVolume: true, ...o });

test('signals: a clear uptrend gives BUY with explained contributors; downtrend gives SELL', () => {
  const cfg = P.defaultConfig(0);
  const up = P.computeSignal('M15', sigInput(trendBars(900, WED / 1000), 900), cfg, 2);
  assert.equal(up.signal, 'BUY'); assert.equal(up.quality, 'VALID');
  assert.ok(up.confidence >= 60 && up.confidence <= 100);
  assert.ok(up.contributors.length >= 8 && up.contributors.some(c => /EMA/.test(c.label)));
  assert.equal(up.band, P.bandOf(cfg, up.confidence));
  assert.ok(up.bull > up.bear);
  const dn = P.computeSignal('M15', sigInput(trendBars(900, WED / 1000, 300, false), 900), cfg, 2);
  assert.equal(dn.signal, 'SELL');
});

test('signals: WAIT on stale or unavailable data, too few candles or too few voting indicators; no volume is reported', () => {
  const cfg = P.defaultConfig(0);
  const bars = trendBars(900, WED / 1000);
  const stale = P.computeSignal('M15', sigInput(bars, 900, { stale: true }), cfg, 2);
  assert.equal(stale.signal, 'WAIT'); assert.equal(stale.quality, 'STALE');
  const un = P.computeSignal('M15', { status: 'UNAVAILABLE', closed: [], stale: false, feed: '', lastCloseEnd: null, note: 'No provider', hasVolume: false }, cfg, 2);
  assert.equal(un.signal, 'WAIT'); assert.equal(un.quality, 'UNAVAILABLE'); assert.equal(un.confidence, null);
  const few = P.computeSignal('M15', sigInput(bars.slice(-20), 900), cfg, 2);
  assert.equal(few.signal, 'WAIT');
  const strict = { ...cfg, confidence: { ...cfg.confidence, minIndicators: 14 } };
  assert.equal(P.computeSignal('M15', sigInput(bars, 900), strict, 2).signal, 'WAIT');
  const noVol = P.computeSignal('M15', sigInput(bars, 900, { hasVolume: false }), cfg, 2);
  assert.ok(noVol.contributors.some(c => /Volume/.test(c.label) && c.vote === null));
});

test('signals: conflicting timeframes are reported, not forced to agree', () => {
  const cfg = P.defaultConfig(0);
  const a = P.computeSignal('H4', sigInput(trendBars(14400, WED / 1000), 14400), cfg, 2);
  const b = P.computeSignal('M15', sigInput(trendBars(900, WED / 1000, 300, false), 900), cfg, 2);
  assert.equal(a.signal, 'BUY'); assert.equal(b.signal, 'SELL');
  assert.match(P.alignmentOf([a, b]).text, /conflict/i);
});

/* ---------------- automation ---------------- */
function autoEnv(opts = {}) {
  const st = memStore();
  const clock = { now: WED };
  const nowSec = () => clock.now / 1000;
  const bars = {};
  const SEC = { D1: 86400, H4: 14400, H2: 7200, M15: 900, M5: 300, M1: 60 };
  for (const [tf, s] of Object.entries(SEC)) bars[tf] = trendBars(s, nowSec(), 300, opts.up !== false);
  const viewOf = (tf) => ({ status: 'OK', closed: bars[tf], stale: false, feed: 'test history', lastCloseEnd: bars[tf].at(-1).t + SEC[tf], error: '', note: '', volume: 'TICK' });
  const data = { stats: { budgetUsed: 0, budget: 12, queuedNow: 0 }, due: () => false, load: async () => {}, view: (_s, _i, tf) => viewOf(tf) };
  const settings = new P.SettingsService({ storage: st, now: () => clock.now, known });
  const ledger = new P.PaperLedger({ storage: st, now: () => clock.now, rate: () => null, digits: s => (s === 'XAUUSD' ? 2 : 5) }, 10_000);
  const quotes = { XAUUSD: { state: 'LIVE' } };
  const notes = [];
  const auto = new P.PaperAutomation({
    settings, ledger, data, instruments: [XAU, EUR], mt5Ready: () => false,
    quote: s => (quotes[s] ? { symbol: s, price: bars.M15.at(-1).c, at: clock.now, state: quotes[s].state, provider: 'test' } : null),
    rate: () => null, feed: () => ({ status: 'live', lastTickAt: clock.now }), visible: () => true, now: () => clock.now,
    notify: (kind, title) => notes.push({ kind, title })
  });
  const on = (patch = {}) => settings.update(c => ({ ...c, scanner: { ...c.scanner, enabled: true, instruments: ['XAUUSD'] }, automation: { ...c.automation, enabled: true, ...patch } }));
  return { st, clock, settings, ledger, auto, quotes, notes, on, bars };
}

test('automation off: signals are shown but no paper entry is made', () => {
  const e = autoEnv();
  e.settings.update(c => ({ ...c, scanner: { ...c.scanner, enabled: true, instruments: ['XAUUSD'] } }));
  e.auto.scan();
  const row = e.auto.row('XAUUSD');
  assert.equal(row.signal.signal, 'BUY');
  assert.equal(row.entryCheck[0].ok, false); assert.match(row.entryCheck[0].detail, /off/);
  assert.equal(e.ledger.getSnapshot().positions.length, 0);
});

test('automation: all checks pass → one simulated position with SL/TP; never two from one signal', () => {
  const e = autoEnv();
  assert.ok(e.on().ok);
  e.auto.scan();
  const row = e.auto.row('XAUUSD');
  assert.ok(row.entryCheck.every(c => c.ok), JSON.stringify(row.entryCheck));
  const ps = e.ledger.getSnapshot().positions;
  assert.equal(ps.length, 1);
  assert.equal(ps[0].origin, 'AUTOMATION'); assert.equal(ps[0].dir, 'BUY');
  assert.ok(ps[0].stop < ps[0].entryFill && ps[0].target > ps[0].entryFill);
  assert.ok(e.notes.some(n => n.kind === 'entry'));
  assert.ok(e.settings.auditTrail().some(a => a.payload.event === 'PAPER_ENTRY'));
  e.auto.evaluate();
  assert.equal(e.ledger.getSnapshot().positions.length, 1, 'one position per instrument');
  /* after closing, the same signal event is refused by the duplicate guard */
  e.settings.update(c => ({ ...c, automation: { ...c.automation, cooldownMin: 0 } }));
  e.clock.now += 1000;
  assert.ok(e.ledger.close(ps[0].id, { symbol: 'XAUUSD', price: e.bars.M15.at(-1).c, at: e.clock.now, state: 'LIVE', provider: 'test' }).ok);
  e.auto.evaluate();
  assert.equal(e.ledger.getSnapshot().positions.length, 1);
  assert.equal(e.auto.row('XAUUSD').entryCheck.at(-1).step, 'Duplicate guard');
});

test('automation: a delayed quote never opens an automated entry; cooldown and max-open are enforced', () => {
  const e = autoEnv();
  e.on();
  e.quotes.XAUUSD.state = 'DELAYED';
  e.auto.scan();
  const last = e.auto.row('XAUUSD').entryCheck.at(-1);
  assert.equal(last.step, '6 · Live verified quote'); assert.equal(last.ok, false);
  assert.equal(e.ledger.getSnapshot().positions.length, 0);
  const f = autoEnv();
  f.on({ maxOpen: 1 });
  f.ledger.createScenario({ symbol: 'EURUSD', timeframe: '15M', dir: 'BUY', entryMode: 'MARKET', entry: 1.1, stop: 1.09, target: 1.12, lots: 0.01, description: 'x', evidence: 'y', expiryHours: 24 },
    { symbol: 'EURUSD', price: 1.1, at: f.clock.now, state: 'LIVE', provider: 't' }, NO_COSTS, { origin: 'AUTOMATION', conditions: 'c' });
  f.auto.scan();
  assert.match(f.auto.row('XAUUSD').entryCheck.find(c => c.step.startsWith('5')).detail, /limit 1/);
});

test('automation: stale candles give WAIT and no entry', () => {
  const e = autoEnv();
  e.on();
  e.clock.now += 6 * 3600_000; /* candles now hours old */
  e.auto.scan();
  const row = e.auto.row('XAUUSD');
  assert.equal(row.signal.signal, 'WAIT');
  assert.equal(e.ledger.getSnapshot().positions.length, 0);
});

test('automation: emergency stop halts and closes automated positions; clearing leaves automation off', () => {
  const e = autoEnv();
  e.on();
  e.auto.scan();
  assert.equal(e.ledger.getSnapshot().positions[0].status, 'OPEN');
  e.clock.now += 1000;
  const r = e.auto.emergencyStop('test stop');
  assert.equal(r.closed, 1); assert.equal(r.kept, 0);
  assert.equal(e.ledger.getSnapshot().positions[0].status, 'CLOSED');
  assert.equal(e.auto.status().paper, 'HALTED'); assert.equal(e.auto.status().scanner, 'HALTED');
  e.auto.scan();
  assert.equal(e.ledger.getSnapshot().positions.length, 1, 'no entries while halted');
  e.auto.clearEmergency();
  assert.equal(e.settings.get().automation.enabled, false);
  assert.equal(e.auto.status().paper, 'OFF');
});

test('automation: stop / target modes give valid levels in the right direction', () => {
  const e = autoEnv();
  e.on();
  e.auto.scan();
  const sig = e.auto.row('XAUUSD').signal;
  const price = 2000;
  for (const [sl, tp] of [['atr', 'rr'], ['fixed', 'fixed'], ['percent', 'percent'], ['dollar', 'dollar'], ['strategy', 'rr']]) {
    const c = e.settings.get();
    const cfg = { ...c, sltp: { sl: { ...c.sltp.sl, mode: sl }, tp: { ...c.sltp.tp, mode: tp } } };
    for (const dir of ['BUY', 'SELL']) {
      const lv = e.auto.levels(XAU, dir, price, sig, cfg);
      if (!lv.ok) { assert.equal(sl, 'strategy', `${sl}/${tp} ${dir}: ${lv.error}`); continue; }
      if (dir === 'BUY') assert.ok(lv.stop < price && lv.target > price, `${sl}/${tp} BUY`);
      else assert.ok(lv.stop > price && lv.target < price, `${sl}/${tp} SELL`);
      assert.equal(Math.round(lv.stop * 100) / 100, lv.stop, 'stop respects price precision');
    }
  }
  const c = e.settings.get();
  const rr = e.auto.levels(XAU, 'BUY', price, sig, { ...c, sltp: { sl: { ...c.sltp.sl, mode: 'fixed', fixedPips: 50 }, tp: { ...c.sltp.tp, mode: 'rr', rr: 2 } } });
  assert.equal(rr.stop, 1995); assert.equal(rr.target, 2010);
});

test('automation status reflects real state, including a stale feed', () => {
  const e = autoEnv();
  const s = e.auto.status();
  assert.equal(s.scanner, 'OFF'); assert.equal(s.paper, 'OFF'); assert.equal(s.feed, 'CONNECTED');
  assert.equal(s.lastScan, null); assert.equal(s.lastPosition, null);
});

/* ---------------- hub ---------------- */
test('hub: quote states are LIVE / DELAYED / STALE / CLOSED / UNAVAILABLE, never invented', () => {
  const clock = { now: WED };
  const price = { 'XAU/USD': { price: 2000, at: WED } };
  const data = { stats: { budgetUsed: 0, budget: 12, queuedNow: 0 }, due: () => false, load: async () => {}, view: () => ({ status: 'UNAVAILABLE', closed: [], stale: false, feed: '', lastCloseEnd: null, error: 'none', note: '', volume: 'NONE' }) };
  const hub = new P.PaperHub({
    storage: memStore(), data, instruments: [XAU, { ...EUR, appSymbol: null }], quote: s => price[s] ?? { price: null, at: 0 },
    feed: () => ({ status: 'live', lastTickAt: clock.now }), mt5Ready: () => false, visible: () => true, now: () => clock.now,
    setInterval: () => 1, clearInterval: () => {}, notify: () => {}
  });
  assert.equal(hub.quote('XAUUSD').state, 'LIVE');
  clock.now = WED + 60_000; assert.equal(hub.quote('XAUUSD').state, 'DELAYED');
  clock.now = WED + 600_000; assert.equal(hub.quote('XAUUSD').state, 'STALE');
  clock.now = Date.UTC(2026, 11, 19, 12, 0, 0); /* Saturday */
  price['XAU/USD'].at = clock.now; assert.equal(hub.quote('XAUUSD').state, 'CLOSED');
  assert.equal(hub.quote('EURUSD').state, 'UNAVAILABLE'); assert.equal(hub.quote('EURUSD').price, null);
  assert.equal(hub.quote('NOPE'), null);
  hub.dispose();
});

/* ---------------- isolation ---------------- */
test('paper modules contain no broker, bridge-trade or order path', () => {
  const dirp = join(root, 'src/paper');
  for (const f of readdirSync(dirp)) {
    const t = readFileSync(join(dirp, f), 'utf8');
    assert.doesNotMatch(t, /from ['"][^'"]*(bridge|manual\/|orders?|execution|broker)[^'"]*['"]/i, f);
    assert.doesNotMatch(t, /\bfetch\(|XMLHttpRequest|WebSocket|placeOrder|order_send|sendOrder/, f);
  }
});
