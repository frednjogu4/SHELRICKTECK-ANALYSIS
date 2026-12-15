/*
 * Sniper Alert Centre — pure model (src/alerts/{lifecycle,sources,model,demo}.ts):
 * the controlled state machine, durable-signal mapping, browser-monitor
 * observation with duplicate refusal and versioning, expiry policy, warnings,
 * filters / sorting / summary / priority, analysis factors graded with the
 * engine's own rules (unavailable when not recorded), analytics and CSV export.
 * Bundled with esbuild (as Vite does), so the shipped code is tested.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'alerts-model-'));
const entry = join(dir, 'entry.ts');
const src = (p) => JSON.stringify(join(root, 'src/alerts', p));
writeFileSync(entry, ['lifecycle.ts', 'sources.ts', 'model.ts', 'demo.ts', 'types.ts'].map(f => `export * from ${src(f)};`).join('\n'));
const out = join(dir, 'm.mjs');
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent' });
const M = await import(pathToFileURL(out).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 10, 23, 9, 0, 0);
const MIN = 60_000;
const cls = (s) => /XAU|XAG/.test(s) ? 'metals' : /BTC|ETH/.test(s) ? 'crypto' : /^[A-Z]{6}$/.test(s) ? 'forex' : 'other';
const HEX = (n) => n.toString(16).padStart(64, 'a');
function rev(p) {
  return { id: HEX(1), symbol: 'EURUSD', timeframe: 'M15', side: 'BUY', strategy: 'closed-breakout-atr-v1', source: 'Deriv public candles', entry: 1.085, stop_loss: 1.083, tp1: 1.089, tp2: 1.091, rr: 2,
    createdAt: NOW - 30 * MIN, candleCloseAt: NOW - 30 * MIN, expiresAt: NOW + 15 * MIN, updatedAt: NOW - 30 * MIN, status: 'ACTIVE', revision: 1, confidence: null,
    rationale: 'Closed-candle breakout.', evidence: { trend: 'UPTREND', biasScore: 4, breakoutConfirmed: true, closedCandles: 120, notice: 'Analytical reference only.',
      readings: { observedAt: NOW - 30 * MIN, price: 1.0851, rsi: 61.2, macd: { line: 0.0004, signal: 0.0002, histogram: 0.0002 }, bollinger: { upper: 1.086, mid: 1.084, lower: 1.082 },
        ema20: 1.0844, ema50: 1.0839, ema200: null, atr: 0.0008, breakout: { previousHigh: 1.0848, previousLow: 1.0838, close: 1.0851, open: 1.0841 }, swing: { high: 1.0852, low: 1.0832, bars: 10 }, volume: null } }, ...p };
}
const ctx = (p = {}) => ({ now: NOW, watched: new Set(['EURUSD', 'XAUUSD']), qualified: new Set(), minConfidence: 70, assetClassOf: cls, ...p });
const reading = (p) => ({ symbol: 'EURUSD', signal: 'BUY', confidence: 64, entry: 1.085, stop_loss: 1.083, tp1: 1.089, tp2: 1.091, tf: 'MTF 1m/5m/1h', data_source: 'Exness MT5 bridge · EURUSD', price: 1.0852, votes: '1m +3 BUY · 5m +3 BUY · 1h +2 WAIT', ...p });
const view = (p = {}) => ({ now: NOW, seen: new Set(), archived: new Set(), ...p });

/* ------------------------------------------------------------- state machine */

