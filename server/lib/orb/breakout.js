/* ================================================================
 * ORB — Breakout, False-Breakout and Retest analysis (pure).
 *
 * Three separate event families, never merged into one label:
 *
 *  BREAKOUT        a candle CLOSE beyond ORH / ORL  → confirmed
 *                  a candle WICK beyond the level that closes back inside
 *                  → WICK_BREACH only, never a confirmed breakout.
 *  FALSE_BREAKOUT  price leaves the range and comes back inside. Recorded
 *                  with the rejection candle and the time to re-entry.
 *                  A failed breakout is NOT promoted to a reversal here —
 *                  `reversalImplied` stays false unless the opposite
 *                  boundary is also closed through.
 *  RETEST          whether price returns to the BROKEN boundary, and how
 *                  that return is resolved:
 *                    RETEST_ACCEPTED    returned to the level and closed
 *                                       back on the breakout side (the old
 *                                       boundary now holds as support /
 *                                       resistance) → continuation.
 *                    RETEST_REJECTED    returned to the level and closed
 *                                       back INSIDE the range → the break
 *                                       failed; flagged, not a reversal.
 *                    RETEST_FAILED      price also closed through the
 *                                       OPPOSITE boundary → structure
 *                                       flipped against the breakout.
 *                    NO_RETEST_OBSERVED the broken level was never
 *                                       revisited within tolerance.
 *
 * Everything is evaluated candle-by-candle using only candles closed at
 * or before the evaluation index — no look-ahead.
 * ================================================================ */

import { atr as atrFn } from '../indicators.js';

export const BREAKOUT_ENGINE_VERSION = 'orb-breakout-v1';

const round = (v, dp = 6) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);

export const BREAKOUT_DEFAULTS = Object.freeze({
  /* Confirmation method — Part D tests these against each other:
     'CLOSE' a candle must CLOSE beyond the boundary (default, strictest)
     'WICK'  a trade beyond the boundary counts (aggressive; produces more
             events and more false breakouts — reported as such) */
  confirmMethod: 'CLOSE',
  closeConfirm: true,        /* legacy alias: false === confirmMethod 'WICK' */
  minCloseAtr: 0.05,         /* how far beyond the level the close must finish, in ATR */
  retestTolAtr: 0.25,        /* within this many ATR of the broken level counts as a retest */
  maxRetestBars: 24,         /* retest window; beyond it the setup is simply unresolved */
  rejectionWickRatio: 0.5,   /* wick share of the bar that makes it a rejection candle */
  volumeRatioMin: 1.2,       /* breakout-candle volume vs the range's average bar volume */
  failureLookback: 4         /* a breach is "returned inside" within this many candles */
});

/** Normalise the two ways a caller may express the confirmation rule. */
export function resolveConfirmMethod(cfg) {
  if (cfg.confirmMethod === 'WICK' || cfg.confirmMethod === 'CLOSE') return cfg.confirmMethod;
  return cfg.closeConfirm === false ? 'WICK' : 'CLOSE';
}

/** True when every candle in the range carries usable, positive volume. */
function rangeAverageVolume(range) {
  const bars = Array.isArray(range.barTimes) && Array.isArray(range.volumes) ? range.volumes : null;
  if (bars) { const v = bars.filter((x) => Number.isFinite(x) && x > 0); return v.length === bars.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }
  return Number.isFinite(range.volume) && range.volume > 0 && Number.isFinite(range.bars) && range.bars > 0 ? range.volume / range.bars : null;
}

/**
 * Walk the candles that follow an opening range and classify every event.
 *
 * @param {object} o
 * @param {object[]} o.candles  closed ascending candles
 * @param {object}   o.range    a COMPLETE result from computeOpeningRange
 * @param {number}   [o.untilIndex] stop at this index (walk-forward safe)
 * @param {object}   [o.config]
 */
