/* Shared, browser/Worker-safe contracts. No provider/model identifiers are assumed. */
export const AGENTS = Object.freeze([
  { id: 'equity-scout', number: 1, name: 'Equity & ETF Scout', responsibility: 'Stocks, ETFs, indices, sectors, breadth, relative strength, volume anomalies and verified events.' },
  { id: 'derivatives-funding', number: 2, name: 'Derivatives & Funding Intelligence', responsibility: 'Funding rates and changes, open interest, positioning, basis, liquidations and sentiment; funding alone is never a trade.' },
  { id: 'order-book-liquidity', number: 3, name: 'Order Book & Liquidity Intelligence', responsibility: 'Visible depth, spread, imbalance, concentrations, large displayed orders, volume clusters, gaps and possible sweeps; displayed orders are not fills.' },
  { id: 'market-structure', number: 4, name: 'Market Structure & Smart Money Analyst', responsibility: 'Confirmed swings, HH/HL, LH/LL, BOS, CHoCH, sweeps, FVG, objective order blocks, premium/discount and displacement.' },
  { id: 'opportunity-strategy', number: 5, name: 'Opportunity & Strategy Analyst', responsibility: 'Rank independently supported opportunities and produce traceable proposals; missing confirmation means WAIT.' },
  { id: 'risk-supervisor', number: 6, name: 'Risk & Execution Supervisor', responsibility: 'Independently check stops, sizing, exposure, margin, loss limits, concentration, execution conditions and duplicate prevention.' }
]);

export const MODEL_ROLES = Object.freeze([
  { role: 'A', requested: 'Opus 5.6', responsibility: 'Market signals, indicators, structure, potential setups, evidence and risks.' },
  { role: 'B', requested: 'Astra 6.3', responsibility: 'Independent market review, alternatives, conflicting signals and entry/exit challenge.' }
]);

export const SIGNAL_KINDS = Object.freeze(['price','indicators','structure','liquidity','order_book','funding','open_interest','volume','volatility','news','mtf','agent']);
export const TIMEFRAMES = Object.freeze({ M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400 });
export const DEFAULT_MONITOR_SYMBOLS = Object.freeze(['EUR/USD','GBP/USD','USD/JPY','XAU/USD','XAG/USD','BTC/USD','ETH/USD','US30','NAS100','SPX500','AAPL','SPY','USOIL','UKOIL']);
export const DEFAULT_STRATEGY = Object.freeze({
  enabled: true, swingSpan: 2, maxSweepAgeBars: 30, expiryBars: 12, sweepMinAtr: 0.02, sweepMaxAtr: 1.6,
  sweepConfirmation: 'close_reclaim', minRejection: 0.2, chochMinAtr: 0.02, minDisplacementAtr: 1, minDisplacementCandles: 2,
  minBodyMultiple: 1.2, fvgMinAtr: 0.1, fvgMinTicks: 2, minAtrRatio: 0.0001, entryConfirmation: 'close_reclaim',
  entryZone: 'full', minVolumeMultiple: 1.2, stopBufferAtr: 0.25, stopBufferTicks: 2, minRR: 2, objectiveR: 5,
  targetMode: 'liquidity', targetR: 5, maxTargetR: 8, minLiquidity: 1, maxQuoteAgeMs: 60000
});
export const DEFAULT_RISK = Object.freeze({
  maxRiskPct: 0.25, maxDailyLossPct: 1, minNetRR: 2, maxSpreadStopRatio: 0.2, maxSlippageR: 0.25,
  maxOrderNotional: 1000, maxPortfolioExposure: 0.25, maxConcentration: 0.25, maxPositions: 1,
  maxFreeMarginFraction: 0.8, minLiquidity: 1, maxQuoteAgeMs: 60000, maxProposalAgeMs: 300000,
  maxSignalAgeMs: 300000, maxDailyOrders: 3, maxConsecutiveLosses: 2
});
export const DEFAULT_QUALITY = Object.freeze({ structure: 0.3, trend: 0.25, liquidity: 0.2, scout: 0.1, volume: 0.1, news: 0.05 });

