/* Shared helpers of the Control Centre sections. */
import type React from 'react';
import type { CentreConfig } from '../paper/config.ts';
import type { ScStore } from '../settingscentre/store.ts';
import { formatDateTime } from './config.ts';
import type { CcSnap, CcStore } from './store.ts';
import { NumberInput, Pill, Row, Switch, type Tone } from './ui.tsx';

export interface SectionProps { readonly snap: CcSnap; readonly store: CcStore }

export const fmt = (snap: CcSnap, ms: number | null | undefined, seconds = false): string => formatDateTime(ms, snap.saved, { seconds });
export function ago(ms: number | null | undefined, now: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}
export function inFuture(ms: number | null | undefined, now: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—';
  const s = Math.round((ms - now) / 1000);
  if (s <= 0) return 'due now';
  if (s < 60) return `in ${s}s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `in ${m}m`;
  if (m < 1440) return `in ${Math.floor(m / 60)}h ${m % 60}m`;
  return `in ${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}
export const isoMs = (s: string | null | undefined): number | null => { if (!s) return null; const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

type Path = readonly string[];
export function getIn(o: unknown, p: Path): unknown { let v: unknown = o; for (const k of p) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined; return v; }
export function setIn<T>(o: T, p: Path, val: unknown): T {
  if (!p.length) return val as T;
  const [k, ...rest] = p as [string, ...string[]];
  const cur = (o as Record<string, unknown>)[k];
  return { ...(o as object), [k]: setIn(cur, rest, val) } as T;
}

/** A field of the paper scanner / strategy configuration (staged in the draft, validated by the paper config). */
export function PaperNum({ paper, cfg, path, label, hint, unit, step }: { paper: ScStore; cfg: CentreConfig; path: Path; label: string; hint?: string; unit?: string; step?: number }) {
  const v = Number(getIn(cfg, path));
  return (
    <Row label={label} {...(hint ? { hint } : {})}>
      <NumberInput value={v} label={label} {...(unit ? { unit } : {})} {...(step ? { step } : {})} onCommit={n => paper.save(c => setIn(c, path, n), label)} />
    </Row>
  );
}
export function PaperSwitch({ paper, cfg, path, label, hint }: { paper: ScStore; cfg: CentreConfig; path: Path; label: string; hint?: string }) {
  const v = getIn(cfg, path) === true;
  return <Row label={label} {...(hint ? { hint } : {})}><Switch checked={v} label={label} onChange={x => { paper.save(c => setIn(c, path, x), label); }} /></Row>;
}

export function Unavailable({ what, why }: { what: string; why: string }) {
  return <div className="cc-note warn" role="note"><b>{what}: UNAVAILABLE.</b> {why}</div>;
}
export function StatusCell({ text, tone }: { text: string; tone: Tone }) { return <Pill tone={tone}>{text}</Pill>; }
export function Empty({ children }: { children: React.ReactNode }) { return <p className="cc-empty">{children}</p>; }

export function feedState(snap: CcSnap, store: CcStore): { text: string; tone: 'good' | 'warn' | 'bad' } {
  const f = store.deps.feed();
  if (f.status === 'live' && f.lastTickAt && snap.now - f.lastTickAt <= 15_000) return { text: 'LIVE', tone: 'good' };
  if (f.lastTickAt && snap.now - f.lastTickAt <= 120_000) return { text: 'DELAYED', tone: 'warn' };
  if (f.lastTickAt) return { text: 'STALE', tone: 'warn' };
  return { text: 'UNAVAILABLE', tone: 'bad' };
}
export function NumberRow({ label, hint, value, unit, onCommit }: { label: string; hint?: string; value: number; unit?: string; onCommit: (n: number) => boolean }): React.ReactElement {
  return <Row label={label} {...(hint ? { hint } : {})}><NumberInput label={label} value={value} {...(unit ? { unit } : {})} onCommit={onCommit} /></Row>;
}
