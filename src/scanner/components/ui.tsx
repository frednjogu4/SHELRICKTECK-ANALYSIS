/* Small presentational building blocks shared by the scanner components. */
import type { ReactNode } from 'react';
import type { Tone } from '../types.ts';

export function Pill({ tone, children, title, className = '' }: { tone: Tone; children: ReactNode; title?: string; className?: string }) {
  return <span className={`msx-pill t-${tone} ${className}`.trim()} title={title}>{children}</span>;
}

export function Dot({ tone }: { tone: Tone }) {
  return <i className={`msx-dot t-${tone}`} aria-hidden="true" />;
}

export function Toggle({ id, label, checked, onChange, hint }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="msx-toggle" htmlFor={id} title={hint}>
      <input id={id} type="checkbox" role="switch" checked={checked} aria-checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span className="msx-toggle-track" aria-hidden="true"><span className="msx-toggle-thumb" /></span>
      <span className="msx-toggle-label">{label}</span>
    </label>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange, name }: {
  label: string; name: string; value: T; options: readonly { value: T; label: string; tone?: Tone }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="msx-seg" role="radiogroup" aria-label={label} data-filter={name}>
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
          className={`msx-seg-btn${value === o.value ? ' on' : ''}${o.tone ? ` t-${o.tone}` : ''}`} data-value={o.value}
          onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Field({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="msx-field">
      <label className="msx-field-label" htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

export function Card({ title, aside, children, className = '', id }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={`msx-card ${className}`.trim()} id={id}>
      {(title || aside) && <div className="msx-card-head">{title && <h3 className="msx-card-title">{title}</h3>}{aside}</div>}
      {children}
    </section>
  );
}

export function KV({ k, v, tone, mono = true }: { k: string; v: ReactNode; tone?: Tone; mono?: boolean }) {
  return (
    <div className="msx-kv">
      <span className="msx-kv-k">{k}</span>
      <span className={`msx-kv-v${mono ? ' mono' : ''}${tone ? ` t-${tone}` : ''}`}>{v}</span>
    </div>
  );
}

export function Meter({ value, max = 100, tone }: { value: number | null; max?: number; tone: Tone }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return <span className="msx-meter" aria-hidden="true"><i className={`t-bg-${tone}`} style={{ width: `${pct}%` }} /></span>;
}

export const dirTone = (d: string | null | undefined): Tone => (d === 'BULLISH' || d === 'BUY' || d === 'UP' || d === 'UPTREND' ? 'good' : d === 'BEARISH' || d === 'SELL' || d === 'DOWN' || d === 'DOWNTREND' ? 'bad' : 'muted');
export const dirLabel = (d: string | null | undefined): string => ({ BULLISH: 'Bullish', BEARISH: 'Bearish', NEUTRAL: 'Neutral', UPTREND: 'Uptrend', DOWNTREND: 'Downtrend', CONSOLIDATION: 'Consolidation' } as Record<string, string>)[d || ''] || '—';