test('state machine: legal paths only; confirmation needs engine evidence; every change is an appended event', () => {
  const a = M.emptyAlert({ id: 'x', origin: 'browser', category: 'signal', instrument: 'EURUSD', createdAt: NOW });
  const base = { ...a, events: [{ seq: 1, at: NOW, from: null, to: 'NEW', type: 'CREATED', explanation: 'c', by: 'engine' }] };
  assert.throws(() => M.transition(base, { to: 'CONFIRMED', at: NOW, by: 'engine', explanation: '' }), /engine confirmation/);
  const c = M.transition(base, { to: 'CONFIRMED', at: NOW + 1, by: 'engine', explanation: 'ok', confirmation: 'rule X' });
  assert.equal(c.status, 'CONFIRMED');
  assert.equal(c.events.length, 2);
  assert.equal(base.events.length, 1, 'input not mutated');
  assert.match(c.events[1].explanation, /Confirmed by: rule X/);
  assert.deepEqual([c.events[1].from, c.events[1].to, c.events[1].seq], ['NEW', 'CONFIRMED', 2]);
  const inv = M.transition(c, { to: 'INVALIDATED', at: NOW + 2, by: 'engine', explanation: 'stop' });
  assert.throws(() => M.transition(inv, { to: 'CONFIRMED', at: NOW + 3, by: 'engine', explanation: '', confirmation: 'x' }), /Illegal/);
  assert.throws(() => M.transition(inv, { to: 'DEVELOPING', at: NOW + 3, by: 'engine', explanation: '' }), /Illegal/);
  assert.equal(M.transition(inv, { to: 'ARCHIVED', at: NOW + 4, by: 'user', explanation: 'a' }).status, 'ARCHIVED');
  for (const s of M.TERMINAL) assert.deepEqual([...M.TRANSITIONS[s]], ['ARCHIVED']);
  assert.deepEqual([...M.TRANSITIONS.ARCHIVED], []);
});

test('expiry policy: an open alert past expiresAt shows EXPIRED and is never fresh; expireIfDue records it once', () => {
  const a = M.durableAlert([rev({ expiresAt: NOW - MIN })], cls);
  assert.equal(a.status, 'CONFIRMED');
  assert.equal(M.effectiveStatus(a, NOW), 'EXPIRED');
  assert.equal(M.isNew(a, view()), false, 'expired is not new');
  assert.equal(M.classification(a, NOW), 'EXPIRED');
  assert.equal(M.priorityAlert([a], view()), null, 'an expired alert is never the current priority');
  const e = M.expireIfDue(a, NOW);
  assert.equal(e.status, 'EXPIRED');
  assert.equal(e.events.at(-1).effectiveAt, NOW - MIN);
  assert.equal(M.expireIfDue(e, NOW + MIN), e, 'not expired twice');
  assert.equal(M.effectiveStatus(M.durableAlert([rev()], cls), NOW), 'CONFIRMED');
});

/* ------------------------------------------------------------- durable mapping */

test('durable signal → one alert with the engine as source, confirmation evidence, and null confidence kept null', () => {
  const a = M.durableAlert([rev()], cls);
  assert.equal(a.id, 'd-' + HEX(1));
  assert.equal(a.origin, 'durable');
  assert.equal(a.direction, 'BUY');
  assert.deepEqual(a.frames, ['M15']);
  assert.equal(a.assetClass, 'forex');
  assert.equal(a.confidence, null, 'engine publishes no confidence; none is invented');
  assert.equal(a.confidenceSource, null);
  assert.equal(a.engineVersion, 'closed-breakout-atr-v1');
  assert.equal(a.dataSource, 'Deriv public candles');
  assert.deepEqual(a.events.map(e => e.type), ['CREATED', 'CONFIRMED']);
  assert.match(a.events[1].explanation, /Confirmed by: closed-candle breakout/);
  assert.equal(a.evidence.readings.rsi, 61.2);
});

