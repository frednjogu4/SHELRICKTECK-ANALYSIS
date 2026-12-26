/**
 * Sniper Entry V2 terminal — pure presentation model.
 *
 * It adds no signal engine. Every BUY / SELL / WAIT, score and level is the scanner's own decision
 * (src/sniperdesk/decision.ts); every indicator is the shared timeframe analysis (src/signalanalyzermodel.js
 * buildAnalysis). This file only filters, orders, words and checks them. It has no DOM, network, clock or
 * order path. A missing value stays null and is shown as "unavailable", never as zero.
 */
import { analysisDataState, indicatorRows } from './signalanalyzermodel.js';
import { formatPrice, priceDigits } from './sniperdashboardmodel.js';
import { maStrategyText, readMaStrategy } from '../server/lib/mastrategy.js';

/** The six analysis timeframes of the terminal, longest first. */
export const TERMINAL_TFS = Object.freeze(['D1', 'H4', 'H2', 'M15', 'M5', 'M1']);
export const TF_LABEL = Object.freeze({ D1: '1D', H4: '4H', H2: '2H', H1: '1H', M30: '30M', M15: '15M', M5: '5M', M1: '1M' });
export const RANK_RULE = 'Current readings first, then BUY / SELL before WAIT, then the higher model score. Ties keep the order you chose the markets in.';
/** The bridge refuses a larger order, whatever the risk allows (bridge/manual_execution_policy.json). */
export const LOT_CAP = 0.1;

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pos = v => { const n = num(v); return n !== null && n > 0 ? n : null; };
const text = (v, max = 260) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const scoreText = v => { const n = num(v); return n === null || n < 0 || n > 100 ? 'unavailable' : Math.round(n) + '/100'; };

/** One scanner result (src/sniperdesk/scanner.ts results()) as a terminal row, judged at `now`. */
export function signalRow(result, now) {
  const r = result || {}, d = r.decision || null;
  const base = { display: r.display, symbol: r.symbol ?? r.display, category: r.category ?? '', tf: d?.tf ?? r.tf ?? '', order: num(r.order), picked: r.picked === true, decision: d,
    side: null, held: null, state: 'UNAVAILABLE', stale: false, score: null, lean: 0, closedAt: null, expiresAt: null, ageMs: null, data: 'UNAVAILABLE', reason: '' };
  if (!d) {
    if (r.status === 'QUEUED' || r.status === 'SCANNING') return finish({ ...base, state: 'SCANNING', reason: r.status === 'QUEUED' ? 'Waiting for its turn.' : 'Reading closed candles…' });
    if (r.status === 'CANCELLED') return finish({ ...base, reason: 'The scan was stopped before this market was read.' });
    return finish({ ...base, reason: text(r.error) || 'No analysis was returned for this market.' });
  }
  const closedAt = pos(d.at), expiresAt = pos(d.expiresAt);
  const row = { ...base, closedAt, expiresAt, ageMs: closedAt === null ? null : Math.max(0, now - closedAt), lean: Math.sign(num(d.score) ?? 0) };
  row.data = r.analysis ? analysisDataState(r.analysis) : d.dataQuality === 'STALE' ? 'HISTORICAL' : d.essentialMissing ? 'UNAVAILABLE' : 'DELAYED';
  if (d.essentialMissing) {
    row.stale = d.dataQuality === 'STALE';
    return finish({ ...row, state: row.stale ? 'STALE' : 'UNAVAILABLE', reason: text(d.reasons?.[0]) || 'Missing data: ' + text(d.essentialMissing, 80) + '.' });
  }
  row.score = num(d.confidence) !== null && d.confidence >= 0 && d.confidence <= 100 ? Math.round(d.confidence) : null;
  if (expiresAt === null || now > expiresAt || d.fresh === false) {
    return finish({ ...row, state: 'STALE', stale: true, data: row.data === 'SIMULATED' ? 'SIMULATED' : 'HISTORICAL', reason: 'The ' + row.tf + ' reading has expired: a newer candle has closed. It needs a new scan.' });
  }
  const side = d.direction === 'BUY' || d.direction === 'SELL' ? d.direction : 'WAIT';
  const held = side === 'WAIT' && d.gates && d.gates.actionable === false ? (row.lean >= 0 ? 'BUY' : 'SELL') : null;
  return finish({ ...row, side, held, state: side === 'WAIT' ? 'WAIT' : 'ACTIVE',
    reason: side === 'WAIT' ? brief(text(d.reasons?.[0], 400)) || 'No valid setup.' : mainReason(d) || text(d.supporting?.[0]) || 'Validated on ' + row.tf + '.' });
}
const finish = row => ({ ...row, scoreText: scoreText(row.score) });

