import test from 'node:test';
import assert from 'node:assert/strict';
import { tzOffsetSeconds, utcFromWallTime, isDaylightSaving } from '../lib/orb/timezone.js';
import { SESSION_DEFINITIONS, sessionDefinitionFor, resolveSessionWindows, sessionIntelligence, currentSessionLabel, previousSessionWindows } from '../lib/orb/sessions.js';

/* Session Intelligence Engine: instrument-specific definitions resolved through
 * IANA zones so daylight saving shifts the UTC open automatically. These are
 * SYNTHETIC fixtures; the assertions are about clocks, never about markets. */

const FX = { s: 'EUR/USD', c: 'forex' };
const GOLD = { s: 'XAU/USD', c: 'commodities' };
const US30 = { s: 'US30', c: 'indices' };
const GER40 = { s: 'GER40', c: 'indices' };
const BTC = { s: 'BTC/USD', c: 'crypto' };
const SYNTH = { s: 'VOL 100', c: 'synthetics' };

test('London 08:00 local resolves to 07:00Z in summer and 08:00Z in winter (automatic DST)', () => {
  const summer = resolveSessionWindows(FX, Date.UTC(2026, 6, 15, 9, 0, 0));
  const winter = resolveSessionWindows(FX, Date.UTC(2026, 0, 15, 9, 0, 0));
  const ls = summer.windows.find((w) => w.id === 'london');
  const lw = winter.windows.find((w) => w.id === 'london');
  assert.equal(ls.openIso, '2026-07-15T07:00:00.000Z');
  assert.equal(lw.openIso, '2026-01-15T08:00:00.000Z');
  assert.equal(ls.dstActive, true);
  assert.equal(lw.dstActive, false);
  assert.equal(ls.localOpen, '08:00', 'the local wall clock never changes, only its UTC mapping');
});

test('New York 08:00 local resolves through America/New_York, not a fixed offset', () => {
  const summer = resolveSessionWindows(FX, Date.UTC(2026, 6, 15, 9, 0, 0));
  const winter = resolveSessionWindows(FX, Date.UTC(2026, 0, 15, 9, 0, 0));
  assert.equal(summer.windows.find((w) => w.id === 'newyork').openIso, '2026-07-15T12:00:00.000Z');
  assert.equal(winter.windows.find((w) => w.id === 'newyork').openIso, '2026-01-15T13:00:00.000Z');
});

test('Tokyo has no daylight saving, so its UTC open is stable all year', () => {
  const jan = resolveSessionWindows(FX, Date.UTC(2026, 0, 15, 9, 0, 0));
  const jul = resolveSessionWindows(FX, Date.UTC(2026, 6, 15, 9, 0, 0));
  assert.equal(jan.windows.find((w) => w.id === 'asian').openIso, '2026-01-15T00:00:00.000Z');
  assert.equal(jul.windows.find((w) => w.id === 'asian').openIso, '2026-07-15T00:00:00.000Z');
  assert.equal(isDaylightSaving('Asia/Tokyo', Date.UTC(2026, 6, 1)), false);
});

test('US equity 09:30 is NEVER applied to forex: the FX New York session opens at 08:00 local', () => {
  const fx = sessionDefinitionFor(FX);
  const ny = fx.sessions.find((s) => s.id === 'newyork');
  assert.equal(ny.open, 8, 'the forex dealing-desk session, not the NYSE bell');
  const resolved = resolveSessionWindows(FX, Date.UTC(2026, 6, 15, 9, 0, 0));
  const open = resolved.windows.find((w) => w.id === 'newyork');
  assert.notEqual(open.localOpen, '09:30');
  assert.equal(open.localOpen, '08:00');
  assert.equal(open.governing, true, 'forex sessions are activity windows, all governing');
  /* and the index CFD DOES follow its exchange bell */
  const idx = resolveSessionWindows(US30, Date.UTC(2026, 6, 15, 9, 0, 0));
  const us = idx.windows.find((w) => w.id === 'newyork');
  assert.equal(us.localOpen, '09:30');
  assert.equal(us.governing, true);
});

test('each index follows its own exchange, and an unknown index claims no governing open', () => {
  const ger = resolveSessionWindows(GER40, Date.UTC(2026, 6, 15, 9, 0, 0));
  assert.equal(ger.windows.find((w) => w.id === 'european').governing, true);
  assert.equal(ger.windows.find((w) => w.id === 'newyork').governing, false);
  const mystery = resolveSessionWindows({ s: 'ZZZ99', c: 'indices' }, Date.UTC(2026, 6, 15, 9, 0, 0));
  assert.ok(mystery.windows.every((w) => w.governing === false), 'nothing is assumed for an unrecognised product');
});