export function analyzeBreakouts(o) {
  /* Resolve the confirmation method from the CALLER's config, not from the
     defaults-merged one: BREAKOUT_DEFAULTS always carries confirmMethod
     'CLOSE', which would silently override a legacy `closeConfirm: false`
     (the documented WICK alias) whenever it is merged first. An explicit
     confirmMethod wins; otherwise an explicitly supplied closeConfirm is
     honoured; otherwise the CLOSE default applies. */
  const userCfg = (o && o.config) || {};
  const method = resolveConfirmMethod({
    confirmMethod: userCfg.confirmMethod,
    closeConfirm: Object.hasOwn(userCfg, 'closeConfirm') ? userCfg.closeConfirm : undefined
  });
  const cfg = Object.assign({}, BREAKOUT_DEFAULTS, userCfg, { confirmMethod: method, closeConfirm: method === 'CLOSE' });
  const candles = Array.isArray(o.candles) ? o.candles : [];
  const range = o.range || {};
  const empty = {
    engineVersion: BREAKOUT_ENGINE_VERSION,
    confirmMethod: method,
    validData: !!range.valid,
    reason: range.valid ? null : range.reason || 'no_range',
    breakouts: [], repeatedBreakouts: [], wickBreaches: [], falseBreakouts: [], retests: [], reentries: [],
    currentBias: null, counts: { confirmed: 0, wickOnly: 0, failed: 0, retested: 0, repeated: 0 }
  };
  if (!range.valid || !Number.isFinite(range.high) || !Number.isFinite(range.low)) return empty;

  const orh = range.high, orl = range.low, mid = Number.isFinite(range.midpoint) ? range.midpoint : (orh + orl) / 2;
  const width = orh - orl;
  const end = Number.isFinite(range.endSec) ? range.endSec : (Number.isFinite(range.anchorSec) ? range.anchorSec + range.durationMinutes * 60 : null);
  if (!Number.isFinite(end)) return Object.assign(empty, { reason: 'range_end_unknown' });

  const atrRef = Number.isFinite(o.atr) && o.atr > 0 ? o.atr : (atrFn(candles.slice(0, Math.max(15, Math.min(candles.length, 60))), 14) || (width > 0 ? width : null));
  if (!(atrRef > 0)) return Object.assign(empty, { reason: 'no_atr_reference' });

  const startIndex = candles.findIndex((c) => c.time >= end);
  if (startIndex < 0) return Object.assign(empty, { reason: 'no_candles_after_range' });
  const stop = Number.isFinite(o.untilIndex) ? Math.min(o.untilIndex, candles.length - 1) : candles.length - 1;

  const avgRangeBarVolume = rangeAverageVolume(range);
  const breakouts = [], repeatedBreakouts = [], wickBreaches = [], falseBreakouts = [], reentries = [];
  let pending = []; /* breaches not yet resolved */

  const margin = cfg.minCloseAtr * atrRef;
  for (let i = startIndex; i <= stop; i++) {
    const c = candles[i];
    /* CLOSE: the candle must finish beyond the boundary.
       WICK:  a trade beyond the boundary is enough (looser, more events). */
    const aboveClose = method === 'WICK' ? c.high > orh + margin : c.close > orh + margin;
    const belowClose = method === 'WICK' ? c.low < orl - margin : c.close < orl - margin;
    const wickAbove = c.high > orh;
    const wickBelow = c.low < orl;
    const body = Math.abs(c.close - c.open);
    const span = c.high - c.low;
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;

    /* --- resolved breaches first: price has come back inside the range --- */
    pending = pending.filter((p) => {
      const backInside = p.side === 'UP' ? c.close <= orh - cfg.minCloseAtr * atrRef : c.close >= orl + cfg.minCloseAtr * atrRef;
      if (!backInside) return true;
      const bars = i - p.index;
      if (bars > cfg.failureLookback && p.kind === 'WICK') return false; /* wick pokes are momentary, not tracked as failures */
      if (bars > cfg.maxRetestBars) return false; /* too old to describe the current range */
      const rejection = p.side === 'UP'
        ? span > 0 && upperWick / span >= cfg.rejectionWickRatio
        : span > 0 && lowerWick / span >= cfg.rejectionWickRatio;
      falseBreakouts.push({
        id: 'FB-' + p.kind + '-' + p.side + '-' + p.time,
        kind: p.kind,                       /* WICK | CLOSE */
        side: p.side,                       /* UP | DOWN */
        level: p.level,
        breachedAt: p.time,
        breachedPrice: p.extreme,
        returnedInsideAt: c.time,
        returnedInsideClose: round(c.close),
        barsOutside: bars,
        durationSec: c.time - p.time,
        rejectionCandle: rejection,
        /* A failed breakout is a failed breakout. Only a close through the
           OPPOSITE boundary makes it a reversal, recorded separately. */
        reversalImplied: p.kind === 'CLOSE' && (p.side === 'UP' ? c.close < orl - cfg.minCloseAtr * atrRef : c.close > orh + cfg.minCloseAtr * atrRef),
        evidence: (p.kind === 'WICK' ? 'Wick-only breach' : 'Closing breach') + ' ' + (p.side === 'UP' ? 'above ORH ' : 'below ORL ') + round(p.level) +
          ' to ' + round(p.extreme) + ', closed back ' + (p.side === 'UP' ? 'below' : 'above') + ' the boundary at ' + round(c.close) +
          ' after ' + bars + ' candle(s)' + (rejection ? ', with a rejection wick' : '') + '.'
      });
      return false;
    });

    /* --- range re-entry: a confirmed breakout closing back inside --- */
    for (const b of breakouts) {
      if (b.reentered) continue;
      const back = b.direction === 'BULLISH' ? c.close < orh - cfg.minCloseAtr * atrRef : c.close > orl + cfg.minCloseAtr * atrRef;
      if (!back) continue;
      b.reentered = true;
      b.reenteredAt = c.time;
      b.reenteredClose = round(c.close);
      b.barsHeldOutside = i - b.index;
      const reentry = {
        id: 'RE-' + b.direction + '-' + c.time,
        breakoutId: b.id,
        direction: b.direction,
        level: b.level,
        at: c.time,
        close: round(c.close),
        barsHeldOutside: i - b.index,
        evidence: 'The ' + b.direction.toLowerCase() + ' breakout beyond ' + round(b.level) + ' did not hold: a candle closed back inside the range at ' + round(c.close) + '.'
      };
      reentries.push(reentry);
      /* A confirmed breakout that comes back inside IS a false breakout of
         the range. It is filed in both lists so the counts stay readable,
         and it is still not promoted to a reversal. */
      falseBreakouts.push({
        id: 'FB-CONFIRMED_REENTRY-' + b.direction + '-' + c.time,
        kind: 'CONFIRMED_REENTRY',
        side: b.direction === 'BULLISH' ? 'UP' : 'DOWN',
        level: b.level,
        breachedAt: b.time,
        breachedPrice: round(b.close),
        returnedInsideAt: c.time,
        returnedInsideClose: round(c.close),
        barsOutside: i - b.index,
        durationSec: c.time - b.time,
        breakoutId: b.id,
        rejectionCandle: true,
        reversalImplied: b.direction === 'BULLISH' ? c.close < orl - margin : c.close > orh + margin,
        evidence: reentry.evidence
      });
    }

    /* --- confirmed breakout, gated on the RESOLVED method (never on the
       raw legacy flag): CLOSE needs a close beyond the margin; WICK needs
       any trade beyond the boundary. (Previously this checked
       `cfg.closeConfirm`, so confirmMethod 'WICK' with the legacy
       closeConfirm:false lost deep wicks entirely — they failed this gate
       AND the wick-breach guard below, which is keyed to the same
       method-resolved variables.) --- */
    const aboveCloseC = c.close > orh + margin;
    const belowCloseC = c.close < orl - margin;
    if (method === 'CLOSE' ? (aboveCloseC || belowCloseC) : (wickAbove || wickBelow)) {
      const direction = (method === 'CLOSE' ? aboveCloseC : wickAbove) ? 'BULLISH' : 'BEARISH';
      const level = direction === 'BULLISH' ? orh : orl;
      const extreme = direction === 'BULLISH' ? c.high : c.low;
      /* distance is measured to the confirming evidence: the close for a
         CLOSE confirmation, the penetrating extreme for a WICK one. */
      const distance = method === 'CLOSE' ? Math.abs(c.close - level) : Math.abs(extreme - level);
      const volumeRatio = avgRangeBarVolume && Number.isFinite(c.volume) && c.volume > 0 ? c.volume / avgRangeBarVolume : null;
      const record = {
        id: 'BRK-' + direction + '-' + c.time,
        engineVersion: BREAKOUT_ENGINE_VERSION,
        symbol: o.symbol || null,
        confirmMethod: method,
        direction,
        level: round(level),
        index: i,
        time: c.time,
        iso: new Date(c.time * 1000).toISOString(),
        open: round(c.open), high: round(c.high), low: round(c.low), close: round(c.close),
        distance: round(distance),
        distanceAtr: round(distance / atrRef, 3),
        distancePct: orh > 0 ? round((distance / orh) * 100, 4) : null,
        /* signed by the RESOLVED direction, so a WICK confirmation can
           never invert the strength of the breakout it confirms */
        atrAdjustedStrength: round(((c.close - c.open) / atrRef) * (direction === 'BULLISH' ? 1 : -1), 3),
        bodyAtr: span > 0 ? round(body / atrRef, 3) : null,
        closePosition: span > 0 ? round((c.close - c.low) / span, 3) : null,
        volume: Number.isFinite(c.volume) ? c.volume : null,
        volumeRatio,
        volumeReliable: volumeRatio !== null,
        barsFromRangeEnd: i - startIndex,
        durationSec: i > startIndex ? c.time - candles[startIndex].time : 0,
        confirmed: true,
        reentered: false,
        evidence: method === 'CLOSE'
          ? 'Candle closed ' + (direction === 'BULLISH' ? 'above' : 'below') + ' the ' + range.durationMinutes + '-minute ' + (direction === 'BULLISH' ? 'ORH' : 'ORL') + ' ' + round(level) +
            ' at ' + round(c.close) + ' (' + round(distance / atrRef, 2) + ' ATR beyond it' +
            (volumeRatio !== null ? ', volume ' + round(volumeRatio, 2) + '\u00d7 the range average' : ', volume unavailable on this feed') + ').'
          : 'Candle traded beyond the ' + range.durationMinutes + '-minute ' + (direction === 'BULLISH' ? 'ORH' : 'ORL') + ' ' + round(level) +
            ' to ' + round(extreme) + ' (' + round(distance / atrRef, 2) + ' ATR penetration) and closed at ' + round(c.close) +
            ' — wick confirmation (' + method + '), not a closing confirmation' +
            (volumeRatio !== null ? ', volume ' + round(volumeRatio, 2) + '\u00d7 the range average' : ', volume unavailable on this feed') + ').'
      };
      const primary = breakouts.find((b) => b.direction === direction);
      if (!primary) {
        breakouts.push(record);
      } else {
        /* Repeated same-direction confirmation: preserved as evidence, never
           silently dropped, never promoted over the primary breakout, and
           never filed as a false breakout or re-entry. */
        record.repeated = true;
        record.primaryBreakoutId = primary.id;
        repeatedBreakouts.push(record);
      }
    } else if ((wickAbove || wickBelow) && !aboveClose && !belowClose) {
      for (const side of [['UP', wickAbove, orh, c.high], ['DOWN', wickBelow, orl, c.low]]) {
        const [dir, ok, level, extreme] = side;
        if (!ok) continue;
        if (!pending.some((p) => p.side === dir && p.kind === 'WICK' && i - p.index <= 1)) {
          wickBreaches.push({
            id: 'WICK-' + dir + '-' + c.time,
            kind: 'WICK', side: dir, level: round(level), time: c.time, index: i,
            extreme: round(extreme),
            penetration: round(dir === 'UP' ? extreme - level : level - extreme),
            penetrationAtr: round((dir === 'UP' ? extreme - level : level - extreme) / atrRef, 3),
            close: round(c.close),
            closedInside: true,
            confirmedBreakout: false,
            evidence: 'Wick reached ' + round(extreme) + ' past the ' + (dir === 'UP' ? 'ORH' : 'ORL') + ' ' + round(level) + ' but the candle closed back inside at ' + round(c.close) + ': an unconfirmed breach, not a breakout.'
          });
          pending.push({ kind: 'WICK', side: dir, level, time: c.time, index: i, extreme });
        }
      }
    }

    /* a closing breach that is not beyond the margin is still tracked as an
       unresolved breach for the false-breakout detector */
    if (method === 'CLOSE') {
      if (c.close > orh && !aboveClose && !pending.some((p) => p.kind === 'CLOSE' && p.side === 'UP')) pending.push({ kind: 'CLOSE', side: 'UP', level: orh, time: c.time, index: i, extreme: c.high });
      if (c.close < orl && !belowClose && !pending.some((p) => p.kind === 'CLOSE' && p.side === 'DOWN')) pending.push({ kind: 'CLOSE', side: 'DOWN', level: orl, time: c.time, index: i, extreme: c.low });
    }
  }
  void pending;

  /* ---------------- retest analysis (one per confirmed breakout) -------- */
  const retests = [];
  for (const b of breakouts) {
    const level = b.level;
    const tol = cfg.retestTolAtr * atrRef;
    const startIdx = b.index + 1;
    let outcome = 'NO_RETEST_OBSERVED', firstTouch = null, acceptance = null, structural = null, failure = null, rejected = null;
    for (let i = startIdx; i <= stop && i - startIdx <= cfg.maxRetestBars; i++) {
      const c = candles[i];
      const touched = b.direction === 'BULLISH' ? c.low <= level + tol : c.high >= level - tol;
      if (!touched) continue;
      if (!firstTouch) firstTouch = { index: i, time: c.time, price: b.direction === 'BULLISH' ? round(c.low) : round(c.high) };
      const closedBeyond = b.direction === 'BULLISH' ? c.close > level : c.close < level;
      const closedInside = b.direction === 'BULLISH' ? c.close < level : c.close > level;
      if (closedBeyond) { acceptance = { index: i, time: c.time, close: round(c.close) }; break; }
      if (closedInside) {
        const opposite = b.direction === 'BULLISH' ? c.close < orl : c.close > orh;
        if (opposite) { failure = { index: i, time: c.time, close: round(c.close), oppositeBoundary: b.direction === 'BULLISH' ? round(orl) : round(orh) }; break; }
        /* the break was lost but structure has not flipped yet — keep scanning
           so a later close through the opposite boundary is still seen. A
           rejected retest and a failed retest are different events. */
        if (!rejected) rejected = { index: i, time: c.time, close: round(c.close) };
      }
    }
    if (failure) outcome = 'RETEST_FAILED';
    else if (acceptance) outcome = 'RETEST_ACCEPTED';
    else if (rejected) outcome = 'RETEST_REJECTED';
    else if (firstTouch) outcome = 'RETEST_REJECTED';
    else outcome = 'NO_RETEST_OBSERVED';
    if (firstTouch) {
      const held = outcome === 'RETEST_ACCEPTED';
      structural = {
        higherLow: held && b.direction === 'BULLISH' ? firstTouch.price > orl : null,
        lowerHigh: held && b.direction === 'BEARISH' ? firstTouch.price < orh : null,
        summary: held
          ? 'The retest produced a ' + (b.direction === 'BULLISH' ? 'higher low above the ORH' : 'lower high below the ORL') + ', confirming the level flipped.'
          : 'The retest did not produce a structure confirmation on the breakout side.'
      };
    }
    const record = {
      id: 'RT-' + b.direction + '-' + (firstTouch ? firstTouch.time : 'none'),
      breakoutId: b.id,
      direction: b.direction,
      originalBreakoutLevel: round(level),
      originalBreakoutTime: b.time,
      firstTouchTime: firstTouch ? firstTouch.time : null,
      retestPrice: firstTouch ? firstTouch.price : null,
      acceptanceClose: acceptance ? acceptance.close : null,
      acceptanceTime: acceptance ? acceptance.time : null,
      rejectionClose: outcome === 'RETEST_REJECTED' ? (firstTouch ? firstTouch.price : null) : null,
      failureClose: failure ? failure.close : null,
      failureTime: failure ? failure.time : null,
      outcome,
      barsAfterBreakout: firstTouch ? firstTouch.index - b.index : null,
      retestValidity: acceptance ? 'VALID' : failure ? 'INVALID' : rejected ? 'INVALID' : firstTouch ? 'UNRESOLVED' : 'NOT_OBSERVED',
      rejection: rejected ? { close: rejected.close, time: rejected.time } : null,
      structuralConfirmation: structural,
      evidence: firstTouch
        ? outcome === 'RETEST_ACCEPTED'
          ? 'Price returned to the broken ' + (b.direction === 'BULLISH' ? 'ORH' : 'ORL') + ' ' + round(level) + ' (low ' + firstTouch.price + ' at ' + new Date(firstTouch.time * 1000).toISOString().slice(0, 16) + 'Z) and closed back beyond it at ' + acceptance.close + ': acceptance.'
          : outcome === 'RETEST_FAILED'
            ? 'The retest of ' + round(level) + ' lost the range entirely, closing through the opposite boundary at ' + failure.close + '.'
            : 'Price revisited the broken ' + round(level) + ' and closed back inside the range; the breakout was rejected.'
        : 'Price never returned within ' + round(tol) + ' of the broken level ' + round(level) + ' in the following ' + cfg.maxRetestBars + ' candles.'
    };
    retests.push(record);
    b.retest = record.outcome;
  }

  const bull = breakouts.filter((b) => b.direction === 'BULLISH').length;
  const bear = breakouts.filter((b) => b.direction === 'BEARISH').length;
  return {
    engineVersion: BREAKOUT_ENGINE_VERSION,
    confirmMethod: method,
    validData: true,
    reason: null,
    rangeRef: { high: round(orh), low: round(orl), mid: round(mid), width: round(width), durationMinutes: range.durationMinutes, endSec: end },
    atrReference: round(atrRef),
    breakouts, repeatedBreakouts, wickBreaches, falseBreakouts, reentries, retests,
    /* "not every failure is a reversal": only the subset of failed breaks that
       also closed through the opposite boundary is listed here. A consumer who
       wants to count reversals must use this, never `falseBreakouts.length`. */
    reversalEvidence: falseBreakouts.filter((f) => f.reversalImplied === true).map((f) => ({
      id: f.id, breakoutId: f.breakoutId || null, side: f.side, level: f.level,
      breachedAt: f.breachedAt, oppositeClose: f.returnedInsideClose,
      detail: 'Failed ' + (f.side === 'UP' ? 'upside' : 'downside') + ' break at ' + f.level +
        ' was followed by a close through the opposite boundary (' + f.returnedInsideClose + '): reversal evidence, recorded separately from the failure itself.'
    })),
    counts: {
      confirmed: breakouts.length,
      repeated: repeatedBreakouts.length,
      wickOnly: wickBreaches.length,
      failed: falseBreakouts.length,
      reversals: falseBreakouts.filter((f) => f.reversalImplied === true).length,
      retested: retests.filter((r) => r.outcome !== 'NO_RETEST_OBSERVED').length
    },
    currentBias: breakouts.length === 0 ? null : (bull > bear ? 'BULLISH' : bear > bull ? 'BEARISH' : 'CONFLICTING'),
    config: cfg
  };
}
