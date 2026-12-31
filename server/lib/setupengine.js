/* ================================================================
 * server/lib/setupengine.js — Best-setup identification & ranking.
 *
 * Pure, read-only classification layer over the central analysis engine's
 * per-timeframe outputs (buildAnalysis in src/signalanalyzermodel.js and
 * the 7-TF frames in src/signalanalyzermtfmodel.js — the same outputs the
 * Signal Analyzer and the Market Scanner consume). It never fetches data,
 * never fabricates a reading, and never forces BUY/SELL: when validation
 * gates fail or confirmation is lacking the verdict is WAIT (or
 * UNAVAILABLE) with the reasons spelled out.
 *
 * Scoring model (spec §4), each component 0–100 per direction:
 *   higher-timeframe trend 20% · price action 20% · setup quality 20%
 *   technical indicators 15% · entry confirmation 15% · news/event risk 10%
 * The confidence score is a weighted technical quality score. It is NOT a
 * probability of profit or a win-rate guarantee, and says so on every verdict.
 * ================================================================ */

export const SETUP_WEIGHTS = Object.freeze({
  htfTrend: 20, priceAction: 20, setupQuality: 20, indicators: 15, entryConfirmation: 15, eventRisk: 10
});

export const SETUP_THRESHOLDS = Object.freeze({
  minScore: 62,        // leader must reach this weighted score
  minMargin: 12,       // and lead the opposite direction by this much
  minCandles: 60,      // closed candles required on the setup frame
  freshQuoteMs: 120_000,
  extremeVolatilityRatio: 2.5,
  excessiveSpreadAtr: 0.35
});

/** Timeframe roles (spec §2). M30 is accepted as a setup-frame fallback. */
export const SETUP_TIMEFRAME_ROLES = Object.freeze({
  D1: 'direction', H4: 'direction', H2: 'confirmation', H1: 'confirmation',
  M15: 'setup', M30: 'setup', M5: 'entry', M1: 'entry'
});

