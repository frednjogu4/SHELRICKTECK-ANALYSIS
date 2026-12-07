import {createHash} from 'node:crypto';
import {config} from './config.js';

const positive = n => Number.isFinite(n) && n > 0;
export function validateHistory(input, timeframe = 'M1') {
  if (!input || input.schema !== 'sniper-history-v1' || typeof input.synthetic !== 'boolean') throw Error('HISTORY_SCHEMA');
  if (!config.symbols.includes(input.pair) || !config.timeframes[timeframe]) throw Error('HISTORY_INSTRUMENT');
  if (!['MT5_EXPORT', 'DERIV_PUBLIC_EXPORT', 'OTHER_HISTORICAL', 'TEST_FIXTURE'].includes(input.source)) throw Error('HISTORY_SOURCE');
  if ((input.source === 'TEST_FIXTURE') !== input.synthetic) throw Error('HISTORY_PROVENANCE');
  const costs = input.costs;
  const costKeys = ['unitValueUsd','unitStep','minimumUnits','maximumUnits','commissionPerUnitUsd','slippagePrice'];
  if (!costs || Object.keys(costs).length !== costKeys.length || Object.keys(costs).some(k => !costKeys.includes(k))) throw Error('HISTORY_COST_SCHEMA');
  if (!costs || !positive(costs.unitValueUsd) || !positive(costs.unitStep) || !positive(costs.minimumUnits) || !positive(costs.maximumUnits) || costs.maximumUnits < costs.minimumUnits ||
      !Number.isFinite(costs.commissionPerUnitUsd) || costs.commissionPerUnitUsd < 0 || !Number.isFinite(costs.slippagePrice) || costs.slippagePrice < 0) throw Error('HISTORY_COSTS_REQUIRED');
  for (const tf of new Set([timeframe, 'H1', 'H4'])) {
    const rows = input.frames?.[tf], seconds = config.timeframes[tf];
    if (!Array.isArray(rows) || rows.length < 202 || rows.length > 1_000_000) throw Error('HISTORY_WARMUP');
    let previous = null;
    for (const row of rows) {
      if (!Number.isSafeInteger(row.time) || row.time < 0 || row.time % seconds !== 0 ||
          !['open', 'high', 'low', 'close'].every(k => positive(row[k])) ||
          row.high < Math.max(row.open, row.close, row.low) || row.low > Math.min(row.open, row.close, row.high) ||
          !Number.isFinite(row.spread) || row.spread < 0 || row.spread / 2 >= row.low || (row.volume != null && (!Number.isFinite(row.volume) || row.volume < 0))) throw Error('HISTORY_BAR_INVALID');
      if (!input.synthetic && (row.time + seconds) * 1000 > Date.now()) throw Error('HISTORY_FUTURE_OR_OPEN_BAR');
      // Explicit discontinuity is allowed for sessions, never silently bridged in analysis.
      if (previous !== null && row.time <= previous) throw Error('HISTORY_ORDER');
      previous = row.time;
    }
  }
  return input;
}

export function historyDigest(input) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

// Only bars whose closing times are known at decision time are exposed.
export function historicalSnapshot(input, timeframe, now) {
  const frames = {};
  for (const tf of new Set([timeframe, 'H1', 'H4'])) {
    const seconds = config.timeframes[tf];
    const rows = input.frames[tf];
    let low = 0, high = rows.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if ((rows[mid].time + seconds) * 1000 <= now) low = mid + 1;
      else high = mid;
    }
    frames[tf] = rows.slice(Math.max(0, low - 240), low);
  }
  const bar = frames[timeframe].at(-1);
  return {pair: input.pair, timeframe, frames, now, synthetic: input.synthetic,
    quote: bar ? {bid: bar.close - bar.spread / 2, ask: bar.close + bar.spread / 2, at: now, synthetic: input.synthetic} : null};
}