/** The gate reason repeats itself (headline, then detail). A one-line summary keeps the detail; the open card shows the full text. */
const brief = reason => reason.replace(/^Signal gates blocked the (?:BUY|SELL) \([^)]*\): /, '').replace(/^(?:BUY|SELL) blocked: /, '');
/** What carries a BUY / SELL: how many indicator models agree, then the market structure when it agrees too. */
function mainReason(d) {
  const want = d.direction === 'BUY' ? 'BULLISH' : 'BEARISH', models = (d.models ?? []).filter(m => m.available), agree = models.filter(m => m.vote === want).length;
  if (!agree) return '';
  const s = d.structure?.bias === want ? text(d.structure.detail, 120) : '';
  return agree + ' of ' + models.length + ' indicator models are ' + want.toLowerCase() + (s ? '. ' + s : '') + '.';
}
/**
 * Everything on a card that speaks against its direction: what the engine listed, plus the single indicators of the
 * signal's own timeframe that read the other way. The second part is shown for honesty; it does not change the score.
 */
export function againstSignal(row, evidence) {
  const d = row?.decision, side = row?.side === 'BUY' || row?.side === 'SELL' ? row.side : row?.held ?? null, out = [...(d?.conflicting ?? [])];
  const opposite = side === 'BUY' ? /^Bearish/ : side === 'SELL' ? /^Bullish/ : null;
  const names = opposite ? (evidence?.rows ?? []).filter(r => r.key !== 'maStrategy' && opposite.test(r.label)).map(r => r.name) : [];
  if (names.length) out.push(names.join(', ') + (names.length === 1 ? ' reads ' : ' read ') + (side === 'BUY' ? 'bearish' : 'bullish') + ' on ' + (TF_LABEL[row.tf] ?? row.tf) + '.');
  return out;
}
const GROUP = { ACTIVE: 0, WAIT: 1, SCANNING: 2, STALE: 3, UNAVAILABLE: 4 };
const groupOf = r => (r.stale ? GROUP.STALE : GROUP[r.state] ?? (r.side === 'BUY' || r.side === 'SELL' ? 0 : 1));
const nameOf = r => String(r.display ?? r.symbol ?? '');

/** Deterministic order (RANK_RULE): the same rows give the same order whatever order they arrive in. */
export function rankSignals(rows) {
  return [...(Array.isArray(rows) ? rows : [])]
    .sort((a, b) => groupOf(a) - groupOf(b) || (num(b.score) ?? -1) - (num(a.score) ?? -1) || (num(a.order) ?? 1e6) - (num(b.order) ?? 1e6) || nameOf(a).localeCompare(nameOf(b)))
    .map((r, i) => ({ ...r, rank: i + 1, scoreText: scoreText(r.score) }));
}

export const FILTERS = Object.freeze({
  status: Object.freeze([['', 'All signals'], ['BUY', 'BUY'], ['SELL', 'SELL'], ['WAIT', 'WAIT'], ['NONE', 'No reading']]),
  freshness: Object.freeze([['', 'Any age'], ['CURRENT', 'Current only'], ['STALE', 'Expired or stale']])
});
export function filterSignals(rows, { status = '', freshness = '', category = '', search = '' } = {}) {
  const f = String(search).toLowerCase().replace(/[^a-z0-9]/g, '');
  return rows.filter(r => (!status || (status === 'NONE' ? r.side === null : r.side === status))
    && (!freshness || (freshness === 'STALE' ? r.stale : signalFreshness(r) === 'CURRENT'))
    && (!category || r.category === category)
    && (!f || (nameOf(r) + ' ' + String(r.symbol ?? '')).toLowerCase().replace(/[^a-z0-9 ]/g, '').includes(f)));
}
/** CURRENT = the reading of the newest closed candle; STALE = expired or a stopped feed; PENDING / UNAVAILABLE = no reading. */
export function signalFreshness(row) {
  if (row?.stale || row?.state === 'STALE') return 'STALE';
  if (row?.state === 'SCANNING') return 'PENDING';
  return row?.state === 'ACTIVE' || row?.state === 'WAIT' ? 'CURRENT' : 'UNAVAILABLE';
}