const CANONICAL = Object.freeze({ '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '2h': 'H2', '4h': 'H4', '1d': 'D1' });
const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const clamp100 = (v) => Math.max(0, Math.min(100, Math.round(v)));

/** Direction sign of a normalised frame: +1 bullish, -1 bearish, 0 neutral, null unavailable. */
function frameDirection(f) {
  if (!f) return null;
  const d = String(f.direction || '').toUpperCase();
  if (d === 'BULLISH' || d === 'BUY' || d === 'UPTREND') return 1;
  if (d === 'BEARISH' || d === 'SELL' || d === 'DOWNTREND') return -1;
  if (d === 'NEUTRAL' || d === 'WAIT' || d === 'CONSOLIDATION') return 0;
  const t = String(f.trend || '').toUpperCase();
  if (t === 'UPTREND') return 1;
  if (t === 'DOWNTREND') return -1;
  if (t === 'CONSOLIDATION') return 0;
  return 0; // an available frame that leans nowhere reads neutral, never invented
}

/** Accept a buildAnalysis object or an MTF frame; return a uniform view. */
function normalizeFrame(raw, tf) {
  if (!raw || typeof raw !== 'object') return null;
  const ind = raw.indicators && typeof raw.indicators === 'object' ? raw.indicators : {};
  const status = String(raw.status || (raw.available === false ? 'UNAVAILABLE' : 'AVAILABLE')).toUpperCase();
  const stale = raw.stale === true || status === 'STALE';
  const candleCount = num(raw.candleCount) ?? 0;
  const valid = status === 'AVAILABLE' && !stale && raw.available !== false && candleCount > 0;
  const get = (...vals) => { for (const v of vals) { const n = num(v); if (n !== null) return n; } return null; };
  return {
    tf,
    raw,
    valid,
    stale,
    status,
    candleCount,
    direction: valid ? frameDirection(raw) : null,
    score: get(raw.biasScore, raw.score),
    price: get(raw.price, ind.price),
    rsi: get(raw.rsi, ind.rsi),
    macdHist: get(raw.macd?.histogram, ind.macd?.histogram, ind.macdHist),
    ema9: get(raw.ema9, ind.ema9, ind.ema?.[9]), ema21: get(raw.ema21, ind.ema21, ind.ema?.[20], ind.ema?.[21]),
    ema50: get(raw.ema50, ind.ema50), ema200: get(raw.ema200, ind.ema200),
    sma50: get(raw.sma50, ind.sma50, ind.sma?.[50]), sma200: get(raw.sma200, ind.sma200, ind.sma?.[200]),
    adx: get(raw.adx?.adx, raw.adx, ind.adx?.adx, ind.adx),
    atr: get(raw.atr, ind.atr, raw.priceStructure?.atr14),
    bbMid: get(raw.bb?.mid, ind.bb?.mid),
    sar: get(raw.sar, ind.sar),
    stochK: get(raw.stoch?.k, ind.stochastic?.k, ind.stoch?.k),
    volatilityLabel: String(raw.volatility?.label || raw.volatilityRegime || '').toUpperCase() || null,
    volatilityRatio: get(raw.volatility?.ratio),
    structureText: typeof raw.structure === 'string' ? raw.structure : '',
    priceStructure: raw.priceStructure && typeof raw.priceStructure === 'object' ? raw.priceStructure : null,
    support: Array.isArray(raw.support) ? raw.support.map(Number).filter(Number.isFinite) : [],
    resistance: Array.isArray(raw.resistance) ? raw.resistance.map(Number).filter(Number.isFinite) : [],
    analysedAt: get(raw.analysedAt, raw.lastCloseAt, raw.generatedAt),
    source: String(raw.source || ind.source || '')
  };
}

function collectLevels(frame) {
  const support = [], resistance = [];
  if (!frame) return { support, resistance };
  support.push(...frame.support);
  resistance.push(...frame.resistance);
  const levels = frame.priceStructure?.levels;
  if (Array.isArray(levels)) {
    for (const l of levels) {
      const p = num(l?.price ?? l?.level ?? l);
      if (p === null) continue;
      const t = String(l?.type || l?.kind || '').toLowerCase();
      if (t.includes('resist') || t.includes('high')) resistance.push(p);
      else if (t.includes('support') || t.includes('low')) support.push(p);
    }
  }
  return { support: [...new Set(support)].sort((a, b) => a - b), resistance: [...new Set(resistance)].sort((a, b) => a - b) };
}

/* Component sub-scores: each returns 0–100 for the given direction sign, or null when no evidence exists. */
function emaStackScore(f, dir) {
  const checks = [];
  const cmp = (a, b) => (a === null || b === null ? null : a === b ? 0 : a > b ? 1 : -1);
  for (const [a, b] of [[f.ema9, f.ema21], [f.ema21, f.ema50], [f.ema50, f.ema200], [f.sma50, f.sma200]]) {
    const c = cmp(a, b); if (c !== null) checks.push(c === dir ? 1 : c === -dir ? 0 : 0.5);
  }
  if (f.price !== null) {
    if (f.ema50 !== null) checks.push((f.price > f.ema50 ? 1 : f.price < f.ema50 ? -1 : 0) === dir ? 1 : 0);
    if (f.ema200 !== null) checks.push((f.price > f.ema200 ? 1 : f.price < f.ema200 ? -1 : 0) === dir ? 1 : 0);
  }
  if (!checks.length) return null;
  return (checks.reduce((s, v) => s + v, 0) / checks.length) * 100;
}

function indicatorsComponent(f, dir) {
  if (!f) return null;
  const parts = [];
  const stack = emaStackScore(f, dir);
  if (stack !== null) parts.push(stack);
  if (f.rsi !== null) {
    const bullZone = f.rsi >= 50 && f.rsi <= 70 ? 100 : f.rsi >= 40 && f.rsi < 50 ? 70 : f.rsi > 70 && f.rsi <= 80 ? 55 : f.rsi > 80 ? 25 : 15;
    const bearZone = f.rsi <= 50 && f.rsi >= 30 ? 100 : f.rsi > 50 && f.rsi <= 60 ? 70 : f.rsi >= 20 && f.rsi < 30 ? 55 : f.rsi < 20 ? 25 : 15;
    parts.push(dir > 0 ? bullZone : bearZone);
  }
  if (f.macdHist !== null) parts.push((f.macdHist > 0 ? 1 : f.macdHist < 0 ? -1 : 0) === dir ? 85 : 20);
  if (f.adx !== null) parts.push(f.adx >= 25 ? 80 : f.adx >= 20 ? 60 : 35); // trend strength, direction-agnostic
  if (f.bbMid !== null && f.price !== null) parts.push((f.price > f.bbMid ? 1 : f.price < f.bbMid ? -1 : 0) === dir ? 75 : 25);
  if (f.sar !== null && f.price !== null) parts.push((f.price > f.sar ? 1 : f.price < f.sar ? -1 : 0) === dir ? 70 : 30);
  if (f.stochK !== null) parts.push(dir > 0 ? (f.stochK >= 20 && f.stochK <= 80 ? 70 : 40) : (f.stochK <= 80 && f.stochK >= 20 ? 70 : 40));
  if (!parts.length) return null;
  return parts.reduce((s, v) => s + v, 0) / parts.length;
}

function htfComponent(frames, dir) {
  const weighted = [];
  for (const [tf, w] of [['D1', 0.5], ['H4', 0.35], ['H2', 0.15]]) {
    const f = frames[tf];
    if (f?.valid && f.direction !== null) weighted.push([f.direction === dir ? 100 : f.direction === -dir ? 0 : 50, w]);
  }
  if (!weighted.length) return null;
  const tot = weighted.reduce((s, [, w]) => s + w, 0);
  return weighted.reduce((s, [v, w]) => s + v * w, 0) / tot;
}

function priceActionComponent(f, dir) {
  if (!f) return null;
  let score = 50, signals = 0;
  const swingTrend = String(f.priceStructure?.swings?.trend || '').toLowerCase();
  if (swingTrend === 'bullish' || swingTrend === 'bearish') {
    signals++; score += (swingTrend === 'bullish' ? 1 : -1) === dir ? 18 : -18;
  }
  const t = f.structureText.toLowerCase();
  if (t.includes('higher highs and higher lows') || t.includes('lower highs and lower lows')) {
    signals++; score += (t.includes('higher highs') ? 1 : -1) === dir ? 14 : -14;
  }
  const brk = f.priceStructure?.lastBreak;
  if (brk && (brk.direction === 'bullish' || brk.direction === 'bearish')) {
    signals++; score += (brk.direction === 'bullish' ? 1 : -1) === dir ? 16 : -16;
  }
  return { score: clamp100(score), signals };
}

function setupQualityComponent(f, dir, price, atr) {
  if (!f) return null;
  const algo = f.priceStructure?.algorithmic || {};
  const dirName = dir > 0 ? 'bullish' : 'bearish';
  let hits = 0, against = 0;
  const count = (list) => {
    if (!Array.isArray(list)) return;
    for (const e of list) {
      if (e?.direction === dirName) hits++;
      else if (e?.direction === 'bullish' || e?.direction === 'bearish') against++;
    }
  };
  count(algo.liquiditySweeps);
  count(algo.fairValueGaps);
  const levels = collectLevels(f);
  if (price !== null && atr !== null && atr > 0) {
    const near = (lv) => Math.abs(price - lv) <= 0.5 * atr;
    if (dir > 0 && levels.support.some(near)) hits++;
    if (dir < 0 && levels.resistance.some(near)) hits++;
  }
  const net = hits - against;
  const score = net <= 0 ? 25 : net === 1 ? 55 : net === 2 ? 75 : net === 3 ? 90 : 100;
  return { score, hits, against };
}

function entryComponent(frames, setupTf, dir) {
  const setup = frames[setupTf];
  const parts = [];
  if (setup?.valid && setup.direction !== null) parts.push([setup.direction === dir ? 100 : setup.direction === -dir ? 10 : 55, 0.6]);
  for (const tf of ['M5', 'M1']) {
    const f = frames[tf];
    if (f?.valid && f.direction !== null) parts.push([f.direction === dir ? 100 : f.direction === -dir ? 15 : 55, 0.2]);
  }
  if (!parts.length) return null;
  const tot = parts.reduce((s, [, w]) => s + w, 0);
  return parts.reduce((s, [v, w]) => s + v * w, 0) / tot;
}

function directionalScores(frames, setupTf, price, atr, eventRisk) {
  const out = {};
  for (const [name, dir] of [['bull', 1], ['bear', -1]]) {
    const comps = {
      htfTrend: htfComponent(frames, dir),
      priceAction: priceActionComponent(frames[setupTf], dir)?.score ?? null,
      setupQuality: setupQualityComponent(frames[setupTf], dir, price, atr)?.score ?? null,
      indicators: indicatorsComponent(frames.H1?.valid ? frames.H1 : frames[setupTf], dir),
      entryConfirmation: entryComponent(frames, setupTf, dir),
      eventRisk: eventRisk === 'critical' ? 0 : eventRisk === 'elevated' ? 45 : 100
    };
    let total = 0, weightUsed = 0, evidenceWeight = 0;
    for (const [k, w] of Object.entries(SETUP_WEIGHTS)) {
      if (comps[k] !== null) { total += comps[k] * w; weightUsed += w; if (k !== 'eventRisk') evidenceWeight += w; }
    }
    /* The event-risk component alone is never evidence of direction: with no
       timeframe-backed component present the direction score stays null. */
    out[name] = { score: evidenceWeight ? clamp100(total / weightUsed) : null, components: comps, coverage: weightUsed };
  }
  return out;
}

/**
 * Evaluate one instrument's best setup from per-timeframe central-engine outputs.
 * @param {{symbol:string, assetClass?:string, analyses:Object<string,object>, quote?:object|null,
 *          spread?:number|null, eventRisk?:'low'|'elevated'|'critical', eventDetail?:string, now?:number}} input
 */
export function evaluateSetup(input = {}) {
  const now = num(input.now) ?? Date.now();
  const symbol = String(input.symbol || '').toUpperCase();
  const analyses = input.analyses && typeof input.analyses === 'object' ? input.analyses : {};
  const frames = {};
  for (const [k, v] of Object.entries(analyses)) {
    const tf = CANONICAL[k] || String(k).toUpperCase();
    frames[tf] = normalizeFrame(v, tf);
  }
  const gates = [];
  const missing = [];
  const conflicts = [];
  const validTfs = Object.values(frames).filter((f) => f?.valid);

  const quote = input.quote && typeof input.quote === 'object' ? input.quote : null;
  const quotePrice = num(quote?.price);
  const quoteAt = num(quote?.at);
  const quoteFresh = quotePrice !== null && quotePrice > 0 && quoteAt !== null && now - quoteAt >= -30_000 && now - quoteAt <= SETUP_THRESHOLDS.freshQuoteMs;
  const spread = num(input.spread ?? quote?.spread ?? (quote?.bid !== null && quote?.ask !== null && num(quote?.bid) !== null && num(quote?.ask) !== null ? num(quote.ask) - num(quote.bid) : null));

  const setupTf = ['M15', 'M30', 'H1'].find((tf) => frames[tf]) || null;
  const setupFrame = setupTf ? frames[setupTf] : null;
  const htfFrames = [frames.D1, frames.H4].filter(Boolean);
  const htfValid = htfFrames.filter((f) => f.valid);

  if (!validTfs.length) gates.push({ code: 'NO_VALID_DATA', detail: 'No timeframe has a valid, fresh closed-candle analysis.' });
  if (!htfValid.length) gates.push({ code: 'NO_HTF_CONTEXT', detail: 'Neither D1 nor H4 has a valid analysis; higher-timeframe direction cannot be established.' });
  if (!setupFrame) gates.push({ code: 'NO_SETUP_FRAME', detail: 'No M15/M30/H1 analysis is available to identify a setup.' });
  else if (!setupFrame.valid) gates.push({ code: 'SETUP_FRAME_STALE_OR_INVALID', detail: `${setupTf} analysis is ${setupFrame.stale ? 'stale' : 'unavailable'}; stale data cannot generate a signal.` });
  else if (setupFrame.candleCount < SETUP_THRESHOLDS.minCandles) gates.push({ code: 'INSUFFICIENT_CANDLES', detail: `${setupTf} has only ${setupFrame.candleCount} closed candles (minimum ${SETUP_THRESHOLDS.minCandles}).` });
  if (!quoteFresh) missing.push('No fresh validated quote (price shown is the last closed candle, not a live quote).');
  if (spread === null) missing.push('Spread/trading-cost information unavailable from the current source.');

  const eventRisk = ['low', 'elevated', 'critical'].includes(input.eventRisk) ? input.eventRisk : 'low';
  if (eventRisk === 'critical') gates.push({ code: 'EVENT_RISK_CRITICAL', detail: input.eventDetail || 'A critical scheduled event window is active; signals are withheld.' });

  const atr = num(setupFrame?.atr) ?? num(frames.H1?.atr) ?? num(frames.D1?.atr);
  const volRatio = num(setupFrame?.volatilityRatio) ?? num(frames.H1?.volatilityRatio);
  if (setupFrame?.volatilityLabel === 'EXTREME' || (volRatio !== null && volRatio > SETUP_THRESHOLDS.extremeVolatilityRatio)) {
    gates.push({ code: 'VOLATILITY_EXTREME', detail: 'Volatility is extreme relative to its norm; setup quality cannot be trusted.' });
  }
  if (spread !== null && atr !== null && atr > 0 && spread > SETUP_THRESHOLDS.excessiveSpreadAtr * atr) {
    gates.push({ code: 'SPREAD_EXCESSIVE', detail: 'Quoted spread exceeds 35% of ATR; trading costs would dominate the setup.' });
  }

  /* Timeframe alignment + conflicts (spec §2). */
  const alignment = {};
  for (const tf of ['D1', 'H4', 'H2', 'H1', 'M15', 'M30', 'M5', 'M1']) {
    const f = frames[tf];
    alignment[tf] = !f ? 'UNAVAILABLE' : !f.valid ? (f.stale ? 'STALE' : 'UNAVAILABLE') : f.direction > 0 ? 'BULLISH' : f.direction < 0 ? 'BEARISH' : 'NEUTRAL';
  }
  const htfDirs = htfValid.map((f) => f.direction).filter((d) => d !== 0);
  const htfTrend = !htfValid.length ? 'UNAVAILABLE' : htfDirs.length && htfDirs.every((d) => d === 1) ? 'BULLISH' : htfDirs.length && htfDirs.every((d) => d === -1) ? 'BEARISH' : htfDirs.length ? 'MIXED' : 'NEUTRAL';
  if (htfTrend === 'MIXED') conflicts.push('Higher timeframes disagree (D1 vs H4 directions differ); trend context is mixed.');
  if (setupFrame?.valid && setupFrame.direction !== 0 && htfTrend !== 'UNAVAILABLE' && htfTrend !== 'NEUTRAL' && htfTrend !== 'MIXED') {
    const htfSign = htfTrend === 'BULLISH' ? 1 : -1;
    if (setupFrame.direction === -htfSign) conflicts.push(`${setupTf} setup direction opposes the higher-timeframe trend (${htfTrend}); it is treated as counter-trend and cannot confirm.`);
  }
  const ltfDirs = [frames.M5, frames.M1].filter((f) => f?.valid && f.direction !== 0).map((f) => f.direction);
  if (ltfDirs.length === 2 && ltfDirs[0] !== ltfDirs[1]) conflicts.push('M5 and M1 lower timeframes disagree; entry confirmation is inconsistent.');

  const price = quoteFresh ? quotePrice : (num(setupFrame?.price) ?? num(frames.H1?.price) ?? num(frames.D1?.price));
  const scores = directionalScores(frames, setupTf || 'H1', price, atr, eventRisk);
  const bull = scores.bull.score, bear = scores.bear.score;
  const leaderDir = bull === null && bear === null ? 0 : (bear ?? -1) > (bull ?? -1) ? -1 : 1;
  const leaderScore = leaderDir > 0 ? bull : leaderDir < 0 ? bear : null;
  const margin = bull !== null && bear !== null ? Math.abs(bull - bear) : 0;
  const leaderComps = (leaderDir > 0 ? scores.bull : scores.bear).components;

  const confirmation = !leaderDir || leaderScore === null ? 'NONE'
    : (leaderComps.htfTrend ?? 0) >= 70 && (leaderComps.entryConfirmation ?? 0) >= 60 && (leaderComps.indicators ?? 0) >= 55 ? 'CONFIRMED'
    : leaderScore >= SETUP_THRESHOLDS.minScore ? 'DEVELOPING' : 'NONE';

  const reasons = [];
  const dirName = leaderDir > 0 ? 'Bullish' : 'Bearish';
  if (leaderComps.htfTrend !== null && leaderComps.htfTrend >= 70) reasons.push(`${dirName} higher-timeframe trend (${htfTrend}) supports this direction.`);
  if (leaderComps.priceAction !== null && leaderComps.priceAction >= 65) reasons.push(`Price structure (BOS/CHoCH/swings on ${setupTf}) favours ${leaderDir > 0 ? 'bullish' : 'bearish'} continuation.`);
  if (leaderComps.setupQuality !== null && leaderComps.setupQuality >= 70) reasons.push(`Setup confluence on ${setupTf}: liquidity sweep / fair-value gap / nearby level evidence aligns.`);
  if (leaderComps.indicators !== null && leaderComps.indicators >= 65) reasons.push(`Indicator alignment (${leaderDir > 0 ? 'EMA stacking up, MACD positive' : 'EMA stacking down, MACD negative'}, RSI/ADX context) supports the direction.`);
  if (leaderComps.entryConfirmation !== null && leaderComps.entryConfirmation >= 70) reasons.push(`Lower-timeframe entry confirmation agrees (${setupTf} with M5/M1 not opposing).`);
  if (eventRisk === 'elevated') reasons.push('Elevated scheduled-event risk is already reflected in the score.');

  const invalidationConditions = [];
  if (leaderDir !== 0 && leaderScore !== null) {
    invalidationConditions.push(leaderDir > 0
      ? 'A close below the invalidation level, or an H4/D1 direction flip to bearish, voids the bullish case.'
      : 'A close above the invalidation level, or an H4/D1 direction flip to bullish, voids the bearish case.');
    if (eventRisk === 'elevated') invalidationConditions.push('A critical event release inside the window voids the setup until re-evaluated.');
  }

  let verdict = 'WAIT';
  if (!gates.length && leaderDir !== 0 && leaderScore !== null && leaderScore >= SETUP_THRESHOLDS.minScore && margin >= SETUP_THRESHOLDS.minMargin && confirmation === 'CONFIRMED') {
    verdict = leaderDir > 0 ? 'BUY' : 'SELL';
  } else if (leaderDir !== 0 && leaderScore !== null && leaderScore < SETUP_THRESHOLDS.minScore) {
    missing.push(`Leading direction scores ${leaderScore}/100 (threshold ${SETUP_THRESHOLDS.minScore}); conditions are not strong enough.`);
  } else if (leaderDir !== 0 && leaderScore !== null && margin < SETUP_THRESHOLDS.minMargin) {
    missing.push(`Bullish and bearish cases are too close (${bull} vs ${bear}); direction is unclear.`);
  } else if (confirmation !== 'CONFIRMED' && leaderDir !== 0) {
    missing.push(`Confirmation is ${confirmation.toLowerCase()}, not confirmed (needs HTF trend, entry and indicator components all supportive).`);
  }

  /* Entry / invalidation / targets — only meaningful for a qualified direction. */
  const levels = collectLevels(setupFrame?.valid ? setupFrame : frames.H1);
  let entryReference = null, entryZone = null, invalidationLevel = null, targets = [], riskReward = null;
  const qualified = verdict === 'BUY' || verdict === 'SELL';
  if (qualified && price !== null) {
    entryReference = price;
    const dir = leaderDir;
    if (atr !== null && atr > 0) {
      entryZone = dir > 0 ? { low: price - 0.5 * atr, high: price + 0.25 * atr } : { low: price - 0.25 * atr, high: price + 0.5 * atr };
      const structLevel = dir > 0
        ? [...levels.support.filter((v) => v < price)].pop()
        : [...levels.resistance.filter((v) => v > price)].shift();
      invalidationLevel = structLevel ?? (dir > 0 ? price - 1.5 * atr : price + 1.5 * atr);
    }
    const beyond = dir > 0
      ? levels.resistance.filter((v) => v > price)
      : levels.support.filter((v) => v < price).sort((a, b) => b - a);
    targets = beyond.slice(0, 3);
    if (invalidationLevel !== null && targets.length) {
      const risk = Math.abs(entryReference - invalidationLevel);
      const reward = Math.abs(targets[0] - entryReference);
      riskReward = risk > 0 ? Math.round((reward / risk) * 100) / 100 : null;
    }
  }

  const dataQuality = !validTfs.length ? 'UNAVAILABLE'
    : gates.some((g) => g.code === 'SETUP_FRAME_STALE_OR_INVALID') || validTfs.length < 2 ? 'STALE'
    : quoteFresh && htfValid.length && validTfs.length >= 5 ? 'VERIFIED'
    : htfValid.length && validTfs.length >= 3 ? 'PARTIAL' : 'LIMITED';

  const dataTs = quoteAt ?? (validTfs.map((f) => f.analysedAt).filter((v) => v !== null).sort((x, y) => y - x)[0] ?? null);
  const analysisTs = Math.max(now, ...validTfs.map((f) => f.analysedAt ?? 0), 0) || now;

  return {
    symbol, assetClass: String(input.assetClass || ''),
    state: !validTfs.length ? 'UNAVAILABLE' : qualified ? 'QUALIFIED' : 'WAIT',
    verdict,
    direction: leaderDir > 0 ? 'BULLISH' : leaderDir < 0 ? 'BEARISH' : 'NEUTRAL',
    bullishScore: bull, bearishScore: bear,
    confidenceScore: leaderScore === null ? null : clamp100(confirmation === 'CONFIRMED' ? leaderScore : leaderScore * 0.85),
    confidenceNote: 'Weighted technical confidence score (0–100) — not a guaranteed probability of profit.',
    confirmation,
    components: { bull: scores.bull.components, bear: scores.bear.components },
    coverage: { bull: scores.bull.coverage, bear: scores.bear.coverage },
    weights: SETUP_WEIGHTS,
    htfTrend, bestTimeframe: setupTf, alignment, conflicts,
    reasons, missingConditions: missing, invalidationConditions, gates,
    entryReference, entryZone, invalidationLevel, targets, riskReward,
    atr, volatilityLabel: setupFrame?.volatilityLabel ?? null, volatilityRatio: volRatio,
    spread, price, priceSource: quoteFresh ? String(quote?.source || 'quote') : (setupFrame?.source || frames.H1?.source || 'last closed candle'),
    dataTimestampMs: dataTs, analysisTimestampMs: analysisTs, quoteAgeMs: quoteAt !== null ? now - quoteAt : null,
    dataQuality,
    eventRisk
  };
}

const QUALITY_RANK = Object.freeze({ VERIFIED: 0, PARTIAL: 1, LIMITED: 2, STALE: 3, UNAVAILABLE: 4 });
const CONFIRMATION_RANK = Object.freeze({ CONFIRMED: 0, DEVELOPING: 1, NONE: 2 });

/**
 * Rank verdicts (spec §6): data quality/freshness → confirmation → HTF alignment
 * → technical score → risk/volatility. Stale/unavailable verdicts are never
 * ranked above verified ones; they are returned separately in `unranked`.
 */
export function rankSetups(verdicts) {
  const list = Array.isArray(verdicts) ? verdicts.filter((v) => v && typeof v === 'object') : [];
  const ranked = [], unranked = [];
  for (const v of list) {
    if (v.dataQuality === 'STALE' || v.dataQuality === 'UNAVAILABLE' || v.state === 'UNAVAILABLE') unranked.push(v);
    else ranked.push(v);
  }
  const htfOf = (v) => (v.verdict === 'SELL' || v.direction === 'BEARISH' ? v.components?.bear?.htfTrend : v.components?.bull?.htfTrend) ?? 0;
  ranked.sort((a, b) =>
    (QUALITY_RANK[a.dataQuality] ?? 9) - (QUALITY_RANK[b.dataQuality] ?? 9) ||
    (CONFIRMATION_RANK[a.confirmation] ?? 9) - (CONFIRMATION_RANK[b.confirmation] ?? 9) ||
    htfOf(b) - htfOf(a) ||
    (b.confidenceScore ?? 0) - (a.confidenceScore ?? 0) ||
    (a.volatilityRatio ?? 99) - (b.volatilityRatio ?? 99) ||
    String(a.symbol).localeCompare(String(b.symbol)));
  const qualified = ranked.filter((v) => v.verdict === 'BUY' || v.verdict === 'SELL');
  return {
    ranked,
    unranked,
    best: qualified[0] || null,
    strongestBuy: qualified.find((v) => v.verdict === 'BUY') || null,
    strongestSell: qualified.find((v) => v.verdict === 'SELL') || null
  };
}
