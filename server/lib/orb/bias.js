/* ================================================================
 * ORB — Daily Bias Engine (pure).
 *
 * Weighs, on CLOSED daily / higher-timeframe candles only:
 *   previous daily candle, higher-timeframe structure, daily trend,
 *   EMA 50 / EMA 200, RSI(14), MACD(12,26,9), ATR(14), previous day
 *   high / low, and relevant economic-calendar events handed in by the
 *   caller (this module never fetches news of its own).
 *
 * Output is BULLISH | BEARISH | NEUTRAL plus the supporting reasons,
 * each with the value that produced it.
 *
 * HARD RULE, encoded in `canOverrideConfirmedEvidence: false`:
 *   a bias is context. It may NEVER veto or reverse confirmed
 *   market evidence. Consumers must keep `contradictions` visible.
 *
 * All indicator maths is imported from server/lib/indicators.js —
 * nothing here recomputes ATR, EMA, RSI or MACD.
 * ================================================================ */

import { emaSeries, rsi as rsiFn, macd as macdFn, atr as atrFn, findLevels } from '../indicators.js';
import { swingLevels } from '../indicators.ext.js';

export const BIAS_ENGINE_VERSION = 'orb-daily-bias-v1';

export const BIAS_DEFAULTS = Object.freeze({
  emaFast: 50,
  emaSlow: 200,
  rsiPeriod: 14,
  rsiBullFloor: 50,
  rsiBearCeiling: 50,
  atrPeriod: 14,
  minDailyCandles: 200,      /* a real 50/200 read needs the history */
  newsWindowHours: 12,       /* events considered "relevant" to today */
  weight: { trend: 3, structure: 2, previousDay: 2, momentum: 2, macd: 2, atr: 1, news: 1 }
});

const round = (v, dp = 5) => (Number.isFinite(v) ? Number(v.toFixed(dp)) : null);
const CLOSED = true;

/**
 * @param {object} o
 * @param {object[]} o.daily      closed DAILY candles ascending {time,open,high,low,close}
 * @param {object[]} [o.htf]      closed higher-timeframe candles (4H/1H) for structure
 * @param {object[]} [o.newsEvents] [{ time|iso, symbol, impact:'HIGH'|'MODERATE'|'LOW',
 *                                    direction?, label, currency }]
 * @param {number}   [o.nowSec]
 * @param {object}   [o.config]
 */
