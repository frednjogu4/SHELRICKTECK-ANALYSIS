/* ================================================================
 * ORB — IANA time-zone helpers (pure, browser-safe, no fetching).
 *
 * Sessions are defined in the LOCAL wall-clock time of a financial
 * centre, never as a fixed UTC offset. That is the only way daylight
 * saving is handled automatically: when London moves from GMT+0 to
 * GMT+1, an 08:00 London open moves from 08:00Z to 07:00Z on its own.
 *
 * Every function here degrades to `null` / { ok:false } when the
 * runtime has no data for a zone. Callers must then report
 * "session unavailable" — they must never fall back to a guessed
 * offset, and never apply a US equity clock to a 24/7 market.
 *
 * Reuses the platform's existing rule: no dependency outside the
 * standard `Intl` API, so the same module runs in Node (tests, the
 * Express API) and in the built dashboard bundle.
 * ================================================================ */

/** Cached formatters — building one per candle would be far too slow. */
const fmtCache = new Map();

function partsFormatter(timeZone) {
  const key = String(timeZone);
  let f = fmtCache.get(key);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: key,
        hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        timeZoneName: 'shortOffset'
      });
    } catch {
      f = null; /* unknown / unsupported IANA zone — caller reports unavailable */
    }
    fmtCache.set(key, f);
  }
  return f;
}

const DIGITS = /^\d+$/;

const offsetCache = new Map();
const CACHE_MAX = 20000;

/**
 * UTC offset of `timeZone` at instant `atMs`, in seconds.
 * Returns null when the zone is unknown or the instant is not finite.
 * Memoised per zone-hour: an offset changes at most twice a year, so the
 * engines can resolve hundreds of session windows without re-querying Intl.
 */
export function tzOffsetSeconds(timeZone, atMs) {
  if (!Number.isFinite(atMs)) return null;
  const ck = timeZone + '|' + Math.floor(atMs / 3600000);
  if (offsetCache.has(ck)) return offsetCache.get(ck);
  const v = computeOffset(timeZone, atMs);
  if (offsetCache.size > CACHE_MAX) offsetCache.clear();
  offsetCache.set(ck, v);
  return v;
}

function computeOffset(timeZone, atMs) {
  const f = partsFormatter(timeZone);
  if (!f) return null;
  let p;
  try { p = f.formatToParts(new Date(atMs)); } catch { return null; }
  const map = {};
  for (const part of p) map[part.type] = part.value;
  const y = Number(map.year), mo = Number(map.month), d = Number(map.day);
  const h = Number(map.hour === '24' ? '00' : map.hour), mi = Number(map.minute), s = Number(map.second);
  if (![y, mo, d, h, mi, s].every(Number.isFinite)) return null;
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  if (!Number.isFinite(asUtc)) return null;
  const floorMs = Math.floor(atMs / 1000) * 1000;
  return Math.round((asUtc - floorMs) / 1000);
}

/** Short offset label for a zone at an instant, e.g. "GMT+1". Null when unknown. */
export function tzOffsetLabel(timeZone, atMs) {
  if (!Number.isFinite(atMs)) return null;
  const f = partsFormatter(timeZone);
  if (!f) return null;
  try {
    const part = f.formatToParts(new Date(atMs)).find((x) => x.type === 'timeZoneName');
    return part ? part.value : null;
  } catch { return null; }
}

/** True when the zone is on daylight saving time at `atMs`. Null when unknown. */
export function isDaylightSaving(timeZone, atMs) {
  const jan = tzOffsetSeconds(timeZone, Date.UTC(new Date(atMs).getUTCFullYear(), 0, 1) + 43200000);
  const jul = tzOffsetSeconds(timeZone, Date.UTC(new Date(atMs).getUTCFullYear(), 6, 1) + 43200000);
  const now = tzOffsetSeconds(timeZone, atMs);
  if (now === null || jan === null || jul === null) return null;
  /* Southern-hemisphere zones have their DST in January: compare against the
     standard (smallest magnitude) offset, not against January blindly. */
  const standard = Math.min(jan, jul);
  return now > standard;
}

/**
 * The instant (ms UTC) at which a LOCAL wall-clock time occurs in `timeZone`.
 *
 * DST-safe by iterative correction. Two edge cases are reported, never hidden:
 *   gap      — the local time does not exist (spring-forward). The instant
 *              returned is the first moment after the gap; `gap:true`.
 *   ambiguous— the local time occurs twice (fall-back). The FIRST occurrence
 *              is returned; `ambiguous:true`.
 * Returns { ok:false, reason } when the zone is unknown.
 */
