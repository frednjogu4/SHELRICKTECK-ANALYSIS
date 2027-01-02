/**
 * Read-only seven-timeframe Signal Strength & Validity model.
 *
 * Every direct provider series is validated and reduced to closed candles before
 * the existing Supervisor engine evaluates it. Missing, corrupt or stale feeds
 * remain visible as such; they are never resampled or replaced with invented data.
 * An aggregate score is published only when all seven direct feeds are current.
 */
import { withDeadline } from './asyncguard.js';
import {
  SUPPORTED_TIMEFRAMES,
  evaluateSingleTimeframe,
  computeMultiTimeframeConfluence,
} from './supervisor.js';
import { gateConfluence } from './signalgates.js';
import { GATE_FRAME_CANDLES } from '../server/lib/closedcandles.js';
import { ANALYSIS_TIMEFRAMES, EVIDENCE_CATEGORIES, evidenceCategory } from '../server/lib/analysiscontract.js';
import { closedCandles, validSymbol, priceDigits } from './sniperdashboardmodel.js';
import { formatEat, formatPrice, providerFamily } from './signalanalyzermodel.js';
import { maStrategy, maStrategyText, staleMaStrategy } from '../server/lib/mastrategy.js';
import { analyzeVolume, deriveVolumeKind, summarizeVolumeMtf } from '../server/lib/volumeengine.js';

export const SA_MTF_CANDLE_COUNT = 240;
export const SA_MTF_SETTLE_MS = 30000;
export const SA_MTF_KEYS = Object.freeze({ '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1d': 'D1' });
const SA_MTF_CANONICAL_TIMEFRAMES = Object.freeze(Object.fromEntries(
  Object.values(SA_MTF_KEYS).map(canonical => [canonical, ANALYSIS_TIMEFRAMES[canonical]])
));
export const SA_MTF_FORMULA_NOTE = 'Weighted technical confluence (EMA 9/20/50/200, SMA 50/200, RSI 14, MACD, Bollinger, ATR, Fibonacci & HH/HL structure) normalized 0–100. Quality score — NOT a probability of profit.';

const finite = value => value !== null && value !== '' && Number.isFinite(Number(value));
const errorText = value => String(value?.message || value || 'Candle history could not be read').replace(/[\u0000-\u001f]/g, ' ').slice(0, 180);

function unavailableFrame(tf, reason, category = EVIDENCE_CATEGORIES.UNAVAILABLE) {
  return {
    key: tf.key,
    canonical: SA_MTF_KEYS[tf.key],
    timeframe: tf.label,
    label: tf.label,
    sec: tf.sec,
    weight: tf.weight,
    available: false,
    status: 'UNAVAILABLE',
    evidenceCategory: category,
    validity: 'UNAVAILABLE',
    direction: 'WAIT',
    score: null,
    buyStrength: null,
    sellStrength: null,
    candleCount: 0,
    indicators: null,
    maStrategy: maStrategy([], { invalid: category === EVIDENCE_CATEGORIES.INVALID }),
    reason,
    stale: false,
    lastCloseAt: null,
    feedTime: null,
    validUntilMs: null,
    remainingMs: 0,
    source: 'Unavailable',
  };
}

export function emptyMultiTimeframe(symbol, detail, nowMs = null) {
  const issues = [errorText(detail)];
  return {
    ok: false,
    status: 'UNAVAILABLE',
    evidenceCategory: EVIDENCE_CATEGORIES.UNAVAILABLE,
    validity: 'UNAVAILABLE',
    symbol,
    generatedAt: finite(nowMs) ? Number(nowMs) : null,
    verdict: 'NO DATA',
    qualityScore: null,
    buyConfluence: null,
    sellConfluence: null,
    buyVotes: null,
    sellVotes: null,
    waitVotes: null,
    freshCount: 0,
    complete: false,
    frames: SUPPORTED_TIMEFRAMES.map(tf => unavailableFrame(tf, issues[0])),
    conflicts: [],
    issues,
    detail: issues[0],
    source: 'Unavailable',
    validThrough: null,
    remainingMs: 0,
    formulaNote: SA_MTF_FORMULA_NOTE,
  };
}

