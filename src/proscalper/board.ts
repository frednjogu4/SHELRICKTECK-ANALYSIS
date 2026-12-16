/*
 * Market Direction board: one reading per market from the SAME signal engine
 * (evaluate) the Pro Scalper dashboard uses — no second scoring.
 *
 * Reading of a market:
 *   BUY / SELL                 every filter passed (confirmed, as on the dashboard)
 *   LEANING BUY / LEANING SELL the filters did not all pass, but the weighted
 *                              evidence clearly favours one side (lean present and
 *                              confidence ≥ the "clear direction" level). NOT confirmed.
 *   WAIT                       no clear direction (balanced, or confidence below the level)
 *   INSUFFICIENT DATA          required candles are missing — no direction is shown
 *   STALE                      no newer candle since the reading expired — the old
 *                              direction is not shown as current
 *
 * Analysis only: nothing here can place, modify or close an order.
 */
import type { MsSeries, MsTf } from '../marketstate/types.ts';
import { MS_TF } from '../marketstate/types.ts';
import type { HtfId, PsSettings } from './config.ts';
import { HTFS } from './config.ts';
import type { SignalRead } from './engine.ts';
import type { Tone } from './indicators.ts';

export type BoardKind = 'BUY' | 'SELL' | 'LEANING BUY' | 'LEANING SELL' | 'WAIT' | 'INSUFFICIENT DATA' | 'STALE' | 'QUEUED';

export interface BoardReading {
  readonly kind: BoardKind;
  /** BUY / SELL only when every filter passed. */
  readonly confirmed: boolean;
  /** The side the evidence favours (also for LEANING and STALE), or null. */
  readonly side: 'BUY' | 'SELL' | null;
  readonly tone: Tone;
  /** One line from the computed result: the first failed filter, conflict or the headline. */
  readonly why: string;
}

/** Timeframes the board needs for a market with these settings (signal TF, 15M setup, enabled higher TFs). */
export function neededTfs(s: PsSettings): MsTf[] {
  const out: MsTf[] = [s.signalTf];
  if (!out.includes('M15')) out.push('M15');
  for (const h of HTFS as readonly HtfId[]) if (s.tfRules.htf[h] && !out.includes(h)) out.push(h);
  return out;
}

/** The board reading of a computed signal. */
export function boardReadingOf(sig: SignalRead | null, leanMin: number, nowSec: number): BoardReading {
  if (!sig) return { kind: 'QUEUED', confirmed: false, side: null, tone: 'muted', why: 'Waiting for its turn to load candles.' };
  const firstFail = sig.gates.find(g => g.pass === false);
  if (sig.direction === 'INSUFFICIENT DATA') {
    const g = sig.gates.find(x => x.critical && x.pass === false);
    return { kind: 'INSUFFICIENT DATA', confirmed: false, side: null, tone: 'muted', why: g ? `${g.label}: ${g.detail}` : sig.headline };
  }
  if (sig.validUntil !== null && nowSec > sig.validUntil) {
    return { kind: 'STALE', confirmed: false, side: null, tone: 'muted', why: `No newer candle since the reading expired${sig.lean ? ` (it last leaned ${sig.lean})` : ''}; it is not shown as current.` };
  }
  if (sig.direction === 'BUY' || sig.direction === 'SELL') {
    return { kind: sig.direction, confirmed: true, side: sig.direction, tone: sig.direction === 'BUY' ? 'bull' : 'bear', why: sig.headline };
  }
  if (sig.lean && sig.confidence !== null && sig.confidence >= leanMin) {
    const reason = sig.conflicts[0] ?? (firstFail ? `${firstFail.label}: ${firstFail.detail}` : sig.headline);
    return { kind: sig.lean === 'BUY' ? 'LEANING BUY' : 'LEANING SELL', confirmed: false, side: sig.lean, tone: sig.lean === 'BUY' ? 'bull' : 'bear', why: `Not confirmed — ${reason}` };
  }
  const why = !sig.lean ? 'The weighted evidence is balanced: no side leads.' : `Evidence leans ${sig.lean} but only at confidence ${sig.confidence ?? 'N/A'} (clear direction needs ${leanMin}).`;
  return { kind: 'WAIT', confirmed: false, side: null, tone: 'neutral', why };
}

/** Percent change of the newest closed close vs `bars` closed candles earlier (null without enough candles). */
export function moveOf(s: MsSeries | null | undefined, bars: number): number | null {
  const c = s?.closed;
  if (!c || c.length <= bars) return null;
  const a = c[c.length - 1 - bars], b = c[c.length - 1];
  if (!a || !b || !(a.c > 0)) return null;
  return ((b.c - a.c) / a.c) * 100;
}
/** Movement over 1 h and 4 h from closed 15M candles. */
export function movementOf(m15: MsSeries | null | undefined): { h1: number | null; h4: number | null } {
  const per = 3600 / MS_TF.M15.sec;
  return { h1: moveOf(m15, per), h4: moveOf(m15, per * 4) };
}

/** Sort order: confirmed first, then leaning (by confidence), WAIT, STALE, missing data, queued. */
export function boardRank(r: BoardReading, confidence: number | null): number {
  const base = r.confirmed ? 0 : r.kind.startsWith('LEANING') ? 1000 : r.kind === 'WAIT' ? 2000 : r.kind === 'STALE' ? 3000 : r.kind === 'INSUFFICIENT DATA' ? 4000 : 5000;
  return base + (100 - (confidence ?? 0));
}
