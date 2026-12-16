/*
 * Portfolio / performance statistics over a list of trade results (user CSV,
 * Paper Trading history or a historical scenario). Decimal arithmetic for
 * money; statistics of R multiples in doubles. Past results only.
 */
import { Dec, parseDec } from './decimal.ts';

export interface TradeRow { readonly date: number; readonly instrument: string; readonly tf: string; readonly pnl: Dec; readonly r: number | null }
export interface CsvResult { readonly rows: TradeRow[]; readonly errors: string[]; readonly columns: string[] }

const MAX_ROWS = 5000;

/** Split one CSV line (quotes supported, no multi-line fields). */
export function splitCsv(line: string): string[] {
  const out: string[] = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',' || ch === ';' || ch === '\t') { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/**
 * Trade CSV: a header row with at least `date` and `pnl` (aliases: profit,
 * net, result); optional `instrument`/`symbol`, `tf`/`timeframe`, `r`. Rows
 * that fail validation are reported, never repaired.
 */
export function parseTradesCsv(text: string): CsvResult {
  const lines = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const errors: string[] = [];
  if (!lines.length) return { rows: [], errors: ['The CSV is empty.'], columns: [] };
  const head = splitCsv(lines[0] as string).map(h => h.toLowerCase().replace(/[^a-z]/g, ''));
  const col = (...names: string[]) => head.findIndex(h => names.includes(h));
  const iDate = col('date', 'time', 'closetime', 'closed', 'datetime'), iPnl = col('pnl', 'profit', 'net', 'result', 'netpnl', 'pl');
  const iSym = col('instrument', 'symbol', 'market'), iTf = col('tf', 'timeframe'), iR = col('r', 'rmultiple', 'rr');
  if (iDate < 0 || iPnl < 0) return { rows: [], errors: ['The header must contain a “date” column and a “pnl” (or profit / net / result) column.'], columns: head };
  if (lines.length - 1 > MAX_ROWS) errors.push(`Only the first ${MAX_ROWS} rows are read.`);
  const rows: TradeRow[] = [];
  lines.slice(1, MAX_ROWS + 1).forEach((line, k) => {
    const c = splitCsv(line), n = k + 2;
    const dRaw = c[iDate] ?? '';
    const t = /^\d{9,13}$/.test(dRaw) ? (dRaw.length > 10 ? Number(dRaw) : Number(dRaw) * 1000) : Date.parse(dRaw.includes('T') || dRaw.length <= 10 ? dRaw : dRaw.replace(' ', 'T') + 'Z');
    const pnl = parseDec(c[iPnl]);
    const r = iR >= 0 && (c[iR] ?? '') !== '' ? parseDec(c[iR]) : null;
    if (!Number.isFinite(t)) { if (errors.length < 12) errors.push(`Row ${n}: date “${dRaw.slice(0, 24)}” is not a date.`); return; }
    if (!pnl) { if (errors.length < 12) errors.push(`Row ${n}: pnl “${String(c[iPnl] ?? '').slice(0, 16)}” is not a number.`); return; }
    if (iR >= 0 && (c[iR] ?? '') !== '' && !r) { if (errors.length < 12) errors.push(`Row ${n}: R “${String(c[iR]).slice(0, 16)}” is not a number.`); return; }
    rows.push({ date: t, instrument: (iSym >= 0 ? c[iSym] ?? '' : '').slice(0, 24) || '—', tf: (iTf >= 0 ? c[iTf] ?? '' : '').slice(0, 8) || '—', pnl, r: r ? r.toNumber() : null });
  });
  rows.sort((a, b) => a.date - b.date);
  return { rows, errors, columns: head };
}

export interface PerfStats {
  readonly n: number; readonly wins: number; readonly losses: number; readonly flat: number;
  readonly net: Dec; readonly grossWin: Dec; readonly grossLoss: Dec;
  readonly winRate: number | null; readonly avgWin: Dec | null; readonly avgLoss: Dec | null;
  readonly profitFactor: Dec | null; readonly expectancy: Dec | null; readonly avgR: number | null;
  readonly maxDd: Dec; readonly maxDdPct: number | null; readonly finalEquity: Dec; readonly returnPct: number | null;
  readonly longestWin: number; readonly longestLoss: number; readonly equity: number[];
}

export function perfStats(rows: readonly { pnl: Dec; r: number | null }[], start: Dec): PerfStats {
  const zero = new Dec(0);
  let eq = start, peak = start, maxDd = zero, maxDdPct: number | null = null;
  let wins = 0, losses = 0, flat = 0, gw = zero, gl = zero, sw = 0, sl = 0, lw = 0, ll = 0;
  const equity = [start.toNumber()];
  for (const x of rows) {
    eq = eq.plus(x.pnl); equity.push(eq.toNumber());
    if (eq.gt(peak)) peak = eq;
    const dd = peak.minus(eq);
    if (dd.gt(maxDd)) { maxDd = dd; maxDdPct = peak.gt(0) ? dd.div(peak).times(100).toNumber() : null; }
    if (x.pnl.gt(0)) { wins++; gw = gw.plus(x.pnl); sw++; sl = 0; lw = Math.max(lw, sw); }
    else if (x.pnl.lt(0)) { losses++; gl = gl.plus(x.pnl.abs()); sl++; sw = 0; ll = Math.max(ll, sl); }
    else { flat++; sw = 0; sl = 0; }
  }
  const n = rows.length;
  const rs = rows.map(x => x.r).filter((x): x is number => x !== null);
  return {
    n, wins, losses, flat, net: eq.minus(start), grossWin: gw, grossLoss: gl,
    winRate: n ? (100 * wins) / n : null, avgWin: wins ? gw.div(wins) : null, avgLoss: losses ? gl.div(losses) : null,
    profitFactor: gl.gt(0) ? gw.div(gl) : null, expectancy: n ? eq.minus(start).div(n) : null, avgR: rs.length ? rs.reduce((a, x) => a + x, 0) / rs.length : null,
    maxDd, maxDdPct, finalEquity: eq, returnPct: start.gt(0) ? eq.minus(start).div(start).times(100).toNumber() : null,
    longestWin: lw, longestLoss: ll, equity
  };
}

/** Histogram buckets of R multiples (≤ −2, −2…−1, −1…0, 0…1, 1…2, 2…3, ≥ 3). */
export function rBuckets(rs: readonly number[]): { label: string; n: number; neg: boolean }[] {
  const edges = [-Infinity, -2, -1, 0, 1, 2, 3, Infinity];
  const labels = ['≤ −2R', '−2…−1R', '−1…0R', '0…1R', '1…2R', '2…3R', '≥ 3R'];
  return labels.map((label, i) => ({ label, n: rs.filter(x => x >= (edges[i] as number) && x < (edges[i + 1] as number)).length, neg: i < 3 }));
}