test('durable revisions: TP1 observation, stop invalidation, ambiguous → unverifiable; transitions match the revisions', () => {
  const tp1 = M.durableAlert([rev(), rev({ revision: 2, status: 'TP1_OBSERVED', updatedAt: NOW - 10 * MIN })], cls);
  assert.equal(tp1.status, 'CONFIRMED');
  assert.equal(tp1.events.at(-1).type, 'TARGET_REACHED');
  assert.equal(tp1.events.at(-1).level.name, 'TP1');
  assert.equal(tp1.kind, 'TARGET');
  const stop = M.durableAlert([rev(), rev({ revision: 2, status: 'TP1_OBSERVED', updatedAt: NOW - 10 * MIN }), rev({ revision: 3, status: 'INVALIDATED', reason: 'STOP_REFERENCE_OBSERVED_NOT_A_FILL', updatedAt: NOW - 5 * MIN })], cls);
  assert.deepEqual(stop.events.map(e => e.type), ['CREATED', 'CONFIRMED', 'TARGET_REACHED', 'STOP_REACHED', 'INVALIDATED']);
  assert.match(stop.events.at(-1).explanation, /not a fill/);
  assert.equal(M.classification(stop, NOW), 'INVALIDATED');
  const amb = M.durableAlert([rev(), rev({ revision: 2, status: 'AMBIGUOUS', reason: 'STOP_AND_TARGET_IN_SAME_BAR' })], cls);
  assert.equal(amb.status, 'UNVERIFIABLE');
  assert.match(amb.events.at(-1).explanation, /no outcome is inferred/);
  const exp = M.durableAlert([rev(), rev({ revision: 2, status: 'EXPIRED', reason: 'SIGNAL_LIFETIME_ENDED_NO_TRADE_OUTCOME_INFERRED' })], cls);
  assert.equal(exp.status, 'EXPIRED');
  const tp2 = M.durableAlert([rev(), rev({ revision: 2, status: 'TP1_OBSERVED' }), rev({ revision: 3, status: 'TP2_OBSERVED' })], cls);
  assert.equal(tp2.status, 'COMPLETED');
  assert.deepEqual(tp2.events.filter(e => e.type === 'TARGET_REACHED').map(e => e.level.name), ['TP1', 'TP2']);
});

test('durable: only the latest revision known → says history is partial; validDurable rejects malformed records', () => {
  const a = M.durableAlert([rev({ revision: 3, status: 'INVALIDATED', reason: 'STOP_REFERENCE_OBSERVED_NOT_A_FILL' })], cls);
  assert.equal(a.status, 'INVALIDATED');
  assert.ok(a.events.some(e => /earlier revisions not loaded/.test(e.explanation)));
  assert.equal(M.validDurable(rev()), true);
  assert.equal(M.validDurable(rev({ id: 'nope' })), false);
  assert.equal(M.validDurable(rev({ side: 'WAIT' })), false);
  assert.equal(M.validDurable(rev({ revision: 1.5 })), false);
  assert.equal(M.validDurable(null), false);
});

/* ------------------------------------------------------------- browser monitor */

test('browser: developing below filters, confirmed when the Sniper filter is met, rescans never duplicate', () => {
  let r = M.observeBrowser([], [reading()], ctx());
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].status, 'DEVELOPING');
  assert.equal(r.alerts[0].category, 'setup');
  assert.equal(r.alerts[0].confidenceSource, 'Browser Sniper scan score (deterministic confluence; not a probability)');
  assert.deepEqual(r.alerts[0].frames, ['M1', 'M5', 'H1']);
  const id = r.alerts[0].id;
  r = M.observeBrowser(r.alerts, [reading()], ctx({ now: NOW + MIN }));
  assert.equal(r.alerts.length, 1, 'rescan of the same setup is not a new alert');
  assert.equal(r.duplicatesPrevented, 1);
  assert.equal(r.appended.length, 0, 'nothing new to notify');
  r = M.observeBrowser(r.alerts, [reading({ confidence: 78 })], ctx({ now: NOW + 2 * MIN, qualified: new Set(['EURUSD']) }));
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].id, id);
  assert.equal(r.alerts[0].status, 'CONFIRMED');
  assert.deepEqual(r.appended.map(x => x[0]), [id]);
  assert.match(r.alerts[0].events.at(-1).explanation, /Confirmed by: scan confidence 78% ≥ 70%/);
});