/** Market-wide counts. Before any reading exists the counts are null (shown as unavailable), not zero. */
export function marketSummary(rows) {
  const n = f => rows.filter(f).length;
  const current = n(r => signalFreshness(r) === 'CURRENT');
  const has = current > 0;
  const buy = has ? n(r => r.side === 'BUY') : null, sell = has ? n(r => r.side === 'SELL') : null, wait = has ? n(r => r.side === 'WAIT') : null;
  const up = has ? n(r => r.side !== null && r.lean > 0) : null, down = has ? n(r => r.side !== null && r.lean < 0) : null;
  let headline;
  if (!rows.length) headline = 'No markets scanned yet';
  else if (!has) headline = rows.some(r => r.state === 'SCANNING') ? 'Scanning ' + rows.length + ' markets…' : 'No current reading';
  else if (buy + sell === 0) headline = 'Nothing to trade right now';
  else headline = [buy ? buy + ' BUY' : '', sell ? sell + ' SELL' : ''].filter(Boolean).join(' and ') + (buy + sell === 1 ? ' signal' : ' signals');
  const closed = rows.map(r => r.closedAt).filter(v => v !== null);
  return { total: rows.length, current, stale: n(r => r.stale), pending: n(r => r.state === 'SCANNING'), unavailable: n(r => r.state === 'UNAVAILABLE'),
    buy, sell, wait, up, down, headline, newest: closed.length ? Math.max(...closed) : null };
}

/** Bias of each terminal timeframe and how many agree. `analyses` maps a timeframe to its buildAnalysis result. */
export function timeframeLadder(analyses, now) {
  const steps = TERMINAL_TFS.map(tf => {
    const a = analyses?.[tf] ?? null;
    const base = { tf, label: TF_LABEL[tf], bias: null, trend: '', rsi: null, closedAt: null, ageMs: null, data: analysisDataState(a), maStrategy: readMaStrategy(a?.maStrategy) ?? readMaStrategy(a?.indicators?.maStrategy) };
    if (!a) return { ...base, status: 'PENDING', detail: 'Not loaded yet.' };
    if (a.status === 'UNAVAILABLE') return { ...base, status: 'UNAVAILABLE', detail: text(a.detail, 160) || 'No data for this timeframe.' };
    const bias = a.direction === 'BULLISH' ? 'UP' : a.direction === 'BEARISH' ? 'DOWN' : 'FLAT';
    const closedAt = pos(a.analysedAt);
    return { ...base, status: a.stale ? 'STALE' : 'AVAILABLE', bias: a.stale ? null : bias, trend: text(a.trend, 24), rsi: num(a.rsi), closedAt, ageMs: closedAt === null ? null : Math.max(0, now - closedAt),
      detail: a.stale ? 'The newest candle is old: market closed or feed stopped.' : text(a.structure, 80) };
  });
  const known = steps.filter(s => s.bias !== null), up = known.filter(s => s.bias === 'UP').length, down = known.filter(s => s.bias === 'DOWN').length;
  const n = known.length, most = Math.max(up, down);
  const direction = n < 3 ? null : up > down && up / n > 0.6 ? 'UP' : down > up && down / n > 0.6 ? 'DOWN' : 'MIXED';
  const words = n < 3 ? (steps.some(s => s.status === 'PENDING') ? 'Loading timeframes…' : 'Too few timeframes to compare')
    : direction === 'MIXED' ? 'Mixed: ' + up + ' up, ' + down + ' down, ' + (n - up - down) + ' neutral' : most + ' of ' + n + ' point ' + direction.toLowerCase();
  return { steps, up, down, flat: n - up - down, available: n, total: steps.length, direction, words };
}