export function computeDailyBias(o) {
  const cfg = Object.assign({}, BIAS_DEFAULTS, o.config || {});
  const daily = (Array.isArray(o.daily) ? o.daily : []).filter((c) => c && [c.time, c.open, c.high, c.low, c.close].every(Number.isFinite) && c.high >= c.low);
  const htf = Array.isArray(o.htf) ? o.htf : [];
  const nowSec = Number.isFinite(o.nowSec) ? o.nowSec : (daily.length ? daily[daily.length - 1].time : null);
  const reasons = [];
  const unavailable = [];
  const score = { bull: 0, bear: 0, max: 0 };
  const add = (factor, direction, weight, value, detail) => {
    reasons.push({ factor, direction, weight, value: value === null || value === undefined ? null : value, detail });
    if (direction === 'BULLISH') score.bull += weight;
    else if (direction === 'BEARISH') score.bear += weight;
  };

  const closes = daily.map((c) => c.close);
  if (daily.length < cfg.minDailyCandles) {
    unavailable.push({ factor: 'history', detail: 'Only ' + daily.length + ' closed daily candles; the EMA ' + cfg.emaSlow + ' reference needs ' + cfg.minDailyCandles + '. Bias is withheld rather than estimated.' });
  }

  /* ---- 1) daily trend: EMA50 vs EMA200 and price vs both ---- */
  const fast = emaSeries(closes, cfg.emaFast);
  const slow = emaSeries(closes, cfg.emaSlow);
  const last = daily[daily.length - 1];
  let emaFastV = null, emaSlowV = null;
  if (fast && slow && last) {
    emaFastV = fast[fast.length - 1];
    emaSlowV = slow[slow.length - 1];
    const above = last.close > emaFastV && emaFastV > emaSlowV;
    const below = last.close < emaFastV && emaFastV < emaSlowV;
    add('daily_trend', above ? 'BULLISH' : below ? 'BEARISH' : 'NEUTRAL', cfg.weight.trend,
      { emaFast: round(emaFastV), emaSlow: round(emaSlowV), close: round(last.close), spread: round(emaFastV - emaSlowV) },
      above ? 'Close is above EMA' + cfg.emaFast + ', and EMA' + cfg.emaFast + ' is above EMA' + cfg.emaSlow + ' (golden alignment).'
        : below ? 'Close is below EMA' + cfg.emaFast + ', and EMA' + cfg.emaFast + ' is below EMA' + cfg.emaSlow + ' (death alignment).'
          : 'EMA and price are not cleanly stacked; the daily trend is mixed.'
    );
    /* slope of the fast EMA over 5 sessions */
    const slope = fast[fast.length - 1] - fast[Math.max(0, fast.length - 6)];
    add('ema50_slope', slope > 0 ? 'BULLISH' : slope < 0 ? 'BEARISH' : 'NEUTRAL', cfg.weight.atr, { slope: round(slope) },
      'EMA' + cfg.emaFast + ' moved ' + round(slope) + ' over the last 5 sessions.');
  } else {
    unavailable.push({ factor: 'daily_trend', detail: 'EMA ' + cfg.emaFast + '/' + cfg.emaSlow + ' could not be computed on the supplied daily history.' });
  }

  /* ---- 2) previous daily candle ---- */
  const prevDay = daily.length >= 2 ? daily[daily.length - 2] : null;
  if (prevDay) {
    const body = prevDay.close - prevDay.open;
    const range = prevDay.high - prevDay.low || 1;
    const closePos = (prevDay.close - prevDay.low) / range;
    const dir = body > 0 && closePos > 0.6 ? 'BULLISH' : body < 0 && closePos < 0.4 ? 'BEARISH' : 'NEUTRAL';
    add('previous_daily_candle', dir, cfg.weight.previousDay, { open: round(prevDay.open), high: round(prevDay.high), low: round(prevDay.low), close: round(prevDay.close), closePosition: round(closePos, 3) },
      dir === 'NEUTRAL' ? 'The previous daily candle closed near its middle: no directional information.'
        : 'The previous daily candle ' + (dir === 'BULLISH' ? 'closed in the upper' : 'closed in the lower') + ' part of its range (' + round(closePos * 100, 1) + '%).');
  } else unavailable.push({ factor: 'previous_daily_candle', detail: 'No previous completed daily candle available.' });

  /* ---- 3) higher-timeframe structure (HH/HL vs LH/LL on the HTF series) ---- */
  let htfState = 'UNKNOWN';
  if (htf.length >= 12) {
    const highs = [], lows = [];
    for (let i = 2; i < htf.length - 2; i++) {
      const c = htf[i];
      if (c.high > htf[i - 1].high && c.high > htf[i - 2].high && c.high >= htf[i + 1].high && c.high >= htf[i + 2].high) highs.push(c.high);
      if (c.low < htf[i - 1].low && c.low < htf[i - 2].low && c.low <= htf[i + 1].low && c.low <= htf[i + 2].low) lows.push(c.low);
    }
    if (highs.length >= 2 && lows.length >= 2) {
      const hh = highs[highs.length - 1] > highs[highs.length - 2];
      const hl = lows[lows.length - 1] > lows[lows.length - 2];
      const lh = highs[highs.length - 1] < highs[highs.length - 2];
      const ll = lows[lows.length - 1] < lows[lows.length - 2];
      htfState = hh && hl ? 'BULLISH' : lh && ll ? 'BEARISH' : 'RANGING';
    } else htfState = 'INSUFFICIENT';
    add('htf_structure', htfState === 'BULLISH' ? 'BULLISH' : htfState === 'BEARISH' ? 'BEARISH' : 'NEUTRAL', cfg.weight.structure, { state: htfState, swings: { highs: highs.length, lows: lows.length } },
      htfState === 'BULLISH' ? 'Higher-timeframe swings are printing higher highs and higher lows.'
        : htfState === 'BEARISH' ? 'Higher-timeframe swings are printing lower highs and lower lows.'
          : 'Higher-timeframe swings are not sequenced; structure gives no direction.');
  } else unavailable.push({ factor: 'htf_structure', detail: 'No higher-timeframe candle series supplied (need at least 12 closed candles).' });

  /* ---- 4) RSI(14) on the daily series ---- */
  const rsiV = rsiFn(closes, cfg.rsiPeriod);
  if (rsiV !== null) {
    const dir = rsiV >= 55 ? 'BULLISH' : rsiV <= 45 ? 'BEARISH' : 'NEUTRAL';
    add('daily_rsi', dir, cfg.weight.momentum, { rsi: round(rsiV, 2) },
      dir === 'NEUTRAL' ? 'RSI(' + cfg.rsiPeriod + ') is in the 45\u201355 no-decision band.' : 'RSI(' + cfg.rsiPeriod + ') is ' + round(rsiV, 1) + (dir === 'BULLISH' ? ', above the midline.' : ', below the midline.') + (rsiV > 70 || rsiV < 30 ? ' Note: this is an over-extension, not a fresh entry reason.' : '')
    );
  } else unavailable.push({ factor: 'daily_rsi', detail: 'RSI needs ' + (cfg.rsiPeriod + 1) + ' closes; only ' + closes.length + ' are available.' });

  /* ---- 5) MACD(12,26,9) on the daily series ---- */
  const macdV = macdFn(closes);
  if (macdV) {
    const dir = macdV.histogram > 0 ? 'BULLISH' : macdV.histogram < 0 ? 'BEARISH' : 'NEUTRAL';
    add('daily_macd', dir, cfg.weight.macd, { line: round(macdV.line), signal: round(macdV.signal), histogram: round(macdV.histogram) },
      'MACD histogram is ' + round(macdV.histogram) + ' (' + (dir === 'BULLISH' ? 'bullish momentum' : dir === 'BEARISH' ? 'bearish momentum' : 'flat') + ').');
  } else unavailable.push({ factor: 'daily_macd', detail: 'MACD needs at least 34 closes; not enough daily history.' });

  /* ---- 6) ATR context + previous day high / low ---- */
  const atrV = atrFn(daily, cfg.atrPeriod);
  const sw = prevDay ? { pdh: prevDay.high, pdl: prevDay.low } : swingLevels(daily.slice(0, -1), 20);
  if (atrV && last && prevDay) {
    const expansion = (last.high - last.low) / atrV;
    add('volatility_context', 'NEUTRAL', 0, { atr: round(atrV), lastBarAtrMultiple: round(expansion, 2) },
      'ATR(' + cfg.atrPeriod + ') is ' + round(atrV) + '; the newest daily bar spans ' + round(expansion, 2) + ' ATR. Volatility context carries no direction of its own.');
    const abovePdh = last.close > prevDay.high, belowPdl = last.close < prevDay.low;
    add('previous_day_levels', abovePdh ? 'BULLISH' : belowPdl ? 'BEARISH' : 'NEUTRAL', cfg.weight.previousDay,
      { previousDayHigh: round(sw.pdh !== undefined ? sw.pdh : prevDay.high), previousDayLow: round(sw.pdl !== undefined ? sw.pdl : prevDay.low), close: round(last.close) },
      abovePdh ? 'The newest closed daily candle finished above the previous day high.'
        : belowPdl ? 'The newest closed daily candle finished below the previous day low.'
          : 'Price is still contained by the previous day range.');
  } else unavailable.push({ factor: 'volatility_context', detail: 'ATR or a previous completed daily candle is missing.' });

  /* ---- 7) economic calendar (caller-supplied, never fetched) ---- */
  const events = Array.isArray(o.newsEvents) ? o.newsEvents : [];
  const relevant = events.filter((e) => {
    const t = Number(e && (e.time || (e.iso ? Date.parse(e.iso) / 1000 : NaN)));
    if (!Number.isFinite(t) || !Number.isFinite(nowSec)) return false;
    const aheadHours = (t - nowSec) / 3600;
    return aheadHours <= cfg.newsWindowHours && aheadHours >= -cfg.newsWindowHours;
  });
  if (!events.length) {
    unavailable.push({ factor: 'economic_calendar', detail: 'No calendar was supplied to this analysis, so event risk is unknown, not absent.' });
  } else {
    const highImpact = relevant.filter((e) => String(e.impact || '').toUpperCase() === 'HIGH');
    const net = relevant.reduce((s, e) => s + (e.direction === 'BULLISH' ? 1 : e.direction === 'BEARISH' ? -1 : 0) * (String(e.impact || '').toUpperCase() === 'HIGH' ? 2 : 1), 0);
    add('economic_calendar', highImpact.length && nowSec && relevant.some((e) => Number(e.time) > nowSec) ? 'NEUTRAL' : net > 0 ? 'BULLISH' : net < 0 ? 'BEARISH' : 'NEUTRAL', cfg.weight.news,
      { events: relevant.length, highImpact: highImpact.length, labels: relevant.slice(0, 4).map((e) => e.label || e.currency || 'event') },
      highImpact.length
        ? relevant.length + ' calendar event(s) near today, ' + highImpact.length + ' high-impact. Event risk caps conviction; it does not set direction.'
        : relevant.length ? relevant.length + ' lower-impact event(s) near today.' : 'No calendar event inside the ' + cfg.newsWindowHours + 'h window.'
    );
  }

  /* ---- verdict ---- */
  const levels = findLevels(daily, Math.min(daily.length, 60), 3);
  score.max = Object.values(cfg.weight).reduce((a, b) => a + b, 0) + 1;
  const net = score.bull - score.bear;
  const coverage = Math.round(((score.bull + score.bear) / Math.max(1, score.max)) * 100);
  const evaluated = reasons.filter((r) => r.direction !== 'NEUTRAL' || r.weight > 0);
  /* Only rows that actually carry a direction may support a bias, and at least
     one of them must be an indicator-derived factor (trend, momentum, MACD or
     HTF structure). Candle shape, key levels and calendar risk alone cannot
     produce BULLISH/BEARISH — that would be a guess dressed as context. */
  const CORE = ['daily_trend', 'daily_rsi', 'daily_macd', 'htf_structure'];
  const directional = reasons.filter((r) => r.direction === 'BULLISH' || r.direction === 'BEARISH');
  const corePresent = directional.some((r) => CORE.includes(r.factor));
  const enoughEvidence = directional.length >= 2 && corePresent;
  let bias = 'NEUTRAL';
  if (enoughEvidence) {
    if (net >= 2) bias = 'BULLISH';
    else if (net <= -2) bias = 'BEARISH';
  }
  const insufficientReason = !enoughEvidence
    ? (directional.length < 2
      ? 'Fewer than two factors carry a direction on the supplied history.'
      : 'No indicator-derived factor (EMA trend, RSI, MACD or HTF structure) could be computed from the supplied history.')
    : null;
  const conflictingHtf = (htfState === 'BULLISH' && bias === 'BEARISH') || (htfState === 'BEARISH' && bias === 'BULLISH');

  return {
    engineVersion: BIAS_ENGINE_VERSION,
    closedCandlesOnly: CLOSED,
    status: enoughEvidence ? 'OK' : 'INSUFFICIENT_EVIDENCE',
    insufficientReason,
    directionalFactors: directional.map((r) => r.factor),
    symbol: o.symbol || null,
    asOf: nowSec,
    bias,
    netScore: net,
    bullScore: score.bull,
    bearScore: score.bear,
    coverage,
    confidence: Math.min(90, Math.round((Math.abs(net) / Math.max(1, score.bull + score.bear)) * 100 * (evaluated.length >= 4 ? 1 : 0.6))),
    reasons,
    unavailable,
    contradictoryEvidence: conflictingHtf
      ? ['Higher-timeframe structure reads ' + htfState + ' while the composite bias reads ' + bias + '. Neither is suppressed; the conflict stays visible to every consumer.']
      : [],
    keyLevels: { support: levels.support, resistance: levels.resistance },
    inputs: {
      dailyCandles: daily.length, htfCandles: htf.length,
      emaFastPeriod: cfg.emaFast, emaSlowPeriod: cfg.emaSlow,
      /* the values the reasons were built from, so any consumer can re-check
         them against server/lib/indicators.js */
      emaFast: round(emaFastV), emaSlow: round(emaSlowV),
      rsi: rsiV === null ? null : round(rsiV, 2),
      macdHistogram: macdV ? round(macdV.histogram) : null, atr: atrV ? round(atrV) : null,
      previousDayHigh: prevDay ? round(prevDay.high) : null, previousDayLow: prevDay ? round(prevDay.low) : null
    },
    /* The constraint from the specification, made machine-readable. */
    canOverrideConfirmedEvidence: false,
    policy: 'Context only. A daily bias never vetoes, reverses or upgrades confirmed candle evidence; contradictions are reported, not resolved by fiat.'
  };
}