test('browser: unwatched markets ignored; errors change nothing; WAIT withdraws (invalidated / waiting)', () => {
  let r = M.observeBrowser([], [reading({ symbol: 'GBPUSD' })], ctx());
  assert.equal(r.alerts.length, 0);
  r = M.observeBrowser([], [reading({ error: 'timeout' })], ctx());
  assert.equal(r.alerts.length, 0);
  assert.equal(r.unavailable, 1);
  const dev = M.observeBrowser([], [reading()], ctx()).alerts;
  const err = M.observeBrowser(dev, [reading({ error: 'bridge offline', signal: undefined })], ctx({ now: NOW + MIN }));
  assert.equal(err.alerts[0].status, 'DEVELOPING', 'missing data is not an invalidation or a confirmation');
  const w = M.observeBrowser(dev, [reading({ signal: 'WAIT' })], ctx({ now: NOW + MIN }));
  assert.equal(w.alerts[0].status, 'WAITING');
  const conf = M.observeBrowser([], [reading({ confidence: 80 })], ctx({ qualified: new Set(['EURUSD']) })).alerts;
  const inv = M.observeBrowser(conf, [reading({ signal: 'WAIT' })], ctx({ now: NOW + MIN }));
  assert.equal(inv.alerts[0].status, 'INVALIDATED');
  assert.match(inv.alerts[0].events.at(-1).explanation, /withdrawn/);
});

test('browser: a direction change supersedes with a new alert and version; levels produce simulated TP/SL events', () => {
  const conf = M.observeBrowser([], [reading({ confidence: 80 })], ctx({ qualified: new Set(['EURUSD']) })).alerts;
  const flip = M.observeBrowser(conf, [reading({ signal: 'SELL', confidence: 80, entry: 1.085, stop_loss: 1.087, tp1: 1.081, tp2: 1.079, price: 1.0849 })], ctx({ now: NOW + MIN, qualified: new Set(['EURUSD']) }));
  assert.equal(flip.alerts.length, 2);
  const [fresh, old] = flip.alerts;
  assert.equal(old.status, 'INVALIDATED');
  assert.equal(old.events.at(-1).type, 'SUPERSEDED');
  assert.equal(fresh.direction, 'SELL');
  assert.notEqual(fresh.id, old.id);
  /* back to BUY later: same lineage as the first → version 2 */
  const back = M.observeBrowser(flip.alerts, [reading({ confidence: 80 })], ctx({ now: NOW + 2 * MIN, qualified: new Set(['EURUSD']) }));
  const buyV = back.alerts.filter(a => a.direction === 'BUY').map(a => a.version).sort();
  assert.deepEqual(buyV, [1, 2]);
  /* TP1 then stop */
  let s = M.observeBrowser(conf, [reading({ confidence: 80, price: 1.0891 })], ctx({ now: NOW + MIN, qualified: new Set(['EURUSD']) }));
  assert.equal(s.alerts[0].events.at(-1).type, 'TARGET_REACHED');
  assert.match(s.alerts[0].events.at(-1).explanation, /simulated monitoring; not a fill/);
  s = M.observeBrowser(s.alerts, [reading({ confidence: 80, price: 1.0829 })], ctx({ now: NOW + 2 * MIN, qualified: new Set(['EURUSD']) }));
  assert.equal(s.alerts[0].status, 'INVALIDATED');
  assert.ok(s.alerts[0].events.some(e => e.type === 'STOP_REACHED'));
  /* daily / Yahoo context: no touches */
  const d = M.observeBrowser([], [reading({ confidence: 80, tf: 'DAILY (index)', data_source: 'Yahoo daily', price: 1.2 })], ctx({ qualified: new Set(['EURUSD']) }));
  const d2 = M.observeBrowser(d.alerts, [reading({ confidence: 80, tf: 'DAILY (index)', data_source: 'Yahoo daily', price: 1.2 })], ctx({ now: NOW + MIN, qualified: new Set(['EURUSD']) }));
  assert.equal(d2.alerts[0].status, 'CONFIRMED');
  assert.ok(!d2.alerts[0].events.some(e => e.type === 'TARGET_REACHED'));
});