export function utcFromWallTime(timeZone, wall) {
  const { year, month, day, hour = 0, minute = 0, second = 0 } = wall || {};
  if (![year, month, day, hour, minute, second].every((v) => Number.isFinite(v))) return { ok: false, reason: 'invalid_wall_time' };
  /* `guess` is the requested wall clock read as if it were UTC. Comparing
     guess with (instant + offset(instant)) tells us, in milliseconds, whether
     an instant reproduces the requested local time. */
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isFinite(guess)) return { ok: false, reason: 'invalid_wall_time' };
  const shift = (ms) => {
    const o = tzOffsetSeconds(timeZone, ms);
    return o === null ? null : { o, delta: ms + o * 1000 - guess };
  };
  const first = shift(guess);
  if (!first) return { ok: false, reason: 'unknown_time_zone' };

  /* every offset the zone actually shows around this date is a candidate.
     Sampling ±3 days either side of the requested wall clock guarantees a
     bracket that contains a transition, without assuming one exists. */
  const probes = [];
  const anchor = Date.UTC(year, month - 1, day);
  for (let k = -60; k <= 60; k += 12) {
    const s = shift(anchor + k * 3600000);
    if (s) probes.push(s);
  }
  const offsets = [...new Set(probes.map((p) => p.o).concat([first.o]))];
  const exact = [];
  for (const o of offsets) {
    const ms = guess - o * 1000;
    const s = shift(ms);
    if (s && s.delta === 0) exact.push(ms);
  }
  if (exact.length) {
    const ms = Math.min.apply(null, exact);           /* the FIRST fold of an ambiguous hour */
    const s = shift(ms);
    return {
      ok: true, ms, sec: Math.round(ms / 1000), iso: new Date(ms).toISOString(),
      offsetSeconds: s.o, gap: false,
      ambiguous: exact.length > 1,
      shiftedByMinutes: 0
    };
  }

  /* no candidate reproduces the wall clock → the requested local time does not
     exist (spring-forward gap). Return the first instant whose local time is at
     or after it — i.e. the transition instant — by bisection. */
  let lo = null, hi = null;
  for (const o of offsets) {
    const ms = guess - o * 1000;
    const s = shift(ms);
    if (!s) continue;
    if (s.delta < 0 && (lo === null || ms > lo)) lo = ms;
    if (s.delta > 0 && (hi === null || ms < hi)) hi = ms;
  }
  if (lo === null || hi === null || hi <= lo) {
    /* the bracket did not straddle a transition: report honestly rather than
       returning a wrong instant */
    return { ok: false, reason: 'wall_time_unresolvable', year, month, day, hour, minute };
  }
  for (let i = 0; i < 40 && hi - lo > 1000; i++) {
    const mid = Math.floor((lo + hi) / 2 / 1000) * 1000;
    const s = shift(mid);
    if (!s) break;
    if (s.delta < 0) lo = mid; else hi = mid;
  }
  const end = shift(hi);
  if (!end) return { ok: false, reason: 'wall_time_unresolvable' };
  return {
    ok: true, ms: hi, sec: Math.round(hi / 1000), iso: new Date(hi).toISOString(),
    offsetSeconds: end.o,
    gap: true,
    ambiguous: false,
    shiftedByMinutes: Math.round(end.delta / 60000)
  };
}

/** Human label of a local wall-clock instant, e.g. "08:00 Europe/London (GMT+1)". */
export function describeWallTime(timeZone, { hour = 0, minute = 0 } = {}, referenceMs = Date.UTC(2026, 2, 1)) {
  const year = new Date(referenceMs).getUTCFullYear();
  const resolved = utcFromWallTime(timeZone, { year, month: 3, day: 1, hour, minute });
  const label = resolved.ok ? resolved.offsetSeconds : tzOffsetSeconds(timeZone, referenceMs);
  const hh = String(Math.floor(hour)).padStart(2, '0');
  const mm = String(Math.round((hour % 1) * 60)).padStart(2, '0');
  const off = label === null ? '?' : (label >= 0 ? '+' : '-') + String(Math.floor(Math.abs(label) / 3600)).padStart(2, '0') + ':' + String(Math.floor((Math.abs(label) % 3600) / 60)).padStart(2, '0');
  return hh + ':' + mm + ' ' + timeZone + ' (UTC' + off + ')';
}
