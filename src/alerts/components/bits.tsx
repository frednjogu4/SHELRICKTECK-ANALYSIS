/* Small shared pieces of the Sniper Alert Centre UI. */
import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import type { Alert, AlertStatus, Direction } from '../types.ts';
import { STATUS_HELP, STATUS_LABEL } from '../types.ts';
import { effectiveStatus } from '../lifecycle.ts';
import type { Tone } from '../../command/components/ui.tsx';

export class Boundary extends Component<{ name: string; children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };
  static getDerivedStateFromError(e: unknown) { return { error: String((e as Error)?.message || e).slice(0, 160) }; }
  override componentDidCatch(_e: unknown, _i: ErrorInfo) { /* contained: the rest of the centre keeps working */ }
  override render() {
    if (this.state.error) return <div className="mcc-empty" role="alert"><b>{this.props.name} could not be displayed</b><span>{this.state.error}</span> <button type="button" className="mcc-link" onClick={() => this.setState({ error: null })}>Try again</button></div>;
    return this.props.children;
  }
}

export const STATUS_TONE: Readonly<Record<AlertStatus, Tone>> = {
  NEW: 'info', DEVELOPING: 'gold', CONFIRMED: 'good', WAITING: 'muted', INVALIDATED: 'bad', EXPIRED: 'muted',
  COMPLETED: 'good', UNVERIFIABLE: 'warn', ACTIVE: 'warn', RESOLVED: 'muted', ARCHIVED: 'muted'
};

export function StatusBadge({ a, now }: { a: Alert; now: number }) {
  const st = effectiveStatus(a, now);
  const pending = st !== a.status;
  const label = a.origin === 'system' && st === 'ACTIVE' ? (a.severity === 'critical' ? 'Critical' : 'Warning') : STATUS_LABEL[st];
  return <span className={'mcc-badge t-' + (a.origin === 'system' && st === 'ACTIVE' && a.severity === 'critical' ? 'bad' : STATUS_TONE[st]) + ' sac-st sac-st-' + st} title={STATUS_HELP[st] + (pending ? ' (lifetime ended; the engine reconciles it on its next cycle)' : '')}>{label}</span>;
}

export function DirBadge({ d, muted }: { d: Direction | null; muted?: boolean }) {
  if (!d) return <span className="nix-na">—</span>;
  const tone = muted ? 'muted' : d === 'BUY' ? 'good' : d === 'SELL' ? 'bad' : 'muted';
  return <span className={'mcc-badge t-' + tone + ' sac-dir'}>{d}</span>;
}

/** Confidence exactly as the engine published it, with its source; never invented. */
export function Conf({ a, long }: { a: Alert; long?: boolean }) {
  if (a.demo) return <span className="sac-sample" title="Demonstration record">SAMPLE ONLY</span>;
  if (a.confidence === null) return <span className="nix-na" title={a.origin === 'durable' ? 'The durable engine does not publish a confidence score.' : 'No score from the engine.'}>{long ? 'Not published by this engine' : 'n/a'}</span>;
  return <span className="num" title={a.confidenceSource ?? undefined}>{Math.round(a.confidence)}%{long && a.confidenceSource ? <small className="t2"> · {a.confidenceSource}</small> : null}</span>;
}

export function DemoTag({ on }: { on: boolean | undefined }) { return on ? <span className="nix-tag-demo" title="Sample data from the demonstration engine">SAMPLE</span> : null; }

export const pad = (n: number) => String(n).padStart(2, '0');
export function timeText(ms: number | null | undefined, withDate = false): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  const t = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  return withDate ? d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + t : t;
}
export function utcText(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}
export function ago(ms: number | null | undefined, now: number): string {
  if (!ms || !Number.isFinite(ms)) return 'never';
  const s = Math.round((now - ms) / 1000);
  if (s < 0) return 'in ' + until(ms, now);
  if (s < 60) return s + ' s ago';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min ago';
  return Math.floor(s / 86400) + ' d ago';
}
export function until(ms: number, now: number): string {
  const s = Math.max(0, Math.round((ms - now) / 1000));
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  return Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min';
}
export function expiryText(a: Alert, now: number): string {
  if (a.expiresAt === null) return a.origin === 'system' ? 'While the condition lasts' : 'No expiry set';
  const st = effectiveStatus(a, now);
  if (st === 'EXPIRED') return 'Expired ' + ago(a.events.find(e => e.type === 'EXPIRED')?.effectiveAt ?? a.expiresAt, now);
  if (!['NEW', 'DEVELOPING', 'CONFIRMED'].includes(st)) return 'Closed (' + STATUS_LABEL[st].toLowerCase() + ')';
  return 'in ' + until(a.expiresAt, now) + ' · ' + timeText(a.expiresAt);
}

export function px(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) return '—';
  const d = v >= 1000 ? 2 : v >= 10 ? 3 : 5;
  return v.toFixed(d);
}

export function toggle<T>(list: readonly T[], v: T): T[] { return list.includes(v) ? list.filter(x => x !== v) : [...list, v]; }

export function Pills<T extends string>({ label, all, value, onChange, text, single }: { label: string; all: readonly T[]; value: readonly T[]; onChange: (v: T[]) => void; text: (v: T) => string; single?: boolean }) {
  return (
    <div className="nix-frow" role="group" aria-label={label}>
      <span className="lab">{label}</span>
      <div className="nix-pills">
        <button type="button" className="nix-pill" aria-pressed={value.length === 0} onClick={() => onChange([])}>All</button>
        {all.map(v => <button key={v} type="button" className="nix-pill" aria-pressed={value.includes(v)} onClick={() => onChange(single ? (value.includes(v) ? [] : [v]) : toggle(value, v))}>{text(v)}</button>)}
      </div>
    </div>
  );
}

/** A value that ticks every second while mounted (clock, countdowns). */
export function useNow(now: () => number, ms = 1000): number {
  const [t, setT] = useState(now());
  useEffect(() => { const id = setInterval(() => setT(now()), ms); return () => clearInterval(id); }, [now, ms]);
  return t;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const id = setTimeout(() => setV(value), ms); return () => clearTimeout(id); }, [value, ms]);
  return v;
}
