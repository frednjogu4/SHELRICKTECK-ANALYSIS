/* Pro Scalper — small presentational helpers (no state, no side effects). */
import type { ReactNode } from 'react';
import { eatClock, eatDate } from '../command/sessions.ts';
import type { DataStatus } from '../marketstate/types.ts';
import type { Tone } from './indicators.ts';

export function Badge({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string | undefined }) {
  return <span className={'ps2-badge t-' + tone} title={title}>{children}</span>;
}

export function Card({ id, title, right, children, cls }: { id: string; title: string; right?: ReactNode; children: ReactNode; cls?: string }) {
  return (
    <section className={'ps2-card' + (cls ? ' ' + cls : '')} id={'ps2-' + id} aria-labelledby={'ps2-h-' + id}>
      <header className="ps2-card-head"><h3 id={'ps2-h-' + id}>{title}</h3><span className="ps2-grow" />{right}</header>
      <div className="ps2-card-body">{children}</div>
    </section>
  );
}

export function KV({ k, v, tone, note }: { k: string; v: ReactNode; tone?: Tone | undefined; note?: string | undefined }) {
  return <div className="ps2-kv"><dt>{k}</dt><dd className={tone ? 't-' + tone : undefined} title={note}>{v}</dd></div>;
}

export function StatusChip({ s, why }: { s: DataStatus; why?: string | undefined }) {
  const tone: Tone = s === 'LIVE' ? 'bull' : s === 'DELAYED' || s === 'CACHED' || s === 'STALE' ? 'warn' : s === 'LOADING' ? 'muted' : 'bear';
  return <span className={'ps2-status t-' + tone} title={why}><i aria-hidden="true" />{s}</span>;
}

export const dirTone = (d: string | null | undefined): Tone => (d === 'BUY' || d === 'BULLISH' || d === 'UPTREND' || d === 'BUYERS' || d === 'ABOVE' || d === 'BELOW PRICE' ? 'bull' : d === 'SELL' || d === 'BEARISH' || d === 'DOWNTREND' || d === 'SELLERS' || d === 'BELOW' || d === 'ABOVE PRICE' ? 'bear' : d === 'UNKNOWN' || d === 'N/A' || d === 'INSUFFICIENT DATA' || d == null ? 'muted' : 'neutral');
export const px = (v: number | null | undefined, d: number): string => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(Math.max(0, Math.min(8, d))) : 'N/A');
export const num = (v: number | null | undefined, d = 1): string => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : 'N/A');
export const signed = (v: number | null | undefined, d = 2): string => (typeof v === 'number' && Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(d) : 'N/A');
export function when(ms: number | null | undefined, nowMs: number): string {
  if (!ms || !Number.isFinite(ms)) return 'N/A';
  const sameDay = eatDate(ms) === eatDate(nowMs);
  return (sameDay ? '' : eatDate(ms, false) + ' ') + eatClock(ms, true) + ' EAT';
}
export function ago(ms: number | null | undefined, nowMs: number): string {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((nowMs - ms) / 1000));
  return s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago';
}
export const candleTime = (t: number | null | undefined, nowMs: number) => (t ? when(t * 1000, nowMs) : 'N/A');
