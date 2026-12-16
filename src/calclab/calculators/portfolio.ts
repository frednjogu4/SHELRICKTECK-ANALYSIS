/* Portfolio & performance analytics over past (simulated or user-supplied) trade results. Past results only. */
import { Dec, fmt } from '../decimal.ts';
import { HUNDRED, ONE, Reader, done, pct, toneOf } from '../core.ts';
import { parseTradesCsv, perfStats, rBuckets, type TradeRow } from '../portfolio.ts';
import type { CalcDef, Row } from '../types.ts';

const SAMPLE_CSV = 'date,instrument,tf,pnl,r\n2026-10-01,XAU/USD,H1,120.50,1.2\n2026-10-02,EUR/USD,M15,-60,-1\n2026-10-03,XAU/USD,H1,-60,-1\n2026-10-06,GBP/USD,H4,185,1.8\n2026-10-07,EUR/USD,M15,-58.2,-1\n2026-10-08,XAU/USD,H1,95,0.9';

function groupBy(rows: readonly TradeRow[], key: (r: TradeRow) => string): string[][] {
  const m = new Map<string, TradeRow[]>();
  for (const r of rows) { const k = key(r); (m.get(k) ?? m.set(k, []).get(k)!).push(r); }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, xs]) => {
    const w = xs.filter(x => x.pnl.gt(0)).length;
    const net = xs.reduce((a, x) => a.plus(x.pnl), new Dec(0));
    return [k, String(xs.length), fmt((100 * w) / xs.length, 1) + '%', fmt(net, 2, { sign: true })];
  });
}

export const performance: CalcDef = {
  id: 'performance', name: 'Performance analytics', category: 'portfolio', version: 'performance@1',
  summary: 'Return, max drawdown, win rate, profit factor, expectancy, R distribution, equity curve, streaks and breakdowns by instrument and timeframe — from a CSV or your Paper Trading history.',
  keywords: ['portfolio', 'performance', 'drawdown', 'win rate', 'profit factor', 'expectancy', 'equity curve', 'csv', 'streak'],
  fields: [
    { key: 'src', label: 'Trade records', kind: 'select', def: 'csv', options: [{ value: 'csv', label: 'CSV (paste or import)' }, { value: 'paper', label: 'My Paper Trading history (read-only)' }] },
    { key: 'start', label: 'Starting balance', kind: 'number', def: '10000', showIf: v => v.src !== 'paper' },
    { key: 'csv', label: 'CSV — header needs date and pnl; optional instrument, tf, r', kind: 'textarea', def: SAMPLE_CSV, showIf: v => v.src !== 'paper', help: 'The default rows are SAMPLE data to show the format — replace them with your own records.' }
  ],
  compute(v, ctx) {
    const r = new Reader(v);
    const src = r.pick('src', 'Trade records', ['csv', 'paper'] as const, x => (x === 'csv' ? 'CSV (user-supplied)' : 'Paper Trading ledger (SIMULATED)'));
    let rows: TradeRow[] = [], start: Dec | null = null;
    const notes: string[] = [];
    let label = 'USER-SUPPLIED';
    if (src === 'paper') {
      const p = ctx.paperHistory();
      if (!p.ok) r.error(p.reason);
      else {
        start = new Dec(p.start); label = 'PAPER / SIMULATED';
        rows = p.trades.map(t => ({ date: t.at, instrument: t.symbol, tf: t.tf, pnl: new Dec(t.pnl), r: t.r }));
        r.row({ label: 'Starting balance (paper)', value: fmt(start, 2), unit: 'USD' });
        if (!rows.length) r.error('The Paper Trading ledger has no closed simulated trades in the current portfolio.');
      }
    } else {
      start = r.num('start', 'Starting balance', { gt: 0 });
      const parsed = parseTradesCsv(r.raw('csv'));
      rows = parsed.rows;
      if (!rows.length) r.error(parsed.errors[0] ?? 'No valid rows.');
      else if (parsed.errors.length) notes.push(...parsed.errors.map(e => `Skipped — ${e}`));
      r.row({ label: 'CSV rows', value: String(rows.length), unit: parsed.errors.length ? `${parsed.errors.length} problem(s)` : 'all valid' });
      if (r.raw('csv') === SAMPLE_CSV) { label = 'SAMPLE DATA'; notes.push('These are the SAMPLE rows shipped with the calculator, not real results.'); }
    }
    if (!r.ok || !start) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const s = perfStats(rows, start);
    const rs = rows.map(x => x.r).filter((x): x is number => x !== null);
    const results: Row[] = [
      { label: `Net result (${label})`, value: fmt(s.net, 2, { sign: true }), tone: toneOf(s.net), note: s.returnPct !== null ? `${fmt(s.returnPct, 2, { sign: true })}% on ${fmt(start, 2)}` : undefined },
      { label: 'Trades', value: String(s.n), unit: `${s.wins} W · ${s.losses} L · ${s.flat} flat` },
      { label: 'Win rate', value: s.winRate !== null ? fmt(s.winRate, 1) + '%' : 'N/A' },
      { label: 'Profit factor', value: s.profitFactor ? fmt(s.profitFactor, 2) : s.grossLoss.isZero() && s.grossWin.gt(0) ? '∞ (no losses)' : 'N/A' },
      { label: 'Expectancy per trade', value: s.expectancy ? fmt(s.expectancy, 2, { sign: true }) : 'N/A' },
      { label: 'Average win / loss', value: `${s.avgWin ? fmt(s.avgWin, 2) : 'N/A'} / ${s.avgLoss ? fmt(s.avgLoss, 2) : 'N/A'}` },
      { label: 'Average R', value: s.avgR !== null ? fmt(s.avgR, 2) + 'R' : 'N/A (no R column)', note: rs.length ? `${rs.length} trades with R` : undefined },
      { label: 'Max drawdown', value: `−${fmt(s.maxDd, 2)}`, tone: 'bear', note: s.maxDdPct !== null ? `${fmt(s.maxDdPct, 2)}% from peak` : undefined },
      { label: 'Longest streaks', value: `${s.longestWin} wins · ${s.longestLoss} losses` }
    ];
    return done(r, {
      formula: ['Equity = start + cumulative P/L', 'Max drawdown = largest fall from a running peak', 'Win rate = wins ÷ trades', 'Profit factor = gross wins ÷ gross losses', 'Expectancy = net ÷ trades', 'Return % = net ÷ start × 100'],
      steps: [`Σ wins = ${fmt(s.grossWin, 2)}, Σ losses = ${fmt(s.grossLoss, 2)}`, `${fmt(s.grossWin, 2)} ÷ ${fmt(s.grossLoss, 2)} = ${s.profitFactor ? fmt(s.profitFactor, 4) : 'N/A'}`, `${fmt(s.net, 2)} ÷ ${s.n} = ${s.expectancy ? fmt(s.expectancy, 4) : 'N/A'}`],
      results,
      table: { head: ['Group', 'Trades', 'Win rate', 'Net'], rows: [...groupBy(rows, x => 'Instrument · ' + x.instrument), ...groupBy(rows, x => 'Timeframe · ' + x.tf)] },
      chart: { kind: 'line', digits: 2, xLabels: ['start', ...rows.map(x => new Date(x.date).toISOString().slice(0, 10))], series: [{ label: `Equity (${label})`, color: '#e0b45c', points: s.equity }] },
      interpretation: `${label}: ${s.n} past trades returned ${s.returnPct !== null ? fmt(s.returnPct, 2, { sign: true }) + '%' : 'N/A'} with a maximum drawdown of ${s.maxDdPct !== null ? fmt(s.maxDdPct, 2) + '%' : 'N/A'}. Past results do not predict future results${s.n < 30 ? '; fewer than 30 trades is a very small sample' : ''}.`,
      limitations: [...notes, ...(rs.length ? [`R distribution: ${rBuckets(rs).map(b => `${b.label} ${b.n}`).join(', ')}`] : [])],
      assumptions: src === 'paper' ? ['Paper Trading results are SIMULATED (USD, after the simulator’s costs).'] : ['P/L values are as supplied, in one currency.']
    });
  }
};