test('browser: a setup not renewed within its TTL expires before a new one is opened', () => {
  const a = M.observeBrowser([], [reading()], ctx()).alerts;
  const later = M.observeBrowser(a, [reading()], ctx({ now: NOW + M.BROWSER_TTL_MS + MIN }));
  assert.equal(later.alerts.length, 2);
  assert.equal(later.alerts[1].status, 'EXPIRED');
  assert.equal(later.alerts[0].version, 2);
});

/* ------------------------------------------------------------- warnings */

test('warnings: raised once per condition, resolved when cleared, raised anew afterwards', () => {
  const cond = (active) => ({ key: 'feed', category: 'data', active, title: 'Market data stale', detail: 'No tick for 4 min', source: 'Price feed health', severity: 'warning' });
  let r = M.applyWarnings([], [cond(true)], NOW);
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].status, 'ACTIVE');
  assert.equal(r.alerts[0].events[0].type, 'RAISED');
  assert.equal(r.alerts[0].kind, 'SYSTEM');
  r = M.applyWarnings(r.alerts, [cond(true)], NOW + MIN);
  assert.equal(r.alerts.length, 1);
  assert.equal(r.duplicatesPrevented, 1);
  r = M.applyWarnings(r.alerts, [cond(false)], NOW + 2 * MIN);
  assert.equal(r.alerts[0].status, 'RESOLVED');
  r = M.applyWarnings(r.alerts, [cond(true)], NOW + 3 * MIN);
  assert.equal(r.alerts.length, 2);
  assert.notEqual(r.alerts[0].id, r.alerts[1].id);
});

/* ------------------------------------------------------------- views */

function corpus() {
  const d = M.durableAlert([rev()], cls);
  const x = M.durableAlert([rev({ id: HEX(2), symbol: 'XAUUSD', timeframe: 'H1', side: 'SELL', createdAt: NOW - 90 * MIN, expiresAt: NOW - 10 * MIN })], cls);
  const b = M.observeBrowser([], [reading({ symbol: 'XAUUSD', signal: 'SELL', confidence: 55, tf: 'MTF 1m/5m/1h' })], ctx()).alerts[0];
  const w = M.applyWarnings([], [{ key: 'eng', category: 'system', active: true, title: 'Engine', detail: 'down', source: 'health', severity: 'critical' }], NOW).alerts[0];
  return [d, x, b, w];
}

test('filters and summary: status tabs, market, timeframe, direction, confidence, date range, search', () => {
  const list = corpus(), v = view();
  const F = (p) => M.applyFilters(list, { ...M.DEFAULT_FILTERS, ...p }, v).map(a => a.instrument + ':' + M.effectiveStatus(a, NOW));
  assert.deepEqual(M.summarize(list, v), { total: 4, fresh: 3, active: 1, developing: 1, expired: 1, warnings: 1 });
  assert.deepEqual(F({ status: 'expired' }), ['XAUUSD:EXPIRED']);
  assert.deepEqual(F({ status: 'active' }), ['EURUSD:CONFIRMED']);
  assert.deepEqual(F({ status: 'warnings' }), ['System:ACTIVE']);
  assert.deepEqual(F({ status: 'developing' }), ['XAUUSD:DEVELOPING']);
  assert.equal(F({ status: 'confirmed' }).length, 2, 'confirmed = ever confirmed (incl. expired)');
  assert.deepEqual(F({ market: 'metals' }).sort(), ['XAUUSD:DEVELOPING', 'XAUUSD:EXPIRED']);
  assert.deepEqual(F({ timeframes: ['M15'] }), ['EURUSD:CONFIRMED']);
  assert.deepEqual(F({ directions: ['SELL'] }).sort(), ['XAUUSD:DEVELOPING', 'XAUUSD:EXPIRED']);
  assert.deepEqual(F({ confMin: 50, confMax: 60, includeUnscored: false }), ['XAUUSD:DEVELOPING']);
  assert.equal(F({ confMin: 50, confMax: 60, includeUnscored: true }).length, 4);
  assert.deepEqual(F({ query: 'deriv' }).length, 2);
  const day = new Date(NOW); const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  assert.equal(F({ from: iso, to: iso }).length, 4);
  assert.equal(F({ from: '2030-01-01' }).length, 0);
  const seen = view({ seen: new Set(list.map(a => a.id)) });
  assert.equal(M.summarize(list, seen).fresh, 0);
  const arch = view({ archived: new Set([list[0].id]) });
  assert.equal(M.summarize(list, arch).total, 3);
  assert.deepEqual(M.applyFilters(list, { ...M.DEFAULT_FILTERS, status: 'archived' }, arch).map(a => a.id), [list[0].id]);
});

