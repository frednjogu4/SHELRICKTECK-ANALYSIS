import type { ReactNode } from 'react';
import type { MatrixCell, Trend, VolClass } from '../types.ts';
import { eatClock } from '../sessions.ts';

export type Tone = 'good' | 'bad' | 'warn' | 'muted' | 'gold' | 'info';

export function Panel({ id, title, sub, right, children, className }: { id?: string; title: string; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={'mcc-panel' + (className ? ' ' + className : '')} id={id} aria-labelledby={id ? id + '-title' : undefined}>
      <header className="mcc-panel-head">
        <div className="mcc-panel-titles">
          <h2 id={id ? id + '-title' : undefined}>{title}</h2>
          {sub ? <div className="mcc-sub">{sub}</div> : null}
        </div>
        {right ? <div className="mcc-panel-right">{right}</div> : null}
      </header>
      <div className="mcc-panel-body">{children}</div>
    </section>
  );
}

export function Badge({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string | undefined }) {
  return <span className={'mcc-badge t-' + tone} title={title}>{children}</span>;
}

export function Dot({ tone }: { tone: Tone }) { return <i className={'mcc-dot t-' + tone} aria-hidden="true" />; }

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="mcc-empty" role="status"><b>{title}</b>{children ? <span>{children}</span> : null}</div>;
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return <div className="mcc-skel" aria-busy="true" aria-label="Loading">{Array.from({ length: lines }, (_, i) => <i key={i} />)}</div>;
}

export function Stamp({ at, prefix = 'Updated' }: { at: number | null | undefined; prefix?: string }) {
  return <span className="mcc-stamp">{at ? prefix + ' ' + eatClock(at, true) + ' EAT' : prefix + ' —'}</span>;
}

export const trendTone = (t: Trend): Tone => (t === 'BULLISH' ? 'good' : t === 'BEARISH' ? 'bad' : t === 'SIDEWAYS' ? 'muted' : 'muted');
export const trendLabel = (t: Trend): string => (t === 'BULLISH' ? 'Bullish' : t === 'BEARISH' ? 'Bearish' : t === 'SIDEWAYS' ? 'Sideways' : '—');
export const trendArrow = (t: Trend): string => (t === 'BULLISH' ? '▲' : t === 'BEARISH' ? '▼' : t === 'SIDEWAYS' ? '◆' : '·');
export const volTone = (v: VolClass): Tone => (v === 'HIGH' ? 'warn' : v === 'LOW' ? 'info' : v === 'MODERATE' ? 'muted' : 'muted');
export const volLabel = (v: VolClass): string => (v === 'HIGH' ? 'High' : v === 'MODERATE' ? 'Moderate' : v === 'LOW' ? 'Low' : '—');
export const cellTone = (c: MatrixCell): string => ({ BULLISH: 'bull', BEARISH: 'bear', NEUTRAL: 'neutral', CONFLICT: 'conflict', UNAVAILABLE: 'na', LOADING: 'loading' })[c];
export const cellLabel = (c: MatrixCell): string => ({ BULLISH: 'Bullish', BEARISH: 'Bearish', NEUTRAL: 'Neutral', CONFLICT: 'Conflicting', UNAVAILABLE: 'No data', LOADING: 'Loading' })[c];