export const clean = (value, max = 240) => typeof value === 'string' ? value.trim().slice(0, max) : '';
export const finite = value => typeof value === 'number' && Number.isFinite(value);
export const positive = value => finite(value) && value > 0;
export const nonnegative = value => finite(value) && value >= 0;
export const timestamp = value => {
  if (!finite(value) || value <= 0) return null;
  return value < 1e11 ? value * 1000 : value;
};
export const proposalTimestamp = value => { if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) { const n = Date.parse(value); return Number.isFinite(n) && n > 0 ? n : null; } return timestamp(value); };
export const seconds = value => { const ms = timestamp(value); return ms === null ? null : Math.floor(ms / 1000); };
export const direction = value => ({ BUY:'BUY', LONG:'BUY', BULLISH:'BUY', UP:'BUY', UPTREND:'BUY', SELL:'SELL', SHORT:'SELL', BEARISH:'SELL', DOWN:'SELL', DOWNTREND:'SELL' }[String(value || '').toUpperCase()] || null);
export const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
export const hashText = value => { let h = 2166136261; for (const c of String(value)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); };
export function bounded(value, fallback, min, max) { return finite(value) && value >= min && value <= max ? value : fallback; }
export function strategyConfig(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ...DEFAULT_STRATEGY };
  const out = { ...DEFAULT_STRATEGY };
  for (const k of Object.keys(DEFAULT_STRATEGY)) if (Object.hasOwn(input, k) && typeof input[k] === typeof DEFAULT_STRATEGY[k]) out[k] = input[k];
  if (!['close_reclaim','rejection','displacement'].includes(out.sweepConfirmation)) out.sweepConfirmation = DEFAULT_STRATEGY.sweepConfirmation;
  if (!['close_reclaim','directional_close','volume'].includes(out.entryConfirmation)) out.entryConfirmation = DEFAULT_STRATEGY.entryConfirmation;
  if (!['full','midpoint'].includes(out.entryZone)) out.entryZone = DEFAULT_STRATEGY.entryZone;
  if (!['liquidity','objective','measured'].includes(out.targetMode)) out.targetMode = DEFAULT_STRATEGY.targetMode;
  out.swingSpan = Math.round(bounded(out.swingSpan, 2, 1, 5)); out.maxSweepAgeBars = Math.round(bounded(out.maxSweepAgeBars, 30, 3, 120));
  out.expiryBars = Math.round(bounded(out.expiryBars, 12, 1, 120)); out.minDisplacementCandles = Math.round(bounded(out.minDisplacementCandles, 2, 1, 6));
  for (const k of ['sweepMinAtr','sweepMaxAtr','minRejection','chochMinAtr','minDisplacementAtr','minBodyMultiple','fvgMinAtr','minAtrRatio','minVolumeMultiple','stopBufferAtr','minRR','objectiveR','targetR','maxTargetR']) out[k] = bounded(out[k], DEFAULT_STRATEGY[k], k === 'sweepMinAtr' || k === 'chochMinAtr' || k === 'minAtrRatio' ? 0 : 0.01, k === 'minRejection' ? 1 : 100);
  out.fvgMinTicks = Math.round(bounded(out.fvgMinTicks, 2, 0, 100)); out.stopBufferTicks = Math.round(bounded(out.stopBufferTicks, 2, 0, 100));
  if (out.sweepMaxAtr < out.sweepMinAtr) out.sweepMaxAtr = Math.max(out.sweepMinAtr, DEFAULT_STRATEGY.sweepMaxAtr);
  if (out.maxTargetR < out.minRR) out.maxTargetR = Math.max(out.minRR, DEFAULT_STRATEGY.maxTargetR);
  return out;
}
export function qualityWeights(input = {}) {
  const out = {};
  for (const k of Object.keys(DEFAULT_QUALITY)) out[k] = bounded(input?.[k], DEFAULT_QUALITY[k], 0, 1);
  const sum = Object.values(out).reduce((a,b) => a+b,0);
  if (!sum) return { ...DEFAULT_QUALITY };
  for (const k of Object.keys(out)) out[k] /= sum;
  return out;
}