test('sorting and priority: newest/oldest/confidence; priority prefers a current confirmed signal, never an expired one', () => {
  const list = corpus(), v = view();
  const ids = (s) => M.applyFilters(list, { ...M.DEFAULT_FILTERS, sort: s }, v).map(a => a.instrument + a.origin[0]);
  assert.equal(ids('confHigh')[0], 'XAUUSDb', 'scored first');
  assert.equal(ids('oldest')[0], 'XAUUSDd');
  assert.equal(M.priorityAlert(list, v).instrument, 'EURUSD');
  assert.equal(M.priorityAlert(list.slice(1), v).origin, 'system', 'critical warning next');
  assert.equal(M.classification(list[0], NOW), 'BUY analysis');
  assert.equal(M.classification(list[2], NOW), 'WAIT', 'developing is not a BUY/SELL classification');
  assert.equal(M.bandOf(null), 'unscored');
  assert.equal(M.bandOf(72), '70-84');
});

test('factors: graded by the engine rules from recorded values; missing values are unavailable, never invented', () => {
  const f = Object.fromEntries(M.factorsOf(M.durableAlert([rev()], cls), { text: 'No high-impact release', phase: 'clear', at: NOW }).map(x => [x.key, x]));
  assert.equal(f.structure.result, 'pass');
  assert.equal(f.ema.result, 'pass');
  assert.match(f.ema.value, /EMA200 not computed/);
  assert.equal(f.rsi.result, 'pass');
  assert.equal(f.rsi.value, '61.2');
  assert.equal(f.macd.result, 'pass');
  assert.equal(f.atr.result, 'pass');
  assert.equal(f.bb.result, 'info');
  assert.equal(f.pa.result, 'pass');
  assert.equal(f.volume.result, 'unavailable');
  assert.equal(f.htf.result, 'unavailable');
  assert.equal(f.news.result, 'pass');
  const hot = Object.fromEntries(M.factorsOf(M.durableAlert([rev({ evidence: { ...rev().evidence, readings: { ...rev().evidence.readings, rsi: 74 } } })], cls), null).map(x => [x.key, x]));
  assert.equal(hot.rsi.result, 'fail', 'RSI above 70 counts against a BUY in the engine rule');
  assert.equal(hot.news.result, 'unavailable');
  const old = Object.fromEntries(M.factorsOf(M.durableAlert([rev({ evidence: { trend: 'UPTREND', breakoutConfirmed: true } })], cls), null).map(x => [x.key, x]));
  for (const k of ['ema', 'rsi', 'macd', 'atr', 'bb', 'sr']) { assert.equal(old[k].result, 'unavailable', k); assert.equal(old[k].value, '—'); }
  assert.equal(old.pa.result, 'pass');
  const b = Object.fromEntries(M.factorsOf(M.observeBrowser([], [reading()], ctx()).alerts[0], null).map(x => [x.key, x]));
  assert.equal(b.htf.value, '1h vote +2 WAIT');
  assert.equal(b.htf.result, 'info');
  for (const k of ['structure', 'ema', 'rsi', 'macd', 'atr', 'bb', 'sr', 'pa', 'volume']) assert.equal(b[k].result, 'unavailable', k);
});

