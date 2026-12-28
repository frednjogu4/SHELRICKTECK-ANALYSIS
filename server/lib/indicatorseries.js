/* Shared aligned indicator math. Warm-up entries are null; no data is padded or fabricated. */
const finite = v => typeof v === 'number' && Number.isFinite(v);
const integer = n => Number.isInteger(n) && n > 0;
const valid = (v, n = 1) => Array.isArray(v) && integer(n) && Array.from(v).every(finite);
const blank = n => new Array(n).fill(null);
export function smaAligned(values, period) {
  const out = blank(Array.isArray(values) ? values.length : 0);
  if (!valid(values, period) || values.length < period) return out;
  let sum = 0; for (let i = 0; i < period; i++) sum += values[i]; out[period - 1] = sum / period;
  for (let i = period; i < values.length; i++) { sum += values[i] - values[i - period]; out[i] = sum / period; }
  return out;
}
export function emaAligned(values, period) {
  const out = blank(Array.isArray(values) ? values.length : 0);
  if (!valid(values, period) || values.length < period) return out;
  const k = 2 / (period + 1); let prev = 0; for (let i = 0; i < period; i++) prev += values[i]; prev /= period; out[period - 1] = prev;
  for (let i = period; i < values.length; i++) { prev = values[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}
export function rsiAligned(values, period = 14) {
  const out = blank(Array.isArray(values) ? values.length : 0);
  if (!valid(values, period) || values.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const d = values[i] - values[i - 1]; if (d > 0) gain += d; else loss -= d; }
  gain /= period; loss /= period;
  const value = () => gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : gain === 0 ? 0 : 100 - 100 / (1 + gain / loss);
  out[period] = value();
  for (let i = period + 1; i < values.length; i++) { const d = values[i] - values[i - 1]; gain = (gain * (period - 1) + Math.max(d, 0)) / period; loss = (loss * (period - 1) + Math.max(-d, 0)) / period; out[i] = value(); }
  return out;
}
export function macdAligned(values, fast = 12, slow = 26, signal = 9) {
  const n = Array.isArray(values) ? values.length : 0, empty = { line: blank(n), signal: blank(n), histogram: blank(n) };
  if (!valid(values, fast) || !integer(slow) || !integer(signal) || fast >= slow || n < slow) return empty;
  const f = emaAligned(values, fast), s = emaAligned(values, slow), line = blank(n);
  for (let i = slow - 1; i < n; i++) line[i] = f[i] - s[i];
  const tail = line.slice(slow - 1), sig = emaAligned(tail, signal), aligned = blank(n);
  for (let i = 0; i < sig.length; i++) aligned[slow - 1 + i] = sig[i];
  return { line, signal: aligned, histogram: line.map((v, i) => v !== null && aligned[i] !== null ? v - aligned[i] : null) };
}
export function bollingerAligned(values, period = 20, mult = 2) {
  const n = Array.isArray(values) ? values.length : 0, out = { upper: blank(n), mid: blank(n), lower: blank(n) };
  if (!valid(values, period) || !finite(mult) || mult <= 0 || n < period) return out;
  out.mid = smaAligned(values, period);
  for (let i = period - 1; i < n; i++) { const m = out.mid[i]; let sum = 0; for (let j = i - period + 1; j <= i; j++) sum += (values[j] - m) ** 2; const sd = Math.sqrt(sum / period); out.upper[i] = m + sd * mult; out.lower[i] = m - sd * mult; }
  return out;
}
export function atrAligned(candles, period = 14) {
  const n = Array.isArray(candles) ? candles.length : 0, out = blank(n);
  if (!integer(period) || n < period || !candles.every(c => c && [c.high, c.low, c.close].every(finite) && c.high >= c.low)) return out;
  const tr = candles.map((c, i) => i === 0 ? c.high - c.low : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close)));
  let v = 0; for (let i = 0; i < period; i++) v += tr[i]; v /= period; out[period - 1] = v;
  for (let i = period; i < n; i++) { v = (v * (period - 1) + tr[i]) / period; out[i] = v; }
  return out;
}
export function stochasticAligned(candles, period = 14, smooth = 3, signal = 3) {
  const n = Array.isArray(candles) ? candles.length : 0, out = { k: blank(n), d: blank(n) };
  if (!integer(period) || !integer(smooth) || !integer(signal) || n < period || !candles.every(c => c && [c.high, c.low, c.close].every(finite) && c.high >= c.low)) return out;
  const raw = [];
  for (let i = period - 1; i < n; i++) { let hi = -Infinity, lo = Infinity; for (let j = i - period + 1; j <= i; j++) { hi = Math.max(hi, candles[j].high); lo = Math.min(lo, candles[j].low); } raw.push(hi === lo ? 50 : 100 * (candles[i].close - lo) / (hi - lo)); }
  const k = smaAligned(raw, smooth), d = smaAligned(k.filter(finite), signal);
  for (let i = 0; i < k.length; i++) out.k[period - 1 + i] = k[i];
  for (let i = 0; i < d.length; i++) out.d[period - 1 + smooth - 1 + i] = d[i];
  return out;
}