export const compoundGrowth: CalcDef = {
  id: 'compound-growth', name: 'Compound growth illustration', category: 'portfolio', version: 'compound-growth@1',
  summary: 'How a balance would evolve at a constant hypothetical rate per period, with optional contributions — arithmetic, not an expectation.',
  keywords: ['compound', 'growth', 'interest', 'balance', 'projection'],
  fields: [
    { key: 'start', label: 'Starting balance', kind: 'number', def: '10000' },
    { key: 'rate', label: 'Rate per period (%)', kind: 'number', def: '1' },
    { key: 'n', label: 'Periods', kind: 'number', def: '24' },
    { key: 'add', label: 'Contribution per period', kind: 'number', def: '0', advanced: true }
  ],
  compute(v) {
    const r = new Reader(v);
    const start = r.num('start', 'Starting balance', { gt: 0 }), rate = r.num('rate', 'Rate', { gt: -100, max: 100, unit: '%' });
    const n = r.int('n', 'Periods', 1, 600), add = r.num('add', 'Contribution');
    if (!r.ok || !start || !rate || n === null || !add) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const g = ONE.plus(rate.div(HUNDRED));
    let b = start; const pts = [start.toNumber()];
    for (let i = 0; i < n; i++) { b = b.times(g).plus(add); pts.push(b.toNumber()); }
    const paid = start.plus(add.times(n));
    return done(r, {
      formula: ['Balanceₜ = Balanceₜ₋₁ × (1 + rate ÷ 100) + contribution'],
      steps: [`Growth factor per period = ${g}`, `After ${n} periods: ${fmt(b, 2)}`],
      results: [{ label: 'Final balance (illustration)', value: fmt(b, 2), tone: toneOf(b.minus(paid)) }, { label: 'Total contributed', value: fmt(paid, 2) }, { label: 'Growth on contributions', value: fmt(b.minus(paid), 2, { sign: true }), note: pct(b.minus(paid).div(paid).times(HUNDRED), 2) }],
      chart: { kind: 'line', digits: 2, xLabels: pts.map((_, i) => String(i)), series: [{ label: 'Balance (hypothetical)', color: '#e0b45c', points: pts }] },
      interpretation: 'A constant rate never happens in markets — real returns vary and can be negative. This only shows how compounding works.',
      limitations: ['Hypothetical illustration; not a forecast of any account or strategy.']
    });
  }
};

export const PORTFOLIO_CALCS: readonly CalcDef[] = [performance, compoundGrowth];
