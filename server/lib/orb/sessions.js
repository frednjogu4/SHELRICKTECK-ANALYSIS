/* ================================================================
 * ORB — Session Intelligence Engine (pure, browser-safe).
 *
 * Asian / London / New York sessions are defined as LOCAL wall-clock
 * windows of the governing financial centre, resolved through IANA
 * zones (see timezone.js) so DST is handled automatically and never
 * hard-coded to a UTC offset.
 *
 * Sessions are INSTRUMENT-SPECIFIC:
 *   forex        continuous OTC market; the three centres below define
 *                activity, not exchange trading hours.
 *   commodities  metals trade on CME/ICE/LME-linked hours — different
 *                open from FX, still not a US equity clock.
 *   indices      each index follows ITS OWN exchange cash session
 *                (NYSE for US30/SPX500/NAS100, XETRA for GER40,
 *                LSE for UK100).
 *   crypto       24/7 — NO opening range, NO sessions. Reported as
 *                unavailable; US equity times are never applied.
 *   synthetics   24/7 provider-generated feed — same rule as crypto.
 *
 * Nothing here fetches. The caller supplies candles and the instrument
 * record from the existing universe (server/lib/symbols.js).
 * ================================================================ */

import { utcFromWallTime, tzOffsetSeconds, isDaylightSaving } from './timezone.js';
import { atr as atrFn } from '../indicators.js';

/** Fractional hours are allowed (16.5 = 16:30 local). */
const H = (h, m = 0) => h + m / 60;

const hourOf = (v) => ({ hour: Math.floor(v), minute: Math.round((v % 1) * 60) });

/**
 * Session definitions, keyed by instrument category (then symbol pattern
 * for exchange-specific products). Times are LOCAL to `tz`.
 */
export const SESSION_DEFINITIONS = Object.freeze({
  forex: Object.freeze({
    kind: 'continuous',
    note: 'Forex is an OTC market with no single opening bell; the windows below are activity sessions used by convention, not exchange hours.',
    sessions: Object.freeze([
      Object.freeze({ id: 'asian', label: 'Asian (Tokyo)', tz: 'Asia/Tokyo', open: H(9), close: H(16) }),
      Object.freeze({ id: 'london', label: 'London', tz: 'Europe/London', open: H(8), close: H(17) }),
      Object.freeze({ id: 'newyork', label: 'New York', tz: 'America/New_York', open: H(8), close: H(17) })
    ])
  }),
  commodities: Object.freeze({
    kind: 'continuous',
    note: 'Metals trade ~23h/day; the windows below are the centres that set liquidity for the precious-metals cash market.',
    sessions: Object.freeze([
      Object.freeze({ id: 'asian', label: 'Asian (Tokyo)', tz: 'Asia/Tokyo', open: H(9), close: H(15) }),
      Object.freeze({ id: 'london', label: 'London', tz: 'Europe/London', open: H(9), close: H(16) }),
      Object.freeze({ id: 'newyork', label: 'New York (CME)', tz: 'America/Chicago', open: H(8), close: H(13) })
    ])
  }),
  indices: Object.freeze({
    kind: 'exchange',
    note: 'Index CFDs inherit the underlying exchange cash session for their opening range. Activity sessions are listed too, but only the exchange window marked "governing" defines an official open.',
    sessions: Object.freeze([
      Object.freeze({ id: 'asian', label: 'Asian (Tokyo)', tz: 'Asia/Tokyo', open: H(9), close: H(15), governingFor: ['JP225', 'NKY', 'NIKKEI'] }),
      Object.freeze({ id: 'london', label: 'London (LSE)', tz: 'Europe/London', open: H(8), close: H(16, 30), governingFor: ['UK100', 'FTSE', 'UKX'] }),
      Object.freeze({ id: 'european', label: 'European (XETRA)', tz: 'Europe/Berlin', open: H(9), close: H(17, 30), governingFor: ['GER40', 'DE40', 'DAX', 'EU50', 'STOXX'] }),
      Object.freeze({ id: 'newyork', label: 'New York (NYSE cash)', tz: 'America/New_York', open: H(9, 30), close: H(16), governingFor: ['US30', 'SPX500', 'SPX', 'NAS100', 'US100', 'USTEC', 'US500', 'NDX', 'DJI'] })
    ])
  }),
  crypto: Object.freeze({ kind: 'none', note: 'Crypto trades continuously (24/7). There is no exchange opening bell, so no opening range or session window is defined. US equity session times must never be applied here.', sessions: Object.freeze([]) }),
  synthetics: Object.freeze({ kind: 'none', note: 'Deriv synthetic indices are a 24/7 provider-generated feed with no market session. Opening-range and session analysis is not applicable.', sessions: Object.freeze([]) })
});