/** Build the seven-frame view from direct history responses keyed by M1…D1. */
export function buildMultiTimeframeAnalysis({ symbol, histories = {}, errors = {}, nowMs }) {
  const at = Number(nowMs);
  if (!validSymbol(symbol)) return emptyMultiTimeframe(symbol, 'Select a supported instrument.', at);
  if (!finite(at) || at <= 0) return emptyMultiTimeframe(symbol, 'A valid analysis time is required.', null);

  const frames = [];
  const gateFrames = [];
  const freshSeries = {};
  const sources = new Set();
  const issues = [];

  for (const tf of SUPPORTED_TIMEFRAMES) {
    const canonical = SA_MTF_KEYS[tf.key];
    const history = histories?.[canonical] ?? histories?.[tf.key];
    const closed = closedCandles(history?.candles, tf.sec, at / 1000, { symbol, timeframe: canonical, history, timeframes: SA_MTF_CANONICAL_TIMEFRAMES });
    if (closed.error) {
      const reason = errors?.[canonical] ? errorText(errors[canonical]) : closed.detail;
      const category = errors?.[canonical] ? EVIDENCE_CATEGORIES.UNAVAILABLE : (closed.category || EVIDENCE_CATEGORIES.UNAVAILABLE);
      frames.push(unavailableFrame(tf, reason, category));
      issues.push(`${tf.label}: ${reason}`);
      continue;
    }

    const snap = closed.snapshot;
    const candles = closed.candles;
    const evaluated = evaluateSingleTimeframe(candles, tf.label);
    const lastCloseAt = snap.analysisTimeMs;
    const feedTime = snap.feedTimeMs;
    const validUntilMs = feedTime + tf.sec * 1000 + SA_MTF_SETTLE_MS;
    /* The newest raw candle distinguishes a normal weekend/gap from a dead feed.
     * Only finished candles enter the indicators; the raw timestamp proves freshness.
     * Both staleness and source timestamps come from the shared contract snapshot. */
    const stale = snap.stale;
    const available = evaluated.available === true;
    const source = snap.source;
    if (source !== 'Unavailable') sources.add(source);
    const reason = !available ? evaluated.reason || 'Not enough closed candles.' : stale ? 'The newest provider candle is stale; the market may be closed or the feed paused.' : '';
    if (reason) issues.push(`${tf.label}: ${reason}`);
    const strategy = maStrategy(candles.map(c => c.close), { stale });
    /* Volume Analysis Engine block for this frame (kind declared from the history envelope +
       candle evidence; Deriv stays 'unavailable' and says why — FVG geometry still computed). */
    const volumeKindInfo = deriveVolumeKind(history, candles);
    const volume = analyzeVolume(candles, {
      volumeKind: volumeKindInfo.kind, kindLabel: volumeKindInfo.label,
      source: snap.source || history?.source || '', timeframe: canonical, stale,
      atr: Number.isFinite(evaluated.indicators?.atr) ? evaluated.indicators.atr : null,
    });

    const frame = {
      ...evaluated,
      key: tf.key,
      canonical,
      label: tf.label,
      sec: tf.sec,
      weight: tf.weight,
      status: !available ? 'UNAVAILABLE' : stale ? 'STALE' : 'AVAILABLE',
      evidenceCategory: !available ? (evaluated.reason && /invalid|corrupt|out of order|duplicate/i.test(evaluated.reason) ? EVIDENCE_CATEGORIES.INVALID : EVIDENCE_CATEGORIES.INSUFFICIENT)
        : stale ? EVIDENCE_CATEGORIES.STALE : EVIDENCE_CATEGORIES.CONSISTENT,
      validity: !available ? 'UNAVAILABLE' : stale ? 'STALE' : 'VALID',
      score: available ? evaluated.score : null,
      buyStrength: available ? evaluated.buyStrength : null,
      sellStrength: available ? evaluated.sellStrength : null,
      candleCount: candles.length,
      indicators: evaluated.indicators ? { ...evaluated.indicators, maStrategy: strategy } : evaluated.indicators,
      maStrategy: strategy,
      stale,
      reason,
      volume,
      lastCloseAt,
      feedTime,
      validUntilMs,
      remainingMs: Math.max(0, validUntilMs - at),
      source, fetchedAtMs: snap.fetchedAtMs, analysisTimeMs: lastCloseAt,
      gaps: snap.gaps, returnedCount: snap.returnedCount,
      snapshot: {
        symbol, canonical, timeframe: tf.label, granularitySec: tf.sec, source,
        fetchedAtMs: snap.fetchedAtMs, feedTimeMs: feedTime, analysisTimeMs: lastCloseAt,
        returnedCount: snap.returnedCount, closedCount: snap.closedCount,
        formingCount: snap.formingCount, gapCount: snap.gaps, feedLive: snap.feedLive, stale
      },
    };
    frames.push(frame);
    /* The gates read their frames on the window every surface uses (GATE_FRAME_CANDLES): the cards keep
       the full history, the gate frame of 1m / 5m is the newest READING_CANDLES of the same closed candles,
       exactly as the scan / Worker / Gold / bridge reading evaluates it. */
    const window = GATE_FRAME_CANDLES[tf.key];
    if (window && candles.length > window) {
      const windowed = evaluateSingleTimeframe(candles.slice(-window), tf.label);
      const gateStrategy = stale ? staleMaStrategy(windowed.maStrategy) : windowed.maStrategy;
      gateFrames.push({ ...frame, ...windowed, key: tf.key, label: tf.label, stale, score: windowed.available === true ? windowed.score : null, candleCount: window,
        indicators: windowed.indicators ? { ...windowed.indicators, maStrategy: gateStrategy } : windowed.indicators, maStrategy: gateStrategy });
    } else {
      gateFrames.push(frame);
    }
    if (available && !stale) freshSeries[tf.key] = candles;
  }

  /* Direct series only: this call must never fill a missing card by resampling. */
  const aggregate = computeMultiTimeframeConfluence(freshSeries, { resample: false });
  const freshCount = frames.filter(frame => frame.available && !frame.stale).length;
  const complete = freshCount === SUPPORTED_TIMEFRAMES.length;
  /* One provider per analysis, enforced at the aggregate too: if the fresh frames somehow mix
     provider histories (a connection swapping mid-load), the confluence is withheld rather than
     published over candles no single provider produced together. */
  const freshFamilies = new Set(frames.filter(frame => frame.available && !frame.stale).map(frame => providerFamily(frame.source)).filter(Boolean));
  const mixedProviders = freshFamilies.size > 1;
  const ok = complete && aggregate.ok === true && !mixedProviders;
  const validThrough = ok ? Math.min(...frames.map(frame => frame.validUntilMs)) : null;
  /* Mandatory signal gates (structure, 1m/5m/15m alignment, EMA200 extension, reward:risk). They are
   * evaluated on the same direct closed candles the cards show, each on its GATE_FRAME_CANDLES window. A failed gate turns the verdict into WAIT; the
   * engine's lean survives only as confluenceVerdict. */
  const gated = ok ? gateConfluence({ ...aggregate, frames: gateFrames }) : null;
  const conflicts = [];
  if (gated) conflicts.push(...(gated.conflicts || []));
  if (ok) {
    const against = frames.filter(f => f.available && !f.stale && ['BUY', 'SELL'].includes(f.direction) && f.direction !== gated.verdict);
    if (['BUY', 'SELL'].includes(gated.verdict) && against.length) {
      conflicts.push(`${gated.verdict} verdict is disagreed with by ${against.map(f => `${f.timeframe} ${f.direction} ${f.score}/100`).join(', ')}.`);
    }
    if (gated.verdict === 'WAIT' && ['BUY', 'SELL'].includes(gated.confluenceVerdict)) {
      const failed = Object.values(gated.gates?.gates || {}).filter(g => !g.pass);
      conflicts.push(`${gated.confluenceVerdict} lean withheld by gates: ${failed.map(g => `${g.gate} (${g.code})`).join(', ')}.`);
    }
  }
  if (!ok) {
    /* Partial evidence: the aggregate score is withheld, but a disagreement between the timeframes that
     * ARE current is still shown, so a single-timeframe reading is never mistaken for agreement. */
    const leaning = frames.filter(f => f.available && !f.stale && ['BUY', 'SELL'].includes(f.direction));
    if (leaning.some(f => f.direction === 'BUY') && leaning.some(f => f.direction === 'SELL')) {
      conflicts.push(`Current timeframes disagree: ${leaning.map(f => `${f.timeframe} ${f.direction}${Number.isFinite(f.score) ? ' ' + f.score + '/100' : ''}`).join(', ')}. No aggregate is published until all seven feeds are current.`);
    }
    if (mixedProviders) {
      conflicts.push(`Fresh timeframes mix provider candle histories (${[...freshFamilies].join(' vs ')}). The aggregate is withheld: providers are never combined into one analysis.`);
    }
  }
  for (const frame of frames.filter(f => f.gaps > 0)) issues.push(`${frame.timeframe}: ${frame.gaps} session gap(s); no candles were invented.`);
  if (sources.size > 1) issues.push(`Timeframes use ${sources.size} distinct source labels; check the per-frame Source rows before comparing scores.`);
  if (mixedProviders) issues.push(`Timeframes mix provider candle histories (${[...freshFamilies].join(' vs ')}); no aggregate is published from mixed providers.`);
  const frameCategories = frames.map(f => f.evidenceCategory);
  const category = frameCategories.includes(EVIDENCE_CATEGORIES.INVALID) ? EVIDENCE_CATEGORIES.INVALID
    : frameCategories.includes(EVIDENCE_CATEGORIES.STALE) ? EVIDENCE_CATEGORIES.STALE
    : frameCategories.includes(EVIDENCE_CATEGORIES.UNAVAILABLE) ? EVIDENCE_CATEGORIES.UNAVAILABLE
    : frameCategories.includes(EVIDENCE_CATEGORIES.INSUFFICIENT) ? EVIDENCE_CATEGORIES.INSUFFICIENT
    : evidenceCategory({ conflicts });

  return {
    ok,
    status: ok ? 'AVAILABLE' : freshCount ? 'PARTIAL' : 'UNAVAILABLE',
    evidenceCategory: category,
    validity: ok ? 'VALID' : freshCount ? 'INCOMPLETE' : 'UNAVAILABLE',
    symbol,
    generatedAt: at,
    verdict: ok ? gated.verdict : freshCount ? 'INCOMPLETE' : 'NO DATA',
    confluenceVerdict: ok ? aggregate.verdict : null,
    actionable: ok ? gated.actionable : false,
    actionability: ok ? gated.actionability : null,
    gates: ok ? gated.gates : null,
    qualityScore: ok ? aggregate.qualityScore : null,
    buyConfluence: ok ? aggregate.buyConfluence : null,
    sellConfluence: ok ? aggregate.sellConfluence : null,
    buyVotes: ok ? aggregate.buyVotes : null,
    sellVotes: ok ? aggregate.sellVotes : null,
    waitVotes: ok ? aggregate.waitVotes : null,
    freshCount,
    complete,
    volumeMtf: summarizeVolumeMtf(Object.fromEntries(frames.map(f => [f.canonical || f.key, f.volume || null]))),
    frames,
    conflicts,
    issues,
    detail: ok ? (conflicts.length ? conflicts.join(' ') + ' All seven direct timeframe feeds are current; every indicator uses verified closed candles.'
      : 'All seven direct timeframe feeds are current; every indicator uses verified closed candles.') : issues.join(' '),
    source: sources.size ? [...sources].join(' · ') : 'Unavailable',
    validThrough,
    remainingMs: validThrough === null ? 0 : Math.max(0, validThrough - at),
    formulaNote: SA_MTF_FORMULA_NOTE,
  };
}

