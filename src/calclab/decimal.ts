/*
 * Decimal-safe arithmetic for the Calculator Lab (decimal.js, 34 significant
 * digits, ROUND_HALF_UP for display). Financial arithmetic (prices, money,
 * pips, ratios, levels) runs in Decimal so 0.1 + 0.2 is exactly 0.3; statistics
 * and indicators run in IEEE doubles through the shared Chart Desk engine and
 * are labelled as such.
 */
import Decimal from 'decimal.js';

export const Dec = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof Dec>;

export const ROUNDING_NOTE = 'Decimal arithmetic (34 significant digits); results rounded half-up for display only.';

const NUM_RE = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;

/** Parse user text into a Decimal (commas as thousands separators are accepted); null when not a number. */
export function parseDec(text: string | null | undefined): Dec | null {
  const s = String(text ?? '').trim().replace(/[\s_]/g, '').replace(/,(?=\d{3}(\D|$))/g, '');
  if (!s || !NUM_RE.test(s)) return null;
  try { const d = new Dec(s); return d.isFinite() ? d : null; } catch { return null; }
}

export const D = (v: number | string | Dec): Dec => new Dec(v);

/** Fixed decimal places, half-up, with thousands separators. */
export function fmt(v: Dec | number | null | undefined, dp: number, opts: { sign?: boolean; group?: boolean } = {}): string {
  if (v === null || v === undefined) return 'N/A';
  const d = typeof v === 'number' ? (Number.isFinite(v) ? new Dec(v) : null) : v;
  if (!d || !d.isFinite()) return 'N/A';
  const places = Math.max(0, Math.min(12, Math.round(dp)));
  let s = d.toFixed(places, Decimal.ROUND_HALF_UP);
  if (s.startsWith('-') && /^-0(\.0+)?$/.test(s)) s = s.slice(1);
  if (opts.group !== false) {
    const neg = s.startsWith('-'), body = neg ? s.slice(1) : s;
    const [i, f] = body.split('.');
    s = (neg ? '-' : '') + (i as string).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f !== undefined ? '.' + f : '');
  }
  if (opts.sign && d.gt(0)) s = '+' + s;
  return s;
}

export function decimalsOf(step: Dec | number): number {
  const d = typeof step === 'number' ? new Dec(step) : step;
  return Math.max(0, d.decimalPlaces());
}

/** Sum / mean of Decimals. */
export const sum = (xs: readonly Dec[]): Dec => xs.reduce((a, x) => a.plus(x), new Dec(0));
export const mean = (xs: readonly Dec[]): Dec | null => (xs.length ? sum(xs).div(xs.length) : null);