test('analytics: counts from transitions; simulated outcomes only for ended confirmed signals; confirmation rate is not a win rate', () => {
  const list = [
    M.durableAlert([rev({ id: HEX(3) }), rev({ id: HEX(3), revision: 2, status: 'TP1_OBSERVED' }), rev({ id: HEX(3), revision: 3, status: 'TP2_OBSERVED' })], cls),
    M.durableAlert([rev({ id: HEX(4) }), rev({ id: HEX(4), revision: 2, status: 'INVALIDATED', reason: 'STOP_REFERENCE_OBSERVED_NOT_A_FILL' })], cls),
    M.durableAlert([rev({ id: HEX(5) }), rev({ id: HEX(5), revision: 2, status: 'AMBIGUOUS', reason: 'STOP_AND_TARGET_IN_SAME_BAR' })], cls),
    M.observeBrowser([], [reading()], ctx()).alerts[0]
  ];
  const a = M.analytics(list, NOW);
  assert.equal(a.generated, 4);
  assert.equal(a.confirmed, 3);
  assert.equal(a.invalidated, 1);
  assert.equal(a.completed, 1);
  assert.equal(a.unverifiable, 1);
  assert.equal(a.open, 1);
  assert.deepEqual(a.simulated, { target: 1, stop: 1, expired: 0, unverifiable: 1, decided: 2 });
  assert.equal(a.confirmationRate, 0.75);
  assert.equal(M.analytics([], NOW).confirmationRate, null);
});

test('CSV export: header, one row per alert, events, formula-injection guard, SAMPLE flag', () => {
  const d = M.demoAlerts(NOW).alerts;
  const evil = { ...M.durableAlert([rev()], cls), explanation: 'x', dataSource: '=HYPERLINK("http://x")' };
  const csv = M.toCsv([evil, d[1]], NOW);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^alert_id,signal_id,version,origin,instrument/);
  assert.match(lines[1], /"'=HYPERLINK\(""http:\/\/x""\)"/);
  assert.match(lines[1], /CREATED/);
  assert.match(lines[2], /SAMPLE$/);
});

test('demo: the eight scenarios, all labelled SAMPLE / DEMONSTRATION ENGINE with SAMPLE ONLY confidence', () => {
  const { alerts, duplicatesPrevented, staleMarket } = M.demoAlerts(NOW);
  assert.equal(alerts.length, 8);
  assert.equal(duplicatesPrevented, 3);
  assert.equal(staleMarket, true);
  for (const a of alerts) {
    assert.equal(a.demo, true);
    assert.equal(a.origin, 'demo');
    assert.equal(a.sourceEngine, 'DEMONSTRATION ENGINE');
    assert.equal(a.confidenceSource, 'SAMPLE ONLY');
    assert.equal(a.confidence, null);
    assert.match(a.title, /^SAMPLE · /);
    assert.match(a.id, /^demo-/);
  }
  const by = Object.fromEntries(alerts.map(a => [a.id.slice(5), a]));
  assert.equal(by.developing.instrument, 'EURUSD');
  assert.equal(by.developing.direction, 'BUY');
  assert.equal(by.developing.timeframe, 'M15');
  assert.equal(by.developing.status, 'DEVELOPING');
  assert.equal(by.confirmed.status, 'CONFIRMED');
  assert.equal(by.invalidated.status, 'INVALIDATED');
  assert.equal(M.effectiveStatus(by.expired, NOW), 'EXPIRED');
  assert.equal(by.engine.severity, 'critical');
  assert.equal(by.stale.category, 'data');
});