export const SESSION_IDS = Object.freeze(['asian', 'london', 'newyork']);

/**
 * Resolve the session definition set for one instrument.
 * @param {{s?:string,c?:string}} instrument
 */
export function sessionDefinitionFor(instrument) {
  const category = String((instrument && instrument.c) || '').toLowerCase().trim();
  const base = category === 'synthetic' ? 'synthetics' : category;
  if (!Object.hasOwn(SESSION_DEFINITIONS, base)) {
    return { category: base || 'unknown', kind: 'unknown', note: 'No verified session definition for this instrument category. Nothing is assumed.', sessions: [] };
  }
  const def = SESSION_DEFINITIONS[base];
  const symbol = String((instrument && (instrument.s || instrument.symbol)) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const sessions = def.sessions.map((s) => {
    /* Continuous markets: every listed centre is a valid activity session.
       Exchange products: only the window whose exchange actually lists this
       symbol defines an official open; the rest stay as activity context. */
    const governing = base === 'indices'
      ? !!(s.governingFor && s.governingFor.some((a) => symbol.includes(String(a).replace(/[^A-Z0-9]/g, ''))))
      : true;
    return Object.freeze({ id: s.id, label: s.label, tz: s.tz, open: s.open, close: s.close, governing, exchange: base === 'indices' });
  });
  const governing = sessions.filter((s) => s.governing);
  return {
    category: base,
    kind: def.kind,
    note: def.note,
    sessions: base === 'indices' && !governing.length
      ? sessions.map((s) => Object.freeze(Object.assign({}, s, { governing: false, unverifiedExchange: true })))
      : sessions,
    governingSessionIds: governing.map((s) => s.id),
    exchangeUnverified: base === 'indices' && !governing.length
  };
}

/**
 * Concrete session windows for one UTC day, resolved through IANA zones.
 *
 * @param {object} instrument  { s, c }
 * @param {number} dayUtcMs    any instant inside the UTC day being described
 * @returns {{ ok:boolean, reason?:string, date:string, windows:object[], definition:object }}
 */
export function resolveSessionWindows(instrument, dayUtcMs = Date.now()) {
  const definition = sessionDefinitionFor(instrument);
  if (definition.kind === 'none' || definition.kind === 'unknown') {
    return { ok: false, reason: definition.kind === 'none' ? 'no_session_defined_24_7' : 'no_session_definition', date: new Date(dayUtcMs).toISOString().slice(0, 10), windows: [], definition };
  }
  const d = new Date(dayUtcMs);
  const year = d.getUTCFullYear(), month = d.getUTCMonth() + 1, day = d.getUTCDate();
  const windows = [];
  for (const s of definition.sessions) {
    const openH = hourOf(s.open), closeH = hourOf(s.close);
    const from = utcFromWallTime(s.tz, { year, month, day, hour: openH.hour, minute: openH.minute });
    let to = utcFromWallTime(s.tz, { year, month, day, hour: closeH.hour, minute: closeH.minute });
    if (!from.ok || !to.ok) { windows.push({ id: s.id, label: s.label, tz: s.tz, ok: false, reason: 'timezone_unavailable' }); continue; }
    if (to.ms <= from.ms) { /* close after local midnight (none today, but stay correct) */
      to = utcFromWallTime(s.tz, { year, month, day: day + 1, hour: closeH.hour, minute: closeH.minute });
      if (!to.ok) continue;
    }
    windows.push({
      id: s.id,
      label: s.label,
      tz: s.tz,
      ok: true,
      governing: s.governing !== false,
      exchange: s.exchange === true,
      openSec: Math.round(from.ms / 1000),
      closeSec: Math.round(to.ms / 1000),
      openIso: from.iso,
      closeIso: to.iso,
      durationMinutes: Math.round((to.ms - from.ms) / 60000),
      openUtcOffset: from.offsetSeconds,
      dstActive: isDaylightSaving(s.tz, from.ms) === true,
      dstTransitionAtOpen: from.gap === true || from.ambiguous === true,
      localOpen: String(openH.hour).padStart(2, '0') + ':' + String(openH.minute).padStart(2, '0'),
      localClose: String(closeH.hour).padStart(2, '0') + ':' + String(closeH.minute).padStart(2, '0')
    });
  }
  windows.sort((a, b) => (a.openSec ?? Infinity) - (b.openSec ?? Infinity));
  return { ok: windows.some((w) => w.ok), date: new Date(dayUtcMs).toISOString().slice(0, 10), windows, definition };
}

/** The window a timestamp falls in; sessions never overlap-resolved silently. */
export function sessionAt(windows, timeSec) {
  if (!Number.isFinite(timeSec)) return null;
  const hits = (windows || []).filter((w) => w.ok && timeSec >= w.openSec && timeSec < w.closeSec);
  if (!hits.length) return null;
  /* Overlaps (London/New York) are real. Report the newest-opened session and
     list all that contain the instant so the UI can show the overlap. */
  return { primary: hits[hits.length - 1], all: hits, overlap: hits.length > 1 };
}

/**
 * Per-session intelligence for one instrument over a candle series.
 * Candles must be closed and ordered; `{ time, open, high, low, close, volume? }`.
 *
 * @returns object[] one entry per resolved window (or an UNAVAILABLE entry)
 */
export function sessionIntelligence(candles, instrument, { nowSec = Math.floor(Date.now() / 1000), dayUtcMs = null, atr = null, prevWindows = null } = {}) {
  if (!Array.isArray(candles) || !candles.length) return { ok: false, reason: 'no_candles', sessions: [] };
  /* ATR comes from the platform's own indicator service (server/lib/indicators.js);
     callers may override it, but the volatility class is never left null by accident. */
  const atrRef = Number.isFinite(atr) && atr > 0 ? atr : atrFn(candles.slice(-60), 14);
  const day = dayUtcMs == null ? candles[candles.length - 1].time * 1000 : dayUtcMs;
  const resolved = resolveSessionWindows(instrument, day);
  const definition = resolved.definition;
  if (!resolved.ok) {
    return { ok: false, reason: resolved.reason, sessions: [], definition, date: resolved.date, note: definition.note };
  }
  const lastCandleTime = candles[candles.length - 1].time;
  const out = resolved.windows.map((w) => {
    if (!w.ok) return Object.assign({ status: 'UNAVAILABLE' }, w);
    const bars = candles.filter((c) => c.time >= w.openSec && c.time < w.closeSec);
    const completed = nowSec >= w.closeSec;
    if (!bars.length) {
      return Object.assign({ status: completed ? 'NO_DATA' : 'NOT_OPENED', bars: 0 }, w, {
        detail: completed ? 'Session window elapsed but the feed returned no candles inside it.' : 'Session has not opened yet for this date.'
      });
    }
    const high = Math.max.apply(null, bars.map((c) => c.high));
    const low = Math.min.apply(null, bars.map((c) => c.low));
    const volumes = bars.map((c) => c.volume).filter((v) => Number.isFinite(v) && v > 0);
    const volume = volumes.length === bars.length ? volumes.reduce((a, b) => a + b, 0) : null;
    const range = high - low;
    const rangeAtr = atrRef && atrRef > 0 ? range / atrRef : null;
    const prev = prevWindows && prevWindows[w.id];
    const previous = prev ? {
      high: prev.high, low: prev.low,
      breakoutUp: high > prev.high, breakoutDown: low < prev.low,
      rangeExpansion: prev.range > 0 ? range / prev.range : null
    } : null;
    const liquidityEvents = [];
    if (previous) {
      if (previous.breakoutUp) liquidityEvents.push({ type: 'SESSION_HIGH_BREAK', price: previous.high, label: 'Current session traded above the previous session high.' });
      if (previous.breakoutDown) liquidityEvents.push({ type: 'SESSION_LOW_BREAK', price: previous.low, label: 'Current session traded below the previous session low.' });
    }
    const lastBar = bars[bars.length - 1];
    if (previous) {
      if (lastBar.high > previous.high && lastBar.close < previous.high) liquidityEvents.push({ type: 'BUY_SIDE_LIQUIDITY_SWEPT', price: previous.high, label: 'Wick above the previous session high, close back below it.' });
      if (lastBar.low < previous.low && lastBar.close > previous.low) liquidityEvents.push({ type: 'SELL_SIDE_LIQUIDITY_SWEPT', price: previous.low, label: 'Wick below the previous session low, close back above it.' });
    }
    let volatility = 'UNKNOWN';
    if (rangeAtr !== null) volatility = rangeAtr >= 6 ? 'HIGH' : rangeAtr >= 2.5 ? 'NORMAL' : 'LOW';
    return Object.assign({
      status: completed ? 'CLOSED' : 'OPEN',
      bars: bars.length,
      open: bars[0].open, high, low, close: lastBar.close,
      range, rangeAtr, volatility,
      volume,
      relativeVolume: volume !== null && prev && Number.isFinite(prev.volume) && prev.volume > 0 ? volume / prev.volume : null,
      previous,
      liquidityEvents,
      /* session body: where price closed vs the session range, as a 0..1 position */
      closePosition: range > 0 ? (lastBar.close - low) / range : null
    }, w);
  });
  return { ok: true, date: resolved.date, definition, sessions: out, note: definition.note };
}

/** Previous-session extremes keyed by session id — input for `sessionIntelligence`. */
export function previousSessionWindows(result) {
  const prev = {};
  for (const s of (result && result.sessions) || []) {
    if (s.ok !== false && Number.isFinite(s.high) && Number.isFinite(s.low)) prev[s.id] = { high: s.high, low: s.low, range: s.range, volume: s.volume };
  }
  return prev;
}

/** The current/last session name for display, or 'UNAVAILABLE'. */
export function currentSessionLabel(instrument, atSec = Math.floor(Date.now() / 1000)) {
  const resolved = resolveSessionWindows(instrument, atSec * 1000);
  if (!resolved.ok) return { label: 'N/A', reason: resolved.reason, definition: resolved.definition };
  const hit = sessionAt(resolved.windows, atSec);
  if (!hit) {
    const next = resolved.windows.find((w) => w.ok && w.openSec > atSec);
    return { label: next ? 'Between sessions \u00b7 next: ' + next.label : 'Market hours not covered', reason: 'no_active_session', next: next ? next.openIso : null, definition: resolved.definition };
  }
  return {
    label: hit.primary.label + (hit.overlap ? ' (overlapping ' + hit.all.map((w) => w.label).join(' / ') + ')' : ''),
    session: hit.primary,
    overlaps: hit.all.map((w) => w.id),
    definition: resolved.definition
  };
}

/** UTC offset bookkeeping for the audit log / UI footer. */
export function sessionOffsetReport(instrument, dayUtcMs) {
  const resolved = resolveSessionWindows(instrument, dayUtcMs);
  return (resolved.windows || []).filter((w) => w.ok).map((w) => ({
    id: w.id, tz: w.tz, localOpen: w.localOpen, openUtc: w.openIso,
    offsetSeconds: w.openUtcOffset, dst: w.dstActive, transition: w.dstTransitionAtOpen,
    label: tzOffsetLabelSafe(w.tz, w.openSec * 1000)
  }));
}

function tzOffsetLabelSafe(tz, ms) {
  const off = tzOffsetSeconds(tz, ms);
  if (off === null) return 'unknown';
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return 'UTC' + sign + String(Math.floor(a / 3600)).padStart(2, '0') + ':' + String(Math.floor((a % 3600) / 60)).padStart(2, '0');
}