/** Per-timeframe read deadline: one slow series never holds the other six (or the page) hostage. */
export const SA_MTF_FRAME_DEADLINE_MS = 25000;

/** Request all seven direct series concurrently, retaining each individual failure. Every series is
 * bounded by `frameDeadlineMs`; a series that misses it is that timeframe's explicit failure. */
export async function loadMultiTimeframeAnalysis({ symbol, fetchHistory, nowMs, count = SA_MTF_CANDLE_COUNT, frameDeadlineMs = SA_MTF_FRAME_DEADLINE_MS, timers = {} }) {
  const readNow = () => typeof nowMs === 'function' ? nowMs() : nowMs;
  if (typeof fetchHistory !== 'function') return emptyMultiTimeframe(symbol, 'The seven-timeframe candle provider is not configured.', readNow());
  const settled = await Promise.allSettled(SUPPORTED_TIMEFRAMES.map(tf => withDeadline(() => fetchHistory({
    symbol,
    timeframe: SA_MTF_KEYS[tf.key],
    key: tf.key,
    granularity: tf.sec,
    count,
  }), frameDeadlineMs, `${tf.label} candle history`, timers)));
  const histories = {}, errors = {};
  settled.forEach((result, index) => {
    const canonical = SA_MTF_KEYS[SUPPORTED_TIMEFRAMES[index].key];
    if (result.status === 'fulfilled') histories[canonical] = result.value;
    else errors[canonical] = errorText(result.reason);
  });
  return buildMultiTimeframeAnalysis({ symbol, histories, errors, nowMs: readNow() });
}

