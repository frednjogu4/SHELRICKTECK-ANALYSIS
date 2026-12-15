/* Shared presentation helpers for the Strategy Builder. */
import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import type { Confirmation, Dir, EvidenceState } from '../types.ts';

export class Boundary extends Component<{ name: string; children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };
  static getDerivedStateFromError(e: unknown) { return { error: String((e as Error)?.message || e).slice(0, 160) }; }
  override componentDidCatch(_e: unknown, _i: ErrorInfo) { /* contained: the rest of the page keeps working */ }
  override render() {
    if (this.state.error) return <div className="sb-empty" role="alert"><b>{this.props.name} could not be displayed</b> — {this.state.error} <button type="button" className="sb-btn" onClick={() => this.setState({ error: null })}>Try again</button></div>;
    return this.props.children;
  }
}

export const dirClass = (d: Dir | EvidenceState | string) => d.includes('BULL') ? 'sb-bull' : d.includes('BEAR') ? 'sb-bear' : d === 'CONFLICTING' || d.includes('CONFLICT') ? 'sb-warnc' : 'sb-neu';
export const dirText = (d: Dir) => d === 'INSUFFICIENT' ? 'N/A' : d;
export function DirPill({ d }: { d: Dir | EvidenceState | string }) {
  return <span className={'sb-pill ' + dirClass(d)} data-dir={d}>{d === 'INSUFFICIENT' ? 'N/A' : d}</span>;
}
export function ConfPill({ c }: { c: Confirmation }) {
  const cls = c === 'CONFIRMED' ? 'sb-bull' : c === 'DEVELOPING' ? 'sb-gold' : c === 'STALE' ? 'sb-warnc' : 'sb-neu';
  return <span className={'sb-pill ' + cls} data-confirmation={c}>{c}</span>;
}
export const pct = (v: number | null) => v === null ? 'N/A' : v + '%';
export function Bar({ bull, bear, label }: { bull: number | null; bear: number | null; label: string }) {
  if (bull === null || bear === null) return <div className="sb-bar" role="img" aria-label={label + ': N/A'} />;
  const n = Math.max(0, 100 - bull - bear);
  return <div className="sb-bar" role="img" aria-label={`${label}: bullish ${bull}%, bearish ${bear}%, unresolved ${n}%`}><i className="b" style={{ width: bull + '%' }} /><i className="n" style={{ width: n + '%' }} /><i className="s" style={{ width: bear + '%' }} /></div>;
}
export const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
export const utcS = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16).replace('T', ' ');
export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 60 ? s + ' s ago' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' d ago';
}
export function useNow(ms = 1000, clock: () => number = Date.now): number {
  const [n, setN] = useState(clock());
  useEffect(() => { const id = setInterval(() => setN(clock()), ms); return () => clearInterval(id); }, [ms, clock]);
  return n;
}
export function Sample() { return <span className="sb-sample" data-sample="1">SAMPLE DATA</span>; }
