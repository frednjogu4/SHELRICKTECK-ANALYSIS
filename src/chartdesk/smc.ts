/*
 * Smart-money overlays for any instrument and timeframe — the Strategy
 * Builder's documented engine (src/strategy: swings, BOS / CHOCH with a close
 * beyond the swing ± ATR margin, sweeps, order blocks, fair value gaps,
 * liquidity / equal highs-lows) applied to the chart's own closed candles, plus
 * premium / discount and supply / demand zones defined below. Settings are the
 * user's Strategy Builder settings when saved, else its defaults.
 *
 * Only CLOSED candles confirm anything; the forming candle can at most give a
 * PROVISIONAL break. Every object carries its timeframe, time, status and the
 * evidence that created it.
 */
import type { StrategyConfig } from '../strategy/config.ts';
import { DEFAULT_CONFIG } from '../strategy/config.ts';
import { detectBreaks, findSwings, readRange, trendFromSwings, fmt, iso } from '../strategy/structure.ts';
import { detectFvgs, detectOrderBlocks } from '../strategy/zones.ts';
import { tfLiquidity } from '../strategy/liquidity.ts';
import type { Candle, Fvg, LiquidityLevel, OrderBlock, RangeRead, StructureEvent, Sweep, Swing, Tf, TrendState } from '../strategy/types.ts';
import type { Bar, TfId } from './types.ts';
import { atr as atrLine } from './indicators.ts';