export function formatMtfCountdown(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours ? `${hours}h ${String(minutes).padStart(2, '0')}m` : minutes ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`;
}

/** Full requested indicator set for the timeframe card selected in the panel. */
export function mtfDetailRows(frame) {
  if (!frame?.available || !frame.indicators) return [{ label: 'Indicators', value: frame?.reason || 'Unavailable' }, { label: 'EMA 20/50 strategy', value: maStrategyText(frame?.maStrategy) }];
  const ind = frame.indicators;
  const digits = priceDigits(frame.close);
  const fmt = (value, places = digits) => formatPrice(Number.isFinite(value) ? value : null, places);
  const macd = ind.macd;
  const bb = ind.bb;
  const fib = ind.fib;
  return [
    { label: 'Last closed price', value: fmt(frame.close) },
    { label: 'EMA 9 / 20 / 50 / 200', value: [ind.ema9, ind.ema20, ind.ema50, ind.ema200].map(value => fmt(value)).join(' · ') },
    { label: 'EMA 20/50 strategy', value: maStrategyText(frame.maStrategy) + (frame.maStrategy?.detail ? ' · ' + frame.maStrategy.detail : '') },
    { label: 'SMA 50 / 200', value: `${fmt(ind.sma50)} · ${fmt(ind.sma200)}` },
    { label: 'RSI (14)', value: Number.isFinite(ind.rsi) ? ind.rsi.toFixed(1) : 'Unavailable' },
    { label: 'MACD (12, 26, 9)', value: macd ? `Line ${fmt(macd.macd, Math.min(digits + 1, 6))} · Signal ${fmt(macd.signal, Math.min(digits + 1, 6))} · Hist ${fmt(macd.histogram, Math.min(digits + 1, 6))}` : 'Unavailable' },
    { label: 'Bollinger (20, 2)', value: bb ? `Upper ${fmt(bb.upper)} · Mid ${fmt(bb.middle)} · Lower ${fmt(bb.lower)}` : 'Unavailable' },
    { label: 'ATR (14)', value: `${fmt(ind.atr)} · ${frame.volatilityRegime || 'Regime unavailable'}` },
    { label: 'Fibonacci retracement', value: fib ? `23.6% ${fmt(fib.fib236)} · 38.2% ${fmt(fib.fib382)} · 50% ${fmt(fib.fib500)} · 61.8% ${fmt(fib.fib618)} · 78.6% ${fmt(fib.fib786)}` : 'Unavailable' },
    { label: 'Swing & HH/HL structure', value: fib ? `High ${fmt(fib.swingHigh)} · Low ${fmt(fib.swingLow)} · ${String(fib.structure).replaceAll('_', ' ')}` : 'Unavailable' },
    { label: 'Closed candle / validity', value: `${formatEat(frame.lastCloseAt)} · ${frame.validity}${frame.validUntilMs ? ` · feed valid for ${formatMtfCountdown(frame.remainingMs)}` : ''}` },
    { label: 'Source', value: `${frame.source} · ${frame.candleCount} validated closed candles${frame.gaps ? ` · ${frame.gaps} session gap(s), none interpolated` : ''}` },
    ...volumeDetailRows(frame, fmt),
  ];
}

/** Volume Analysis Engine rows for the selected timeframe detail (labelled by declared kind). */
function volumeDetailRows(frame, fmt) {
  const vol = frame.volume;
  if (!vol || typeof vol !== 'object') return [{ label: 'Volume', value: 'No volume block returned for this timeframe.' }];
  const pct = (v, d = 1) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${Number(v).toFixed(d)}%` : 'Unavailable');
  const rows = [{
    label: 'Volume kind',
    value: `${vol.kindLabel || 'Volume unavailable'}${vol.source ? ` · ${vol.source}` : ''}${vol.stale ? ' · STALE candles' : ''} · ${Number.isFinite(vol.coveragePct) ? vol.coveragePct + '% of bars carry volume' : 'coverage unknown'}`,
  }];
  if (!vol.available) {
    rows.push({ label: 'Volume analytics', value: vol.reason || 'This feed does not publish volume; profile/imbalance are withheld, not estimated.' });
  } else {
    const imb = vol.imbalance, prof = vol.profile, cur = vol.current;
    rows.push({
      label: 'Current volume / relative',
      value: cur ? `${Number.isFinite(cur.volume) ? Number(cur.volume).toLocaleString('en-US', { maximumFractionDigits: 0 }) : 'Unavailable'} · ${Number.isFinite(cur.relativeVolume) ? `${Number(cur.relativeVolume).toFixed(2)}× 20-bar average` : 'average unavailable'}` : 'Unavailable',
    });
    rows.push({
      label: 'Buy/sell imbalance (20 bars)',
      value: imb ? `${String(imb.imbalanceBias || 'NEUTRAL')} · delta ${pct(imb.deltaPct20)} · strength ${Number.isFinite(imb.imbalanceStrengthPct) ? Math.round(imb.imbalanceStrengthPct) + '/100' : 'n/a'} · CVD ${String(imb.cvdSlope || 'FLAT').toLowerCase()}${imb.divergence ? ` · OBV ${String(imb.divergence).toLowerCase()} divergence` : ''}${imb.absorption ? ` · ${String(imb.absorption).replaceAll('_', ' ').toLowerCase()}` : ''}${imb.exhaustion ? ` · ${String(imb.exhaustion).replaceAll('_', ' ').toLowerCase()}` : ''}` : 'Unavailable',
    });
    rows.push({
      label: 'Volume profile (POC · VAH · VAL)',
      value: prof ? `POC ${fmt(prof.poc)} · VAH ${fmt(prof.vah)} · VAL ${fmt(prof.val)} · ${prof.hvn?.length || 0} HVN / ${prof.lvn?.length || 0} LVN nodes${Number.isFinite(vol.developingPoc) ? ` · developing POC ${fmt(vol.developingPoc)}` : ''}` : 'Unavailable (insufficient bars with volume)',
    });
  }
  const fvg = vol.fvg;
  rows.push({
    label: 'Fair Value Gaps',
    value: fvg ? `${fvg.unfilledBullish || 0} unfilled bullish · ${fvg.unfilledBearish || 0} unfilled bearish${fvg.nearestBullish ? ` · nearest bullish midpoint ${fmt(fvg.nearestBullish.midpoint)} (${fvg.nearestBullish.status.toLowerCase()}, ${fvg.nearestBullish.fillPct}% filled)` : ''}${fvg.nearestBearish ? ` · nearest bearish midpoint ${fmt(fvg.nearestBearish.midpoint)} (${fvg.nearestBearish.status.toLowerCase()}, ${fvg.nearestBearish.fillPct}% filled)` : ''}` : 'Unavailable',
  });
  for (const note of (Array.isArray(vol.notes) ? vol.notes : []).slice(0, 2)) rows.push({ label: 'Volume note', value: note });
  return rows;
}