test('24/7 products report no session at all, instead of borrowing one', () => {
  for (const inst of [BTC, SYNTH]) {
    const r = resolveSessionWindows(inst, Date.UTC(2026, 9, 14, 9, 0, 0));
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'no_session_defined_24_7');
    assert.equal(r.windows.length, 0);
    assert.match(r.definition.note, /24\/7|no market session/i);
    const label = currentSessionLabel(inst, Math.floor(Date.UTC(2026, 9, 14, 9, 0, 0) / 1000));
    assert.equal(label.label, 'N/A');
  }
  assert.equal(sessionDefinitionFor({ s: 'MYSTERY', c: 'unknown' }).kind, 'unknown');
});

test('session definitions cover Asian, London and New York for forex and commodities', () => {
  for (const inst of [FX, GOLD]) {
    const ids = resolveSessionWindows(inst, Date.UTC(2026, 9, 14, 9, 0, 0)).windows.map((w) => w.id);
    assert.deepEqual(ids.slice().sort(), ['asian', 'london', 'newyork']);
  }
  assert.ok(Object.isFrozen(SESSION_DEFINITIONS));
});

/** 5-minute candles stepping through one UTC day. */
function dayCandles({ dayUtcMs, fromUtcHour = 0, toUtcHour = 21, stepSec = 300, base = 100 }) {
  const out = [];
  let t = dayUtcMs / 1000 + fromUtcHour * 3600;
  const end = dayUtcMs / 1000 + toUtcHour * 3600;
  let px = base;
  let i = 0;
  while (t < end) {
    const move = Math.sin(i / 4) * 0.4;
    const open = px, close = px + move;
    out.push({ time: t, open, high: Math.max(open, close) + 0.2, low: Math.min(open, close) - 0.2, close, volume: 100 + i });
    px = close; t += stepSec; i++;
  }
  return out;
}

test('session intelligence records open/high/low, range, volatility and previous-session extremes', () => {
  const day = Date.UTC(2026, 9, 14, 0, 0, 0);
  /* two UTC days so "previous session high/low" has something to refer to */
  const candles = dayCandles({ dayUtcMs: day - 86400000, base: 100 })
    .concat(dayCandles({ dayUtcMs: day, base: 100.5 }));
  const today = sessionIntelligence(candles, FX, { dayUtcMs: day + 20 * 3600 * 1000, nowSec: day / 1000 + 21 * 3600 });
  assert.equal(today.ok, true);
  const london = today.sessions.find((s) => s.id === 'london');
  assert.ok(london && Number.isFinite(london.high) && Number.isFinite(london.low), 'London high/low measured');
  assert.ok(london.range > 0 && london.bars > 0);
  assert.ok(['HIGH', 'NORMAL', 'LOW'].includes(london.volatility));
  assert.equal(london.status, 'CLOSED');
  assert.ok(london.volume > 0, 'volume summed when the feed provides it');

  /* yesterday's windows feed "previous session high/low" for today */
  const yesterday = candles.filter((c) => c.time < day / 1000);
  const prev = previousSessionWindows(sessionIntelligence(yesterday, FX, { dayUtcMs: day - 86400000, nowSec: day / 1000 - 3600 }));
  const withPrev = sessionIntelligence(candles, FX, { dayUtcMs: day, nowSec: day / 1000 + 21 * 3600, prevWindows: prev });
  const l2 = withPrev.sessions.find((s) => s.id === 'london');
  assert.ok(l2.previous, 'previous session recorded');
  assert.ok(Number.isFinite(l2.previous.high) && Number.isFinite(l2.previous.low));
  assert.equal(typeof l2.previous.breakoutUp, 'boolean');
});

test('a session window that elapsed with no candles is NO_DATA, never a silent zero', () => {
  const day = Date.UTC(2026, 9, 14, 0, 0, 0);
  const onlyAfternoon = dayCandles({ dayUtcMs: day, fromUtcHour: 15, toUtcHour: 18, base: 100 });
  const r = sessionIntelligence(onlyAfternoon, FX, { dayUtcMs: day, nowSec: day / 1000 + 20 * 3600 });
  const asian = r.sessions.find((s) => s.id === 'asian');
  assert.equal(asian.status, 'NO_DATA');
  assert.equal(asian.bars, 0);
  assert.notEqual(asian.high, 0, 'no fabricated level');
});

test('utcFromWallTime reports a spring-forward gap instead of inventing a clock time', () => {
  /* Europe/London springs forward 01:00 UTC on 29 Mar 2026: 01:30 local does not exist */
  const r = utcFromWallTime('Europe/London', { year: 2026, month: 3, day: 29, hour: 1, minute: 30 });
  assert.equal(r.ok, true);
  assert.equal(r.gap, true, 'the requested local time is inside the gap');
  assert.ok(r.ms >= Date.UTC(2026, 2, 29, 1, 0, 0), 'resolved at or after the transition');
});

test('unknown IANA zones fail closed rather than falling back to UTC', () => {
  assert.equal(tzOffsetSeconds('Mars/Olympus', Date.UTC(2026, 0, 1)), null);
  assert.equal(utcFromWallTime('Mars/Olympus', { year: 2026, month: 1, day: 1, hour: 8 }).ok, false);
});