export interface PdZone { readonly high: number; readonly low: number; readonly eq: number; readonly zone: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM'; readonly highT: number; readonly lowT: number; readonly evidence: string }
export interface SdZone { readonly id: string; readonly kind: 'DEMAND' | 'SUPPLY'; readonly top: number; readonly bottom: number; readonly t: number; readonly departT: number; readonly status: 'FRESH' | 'TESTED' | 'BROKEN'; readonly statusT: number | null; readonly evidence: string }

export interface SmcResult {
  readonly tf: TfId;
  readonly ok: boolean;
  readonly reason: string;
  readonly swings: readonly Swing[];
  readonly events: readonly StructureEvent[];
  readonly internal: readonly StructureEvent[];
  readonly sweeps: readonly Sweep[];
  readonly obs: readonly OrderBlock[];
  readonly fvgs: readonly Fvg[];
  readonly liquidity: readonly LiquidityLevel[];
  readonly pd: PdZone | null;
  readonly sd: readonly SdZone[];
  readonly trend: TrendState;
  readonly range: RangeRead | null;
  readonly atr: number | null;
  readonly lastClose: number | null;
  readonly closedBars: number;
  readonly cfg: StrategyConfig;
}

export const SMC_RULES: readonly { readonly name: string; readonly rule: string }[] = [
  { name: 'Swing point', rule: 'A pivot high / low stronger than the N candles on each side (N = swing sensitivity). Known only after N more candles closed.' },
  { name: 'BOS / CHOCH', rule: 'A candle CLOSE beyond the latest unbroken swing by at least the ATR margin. With the structural trend = BOS, against it = CHOCH. A wick beyond that closes back inside is a sweep, not a break. The forming candle only gives PROVISIONAL breaks.' },
  { name: 'Liquidity sweep', rule: 'A wick beyond a swing high / low with the close back on the other side of it.' },
  { name: 'Order block', rule: 'The last opposite candle before a displacement of at least the OB ATR multiple that confirmed an external BOS / CHOCH. INVALIDATED on a close beyond it, MITIGATED when traded through, RETESTED_HELD when touched and held, ACTIVE otherwise.' },
  { name: 'Fair value gap', rule: 'Three closed candles with a gap between candle 1 and candle 3 of at least the FVG ATR multiple, the middle candle a displacement candle (body ≥ 50 % of range). Filled % = deepest later retrace.' },
  { name: 'Liquidity pool / EQH / EQL', rule: 'Recent swing highs (buy-side) and lows (sell-side); two swings within the equal tolerance × ATR form equal highs / lows. Status SWEPT / TAKEN when later price traded through.' },
  { name: 'Premium / discount', rule: 'Dealing range = the latest confirmed external swing high and swing low. Above the 50 % level = premium, below = discount, within ±5 % of the range around it = equilibrium.' },
  { name: 'Supply / demand', rule: 'A base of 1–3 closed candles, each with range ≤ 1 ATR and body ≤ 50 % of its range, followed by a departure candle with body ≥ 1.5 ATR. Departure up = demand (zone = base low … base high), down = supply. FRESH until price returns into the zone, TESTED when it returned and closed back out, BROKEN on a close beyond the far edge.' }
];

const toCandles = (b: readonly Bar[]): Candle[] => b.map(x => ({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v }));
const lastFin = (a: readonly (number | null)[]): number | null => { for (let i = a.length - 1; i >= 0; i--) { const v = a[i]; if (typeof v === 'number') return v; } return null; };

export function supplyDemand(tf: TfId, c: readonly Candle[], atr: readonly (number | null)[]): SdZone[] {
  const out: SdZone[] = [];
  for (let j = 1; j < c.length; j++) {
    const d = c[j] as Candle, a = atr[j - 1];
    if (typeof a !== 'number' || a <= 0) continue;
    const body = Math.abs(d.c - d.o);
    if (body < 1.5 * a) continue;
    /* base: up to three indecision candles right before the departure */
    let k = j - 1, n = 0;
    while (k >= 0 && n < 3) {
      const b = c[k] as Candle, r = b.h - b.l;
      if (r <= a && (r === 0 || Math.abs(b.c - b.o) <= 0.5 * r)) { k--; n++; } else break;
    }
    if (n === 0) continue;
    const base = c.slice(k + 1, j);
    const top = Math.max(...base.map(b => b.h)), bottom = Math.min(...base.map(b => b.l));
    const up = d.c > d.o;
    let status: SdZone['status'] = 'FRESH', statusT: number | null = null;
    for (let x = j + 1; x < c.length; x++) {
      const b = c[x] as Candle;
      if (up ? b.c < bottom : b.c > top) { status = 'BROKEN'; statusT = b.t; break; }
      if (status === 'FRESH' && (up ? b.l <= top : b.h >= bottom)) { status = 'TESTED'; statusT = b.t; }
    }
    out.push({
      id: `${tf}-SD-${up ? 'D' : 'S'}-${(base[0] as Candle).t}`, kind: up ? 'DEMAND' : 'SUPPLY', top, bottom, t: (base[0] as Candle).t, departT: d.t, status, statusT,
      evidence: `${n} base candle${n > 1 ? 's' : ''} from ${iso((base[0] as Candle).t)} (each ≤ 1 ATR, small bodies), then a ${(body / a).toFixed(1)} ATR ${up ? 'bullish' : 'bearish'} departure candle at ${iso(d.t)}.`
    });
  }
  /* newest first; overlapping duplicates of the same kind keep the newest */
  const kept: SdZone[] = [];
  for (const z of out.sort((x, y) => y.t - x.t)) if (!kept.some(k => k.kind === z.kind && z.top >= k.bottom && z.bottom <= k.top)) kept.push(z);
  return kept.slice(0, 10);
}

export function premiumDiscount(swings: readonly Swing[], close: number | null): PdZone | null {
  if (close === null) return null;
  const hi = [...swings].reverse().find(s => s.kind === 'HIGH'), lo = [...swings].reverse().find(s => s.kind === 'LOW');
  if (!hi || !lo || hi.price <= lo.price) return null;
  const eq = (hi.price + lo.price) / 2, band = 0.05 * (hi.price - lo.price);
  const zone: PdZone['zone'] = close > eq + band ? 'PREMIUM' : close < eq - band ? 'DISCOUNT' : 'EQUILIBRIUM';
  return { high: hi.price, low: lo.price, eq, zone, highT: hi.t, lowT: lo.t, evidence: `Dealing range ${fmt(lo.price)} (swing low ${iso(lo.t)}) – ${fmt(hi.price)} (swing high ${iso(hi.t)}); 50 % = ${fmt(eq)}; last close ${fmt(close)} is in ${zone.toLowerCase()}.` };
}

const memo = new WeakMap<readonly Bar[], Map<string, SmcResult>>();

/** Run the overlays on a chart series (closed candles + optional forming). */
export function analyzeSmc(tf: TfId, closed: readonly Bar[], forming: Bar | null, cfg: StrategyConfig = DEFAULT_CONFIG): SmcResult {
  const key = tf + '|' + (forming ? forming.t + ':' + forming.c : '-') + '|' + cfg.swingStrength + cfg.internalSwingStrength + cfg.bosMinAtr + cfg.chochMinAtr + cfg.obDisplacementAtr + cfg.fvgMinAtr + cfg.equalTolAtr + String(cfg.bosCloseConfirm);
  let m = memo.get(closed);
  if (!m) { m = new Map(); memo.set(closed, m); }
  const hit = m.get(key);
  if (hit) return hit;
  const out = run(tf, closed, forming, cfg);
  m.set(key, out);
  return out;
}

function run(tf: TfId, closed: readonly Bar[], forming: Bar | null, cfg: StrategyConfig): SmcResult {
  const empty = (reason: string): SmcResult => ({ tf, ok: false, reason, swings: [], events: [], internal: [], sweeps: [], obs: [], fvgs: [], liquidity: [], pd: null, sd: [], trend: 'UNKNOWN', range: null, atr: null, lastClose: closed[closed.length - 1]?.c ?? null, closedBars: closed.length, cfg });
  const need = Math.max(40, cfg.swingStrength * 4 + cfg.atrPeriod + 5);
  if (closed.length < need) return empty(`Needs at least ${need} closed candles; ${closed.length} available.`);
  const c = toCandles(closed);
  const label = tf as unknown as Tf; /* label only: the engine functions use it for ids and text */
  const atr = atrLine(closed, cfg.atrPeriod);
  const swings = findSwings(c, cfg.swingStrength);
  const fc = forming ? { t: forming.t, o: forming.o, h: forming.h, l: forming.l, c: forming.c } : null;
  const ext = detectBreaks(label, c, swings, atr, cfg.swingStrength, { closeConfirm: cfg.bosCloseConfirm, bosMinAtr: cfg.bosMinAtr, chochMinAtr: cfg.chochMinAtr, scope: 'external', forming: fc });
  const iswings = findSwings(c, cfg.internalSwingStrength);
  const int = detectBreaks(label, c, iswings, atr, cfg.internalSwingStrength, { closeConfirm: cfg.bosCloseConfirm, bosMinAtr: cfg.bosMinAtr, chochMinAtr: cfg.chochMinAtr, scope: 'internal', forming: null });
  const obs = detectOrderBlocks(label, c, ext.events, swings, atr, cfg.obDisplacementAtr);
  const fvgs = detectFvgs(label, c, atr, cfg.fvgMinAtr, cfg.zoneNearAtr);
  const lastAtr = lastFin(atr);
  const liquidity = tfLiquidity(label, c, swings, lastAtr, cfg.equalTolAtr);
  const trend = trendFromSwings(swings);
  const close = (c[c.length - 1] as Candle).c;
  return {
    tf, ok: true, reason: '', swings, events: ext.events, internal: int.events.slice(-30), sweeps: ext.sweeps, obs, fvgs, liquidity,
    pd: premiumDiscount(swings, close), sd: supplyDemand(tf, c, atr), trend, range: readRange(c, lastAtr, ext.events, trend), atr: lastAtr, lastClose: close, closedBars: closed.length, cfg
  };
}
