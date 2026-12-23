#!/usr/bin/env node
/* Weekly backtest of the Sniper Entry score:  npm run sniper:backtest [-- --count 5000 --symbols frxXAUUSD,R_100]
 *
 * Replays public 5-minute candles bar by bar through the same scoring code the dashboard uses. A signal enters at the
 * open of the next bar, exits at the stop (1.5 ATR) or TP2 (4.5 ATR), and one market holds one trade at a time. A bar
 * that touches both counts as the stop. Costs are a parameter (--cost, in R per trade, default 0.05). Read-only. */
import { pathToFileURL } from 'node:url';
import { MIN_CANDLES, levelsFor, scoreConfluence } from '../server/lib/confluence.js';
import { exitFrom, expectancyTable, resultInR } from '../server/execute.js';

export function backtest(candles, { min = 60, window = 300, cost = 0.05 } = {}) {
  const trades = [];
  for (let i = MIN_CANDLES; i < candles.length - 1; i++) {
    const s = scoreConfluence(candles.slice(Math.max(0, i + 1 - window), i + 1));
    if (!s.ok || Math.abs(s.score) < min) continue;
    const side = s.score > 0 ? 'LONG' : 'SHORT', lv = levelsFor(side, candles[i + 1].open, s.atr);
    if (!lv) continue;
    const t = { side, score: s.score, ...lv, time: candles[i + 1].time };
    let j = i + 1, x = null;
    for (; j < candles.length && !(x = exitFrom(t, candles[j])); j++);
    if (!x) break; /* still open at the end of the data: not counted */
    trades.push({ ...t, r: resultInR(t, x.price) - cost }); i = j;
  }
  return trades;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name, d) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : d; };
  const { createCandleFetcher } = await import('../server/lib/derivfeed.js'), { INSTRUMENTS } = await import('../server/lib/symbols.js');
  const codes = String(arg('symbols', INSTRUMENTS.filter((i) => i.deriv).map((i) => i.deriv).join(','))).split(','), count = Math.min(5000, Number(arg('count', 5000)) || 5000), cost = Number(arg('cost', 0.05)), feed = createCandleFetcher({ maxActive: 2 });
  const all = [70, 75, 80, 85].map((min) => ({ min, rows: [] }));
  let loaded = 0;
  for (const code of codes) {
    try {
      const candles = await feed.fetchCandlesByCode?.(code, 300, count) ?? await feed.fetchCandles(code, 300, count);
      for (const a of all) a.rows.push(...backtest(candles, { min: a.min, cost }));
      loaded++; console.log(code.padEnd(12), candles.length + ' candles');
    } catch (e) { console.log(code.padEnd(12), 'skipped: ' + String(e?.message || e).slice(0, 80)); }
  }
  if (!loaded) { console.error('\nNo market data could be loaded, so there is no result.'); process.exit(1); }
  console.log('\nEach threshold is replayed on its own. Cost per trade: ' + cost + ' R.');
  console.table(all.map((a) => { const [x] = expectancyTable(a.rows, [a.min]); return { threshold: a.min + '%', trades: x.trades, 'win rate %': x.winRate, 'expectancy (R)': x.expectancyR, enough: x.trades >= 30 ? 'yes' : 'no, fewer than 30' }; }));
  process.exit(0);
}