/** Indicator values of one timeframe analysis. Too few candles, or no analysis, gives null for every value. */
export function indicatorEvidence(analysis) {
  const a = analysis && typeof analysis === 'object' && !Array.isArray(analysis) && analysis.status !== 'UNAVAILABLE' ? analysis : null;
  const rows = a && a.macd && a.bb ? indicatorRows(a).map(r => ({ key: r.key, name: r.name, value: r.value, detail: r.detail ?? '', label: r.badge.label, tone: r.badge.tone })) : [];
  const strategy = readMaStrategy(analysis?.maStrategy) ?? readMaStrategy(analysis?.indicators?.maStrategy);
  if (strategy && !rows.some(r => r.key === 'maStrategy')) rows.push({ key: 'maStrategy', name: 'EMA 20/50 strategy', value: maStrategyText(strategy), detail: strategy.detail, label: strategy.available ? strategy.direction : 'Unavailable', tone: strategy.available ? (strategy.direction === 'BUY' ? 'good' : strategy.direction === 'SELL' ? 'bad' : 'muted') : 'muted' });
  if (a?.structure) rows.push({ key: 'structure', name: 'Market structure', value: text(a.structure, 80), detail: 'Last 40 closed candles',
    label: /^Higher highs/.test(a.structure) ? 'Bullish' : /^Lower highs/.test(a.structure) ? 'Bearish' : 'Neutral', tone: /^Higher highs/.test(a.structure) ? 'good' : /^Lower highs/.test(a.structure) ? 'bad' : 'muted' });
  return { ema20: pos(a?.ema20), ema50: pos(a?.ema50), ema200: pos(a?.ema200), sma50: pos(a?.sma50), sma200: pos(a?.sma200), rsi: num(a?.rsi),
    macd: num(a?.macd?.histogram), atr: pos(a?.atr), bbUpper: pos(a?.bb?.upper), bbLower: pos(a?.bb?.lower), sar: pos(a?.sar?.value),
    fib382: pos(a?.fib?.fib382), fib618: pos(a?.fib?.fib618), structure: a?.structure ? text(a.structure, 80) : null,
    source: a ? text(a.source, 80) : null, candleCount: num(a?.candleCount), closedAt: pos(a?.analysedAt), maStrategy: strategy, rows };
}

/** One price format for the card and the estimate, so the printed levels are the levels that are calculated with. */
export const levelText = v => (num(v) === null ? '—' : formatPrice(v));
export const levelValue = (v, reference) => (num(v) === null ? null : Number(v.toFixed(priceDigits(reference ?? v))));
const floorTo = (v, step) => Number((Math.floor(v / step + 1e-9) * step).toFixed(8));
/**
 * Transparent stop, target and volume estimate. It never sends or stages anything.
 *   units = risk amount ÷ |entry − stop|       (only when the price currency is the account currency, or unknown)
 *   lots  = risk amount ÷ loss per 1.00 lot     (only with the broker's own tick size and tick value)
 */
