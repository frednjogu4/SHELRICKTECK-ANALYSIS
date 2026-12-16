/* Market State Intelligence Centre — small presentational helpers (no state, no side effects). */
import type { ReactNode } from 'react';
import { eatClock, eatDate } from '../command/sessions.ts';
import type { DataStatus } from './types.ts';

export type Tone = 'bull' | 'bear' | 'neutral' | 'gold' | 'warn' | 'muted';

const PATHS: Readonly<Record<string, string>> = {
  overview: 'M3 13h4v8H3zM10 8h4v13h-4zM17 3h4v18h-4z',
  matrix: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  chart: 'M3 20h18M6 16V9M10 16V5M14 16v-6M18 16V7',
  trend: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  structure: 'M3 18l4-6 3 3 4-8 3 4 4-5',
  liquidity: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
  volatility: 'M2 12h3l3-7 4 14 3-9 2 2h5',
  momentum: 'M4 12a8 8 0 1 1 16 0M12 12l5-4',
  levels: 'M3 6h18M3 12h18M3 18h18',
  regime: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5',
  sessions: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 3',
  confluence: 'M8 12a4 4 0 1 0 8 0a4 4 0 0 0-8 0M2 12h6M16 12h6',
  commentary: 'M4 5h16v11H8l-4 4z',
  alerts: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20h4',
  data: 'M4 6c0-2 16-2 16 0v12c0 2-16 2-16 0zM4 6c0 2 16 2 16 0M4 12c0 2 16 2 16 0',
  settings: 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2'
};

export function Icon({ name }: { name: string }) {
  return <svg className="ms2-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name] ?? PATHS.overview} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export function Badge({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string | undefined }) {
  return <span className={'ms2-badge t-' + tone} title={title}>{children}</span>;
}

export function Card({ id, icon, title, right, children, wide }: { id: string; icon: string; title: string; right?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <section className={'ms2-card' + (wide ? ' wide' : '')} id={'ms2-' + id} aria-labelledby={'ms2-h-' + id}>
      <header className="ms2-card-head"><Icon name={icon} /><h3 id={'ms2-h-' + id}>{title}</h3><span className="ms2-grow" />{right}</header>
      <div className="ms2-card-body">{children}</div>
    </section>
  );
}

export function KV({ k, v, tone, note }: { k: string; v: ReactNode; tone?: Tone | undefined; note?: string | undefined }) {
  return <div className="ms2-kv"><dt>{k}</dt><dd className={tone ? 't-' + tone : undefined} title={note}>{v}</dd></div>;
}

export function Meter({ value, tone, label }: { value: number | null; tone: Tone; label: string }) {
  const v = value === null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="ms2-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined} aria-valuetext={value === null ? 'N/A' : String(value)}>
      <div className={'ms2-meter-fill t-' + tone} style={{ width: v + '%' }} />
      <span className="mono">{value === null ? 'N/A' : value}</span>
    </div>
  );
}

export function StatusChip({ s, why }: { s: DataStatus; why?: string | undefined }) {
  const tone: Tone = s === 'LIVE' ? 'bull' : s === 'DELAYED' || s === 'CACHED' ? 'warn' : s === 'STALE' ? 'warn' : s === 'LOADING' ? 'muted' : 'bear';
  return <span className={'ms2-status t-' + tone} title={why}><i aria-hidden="true" />{s}</span>;
}

export const dirTone = (d: string | null | undefined): Tone => (d === 'BULLISH' || d === 'UPTREND' || d === 'BUYERS' || d === 'UP' ? 'bull' : d === 'BEARISH' || d === 'DOWNTREND' || d === 'SELLERS' || d === 'DOWN' ? 'bear' : d === 'UNKNOWN' || d === 'N/A' || d == null ? 'muted' : 'neutral');
export const px = (v: number | null | undefined, d: number): string => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(Math.max(0, Math.min(8, d))) : 'N/A');
export const num = (v: number | null | undefined, d = 1): string => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : 'N/A');
export const signed = (v: number | null | undefined, d = 2): string => (typeof v === 'number' && Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(d) : 'N/A');
/** Nairobi time, with the date when it is not today. */
export function when(ms: number | null | undefined, nowMs: number): string {
  if (!ms || !Number.isFinite(ms)) return 'N/A';
  const sameDay = eatDate(ms) === eatDate(nowMs);
  return (sameDay ? '' : eatDate(ms, false) + ' ') + eatClock(ms) + ' EAT';
}
export function ago(ms: number | null | undefined, nowMs: number): string {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((nowMs - ms) / 1000));
  return s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago';
}