export function riskPlan({ side, entry, stop, target, riskAmount, spec = null, lotCap = LOT_CAP, quoteCurrency = null, accountCurrency = null } = {}) {
  const no = reason => ({ status: 'DATA UNAVAILABLE', reason });
  const e = pos(entry), s = pos(stop), t = pos(target), risk = pos(riskAmount);
  if (side !== 'BUY' && side !== 'SELL') return no('There is no BUY or SELL signal, so there is nothing to size.');
  if (e === null || s === null || t === null) return no('Entry, stop and target are not all known.');
  if (side === 'BUY' ? !(s < e && e < t) : !(s > e && e > t)) return no('The levels are inconsistent: for a ' + side + ' the stop must be ' + (side === 'BUY' ? 'below' : 'above') + ' the entry and the target on the other side.');
  const distance = Math.abs(e - s), reward = Math.abs(t - e);
  const out = { status: 'ESTIMATE', side, distance, rr: reward / distance, inputs: { entry: e, stop: s, riskAmount: risk }, lots: null, lotsReason: '', capped: false, lossPerLot: null, lossAtStop: null, gainAtTarget: null };
  if (risk === null) return { ...out, status: 'DATA UNAVAILABLE', reason: 'The risk amount is unknown, so no volume is shown.' };
  // A USD risk divided by a JPY price distance is not a number of units: say so instead of showing it.
  if (quoteCurrency && accountCurrency && quoteCurrency !== accountCurrency) out.unitsNote = 'Units are not shown: this market is priced in ' + quoteCurrency + ' and the account is in ' + accountCurrency + '.';
  else { out.volume = risk / distance; if (!quoteCurrency || !accountCurrency) out.unitsNote = 'This assumes the money at risk is in the market’s own price currency' + (quoteCurrency ? ' (' + quoteCurrency + ')' : '') + '.'; }
  const tick = pos(spec?.tickSize), value = pos(spec?.tickValueLoss) ?? pos(spec?.tickValue), step = pos(spec?.volumeStep), min = pos(spec?.volumeMin), max = pos(spec?.volumeMax);
  if (!tick || !value || !step || !min || !max) return { ...out, lotsReason: 'Lots need the broker’s tick value. Connect MetaTrader 5 through the PC bridge.' };
  out.lossPerLot = distance / tick * value;
  const allowed = risk / out.lossPerLot, limit = Math.min(max, pos(lotCap) ?? max);
  const lots = floorTo(Math.min(allowed, limit), step);
  if (lots < min - 1e-12) return { ...out, lotsReason: 'The risk allows ' + allowed.toFixed(4) + ' lots, below the broker minimum of ' + min + '. It is not rounded up.' };
  return { ...out, lots, capped: allowed > limit, allowedLots: allowed, lossAtStop: lots * out.lossPerLot, gainAtTarget: lots * (reward / tick) * value };
}

/** Counts of recorded reference outcomes (server signal history). They are price observations, never fills. */
export function outcomeSummary(rows) {
  const n = f => (Array.isArray(rows) ? rows : []).filter(f).length;
  const target = n(r => r.status === 'TP1_OBSERVED' || r.status === 'TP2_OBSERVED'), stop = n(r => r.status === 'INVALIDATED' && !/^Withdrawn/.test(r.outcome?.[0] ?? '')), active = n(r => r.status === 'ACTIVE');
  const total = Array.isArray(rows) ? rows.length : 0, resolved = target + stop;
  return { total, target, stop, active, other: total - resolved - active, resolved, targetPct: resolved ? Math.round(target / resolved * 1000) / 10 : null, small: resolved < MIN_SAMPLE };
}
/** Below this many resolved signals a hit rate says very little, and the page says so. */
export const MIN_SAMPLE = 30;

/** Risk money for the estimate: broker equity when known, else the owner's own planning capital, and it says which. */
export function riskBudget({ equity, startingCapital, riskPct, bridgeMaxRiskPct = null }) {
  const pct = pos(riskPct), cap = pos(bridgeMaxRiskPct), used = pct === null ? null : cap === null ? pct : Math.min(pct, cap);
  const eq = pos(equity), plan = pos(startingCapital), basis = eq ?? plan;
  if (used === null || basis === null) return { amount: null, pct: used, basis: null, source: 'UNKNOWN', capped: false };
  return { amount: basis * used / 100, pct: used, basis, source: eq !== null ? 'ACCOUNT_EQUITY' : 'PLANNING_CAPITAL', capped: cap !== null && pct > cap };
}

/** What this terminal may do for an account identity. It never submits; REAL is always read-only here. */
export function terminalAccessMode({ identity = null, local = false } = {}) {
  if (identity === 'real') return { label: 'REAL · READ-ONLY', tone: 'bad', canTrade: false, canSubmit: false, detail: 'Real account: this terminal only analyses. It opens, changes and closes nothing on a Real account. The Sniper desk and the MT5 workstation keep their own separate Real confirmations.' };
  if (identity === 'demo') return { label: 'DEMO', tone: 'good', canTrade: local === true, canSubmit: false,
    detail: local ? 'Demo account: every order still needs its own broker preview and your confirmation.' : 'Demo account: orders are reviewed only in the PC app.' };
  return { label: 'NO ACCOUNT', tone: 'muted', canTrade: false, canSubmit: false, detail: 'No verified account. Analysis works; nothing can be ordered.' };
}
